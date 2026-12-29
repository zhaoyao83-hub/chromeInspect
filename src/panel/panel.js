// Panel - Network Inspector (独立标签页)
(function () {
  'use strict';

  // ===== DOM 引用 =====
  const requestList = document.getElementById('requestList');
  const emptyState = document.getElementById('emptyState');
  const requestCount = document.getElementById('requestCount');
  const clearBtn = document.getElementById('clearBtn');
  const filterInput = document.getElementById('filterInput');
  const apiKeywordInput = document.getElementById('apiKeywordInput');
  const typeFilter = document.getElementById('typeFilter');
  const typeFilterBtn = document.getElementById('typeFilterBtn');
  const typeFilterMenu = document.getElementById('typeFilterMenu');
  const typeCheckboxes = typeFilterMenu.querySelectorAll('input[type="checkbox"]');
  const countXhr = document.getElementById('countXhr');
  const countFetch = document.getElementById('countFetch');
  const countStatic = document.getElementById('countStatic');
  const targetUrl = document.getElementById('targetUrl');

  const detailContent = document.querySelector('.detail-content');
  const noSelection = document.getElementById('noSelection');
  const tabs = document.querySelectorAll('.tab');

  const generalInfo = document.getElementById('generalInfo');
  const reqHeaders = document.getElementById('reqHeaders');
  const respHeaders = document.getElementById('respHeaders');
  const payloadContent = document.getElementById('payloadContent');
  const payloadTreeView = document.getElementById('payloadTreeView');
  const formatPayloadCheck = document.getElementById('formatPayloadCheck');
  const previewContent = document.getElementById('previewContent');
  const responseContent = document.getElementById('responseContent');
  const paneUrlBars = document.querySelectorAll('.pane-url-bar');
  const timingBar = document.getElementById('timingBar');
  const timingInfo = document.getElementById('timingInfo');
  const sourceContent = document.getElementById('sourceContent');
  const viewSourceBtn = document.getElementById('viewSourceBtn');
  const resendBtn = document.getElementById('resendBtn');
  const resendPayloadBtn = document.getElementById('resendPayloadBtn');
  const saveAsBtn = document.getElementById('saveAsBtn');
  const saveAsPayloadBtn = document.getElementById('saveAsPayloadBtn');

  const editReqHeadersBtn = document.getElementById('editReqHeadersBtn');
  const saveReqHeadersBtn = document.getElementById('saveReqHeadersBtn');
  const editPayloadBtn = document.getElementById('editPayloadBtn');
  const savePayloadBtn = document.getElementById('savePayloadBtn');

  const listPanel = document.getElementById('listPanel');
  const resizeHandle = document.getElementById('resizeHandle');

  // Mapping / Replace 规则面板
  const mappingCurrentUrl = document.getElementById('mappingCurrentUrl');
  const mappingRuleUrl = document.getElementById('mappingRuleUrl');
  const mappingMatchMode = document.getElementById('mappingMatchMode');
  const mappingStatus = document.getElementById('mappingStatus');
  const mappingContentType = document.getElementById('mappingContentType');
  const mappingBody = document.getElementById('mappingBody');
  const mappingMsg = document.getElementById('mappingMsg');
  const mappingList = document.getElementById('mappingList');
  const replaceCurrentUrl = document.getElementById('replaceCurrentUrl');
  const replaceRuleUrl = document.getElementById('replaceRuleUrl');
  const replaceMatchMode = document.getElementById('replaceMatchMode');
  const replacePairs = document.getElementById('replacePairs');
  const replaceMsg = document.getElementById('replaceMsg');
  const replaceList = document.getElementById('replaceList');

  // ===== 状态 =====
  let allRequests = [];
  let filteredRows = [];
  const searchTextCache = new WeakMap();
  const staticCache = new WeakMap();
  let targetTabId = null;
  let currentReq = null;
  let rules = { mappings: [], replaces: [] };

  // 编辑状态跟踪
  let reqHeadersEdited = false;
  let payloadEdited = false;
  let payloadFormatted = true;
  let currentPayloadRaw = ''; // 原始 payload 字符串缓存

  // ===== 初始化 =====
  init();

  function init() {
    // 从 URL 参数获取目标 tabId
    var params = new URLSearchParams(location.search);
    targetTabId = parseInt(params.get('tabId')) || null;

    // 获取目标 tab 信息
    if (targetTabId) {
      chrome.tabs.get(targetTabId, function (tab) {
        if (!chrome.runtime.lastError && tab) {
          targetUrl.textContent = tab.url || '';
          document.title = 'Network - ' + (tab.title || 'Chrome Inspect');
        }
      });
    }

    // 加载已有请求与规则
    loadRequests();
    initTypeFilter();
    initRuleEvents();
    loadRules();

    // Tab 切换
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        switchTab(tab.dataset.tab);
      });
    });

    // 清空按钮
    clearBtn.addEventListener('click', function () {
      allRequests = [];
      currentReq = null;
      renderList();
      if (targetTabId) {
        chrome.runtime.sendMessage({ type: 'CLEAR_REQUESTS', tabId: targetTabId });
      }
      hideDetail();
    });

    // 事件委托到 tbody：实时请求会重建列表 DOM，委托可避免点击落在被替换的行上而丢失
    requestList.addEventListener('click', function (e) {
      var tr = e.target && e.target.closest ? e.target.closest('tr') : null;
      if (!tr || !requestList.contains(tr)) return;
      var idx = parseInt(tr.dataset.index, 10);
      if (!isNaN(idx) && filteredRows[idx]) selectRequest(filteredRows[idx]);
    });

    // 过滤：URL / Method 与接口关键字可组合使用，并高亮详情中的命中关键字
    filterInput.addEventListener('input', function () {
      renderList();
      updateDetailKeywordHighlights();
    });
    apiKeywordInput.addEventListener('input', function () {
      renderList();
      updateDetailKeywordHighlights();
    });

    // View source
    viewSourceBtn.addEventListener('click', function () {
      switchTab('response');
    });

    // 编辑 Request Headers
    editReqHeadersBtn.addEventListener('click', function () {
      enterEditMode(reqHeaders, editReqHeadersBtn, saveReqHeadersBtn, function () { reqHeadersEdited = true; });
    });
    saveReqHeadersBtn.addEventListener('click', function () {
      exitEditMode(reqHeaders, editReqHeadersBtn, saveReqHeadersBtn);
      reqHeadersEdited = true;
    });

    // 编辑 Payload
    editPayloadBtn.addEventListener('click', function () {
      enterEditMode(payloadContent, editPayloadBtn, savePayloadBtn, function () { payloadEdited = true; });
    });
    savePayloadBtn.addEventListener('click', function () {
      exitEditMode(payloadContent, editPayloadBtn, savePayloadBtn);
      payloadEdited = true;
      // 保存时更新原始文本缓存，以便切换 format 时重新渲染
      currentPayloadRaw = payloadContent.value;
    });

    // Format checkbox — 切换 payload 彩色树形视图
    formatPayloadCheck.addEventListener('change', function () {
      payloadFormatted = this.checked;
      renderPayload();
    });

    // 重发请求 (Headers Tab)
    resendBtn.addEventListener('click', function () {
      resendCurrentRequest();
    });

    // 重发请求 (Payload Tab) — 共用同一逻辑
    resendPayloadBtn.addEventListener('click', function () {
      resendCurrentRequest();
    });

    // 另存为 (Headers Tab)
    saveAsBtn.addEventListener('click', function () {
      saveCurrentRequest();
    });

    // 另存为 (Payload Tab) — 共用同一逻辑
    saveAsPayloadBtn.addEventListener('click', function () {
      saveCurrentRequest();
    });

    // 监听实时请求
    chrome.runtime.onMessage.addListener(function (msg, sender) {
      if (msg.type === 'NEW_REQUEST' && sender.tab && targetTabId === sender.tab.id) {
        allRequests.push(msg.request);
        renderList();
      } else if (msg.type === 'SOURCE_UPDATE' && currentReq && msg.source && msg.source.id === currentReq.id) {
        currentReq.source = currentReq.source || {};
        currentReq.source.affected = msg.source.affected;
        renderSource(currentReq);
      }
    });
  }

  function enterEditMode(el, editBtn, saveBtn, onEdit) {
    el.removeAttribute('readonly');
    editBtn.style.display = 'none';
    saveBtn.style.display = '';
    el.focus();
    if (onEdit) onEdit();
  }

  function exitEditMode(el, editBtn, saveBtn) {
    el.setAttribute('readonly', '');
    editBtn.style.display = '';
    saveBtn.style.display = 'none';
  }

  function loadRequests() {
    if (!targetTabId) return;
    chrome.runtime.sendMessage({ type: 'GET_CAPTURED_REQUESTS', tabId: targetTabId }, function (res) {
      if (chrome.runtime.lastError || !res) return;
      allRequests = res.requests || [];
      renderList();
    });
  }

  // ====== 请求类型复选过滤 ======
  var STATIC_EXT = /\.(?:js|mjs|css|png|jpe?g|gif|svg|webp|avif|ico|bmp|woff2?|ttf|eot|otf|mp4|webm|mp3|wav|ogg|pdf|map|swf|wasm)(?:[?#]|$)/i;
  var STATIC_CT = /^(?:image\/|text\/css|application\/javascript|text\/javascript|application\/x-javascript|font\/|application\/font|audio\/|video\/|application\/wasm|application\/octet-stream)/i;

  function isStaticResource(r) {
    var cached = staticCache.get(r);
    if (cached !== undefined) return cached;
    var ct = '';
    var headers = r.responseHeaders || {};
    Object.keys(headers).forEach(function (k) {
      if (k.toLowerCase() === 'content-type') ct = String(headers[k] || '');
    });
    var pathname = r.url || '';
    try { pathname = new URL(r.url, location.href).pathname; } catch (_) {}
    var result = (ct && STATIC_CT.test(ct)) || STATIC_EXT.test(pathname);
    staticCache.set(r, result);
    return result;
  }

  function getSelectedTypes() {
    var selected = { xhr: false, fetch: false, static: false };
    typeCheckboxes.forEach(function (cb) {
      selected[cb.value] = cb.checked;
    });
    return selected;
  }

  function updateTypeFilterCounts() {
    var counts = { xhr: 0, fetch: 0, static: 0 };
    allRequests.forEach(function (r) {
      if (r.type === 'xhr') counts.xhr++;
      if (r.type === 'fetch') counts.fetch++;
      if (isStaticResource(r)) counts.static++;
    });
    countXhr.textContent = counts.xhr;
    countFetch.textContent = counts.fetch;
    countStatic.textContent = counts.static;
  }

  function updateTypeFilterLabel() {
    var selected = getSelectedTypes();
    var labels = [];
    if (selected.xhr) labels.push('XHR');
    if (selected.fetch) labels.push('Fetch');
    if (selected.static) labels.push('静态');
    typeFilterBtn.textContent = (labels.length ? labels.join(' / ') : '无类型') + ' ▾';
  }

  function initTypeFilter() {
    // 默认：XHR、Fetch 勾选，静态资源不勾选
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem('ci_type_filter') || 'null'); } catch (_) {}
    if (saved) {
      typeCheckboxes.forEach(function (cb) {
        if (typeof saved[cb.value] === 'boolean') cb.checked = saved[cb.value];
      });
    }
    updateTypeFilterLabel();

    typeFilterBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = typeFilterMenu.hidden;
      typeFilterMenu.hidden = !willOpen;
      typeFilter.classList.toggle('open', willOpen);
    });
    typeCheckboxes.forEach(function (cb) {
      cb.addEventListener('change', function () {
        var selected = getSelectedTypes();
        try { localStorage.setItem('ci_type_filter', JSON.stringify(selected)); } catch (_) {}
        updateTypeFilterLabel();
        renderList();
      });
    });
    document.addEventListener('click', function (e) {
      if (!typeFilterMenu.hidden && !typeFilter.contains(e.target)) {
        typeFilterMenu.hidden = true;
        typeFilter.classList.remove('open');
      }
    });
  }

  // ====== 渲染列表 ======
  function renderList() {
    var urlFilter = (filterInput.value || '').trim().toLowerCase();
    var apiKeyword = (apiKeywordInput.value || '').trim().toLowerCase();
    var allowed = getSelectedTypes();

    var filtered = allRequests.filter(function (r) {
      if (!allowed[r.type]) return false;
      if (isStaticResource(r) && !allowed.static) return false;
      if (urlFilter &&
          !(r.url.toLowerCase().includes(urlFilter) ||
            r.method.toLowerCase().includes(urlFilter))) {
        return false;
      }
      if (apiKeyword && !getSearchText(r).includes(apiKeyword)) {
        return false;
      }
      return true;
    });

    filteredRows = filtered;
    updateTypeFilterCounts();
    requestCount.textContent = filtered.length;

    if (filtered.length === 0) {
      requestList.innerHTML = '';
      emptyState.style.display = 'flex';
      return;
    }
    emptyState.style.display = 'none';

    requestList.innerHTML = filtered.map(function (r, index) {
      var name = extractName(r.url);
      var statusClass = statusToClass(r.status);
      var methodClass = 'method-' + r.method;
      var sel = currentReq === r ? ' selected' : '';
      var badges = (r.mapped ? '<span class="rule-badge badge-mapped">MOCK</span>' : '') +
        (r.replaced ? '<span class="rule-badge badge-replaced">REPL</span>' : '');
      return (
        '<tr data-index="' + index + '" class="' + sel + '">' +
        '<td><span class="method-tag ' + methodClass + '">' + r.method + '</span></td>' +
        '<td class="name-cell" title="' + esc(r.url) + '">' + badges + esc(name) + '</td>' +
        '<td class="' + statusClass + '">' + fmtStatus(r.status) + '</td>' +
        '<td>' + (r.duration != null ? r.duration + 'ms' : '-') + '</td>' +
        '</tr>'
      );
    }).join('');
  }

  function selectRequest(req) {
    if (!req) return;
    currentReq = req;
    // 重置编辑状态
    reqHeadersEdited = false;
    payloadEdited = false;
    payloadFormatted = true;
    formatPayloadCheck.checked = true;
    currentPayloadRaw = '';
    resetEditUI();
    renderList();
    showDetail(currentReq);
    populateRuleForms(currentReq);
  }

  function resetEditUI() {
    exitEditMode(reqHeaders, editReqHeadersBtn, saveReqHeadersBtn);
    exitEditMode(payloadContent, editPayloadBtn, savePayloadBtn);
    // 恢复 payload 原始视图
    payloadContent.style.display = '';
    payloadTreeView.style.display = 'none';
    editPayloadBtn.style.display = '';
  }

  function showDetail(req) {
    noSelection.classList.add('hidden');
    detailContent.classList.add('active');

    generalInfo.innerHTML =
      '<dt>Request URL</dt><dd>' + esc(req.url) + '</dd>' +
      '<dt>Request Method</dt><dd>' + esc(req.method) + '</dd>' +
      '<dt>Status Code</dt><dd>' + fmtStatus(req.status) + ' ' + esc(req.statusText || '') + '</dd>' +
      '<dt>Type</dt><dd>' + req.type.toUpperCase() + '</dd>' +
      '<dt>Time</dt><dd>' + (req.duration != null ? req.duration + ' ms' : '-') + '</dd>' +
      '<dt>Timestamp</dt><dd>' + (req.timestamp || '-') + '</dd>';

    // Payload / Preview / Response 顶部 URL 展示条
    var paneUrlHtml =
      '<span class="method-tag method-' + esc(req.method) + '">' + esc(req.method) + '</span>' +
      '<span class="pane-url-text">' + esc(req.url) + '</span>';
    paneUrlBars.forEach(function (bar) { bar.innerHTML = paneUrlHtml; });

    // Request Headers — 可编辑
    var reqHeadersObj = req.requestHeaders && Object.keys(req.requestHeaders).length > 0
      ? req.requestHeaders : {};
    reqHeaders.value = fmtObj(reqHeadersObj);

    // Response Headers — 只读
    respHeaders.textContent =
      req.responseHeaders && Object.keys(req.responseHeaders).length > 0
        ? fmtObj(req.responseHeaders) : '(无)';

    // Payload — 可编辑
    currentPayloadRaw =
      req.requestBody != null
        ? typeof req.requestBody === 'string'
          ? req.requestBody
          : fmtObj(req.requestBody)
        : '';
    payloadContent.value = currentPayloadRaw;
    renderPayload();

    // Preview
    if (req.parsedResponse) {
      previewContent.innerHTML = renderJsonTree(req.parsedResponse);
    } else if (req.responseText) {
      previewContent.innerHTML = '<pre style="color:#d4d4d4;white-space:pre-wrap;word-break:break-all;">' + esc(req.responseText.substring(0, 50000)) + '</pre>';
    } else {
      previewContent.innerHTML = '<span style="color:#606060;">(无预览)</span>';
    }

    // Response — JSON 语法高亮
    var respText = req.responseText || '';
    if (respText && looksLikeJson(respText)) {
      responseContent.innerHTML = highlightJson(respText);
    } else {
      responseContent.textContent = respText || '(无响应内容)';
    }

    // Timing
    timingBar.style.width = Math.min(req.duration / 10, 100) + '%';
    timingInfo.innerHTML =
      '<dt>总耗时</dt><dd>' + (req.duration != null ? req.duration + ' ms' : '-') + '</dd>';

    renderSource(req);
    updateDetailKeywordHighlights();
  }

  function hideDetail() {
    noSelection.classList.remove('hidden');
    detailContent.classList.remove('active');
    currentReq = null;
  }

  function switchTab(name) {
    tabs.forEach(function (t) { t.classList.remove('active'); });
    var activeTab = document.querySelector('[data-tab="' + name + '"]');
    if (activeTab) activeTab.classList.add('active');
    document.querySelectorAll('.tab-pane').forEach(function (p) { p.classList.remove('active'); });
    var pane = document.getElementById('pane-' + name);
    if (pane) pane.classList.add('active');
  }

  // ====== Source 溯源展示 ======
  var ACTION_LABELS = {
    click: '点击', pointerdown: '按下', submit: '表单提交', keydown: '按键',
    childList: '节点变化', attributes: '属性变化', characterData: '文本变化',
  };

  function renderElementRow(info) {
    if (!info) return '';
    var meta = [];
    if (info.rect) meta.push('坐标 ' + info.rect.x + ',' + info.rect.y + ' · ' + info.rect.w + '×' + info.rect.h);
    if (info.action) meta.push(ACTION_LABELS[info.action] || info.action);
    var idCls = info.id ? '#' + info.id : (info.className ? '.' + info.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    return (
      '<div class="source-element">' +
      '<div class="source-element-info">' +
      '<div class="source-selector">' + esc(info.tag + (idCls ? idCls : '')) + ' — ' + esc(info.selector) + '</div>' +
      (info.text ? '<div class="source-text">' + esc(info.text) + '</div>' : '') +
      (meta.length ? '<div class="source-meta">' + esc(meta.join(' · ')) + '</div>' : '') +
      '</div>' +
      '<button class="small-btn highlight-el-btn" data-selector="' + esc(info.selector) + '" title="在页面中高亮该区域">定位</button>' +
      '</div>'
    );
  }

  function renderSource(req) {
    var src = req.source || {};
    var isUser = src.trigger === 'user';
    var html =
      '<div class="source-badge ' + (isUser ? 'user' : 'auto') + '">' +
      (isUser ? '👆 用户触发 · ' + esc(ACTION_LABELS[src.interactionType] || src.interactionType || '交互') : '⚙️ 非用户触发 · 自动/定时/渲染链路') +
      '</div>';

    if (isUser && src.interaction) {
      html += '<div class="source-card"><h3>用户操作区域</h3>' + renderElementRow(src.interaction) + '</div>';
    } else if (!isUser) {
      html += '<div class="source-card"><h3>响应渲染影响区域（基于响应后 DOM 变化推测）</h3>';
      if (Array.isArray(src.affected) && src.affected.length) {
        html += src.affected.map(renderElementRow).join('');
      } else {
        html += '<div class="source-hint">暂未观测到明显 DOM 变化；若响应经前端缓存或异步渲染，可稍后重新选中该请求。</div>';
      }
      html += '</div>';
    }

    html += '<div class="info-block"><h3>调用栈（Initiator）</h3>' +
      (src.stack ? '<pre class="source-stack">' + esc(src.stack) + '</pre>' : '<div class="source-hint">(无调用栈)</div>') +
      '</div>';
    sourceContent.innerHTML = html;

    sourceContent.querySelectorAll('.highlight-el-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var selector = btn.dataset.selector;
        if (!selector || !targetTabId) return;
        chrome.runtime.sendMessage({ type: 'HIGHLIGHT_ELEMENT', tabId: targetTabId, selector: selector });
      });
    });
  }

  // ====== Mapping / Replace 规则 ======

  function normalizeRules(r) {
    return {
      mappings: Array.isArray(r && r.mappings) ? r.mappings : [],
      replaces: Array.isArray(r && r.replaces) ? r.replaces : [],
    };
  }

  function loadRules() {
    chrome.runtime.sendMessage({ type: 'GET_RULES' }, function (res) {
      if (chrome.runtime.lastError || !res || !res.rules) return;
      rules = normalizeRules(res.rules);
      renderRuleLists();
      if (currentReq) populateRuleForms(currentReq);
    });
  }

  function saveRules() {
    chrome.runtime.sendMessage({
      type: 'SAVE_RULES',
      tabId: targetTabId,
      rules: rules,
    }, function (res) {
      if (chrome.runtime.lastError || !res || !res.success) return;
      rules = normalizeRules(res.rules);
      renderRuleLists();
    });
  }

  function setRuleMsg(el, text, isError) {
    el.textContent = text || '';
    el.classList.toggle('error', !!isError);
  }

  function matchUrlIgnoringQuery(a, b) {
    var cleanA = String(a || '').split('?')[0].split('#')[0];
    var cleanB = String(b || '').split('?')[0].split('#')[0];
    if (cleanA === cleanB) return true;
    try {
      var base = (targetUrl.textContent && targetUrl.textContent !== '—')
        ? targetUrl.textContent : location.href;
      var ua = new URL(a, base);
      var ub = new URL(b, base);
      ua.search = '';
      ua.hash = '';
      ub.search = '';
      ub.hash = '';
      return ua.href === ub.href;
    } catch (_) {
      return false;
    }
  }

  function findRuleForUrl(list, url) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].url === url) return list[i];
    }
    for (var k = 0; k < list.length; k++) {
      if (list[k].match === 'ignore_query' && matchUrlIgnoringQuery(list[k].url, url)) return list[k];
    }
    for (var j = 0; j < list.length; j++) {
      if (list[j].match === 'contains' && url.indexOf(list[j].url) !== -1) return list[j];
    }
    return null;
  }

  function findContentType(req) {
    var headers = req.responseHeaders || {};
    var keys = Object.keys(headers);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === 'content-type') return headers[keys[i]];
    }
    return '';
  }

  function populateRuleForms(req) {
    mappingCurrentUrl.textContent = req.url || '—';
    replaceCurrentUrl.textContent = req.url || '—';
    setRuleMsg(mappingMsg, '');
    setRuleMsg(replaceMsg, '');

    var m = findRuleForUrl(rules.mappings, req.url);
    mappingRuleUrl.value = m ? m.url : (req.url || '');
    mappingMatchMode.value = m ? (m.match || 'exact') : 'exact';
    mappingStatus.value = m ? (m.status || 200) : (req.status || 200);
    mappingContentType.value = m ? (m.contentType || 'application/json') : (findContentType(req) || 'application/json');
    mappingBody.value = m ? (m.body || '') : (req.responseText || '');

    var r = findRuleForUrl(rules.replaces, req.url);
    replaceRuleUrl.value = r ? r.url : (req.url || '');
    replaceMatchMode.value = r ? (r.match || 'exact') : 'exact';
    renderReplacePairs(r ? r.pairs : null);
  }

  function renderReplacePairs(pairs) {
    replacePairs.innerHTML = '';
    var list = Array.isArray(pairs) && pairs.length ? pairs : [{ find: '', replace: '' }];
    list.forEach(function (p) { appendReplacePair(p.find || '', p.replace || ''); });
  }

  function appendReplacePair(find, replacement) {
    var row = document.createElement('div');
    row.className = 'replace-pair';

    var findInput = document.createElement('input');
    findInput.type = 'text';
    findInput.className = 'rule-input replace-find';
    findInput.placeholder = '查找文本';
    findInput.value = find || '';

    var arrow = document.createElement('span');
    arrow.className = 'replace-pair-arrow';
    arrow.textContent = '→';

    var replInput = document.createElement('input');
    replInput.type = 'text';
    replInput.className = 'rule-input replace-value';
    replInput.placeholder = '替换为';
    replInput.value = replacement || '';

    var removeBtn = document.createElement('button');
    removeBtn.className = 'remove-pair-btn';
    removeBtn.title = '删除此替换项';
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', function () {
      row.remove();
      if (!replacePairs.children.length) appendReplacePair('', '');
    });

    row.appendChild(findInput);
    row.appendChild(arrow);
    row.appendChild(replInput);
    row.appendChild(removeBtn);
    replacePairs.appendChild(row);
  }

  function initRuleEvents() {
    document.getElementById('fillMappingFromResponseBtn').addEventListener('click', function () {
      mappingBody.value = currentReq && currentReq.responseText ? currentReq.responseText : '';
    });
    document.getElementById('formatMappingJsonBtn').addEventListener('click', function () {
      try {
        mappingBody.value = JSON.stringify(JSON.parse(mappingBody.value), null, 2);
        setRuleMsg(mappingMsg, 'JSON 已格式化');
      } catch (e) {
        setRuleMsg(mappingMsg, 'JSON 格式错误: ' + e.message, true);
      }
    });

    document.getElementById('saveMappingBtn').addEventListener('click', function () {
      var url = mappingRuleUrl.value.trim();
      if (!url) { setRuleMsg(mappingMsg, '请填写匹配 URL', true); return; }
      var rule = {
        id: 'map-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        url: url,
        match: mappingMatchMode.value,
        enabled: true,
        status: parseInt(mappingStatus.value, 10) || 200,
        contentType: mappingContentType.value.trim() || 'application/json',
        body: mappingBody.value,
      };
      upsertRule(rules.mappings, rule, url);
      saveRules();
      setRuleMsg(mappingMsg, '已保存，下次请求该 URL 将直接返回映射数据');
    });
    document.getElementById('deleteMappingBtn').addEventListener('click', function () {
      var url = mappingRuleUrl.value.trim();
      if (!url) return;
      rules.mappings = rules.mappings.filter(function (r) { return r.url !== url; });
      saveRules();
      setRuleMsg(mappingMsg, '已删除对应 Mapping 规则');
    });

    document.getElementById('addReplacePairBtn').addEventListener('click', function () {
      appendReplacePair('', '');
    });
    document.getElementById('saveReplaceBtn').addEventListener('click', function () {
      var url = replaceRuleUrl.value.trim();
      if (!url) { setRuleMsg(replaceMsg, '请填写匹配 URL', true); return; }
      var pairs = [];
      replacePairs.querySelectorAll('.replace-pair').forEach(function (row) {
        var find = row.querySelector('.replace-find').value;
        if (!find) return;
        pairs.push({ find: find, replace: row.querySelector('.replace-value').value });
      });
      if (!pairs.length) { setRuleMsg(replaceMsg, '请至少填写一个查找文本', true); return; }
      var rule = {
        id: 'rep-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        url: url,
        match: replaceMatchMode.value,
        enabled: true,
        pairs: pairs,
      };
      upsertRule(rules.replaces, rule, url);
      saveRules();
      setRuleMsg(replaceMsg, '已保存，响应返回前将替换匹配内容');
    });
    document.getElementById('deleteReplaceBtn').addEventListener('click', function () {
      var url = replaceRuleUrl.value.trim();
      if (!url) return;
      rules.replaces = rules.replaces.filter(function (r) { return r.url !== url; });
      saveRules();
      setRuleMsg(replaceMsg, '已删除对应 Replace 规则');
    });
  }

  function upsertRule(list, rule, url) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].url === url) {
        rule.enabled = list[i].enabled !== false;
        list[i] = rule;
        return;
      }
    }
    list.push(rule);
  }

  function renderRuleLists() {
    renderRuleList(mappingList, rules.mappings, 'mapping');
    renderRuleList(replaceList, rules.replaces, 'replace');
  }

  function renderRuleList(container, list, type) {
    container.innerHTML = '';
    if (!list.length) {
      container.innerHTML = '<span style="color:#606060;">(暂无规则)</span>';
      return;
    }
    list.forEach(function (rule) {
      var item = document.createElement('div');
      item.className = 'rule-item';

      var enabled = document.createElement('input');
      enabled.type = 'checkbox';
      enabled.checked = rule.enabled !== false;
      enabled.title = '启用/停用';
      enabled.addEventListener('change', function () {
        rule.enabled = enabled.checked;
        saveRules();
      });

      var tag = document.createElement('span');
      tag.className = 'rule-item-tag';
      tag.textContent = rule.match === 'ignore_query' ? '忽略参数'
        : rule.match === 'contains' ? '包含' : '精确';

      var url = document.createElement('span');
      url.className = 'rule-item-url';
      url.textContent = rule.url;
      url.title = rule.url;

      var loadBtn = document.createElement('button');
      loadBtn.className = 'small-btn';
      loadBtn.textContent = '载入';
      loadBtn.addEventListener('click', function () {
        if (type === 'mapping') {
          mappingRuleUrl.value = rule.url;
          mappingMatchMode.value = rule.match || 'exact';
          mappingStatus.value = rule.status || 200;
          mappingContentType.value = rule.contentType || 'application/json';
          mappingBody.value = rule.body || '';
          switchTab('mapping');
        } else {
          replaceRuleUrl.value = rule.url;
          replaceMatchMode.value = rule.match || 'exact';
          renderReplacePairs(rule.pairs);
          switchTab('replace');
        }
      });

      var delBtn = document.createElement('button');
      delBtn.className = 'remove-pair-btn';
      delBtn.textContent = '✕';
      delBtn.title = '删除规则';
      delBtn.addEventListener('click', function () {
        var idx = list.indexOf(rule);
        if (idx >= 0) list.splice(idx, 1);
        saveRules();
      });

      item.appendChild(enabled);
      item.appendChild(tag);
      item.appendChild(url);
      item.appendChild(loadBtn);
      item.appendChild(delBtn);
      container.appendChild(item);
    });
  }

  // ====== 重发请求 ======

  function setResendState(loading) {
    var label = loading ? '⏳ 发送中...' : '🚀 重新发送请求';
    [resendBtn, resendPayloadBtn].forEach(function (btn) {
      btn.disabled = loading;
      btn.textContent = label;
    });
  }

  function resendCurrentRequest() {
    if (!currentReq) return;
    if (!targetTabId) {
      alert('无法获取目标标签页信息');
      return;
    }

    // 解析编辑后的 Headers
    var editedHeaders = {};
    try {
      if (reqHeaders.value && reqHeaders.value.trim()) {
        editedHeaders = JSON.parse(reqHeaders.value);
      }
    } catch (e) {
      alert('Request Headers JSON 格式错误: ' + e.message);
      return;
    }

    // 解析编辑后的 Payload（过滤掉无法重放的占位符）
    var rawBody = (payloadContent.value || '').trim();
    var editedBody = null;
    if (rawBody && !/^\[(Blob|body|object|ArrayBuffer|DataView|ReadableStream|FormData)\]/.test(rawBody)) {
      editedBody = rawBody;
    }

    setResendState(true);

    chrome.runtime.sendMessage({
      type: 'RESEND_REQUEST',
      tabId: targetTabId,
      url: currentReq.url,
      method: currentReq.method,
      headers: editedHeaders,
      body: editedBody,
    }, function (response) {
      setResendState(false);
      if (chrome.runtime.lastError) {
        console.error('重发失败:', chrome.runtime.lastError);
        alert('重发失败: ' + chrome.runtime.lastError.message);
        return;
      }
      if (response && response.error) {
        alert('重发失败: ' + response.error);
      }
    });
  }

  // ====== 另存为 ======

  function saveCurrentRequest() {
    if (!currentReq) return;

    var data = {
      url: currentReq.url,
      method: currentReq.method,
      status: currentReq.status,
      statusText: currentReq.statusText || '',
      type: currentReq.type,
      duration: currentReq.duration,
      timestamp: currentReq.timestamp,
      requestHeaders: currentReq.requestHeaders || {},
      responseHeaders: currentReq.responseHeaders || {},
      requestBody: currentReq.requestBody != null ? currentReq.requestBody : null,
      responseText: currentReq.responseText || null,
      parsedResponse: currentReq.parsedResponse || null,
    };

    var content = JSON.stringify(data, null, 2);
    var filename = urlToFilename(currentReq.url, currentReq.method);
    var blob = new Blob([content], { type: 'application/json' });

    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function urlToFilename(url, method) {
    try {
      var u = new URL(url);
      var name = u.protocol.replace(':', '') + '_' + u.hostname;
      if (u.pathname && u.pathname !== '/') {
        name += u.pathname.replace(/\//g, '_');
      }
      if (u.search) {
        var qs = u.search.substring(0, 80);
        name += '_qs' + qs.replace(/[^a-zA-Z0-9\u4e00-\u9fff\-_\.=&]/g, '_');
      }
      name += '__' + method;
      if (name.length > 200) name = name.substring(0, 200);
      name = name.replace(/[<>:"/\\|?*]/g, '_');
      return name + '.json';
    } catch (_) {
      var name = url.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 180);
      return name + '__' + method + '.json';
    }
  }

  // ====== 工具函数 ======

  // 接口关键字搜索文本：URL + Payload + 响应全文（按请求缓存，避免重复序列化）
  function getSearchText(r) {
    var cached = searchTextCache.get(r);
    if (cached !== undefined) return cached;
    var parts = [r.url || ''];
    if (r.requestBody != null) {
      parts.push(typeof r.requestBody === 'string' ? r.requestBody : fmtObj(r.requestBody));
    }
    if (r.responseText) parts.push(r.responseText);
    var text = parts.join('\n').toLowerCase();
    searchTextCache.set(r, text);
    return text;
  }

  function extractName(url) {
    try {
      var u = new URL(url);
      return u.pathname + u.search;
    } catch (_) {
      return url;
    }
  }

  function statusToClass(status) {
    if (!status) return 'status-pending';
    if (status >= 200 && status < 300) return 'status-ok';
    if (status >= 300 && status < 400) return 'status-redirect';
    return 'status-error';
  }

  function fmtStatus(s) {
    if (s == null) return 'Pending';
    return String(s);
  }

  function esc(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Response JSON 语法高亮（保留原始排版，仅对 token 着色）
  var JSON_TOKEN_RE = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b/g;

  function looksLikeJson(text) {
    var trimmed = text.trim();
    if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return false;
    try { JSON.parse(trimmed); return true; } catch (_) { return false; }
  }

  function highlightJson(text) {
    var html = '';
    var last = 0;
    var m;
    JSON_TOKEN_RE.lastIndex = 0;
    while ((m = JSON_TOKEN_RE.exec(text)) !== null) {
      html += esc(text.slice(last, m.index));
      if (m[1]) {
        if (m[2]) {
          html += '<span class="json-key">' + esc(m[1]) + '</span>' + esc(m[2]);
        } else if (m[1].indexOf('"__SNOWFLAKE__') === 0) {
          html += '<span class="json-number json-snowflake">' + esc(m[1].slice(14, -1)) + '</span>';
        } else {
          html += '<span class="json-string">' + esc(m[1]) + '</span>';
        }
      } else if (m[3]) {
        html += '<span class="json-number">' + esc(m[3]) + '</span>';
      } else if (m[4]) {
        html += '<span class="json-boolean">' + esc(m[4]) + '</span>';
      } else if (m[5]) {
        html += '<span class="json-null">' + esc(m[5]) + '</span>';
      }
      last = m.index + m[0].length;
    }
    html += esc(text.slice(last));
    return html;
  }

  // ====== 过滤关键字高亮（Response / Preview / Payload 树） ======
  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function buildKeywordRegex() {
    var keywords = [apiKeywordInput.value, filterInput.value]
      .map(function (v) { return (v || '').trim(); })
      .filter(function (v) { return v.length > 0; })
      .sort(function (a, b) { return b.length - a.length; });
    if (!keywords.length) return null;
    return new RegExp('(' + keywords.map(escapeRegExp).join('|') + ')', 'gi');
  }

  function clearKeywordHighlights() {
    document.querySelectorAll('mark.keyword-hit').forEach(function (mark) {
      var parent = mark.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    });
  }

  function highlightKeywordInElement(el, regex) {
    if (!el || !regex) return;
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var text = node.nodeValue;
      regex.lastIndex = 0;
      var m, pos = 0, frag = null;
      while ((m = regex.exec(text)) !== null) {
        if (!frag) frag = document.createDocumentFragment();
        if (m.index > pos) frag.appendChild(document.createTextNode(text.slice(pos, m.index)));
        var mark = document.createElement('mark');
        mark.className = 'keyword-hit';
        mark.textContent = m[0];
        frag.appendChild(mark);
        pos = m.index + m[0].length;
        if (m[0].length === 0) regex.lastIndex++;
      }
      if (!frag) return;
      if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  function updateDetailKeywordHighlights() {
    clearKeywordHighlights();
    var regex = buildKeywordRegex();
    if (!regex) return;
    highlightKeywordInElement(responseContent, regex);
    highlightKeywordInElement(previewContent, regex);
    highlightKeywordInElement(payloadTreeView, regex);
  }

  function fmtObj(obj) {
    try { return JSON.stringify(obj, null, 2); } catch (_) { return String(obj); }
  }

  // ====== Payload 格式化切换 ======
  function renderPayload() {
    if (payloadFormatted) {
      // 格式化模式：显示彩色 JSON 树形视图
      try {
        var parsed = JSON.parse(currentPayloadRaw || payloadContent.value || '');
        payloadTreeView.innerHTML = renderJsonTree(parsed);
        payloadTreeView.style.display = 'block';
        payloadContent.style.display = 'none';
        // 关闭编辑模式
        exitEditMode(payloadContent, editPayloadBtn, savePayloadBtn);
        editPayloadBtn.style.display = 'none';
      } catch (_) {
        // JSON 解析失败（如空 payload 或非 JSON），回退到原始视图，保持勾选状态
        showRawPayload();
      }
    } else {
      showRawPayload();
    }
    updateDetailKeywordHighlights();
  }

  function showRawPayload() {
    payloadTreeView.style.display = 'none';
    payloadContent.style.display = '';
    editPayloadBtn.style.display = '';
  }

  // ====== JSON Tree ======

  function renderJsonTree(data, depth) {
    return renderJsonTreeNode(data, depth || 0);
  }

  function renderJsonTreeNode(data, depth) {
    var pad = depth * 16;

    if (data === null) return '<div style="padding-left:' + pad + 'px"><span class="json-null">null</span></div>';
    if (typeof data !== 'object') {
      var cls =
        typeof data === 'string' ? 'json-string'
        : typeof data === 'number' ? 'json-number'
        : typeof data === 'boolean' ? 'json-boolean' : '';
      // 还原 safeJsonParse 标记的大整数
      var displayVal = String(data);
      var isSnowflake = false;
      if (typeof data === 'string' && data.indexOf('__SNOWFLAKE__') === 0) {
        displayVal = data.slice(14); // 去掉 "__SNOWFLAKE__" 前缀
        isSnowflake = true;
        cls = 'json-number json-snowflake';
      }
      return '<div style="padding-left:' + pad + 'px"><span class="' + cls + '">' + esc(displayVal) + '</span></div>';
    }

    var isArr = Array.isArray(data);
    var entries = Object.entries(data);

    if (entries.length === 0) {
      return '<div style="padding-left:' + pad + 'px"><span class="json-bracket">' + (isArr ? '[]' : '{}') + '</span></div>';
    }

    var html = '<div style="padding-left:' + pad + 'px">';
    html += '<span class="json-toggle">▼</span>';
    html += '<span class="json-bracket">' + (isArr ? '[' : '{') + '</span>';
    html += '<div class="json-children">';

    entries.forEach(function (entry) {
      var k = entry[0], v = entry[1];
      if (!isArr) {
        html += '<div style="margin-left:16px"><span class="json-key">"' + esc(k) + '"</span>: ';
      } else {
        html += '<div style="margin-left:16px">';
      }
      if (typeof v === 'object' && v !== null) {
        html += renderJsonTreeNode(v, depth + 1);
      } else {
        var displayVal;
        var cls;
        if (typeof v === 'string') {
          cls = 'json-string';
          // 还原 safeJsonParse 标记的大整数
          if (v.indexOf('__SNOWFLAKE__') === 0) {
            displayVal = v.slice(14);
            cls = 'json-number json-snowflake';
          } else {
            displayVal = '"' + esc(v) + '"';
          }
        } else if (typeof v === 'number') {
          cls = 'json-number';
          displayVal = esc(String(v));
        } else if (typeof v === 'boolean') {
          cls = 'json-boolean';
          displayVal = esc(String(v));
        } else {
          cls = 'json-null';
          displayVal = esc(String(v));
        }
        html += '<span class="' + cls + '">' + displayVal + '</span>';
      }
      html += '</div>';
    });

    html += '</div>';
    html += '<span class="json-bracket">' + (isArr ? ']' : '}') + '</span></div>';
    return html;
  }

  // 事件委托：JSON 折叠
  // JSON 树结构: <span.json-toggle>▼</span> <span.json-bracket>{</span> <div.json-children>...</div> <span.json-bracket>}</span>
  document.addEventListener('click', function (e) {
    var toggle = e.target.closest('.json-toggle');
    if (!toggle) return;
    // 跳过两个兄弟节点：json-bracket 和 json-children
    var children = toggle.nextElementSibling;
    if (children) children = children.nextElementSibling;
    if (!children || !children.classList.contains('json-children')) return;
    if (children.style.display === 'none') {
      children.style.display = 'block';
      toggle.textContent = '▼';
    } else {
      children.style.display = 'none';
      toggle.textContent = '▶';
    }
  });

  // ====== 拖拽分隔条调整左右宽度 ======
  (function initResize() {
    var startX, startWidth, dragging = false;

    resizeHandle.addEventListener('mousedown', function (e) {
      dragging = true;
      startX = e.clientX;
      startWidth = listPanel.offsetWidth;
      resizeHandle.classList.add('active');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      e.preventDefault();
    });

    document.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      var dx = e.clientX - startX;
      var newWidth = startWidth + dx;
      // 限制最小 200px，最大 60% 视口宽度
      var maxWidth = window.innerWidth * 0.6;
      newWidth = Math.max(200, Math.min(newWidth, maxWidth));
      listPanel.style.width = newWidth + 'px';
    });

    document.addEventListener('mouseup', function () {
      if (!dragging) return;
      dragging = false;
      resizeHandle.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    });
  })();

})();
