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
  let requestIdCounter = 0;

  // ---- XHR 拦截 ----
  const _open = XMLHttpRequest.prototype.open;
  const _send = XMLHttpRequest.prototype.send;
  const _setHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.open = function (method, url, ...args) {
    this.__ci = {
      id: ++requestIdCounter,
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
      self.addEventListener('load', function () {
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
      id: ++requestIdCounter,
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
    capturedRequests.push(Object.assign({}, req));

    // 通过 CustomEvent 通知 content script 的 UI 层
    dispatchNewRequest(req);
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
