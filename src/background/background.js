// Background Service Worker
// 职责：累积各 tab 的请求数据，处理消息和图标点击

// 按 tabId 存储捕获到的请求
const requestsByTab = new Map();

// 缓存设置，避免频繁读取 storage
let cachedSettings = {
  saveToFile: false,
  directoryName: '',
};
let directoryHandle = null;

// Mapping / Replace 规则缓存
let cachedRules = { mappings: [], replaces: [] };

// 初始化：加载设置和目录句柄
initSettings().catch(err => console.error('initSettings 失败:', err));
initRules().catch(err => console.error('initRules 失败:', err));
async function initSettings() {
  try {
    const { settings } = await chrome.storage.local.get('settings');
    if (settings) {
      cachedSettings.saveToFile = settings.saveToFile || false;
      cachedSettings.directoryName = settings.directoryName || '';
    }
    // 尝试从 IndexedDB 加载持久化的目录句柄
    if (cachedSettings.saveToFile) {
      directoryHandle = await loadDirectoryHandle();
    }
  } catch (err) {
    console.error('Chrome Inspect: 初始化设置失败', err);
  }
}

// ====== Mapping / Replace 规则 ======
function normalizeRules(rules) {
  return {
    mappings: Array.isArray(rules && rules.mappings) ? rules.mappings : [],
    replaces: Array.isArray(rules && rules.replaces) ? rules.replaces : [],
  };
}

async function initRules() {
  try {
    const { responseRules } = await chrome.storage.local.get('responseRules');
    if (responseRules) cachedRules = normalizeRules(responseRules);
    await pushRulesToAllTabs();
  } catch (err) {
    console.error('Chrome Inspect: 加载规则失败', err);
  }
}

async function pushRulesToTab(tabId) {
  if (tabId == null) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      func: (rules) => { window.__chromeInspectRules__ = rules; },
      args: [cachedRules],
    });
  } catch (_) {
    // 标签页可能不可注入（如 chrome:// 页面），忽略
  }
}

async function pushRulesToAllTabs() {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  await Promise.all(tabs.map(tab => pushRulesToTab(tab.id)));
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) {
    const s = changes.settings.newValue;
    cachedSettings.saveToFile = s.saveToFile || false;
    cachedSettings.directoryName = s.directoryName || '';
    if (cachedSettings.saveToFile) {
      loadDirectoryHandle().then(h => { directoryHandle = h; });
    } else {
      directoryHandle = null;
    }
  }
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') {
    console.log('Chrome Inspect 扩展已安装');
    chrome.storage.local.set({
      settings: {
        autoInspect: false,
        highlightColor: '#1a73e8',
        showElementInfo: true,
        saveToFile: false,
        directoryName: '',
      },
    });
  }
});

// 点击扩展图标 → 打开 Network 面板（新标签页）
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id != null) {
    markMcpActiveTab(tab.id).catch(err => {
      console.warn('Chrome Inspect: 标记 MCP 活动页面失败', err);
    });
  }

  const panelUrl = chrome.runtime.getURL('src/panel/panel.html') + '?tabId=' + tab.id;
  // 查找是否已有 panel 页面打开
  const existing = await chrome.tabs.query({ url: chrome.runtime.getURL('src/panel/panel.html*') });
  if (existing.length > 0) {
    // 更新已有面板的 URL（切换到当前 tab）
    chrome.tabs.update(existing[0].id, { active: true, url: panelUrl });
  } else {
    chrome.tabs.create({ url: panelUrl });
  }
});

async function markMcpActiveTab(tabId) {
  const marker = {
    source: 'chrome-inspect-extension',
    sessionId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    timestamp: Date.now(),
  };

  await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: (value) => {
      window.__CHROME_INSPECT_MCP_ACTIVE__ = value;
    },
    args: [marker],
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'NEW_REQUEST': {
      if (sender.tab) {
        const tabId = sender.tab.id;
        if (!requestsByTab.has(tabId)) requestsByTab.set(tabId, []);
        requestsByTab.get(tabId).push(message.request);

        // 如果启用了文件保存，写入文件
        if (cachedSettings.saveToFile) {
          saveRequestToFile(message.request);
        }
      }
      sendResponse({});
      return false;
    }

    case 'GET_CAPTURED_REQUESTS': {
      const requests = requestsByTab.get(message.tabId) || [];
      sendResponse({ requests });
      return false;
    }

    case 'CLEAR_REQUESTS': {
      if (message.tabId != null) requestsByTab.delete(message.tabId);
      sendResponse({ success: true });
      return false;
    }

    case 'RESEND_REQUEST': {
      resendRequest(message, sender, sendResponse);
      return true; // 异步响应
    }

    case 'GET_RULES': {
      sendResponse({ rules: cachedRules });
      return false;
    }

    case 'SAVE_RULES': {
      cachedRules = normalizeRules(message.rules);
      chrome.storage.local.set({ responseRules: cachedRules }).catch(err => {
        console.error('Chrome Inspect: 保存规则失败', err);
      });
      if (message.tabId != null) pushRulesToTab(message.tabId);
      pushRulesToAllTabs();
      sendResponse({ success: true, rules: cachedRules });
      return false;
    }

    case 'HIGHLIGHT_ELEMENT': {
      if (message.tabId != null && message.selector) {
        chrome.scripting.executeScript({
          target: { tabId: message.tabId },
          world: 'MAIN',
          func: (selector) => {
            try {
              document.querySelectorAll('.ci-source-highlight').forEach((n) => n.remove());
              const el = document.querySelector(selector);
              if (!el) return;
              const r = el.getBoundingClientRect();
              const box = document.createElement('div');
              box.className = 'ci-source-highlight';
              box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #ff3b30;background:rgba(255,59,48,.12);border-radius:3px;box-shadow:0 0 0 1px #fff;';
              box.style.left = r.left + 'px';
              box.style.top = r.top + 'px';
              box.style.width = r.width + 'px';
              box.style.height = r.height + 'px';
              (document.body || document.documentElement).appendChild(box);
              setTimeout(() => box.remove(), 3000);
            } catch (_) {}
          },
          args: [message.selector],
        }).catch(() => {});
      }
      sendResponse({ success: true });
      return false;
    }

    case 'GET_PAGE_INFO':
      if (sender.tab) {
        sendResponse({ tabId: sender.tab.id, url: sender.tab.url, title: sender.tab.title });
      } else {
        sendResponse({ error: 'No tab info available' });
      }
      return false;

    default:
      sendResponse({ error: 'Unknown message type' });
      return false;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  requestsByTab.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    requestsByTab.delete(tabId);
  }
  // 页面导航完成后重新注入规则，保证后续请求命中
  if (changeInfo.status === 'loading' || changeInfo.status === 'complete') {
    pushRulesToTab(tabId);
  }
});

// ====== 文件写入相关 ======

/**
 * 将请求数据写入文件
 * 优先使用 File System Access API（用户选择的目录），
 * 降级使用 chrome.downloads API
 */
async function saveRequestToFile(request) {
  try {
    const filename = urlToFilename(request.url, request.method);
    const content = formatRequestData(request);
    const blob = new Blob([content], { type: 'application/json' });

    if (directoryHandle) {
      // 使用 File System Access API 写入用户选择的目录
      try {
        const fileHandle = await directoryHandle.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        return;
      } catch (err) {
        console.warn('File System Access API 写入失败，降级使用 downloads API:', err);
      }
    }

    // 降级：使用 chrome.downloads API
    try {
      const dataUrl = URL.createObjectURL(blob);
      await chrome.downloads.download({
        url: dataUrl,
        filename: 'chromeInspect/' + filename,
        saveAs: false,
        conflictAction: 'overwrite',
      });
      // 延迟释放 blob URL
      setTimeout(() => URL.revokeObjectURL(dataUrl), 5000);
    } catch (dlErr) {
      console.warn('downloads API 写入失败:', dlErr);
    }
  } catch (err) {
    // 静默失败，不中断请求收集
    console.error('saveRequestToFile 异常:', err);
  }
}

/**
 * 将 URL 和 method 转换为安全的文件名
 * 格式: {scheme}_{host}{path}_{method}.json
 * 特殊字符替换为下划线，长度限制为 200 字符
 */
function urlToFilename(url, method) {
  try {
    const u = new URL(url);
    let name = u.protocol.replace(':', '') + '_' + u.hostname;
    // 路径部分：将 / 替换为 _
    if (u.pathname && u.pathname !== '/') {
      name += u.pathname.replace(/\//g, '_');
    }
    // query string 截取前 80 个字符
    if (u.search) {
      const qs = u.search.substring(0, 80);
      name += '_qs' + qs.replace(/[^a-zA-Z0-9\u4e00-\u9fff\-_\.=&]/g, '_');
    }
    name += '__' + method;
    // 限制文件名长度
    if (name.length > 200) {
      name = name.substring(0, 200);
    }
    // 替换不安全的文件名字符
    name = name.replace(/[<>:"/\\|?*]/g, '_');
    return name + '.json';
  } catch (_) {
    // URL 解析失败，使用原始 URL 的简化版本
    let name = url.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 180);
    return name + '__' + method + '.json';
  }
}

/**
 * 格式化请求数据为 JSON 字符串
 */
function formatRequestData(request) {
  return JSON.stringify({
    url: request.url,
    method: request.method,
    status: request.status,
    statusText: request.statusText,
    type: request.type,
    duration: request.duration,
    timestamp: request.timestamp,
    requestHeaders: request.requestHeaders,
    responseHeaders: request.responseHeaders,
    requestBody: request.requestBody,
    responseText: request.responseText
      ? request.responseText.substring(0, 100000) // 限制响应体大小
      : null,
    parsedResponse: request.parsedResponse,
  }, null, 2);
}

/**
 * 从 IndexedDB 加载持久化的目录句柄
 */
async function loadDirectoryHandle() {
  return new Promise((resolve) => {
    const request = indexedDB.open('ChromeInspectFS', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('handles');
    };
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('handles', 'readonly');
        const store = tx.objectStore('handles');
        const getReq = store.get('saveDir');
        getReq.onsuccess = () => {
          db.close();
          resolve(getReq.result || null);
        };
        getReq.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch (err) {
        db.close();
        resolve(null);
      }
    };
    request.onerror = () => resolve(null);
  });
}

// ====== 重新发送请求 ======

/**
 * 通过 chrome.scripting.executeScript 在目标 tab 的 MAIN world 中执行 fetch。
 * 必须在 MAIN world 执行，才能被 interceptor.js 的 fetch hook 捕获并记录。
 * content.js（ISOLATED world）的 fetch 调用不会被 hook 拦截。
 */
async function resendRequest(message, sender, sendResponse) {
  try {
    const { tabId, url, method, headers, body } = message;

    if (!tabId || !url) {
      sendResponse({ error: '参数缺失' });
      return;
    }

    // 确认 tab 存在
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) {
      sendResponse({ error: '目标标签页不存在' });
      return;
    }

    // 在 MAIN world 执行 fetch：interceptor.js 的 hook 会自动捕获该请求
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: function (url, method, headers, body) {
        var init = { method: method };
        if (headers && Object.keys(headers).length > 0) {
          init.headers = headers;
        }
        if (body && method !== 'GET' && method !== 'HEAD') {
          init.body = body;
        }
        fetch(url, init).catch(function () {});
      },
      args: [url, method, headers || {}, body || null],
    });

    sendResponse({ success: true });
  } catch (err) {
    sendResponse({ error: err.message });
  }
}
