// Content Script - UI 层 (document_idle 注入)
// 职责：监听 interceptor 的 CustomEvent，转发给 background
// 注意：ISOLATED world 无法访问 MAIN world 在 window 上设置的 JS 属性，
//       因此历史数据统一由 background.js 按 tabId 管理，这里只做实时转发。
(function () {
  'use strict';

  // 监听 Source 溯源更新（非用户触发请求的响应渲染影响区域）
  window.addEventListener('__chrome_inspect_source__', function (e) {
    try {
      chrome.runtime.sendMessage({ type: 'SOURCE_UPDATE', source: JSON.parse(e.detail) });
    } catch (_) {}
  });

  // 监听 interceptor 发出的实时请求事件
  // detail 是 JSON 字符串（MAIN world 已序列化），parse 后得到 ISOLATED world 的纯对象
  window.addEventListener('__chrome_inspect_request__', function (e) {
    try {
      var req = JSON.parse(e.detail) || {};
      chrome.runtime.sendMessage({
        type: 'NEW_REQUEST',
        request: sanitize(req),
      }).catch(function () {});
    } catch (_) {}
  });

  // 启动时从 background 获取 Mapping / Replace 规则并转发给 MAIN world 拦截器
  chrome.runtime.sendMessage({ type: 'GET_RULES' })
    .then(function (res) {
      if (!res || !res.rules) return;
      window.dispatchEvent(new CustomEvent('__chrome_inspect_rules__', {
        detail: JSON.stringify(res.rules),
      }));
    })
    .catch(function () {});

  console.log('[Chrome Inspect] Content script UI layer loaded');

  // 监听 background 发来的重发请求指令
  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (msg.type === 'EXEC_RESEND') {
      executeResend(msg, sendResponse);
      return true; // 异步响应
    }
    return false;
  });

  /**
   * 在页面中执行 fetch 重发请求
   * 使用 MAIN world 的 fetch（已被 interceptor 包装），重发请求自动被捕获
   */
  function executeResend(msg, sendResponse) {
    // 监听结果（先注册监听，再注入脚本，避免竞态）
    var handler = function (e) {
      try {
        var result = JSON.parse(e.detail);
        document.removeEventListener('__ci_resend_result__', handler);
        sendResponse(result);
      } catch (_) {
        sendResponse({ error: '解析重发结果失败' });
      }
    };
    document.addEventListener('__ci_resend_result__', handler);

    // 通过向页面注入脚本在 MAIN world 执行
    var script = document.createElement('script');
    script.textContent = '(' + function (params) {
      'use strict';
      try {
        var url = params.url, method = params.method, headers = params.headers, body = params.body;

        var init = { method: method, headers: headers };

        if (body != null && body !== '' && method !== 'GET' && method !== 'HEAD') {
          init.body = body;
          if (init.headers && typeof init.headers === 'object') {
            init.headers['Content-Length'] = String(new Blob([body]).size);
          }
        } else {
          if (init.headers && typeof init.headers === 'object') {
            delete init.headers['Content-Length'];
          }
        }

        fetch(url, init).then(function (resp) {
          resp.text().then(function (txt) {
            document.dispatchEvent(new CustomEvent('__ci_resend_result__', {
              detail: JSON.stringify({ success: true, status: resp.status, body: txt.substring(0, 5000) })
            }));
          }).catch(function () {
            document.dispatchEvent(new CustomEvent('__ci_resend_result__', {
              detail: JSON.stringify({ success: true, status: resp.status || 0, body: '' })
            }));
          });
        }).catch(function (err) {
          document.dispatchEvent(new CustomEvent('__ci_resend_result__', {
            detail: JSON.stringify({ error: err.message || 'Network Error' })
          }));
        });

        // 兜底超时：5 秒内没收到响应也触发一次
        setTimeout(function () {
          document.dispatchEvent(new CustomEvent('__ci_resend_result__', {
            detail: JSON.stringify({ error: '页面内执行超时' })
          }));
        }, 15000);

      } catch (e) {
        document.dispatchEvent(new CustomEvent('__ci_resend_result__', {
          detail: JSON.stringify({ error: e.message || e.toString() || '执行异常' })
        }));
      }
    } + ')(' + JSON.stringify({
      url: msg.url,
      method: msg.method,
      headers: msg.headers,
      body: msg.body,
    }) + ');';

    (document.head || document.documentElement).appendChild(script);
    script.remove();

    // content script 层面的超时保护（30秒）
    var timeoutId = setTimeout(function () {
      document.removeEventListener('__ci_resend_result__', handler);
      sendResponse({ error: '重发请求超时' });
    }, 30000);
  }

  function sanitize(req) {
    return {
      id: req.id,
      type: req.type,
      method: req.method,
      url: req.url,
      status: req.status,
      statusText: req.statusText,
      duration: req.duration,
      requestHeaders: req.headers || {},
      requestBody: req.requestBody != null ? req.requestBody : null,
      responseHeaders: req.responseHeaders || {},
      responseText: req.responseText || '',
      parsedResponse: req.parsedResponse || null,
      mapped: !!req.mapped,
      replaced: !!req.replaced,
      source: req.source || null,
      timestamp: new Date().toISOString(),
    };
  }
})();
