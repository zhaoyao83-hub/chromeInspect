// Panel - Network Inspector (独立标签页)
(function () {
  'use strict';

  // ===== DOM 引用 =====
  const requestList = document.getElementById('requestList');
  const emptyState = document.getElementById('emptyState');
  const requestCount = document.getElementById('requestCount');
  const clearBtn = document.getElementById('clearBtn');
  const filterInput = document.getElementById('filterInput');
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
  const timingBar = document.getElementById('timingBar');
  const timingInfo = document.getElementById('timingInfo');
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

  // ===== 状态 =====
  let allRequests = [];
  let selectedId = null;
  let targetTabId = null;
  let currentReq = null;

  // 编辑状态跟踪
  let reqHeadersEdited = false;
  let payloadEdited = false;
  let payloadFormatted = false;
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

    // 加载已有请求
    loadRequests();

    // Tab 切换
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        tabs.forEach(function (t) { t.classList.remove('active'); });
        tab.classList.add('active');
        var tabName = tab.dataset.tab;
        document.querySelectorAll('.tab-pane').forEach(function (p) { p.classList.remove('active'); });
        document.getElementById('pane-' + tabName).classList.add('active');
      });
    });

    // 清空按钮
    clearBtn.addEventListener('click', function () {
      allRequests = [];
      selectedId = null;
      currentReq = null;
      renderList();
      if (targetTabId) {
        chrome.runtime.sendMessage({ type: 'CLEAR_REQUESTS', tabId: targetTabId });
      }
      hideDetail();
    });

    // 过滤
    filterInput.addEventListener('input', function () {
      renderList(filterInput.value);
    });

    // View source
    viewSourceBtn.addEventListener('click', function () {
      tabs.forEach(function (t) { t.classList.remove('active'); });
      document.querySelector('[data-tab="response"]').classList.add('active');
      document.querySelectorAll('.tab-pane').forEach(function (p) { p.classList.remove('active'); });
      document.getElementById('pane-response').classList.add('active');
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
        renderList(filterInput.value);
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

  // ====== 渲染列表 ======
  function renderList(filter) {
    var f = (filter || '').toLowerCase();
    var filtered = f
      ? allRequests.filter(function (r) {
          return r.url.toLowerCase().includes(f) ||
            r.method.toLowerCase().includes(f);
        })
      : allRequests;

    requestCount.textContent = filtered.length;

    if (filtered.length === 0) {
      requestList.innerHTML = '';
      emptyState.style.display = 'flex';
      return;
    }
    emptyState.style.display = 'none';

    requestList.innerHTML = filtered.map(function (r) {
      var name = extractName(r.url);
      var statusClass = statusToClass(r.status);
      var methodClass = 'method-' + r.method;
      var sel = selectedId === r.id ? ' selected' : '';
      return (
        '<tr data-id="' + r.id + '" class="' + sel + '">' +
        '<td><span class="method-tag ' + methodClass + '">' + r.method + '</span></td>' +
        '<td title="' + esc(r.url) + '">' + esc(name) + '</td>' +
        '<td class="' + statusClass + '">' + fmtStatus(r.status) + '</td>' +
        '<td>' + (r.duration != null ? r.duration + 'ms' : '-') + '</td>' +
        '</tr>'
      );
    }).join('');

    requestList.querySelectorAll('tr').forEach(function (tr) {
      tr.addEventListener('click', function () {
        selectRequest(parseInt(tr.dataset.id));
      });
    });
  }

  function selectRequest(id) {
    selectedId = id;
    currentReq = allRequests.find(function (r) { return r.id === id; });
    if (!currentReq) return;
    // 重置编辑状态
    reqHeadersEdited = false;
    payloadEdited = false;
    payloadFormatted = false;
    formatPayloadCheck.checked = false;
    currentPayloadRaw = '';
    resetEditUI();
    renderList(filterInput.value);
    showDetail(currentReq);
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

    // Response
    responseContent.textContent = req.responseText || '(无响应内容)';

    // Timing
    timingBar.style.width = Math.min(req.duration / 10, 100) + '%';
    timingInfo.innerHTML =
      '<dt>总耗时</dt><dd>' + (req.duration != null ? req.duration + ' ms' : '-') + '</dd>';
  }

  function hideDetail() {
    noSelection.classList.remove('hidden');
    detailContent.classList.remove('active');
    currentReq = null;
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

  function extractName(url) {
    try {
      var u = new URL(url);
      return u.pathname + u.search.substring(0, 60);
    } catch (_) {
      return url.length > 60 ? url.substring(0, 60) + '...' : url;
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
    var div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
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
        // JSON 解析失败，回退到原始视图
        payloadFormatted = false;
        formatPayloadCheck.checked = false;
        showRawPayload();
      }
    } else {
      showRawPayload();
    }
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
