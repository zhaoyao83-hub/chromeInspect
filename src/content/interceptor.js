// ====== 纯拦截器 - 在 document_start 时注入，在页面脚本之前运行 ======
(function () {
  'use strict';

  const capturedRequests = [];

  /**
   * 安全解析 JSON，避免大整数精度丢失
   * 将超过 Number.MAX_SAFE_INTEGER 的整数替换为 __BIGINT__ 标记的字符串
   * 渲染时通过 CSS 伪元素或 JS 还原显示
   */
  function safeJsonParse(text) {
    try {
      if (typeof text !== 'string' || text.length === 0) return null;
      // 匹配 JSON 中所有 16 位及以上的纯整数（超过 JS 安全整数范围）
      // 只替换不在 JSON 字符串内的数字（不在引号包围中）
      // 策略：用占位符保护字符串，替换数字，再还原字符串
      var strings = [];
      var protected_ = text.replace(/"((?:[^"\\]|\\.)*)"/g, function (match) {
        strings.push(match);
        return '"__STR' + (strings.length - 1) + '__"';
      });
      // 匹配所有 16 位及以上的整数
      var marked = protected_.replace(/\b(\d{16,})\b/g, '"__SNOWFLAKE__$1"');
      // 还原字符串
      marked = marked.replace(/"__STR(\d+)__"/g, function (_, i) {
        return strings[parseInt(i)];
      });
      return JSON.parse(marked, function (key, val) {
        if (typeof val === 'string' && val.indexOf('__SNOWFLAKE__') === 0) {
          return val; // 保留为带标记的字符串，Preview 渲染时展示原始数字
        }
        return val;
      });
    } catch (e) {
      // safeJsonParse 失败时，回退到普通 JSON.parse
      try { return JSON.parse(text); } catch (_) { return null; }
    }
  }
  // 每个 frame（含 iframe）都会独立注入本拦截器，计数器各自从 0 开始。
  // 汇总到同一个 tab 后会出现重复 id，因此为每个 frame 加随机前缀保证全局唯一。
  const requestIdPrefix = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) + '-';
  let requestIdCounter = 0;

  function nextRequestId() {
    return requestIdPrefix + (++requestIdCounter);
  }

  // ====== Source 溯源：用户操作区域 / 响应渲染影响区域 ======
  var lastInteraction = null;
  var recentMutations = [];
  var mutationObserver = null;

  function buildSelector(el) {
    if (el.id) return '#' + el.id;
    var parts = [];
    var cur = el;
    for (var depth = 0; cur && cur.nodeType === 1 && depth < 6; depth++) {
      var seg = cur.tagName.toLowerCase();
      if (cur.id) { parts.unshift('#' + cur.id); break; }
      if (cur.className && typeof cur.className === 'string') {
        var cls = cur.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.');
        if (cls) seg += '.' + cls;
      }
      var parent = cur.parentNode;
      if (parent && parent.nodeType === 1) {
        var siblings = Array.prototype.filter.call(parent.children, function (n) { return n.tagName === cur.tagName; });
        if (siblings.length > 1) seg += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
      }
      parts.unshift(seg);
      cur = parent;
      if (cur && (cur.tagName === 'BODY' || cur.tagName === 'HTML')) break;
    }
    return parts.join(' > ');
  }

  function describeElement(el, withRect) {
    if (!el || el.nodeType !== 1) return null;
    var text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().substring(0, 80);
    var rect = null;
    if (withRect) {
      try {
        var r = el.getBoundingClientRect();
        if (r) rect = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
      } catch (_) {}
    }
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      className: typeof el.className === 'string' ? el.className.substring(0, 120) : '',
      text: text,
      selector: buildSelector(el),
      rect: rect,
    };
  }

  function recordInteraction(e) {
    var el = e.target;
    if (!el || el.nodeType !== 1) return;
    lastInteraction = {
      timestamp: Date.now(),
      type: e.type,
      element: describeElement(el, true),
    };
  }

  ['click', 'pointerdown', 'submit', 'keydown'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
      recordInteraction(e);
    }, true);
  });

  function captureStack() {
    try {
      return (new Error().stack || '').split('\n').slice(2, 9).join('\n');
    } catch (_) { return ''; }
  }

  function startMutationObserver() {
    if (mutationObserver) return;
    try {
      mutationObserver = new MutationObserver(function (records) {
        var now = Date.now();
        var items = [];
        for (var i = 0; i < records.length; i++) {
          var rec = records[i];
          var targets = [];
          if (rec.type === 'childList') {
            Array.prototype.forEach.call(rec.addedNodes, function (n) { if (n.nodeType === 1) targets.push(n); });
            Array.prototype.forEach.call(rec.removedNodes, function (n) { if (n.nodeType === 1) targets.push(n); });
          } else if (rec.target && rec.target.nodeType === 1) {
            targets.push(rec.target);
          }
          for (var j = 0; j < targets.length && items.length < 12; j++) {
            var info = describeElement(targets[j], false);
            if (info && !items.some(function (x) { return x.selector === info.selector && x.text === info.text; })) {
              info.action = rec.type;
              items.push(info);
            }
          }
        }
        if (!items.length) return;
        recentMutations.push({ timestamp: now, items: items });
        if (recentMutations.length > 40) recentMutations.shift();
      });
      mutationObserver.observe(document.documentElement || document, {
        subtree: true, childList: true, attributes: true, characterData: true,
        attributeFilter: ['class', 'style', 'value', 'src', 'href'],
      });
    } catch (_) {}
  }

  function dispatchSourceUpdate(source) {
    try {
      window.dispatchEvent(new CustomEvent('__chrome_inspect_source__', { detail: JSON.stringify(source) }));
    } catch (_) {}
  }

  function collectAffectedArea(req) {
    var end = req.endTime || Date.now();
    var items = [];
    for (var i = recentMutations.length - 1; i >= 0; i--) {
      var m = recentMutations[i];
      if (m.timestamp < end - 100 || m.timestamp > Date.now()) continue;
      for (var j = 0; j < m.items.length && items.length < 15; j++) {
        var it = m.items[j];
        if (!items.some(function (x) { return x.selector === it.selector && x.text === it.text; })) {
          items.push(it);
        }
      }
    }
    if (items.length) dispatchSourceUpdate({ id: req.id, affected: items });
  }

  // ====== Mapping / Replace 规则执行 ======
  // 规则由 background.js 注入到 window.__chromeInspectRules__，每次请求时动态读取

  // 接收 content script（ISOLATED world）转发的规则，确保 document_start 后尽早生效
  window.addEventListener('__chrome_inspect_rules__', function (e) {
    try { window.__chromeInspectRules__ = JSON.parse(e.detail); } catch (_) {}
  });

  function getRules() {
    try { return window.__chromeInspectRules__ || {}; } catch (_) { return {}; }
  }

  function stripQuery(url) {
    try {
      var u = new URL(url, location.href);
      u.search = '';
      u.hash = '';
      return u.href;
    } catch (_) {
      return String(url || '').split('?')[0].split('#')[0];
    }
  }

  function ruleMatches(rule, url) {
    if (!rule || rule.enabled === false || !rule.url) return false;
    if (rule.match === 'ignore_query') return stripQuery(url) === stripQuery(rule.url);
    if (rule.match === 'contains') return url.indexOf(rule.url) !== -1;
    if (url === rule.url) return true;
    // 相对 URL 与绝对 URL 等价匹配
    try {
      return new URL(url, location.href).href === new URL(rule.url, location.href).href;
    } catch (_) {
      return false;
    }
  }

  function findMapping(url) {
    var list = getRules().mappings || [];
    for (var i = 0; i < list.length; i++) {
      if (ruleMatches(list[i], url)) return list[i];
    }
    return null;
  }

  function findReplace(url) {
    var list = getRules().replaces || [];
    // 后添加的规则优先
    for (var i = list.length - 1; i >= 0; i--) {
      if (ruleMatches(list[i], url)) return list[i];
    }
    return null;
  }

  function applyReplace(text, rule) {
    if (typeof text !== 'string' || !rule || !Array.isArray(rule.pairs)) return text;
    var out = text;
    for (var i = 0; i < rule.pairs.length; i++) {
      var find = rule.pairs[i].find;
      if (typeof find === 'string' && find.length > 0) {
        var replacement = rule.pairs[i].replace == null ? '' : String(rule.pairs[i].replace);
        out = out.split(find).join(replacement);
      }
    }
    return out;
  }

  // 命中 Mapping：不发起真实请求，直接以映射数据响应
  function fulfillFetchWithMapping(req, rule) {
    var body = rule.body == null ? '' : String(rule.body);
    var status = Number(rule.status) || 200;
    var statusText = rule.statusText || 'OK';
    var ct = String(rule.contentType || 'application/json').replace(/[\r\n]/g, '').trim() || 'application/json';
    var headers = { 'content-type': ct };
    var response;
    try {
      response = new Response(body, { status: status, statusText: statusText, headers: headers });
    } catch (_) {
      status = 200;
      statusText = 'OK';
      ct = 'application/json';
      headers = { 'content-type': ct };
      try {
        response = new Response(body, { status: 200, statusText: statusText, headers: headers });
      } catch (__) {
        body = '{}';
        response = new Response(body, { status: 200, statusText: statusText, headers: headers });
      }
    }
    req.status = status;
    req.statusText = statusText;
    req.responseHeaders = headers;
    req.responseText = body;
    req.parsedResponse = null;
    if (ct.indexOf('json') !== -1) {
      try { req.parsedResponse = safeJsonParse(body); } catch (_) {}
    }
    req.endTime = Date.now();
    req.duration = req.endTime - req.start;
    req.mapped = true;
    pushRequest(req);
    return response;
  }

  // 命中 Mapping：伪造 XHR 响应对象并触发 load 事件，不发真实请求
  function fulfillXhrWithMapping(xhr, req, rule) {
    var body = rule.body == null ? '' : String(rule.body);
    var status = Number(rule.status) || 200;
    var statusText = rule.statusText || 'OK';
    var ct = rule.contentType || 'application/json';
    var headers = { 'content-type': ct };

    var readyStateVal = 1;
    Object.defineProperty(xhr, 'readyState', { configurable: true, get: function () { return readyStateVal; } });
    Object.defineProperty(xhr, 'status', { configurable: true, get: function () { return status; } });
    Object.defineProperty(xhr, 'statusText', { configurable: true, get: function () { return statusText; } });
    Object.defineProperty(xhr, 'responseText', { configurable: true, get: function () { return body; } });
    Object.defineProperty(xhr, 'response', { configurable: true, get: function () {
      if (xhr.responseType === 'json') { try { return JSON.parse(body); } catch (_) { return null; } }
      if (xhr.responseType === 'arraybuffer') {
        var buf = new ArrayBuffer(body.length);
        var view = new Uint8Array(buf);
        for (var i = 0; i < body.length; i++) view[i] = body.charCodeAt(i) & 0xff;
        return buf;
      }
      return body;
    } });
    Object.defineProperty(xhr, 'responseURL', { configurable: true, get: function () { return req.url; } });
    xhr.getAllResponseHeaders = function () { return 'content-type: ' + ct + '\r\n'; };
    xhr.getResponseHeader = function (name) { return headers[String(name).toLowerCase()] || null; };

    function fire(type) {
      try { xhr.dispatchEvent(new Event(type)); } catch (_) {}
    }

    req.mapped = true;
    fire('loadstart');
    readyStateVal = 2; fire('readystatechange');
    readyStateVal = 3; fire('readystatechange');
    readyStateVal = 4; fire('readystatechange');
    finishXHR(xhr, req, 'load');
    fire('progress');
    fire('load');
    fire('loadend');
  }

  // ---- XHR 拦截 ----
  const _open = XMLHttpRequest.prototype.open;
  const _send = XMLHttpRequest.prototype.send;
  const _setHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.open = function (method, url, ...args) {
    this.__ci = {
      id: nextRequestId(),
      type: 'xhr',
      method: method.toUpperCase(),
      url: typeof url === 'string' ? url : String(url),
      headers: {},
      start: Date.now(),
    };
    return _open.call(this, method, url, ...args);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (this.__ci) this.__ci.headers[name] = value;
    return _setHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.send = function (body) {
    if (this.__ci) {
      var req = this.__ci;
      if (body != null) {
        try {
          if (typeof body === 'string') { req.requestBody = body; }
          else if (body instanceof FormData) { var o={}; body.forEach(function(v,k){o[k]=v;}); req.requestBody=o; }
          else if (body instanceof URLSearchParams) { req.requestBody=body.toString(); }
          else if (body instanceof Blob) { req.requestBody='[Blob '+(body.size||'')+']'; }
          else if (typeof body === 'object') { req.requestBody=JSON.stringify(body); }
          else { req.requestBody=String(body); }
        } catch(e) { req.requestBody=null; }
      }
      req.start = Date.now();

      var self = this;
      var mapped = findMapping(req.url);
      if (mapped) {
        setTimeout(function () {
          try {
            fulfillXhrWithMapping(self, req, mapped);
          } catch (err) {
            // 映射执行异常时仍结束 XHR，避免页面一直等待
            req.status = 0;
            req.statusText = (err && err.message) || 'Mapping Error';
            try { Object.defineProperty(self, 'status', { configurable: true, get: function () { return 0; } }); } catch (_) {}
            try { self.dispatchEvent(new Event('error')); self.dispatchEvent(new Event('loadend')); } catch (_) {}
            pushRequest(req);
          }
        }, 0);
        return;
      }

      // jQuery 等在 readystatechange(4) 即读取响应，须在页面处理器之前替换
      self.addEventListener('readystatechange', function () {
        if (self.readyState === 4) applyXhrReplace(self, req);
      });
      self.addEventListener('load', function () {
        applyXhrReplace(self, req);
        finishXHR(self, req, 'load');
      });
      self.addEventListener('error', function () {
        finishXHR(self, req, 'error');
      });
      self.addEventListener('timeout', function () {
        finishXHR(self, req, 'timeout');
      });
    }
    return _send.apply(this, arguments);
  };

  // 命中 Replace：在真实 XHR 响应返回给页面前替换内容
  function applyXhrReplace(xhr, req) {
    if (req.replaced) return;
    var rule = findReplace(req.url);
    if (!rule) return;
    var origText;
    try { origText = xhr.responseText; } catch (_) {
      try { origText = JSON.stringify(xhr.response); } catch (__) { origText = null; }
    }
    if (typeof origText !== 'string') return;
    var replacedText = applyReplace(origText, rule);
    if (replacedText === origText) return;
    Object.defineProperty(xhr, 'responseText', { configurable: true, get: function () { return replacedText; } });
    Object.defineProperty(xhr, 'response', { configurable: true, get: function () {
      if (xhr.responseType === 'json') { try { return JSON.parse(replacedText); } catch (_) { return null; } }
      return replacedText;
    } });
    req.replaced = true;
  }

  function finishXHR(xhr, req, event) {
    req.status = xhr.status;
    req.statusText = xhr.statusText || '';
    req.endTime = Date.now();
    req.duration = req.endTime - req.start;

    try { req.responseText = xhr.responseText; } catch (_) {
      req.responseText = '(无法读取响应)';
    }

    // 解析 response headers
    req.responseHeaders = {};
    try {
      var raw = xhr.getAllResponseHeaders() || '';
      raw.split('\r\n').forEach(function (line) {
        var idx = line.indexOf(':');
        if (idx > 0) {
          req.responseHeaders[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
      });
    } catch (_) {}

    // 尝试解析 JSON（安全解析，保护大整数精度）
    req.parsedResponse = null;
    if (req.responseText && typeof req.responseText === 'string') {
      try { req.parsedResponse = safeJsonParse(req.responseText); } catch (_) {}
    }

    pushRequest(req);
  }

  // ---- Fetch 拦截 ----
  var _fetch = window.fetch;

  window.fetch = async function (input, init) {
    var url = typeof input === 'string' ? input : (input.url || String(input));
    var method = ((init && init.method) || 'GET').toUpperCase();

    var req = {
      id: nextRequestId(),
      type: 'fetch',
      method: method,
      url: url,
      headers: {},
      requestBody: null,
      start: Date.now(),
    };

    // 收集请求头
    if (init && init.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach(function (v, k) { req.headers[k] = v; });
      } else if (typeof init.headers === 'object') {
        Object.keys(init.headers).forEach(function (k) { req.headers[k] = init.headers[k]; });
      }
    }

    // 收集请求体
    if (init && init.body != null) {
      try {
        if (typeof init.body === 'string') {
          req.requestBody = init.body;
        } else if (init.body instanceof URLSearchParams) {
          req.requestBody = init.body.toString();
        } else if (init.body instanceof FormData) {
          var fdObj = {};
          init.body.forEach(function (v, k) { fdObj[k] = v; });
          req.requestBody = fdObj;
        } else if (init.body instanceof Blob) {
          req.requestBody = '[Blob ' + (init.body.size || '') + ']';
          // 尝试读取 blob 文本内容
          try { var reader = new FileReader(); var _b = init.body; reader.onload = function () { req._blobText = String(reader.result); }; reader.readAsText(_b); } catch (_) {}
        } else if (typeof init.body === 'object') {
          // ArrayBuffer, DataView, TypedArray 等
          req.requestBody = JSON.stringify(init.body);
        } else if (typeof init.body !== 'function') {
          req.requestBody = String(init.body);
        } else {
          req.requestBody = null;
        }
      } catch (_) {}
    }

    var mapped = findMapping(url);
    if (mapped) {
      return fulfillFetchWithMapping(req, mapped);
    }

    try {
      var response = await _fetch.call(this, input, init);

      req.status = response.status;
      req.statusText = response.statusText || '';
      req.responseHeaders = {};
      response.headers.forEach(function (v, k) { req.responseHeaders[k] = v; });

      // 克隆并读取响应体
      var cloned = response.clone();
      try {
        var respText = await cloned.text();
        var replaceRule = findReplace(url);
        if (replaceRule) {
          var replacedText = applyReplace(respText, replaceRule);
          if (replacedText !== respText) {
            var respHeaders = new Headers(response.headers);
            respHeaders.delete('content-length');
            response = new Response(replacedText, {
              status: response.status,
              statusText: response.statusText,
              headers: respHeaders,
            });
            respText = replacedText;
            req.replaced = true;
          }
        }
        req.responseText = respText;

        var ct = response.headers.get('content-type') || '';
        if (ct.indexOf('json') !== -1) {
          try { req.parsedResponse = safeJsonParse(respText); } catch (_) {}
        }
      } catch (_) {
        req.responseText = '(无法读取响应)';
      }

      req.endTime = Date.now();
      req.duration = req.endTime - req.start;
      pushRequest(req);

      return response;
    } catch (err) {
      req.status = 0;
      req.statusText = err.message || 'Network Error';
      req.endTime = Date.now();
      req.duration = req.endTime - req.start;
      pushRequest(req);
      throw err;
    }
  };

  // ---- 存储到 window，供后续 content script 读取 ----
  function pushRequest(req) {
    // 截断过大的响应文本
    if (req.responseText && req.responseText.length > 200000) {
      req.responseText = req.responseText.substring(0, 200000) + '\n... [truncated]';
    }

    // 溯源：1.5s 内的用户交互视为该请求的操作来源；否则按响应后的 DOM 变化推断渲染影响区域
    startMutationObserver();
    var user = lastInteraction && (Date.now() - lastInteraction.timestamp < 1500);
    req.source = {
      trigger: user ? 'user' : 'auto',
      interactionType: user ? lastInteraction.type : null,
      interaction: user ? lastInteraction.element : null,
      stack: captureStack(),
      affected: null,
    };
    capturedRequests.push(Object.assign({}, req));
    dispatchNewRequest(req);

    if (!user) {
      setTimeout(function () { collectAffectedArea(req); }, 600);
    }
  }

  function dispatchNewRequest(req) {
    try {
      // 必须用 JSON.stringify 序列化为字符串：MAIN world 的对象属性
      // 在 ISOLATED world 中无法直接读取（跨 V8 上下文），字符串是 primitive，可安全跨界传递
      window.dispatchEvent(new CustomEvent('__chrome_inspect_request__', {
        detail: JSON.stringify(req)
      }));
    } catch (_) {}
  }

  // 将数据挂载到 window 上，供 UI 层读取
  window.__chromeInspectData__ = {
    getRequests: function () {
      // 同样返回 JSON 字符串，避免 ISOLATED world 拿到跨 world 对象后无法读取属性
      return JSON.stringify(capturedRequests);
    },
    clear: function () {
      capturedRequests.length = 0;
      requestIdCounter = 0;
    },
  };

  console.log('[Chrome Inspect] Interceptor loaded at document_start');
})();
