#!/usr/bin/env node

/**
 * Chrome Inspect MCP Server
 *
 * 通过 CDP (Chrome DevTools Protocol) 连接 Chrome 浏览器，只监听扩展当前
 * 标记的活动页面。用户在目标页面点击扩展图标后，background.js 会在页面
 * MAIN world 写入 window.__CHROME_INSPECT_MCP_ACTIVE__，MCP 通过该标记
 * 同步当前 target。
 *
 * 前置条件：Chrome 需以 --remote-debugging-port=9222 启动
 *   macOS: /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --remote-debugging-port=9222
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import CDP from 'chrome-remote-interface';

const CDP_HOST = '127.0.0.1';
const CDP_PORT = 9222;
const ACTIVE_MARKER = '__CHROME_INSPECT_MCP_ACTIVE__';
const MAX_REQUESTS = 1000;
const MAX_BODY_LENGTH = 200000;

let activeTarget = null;
let activeClient = null;
let requests = [];
let nextRequestId = 0;

// CDP requestId -> request record.
const requestsByCdpId = new Map();
const responseMetaByCdpId = new Map();

// ====== CDP helpers ======

async function listPageTargets() {
  const targets = await CDP.List({ host: CDP_HOST, port: CDP_PORT });
  return targets.filter(target => target.type === 'page');
}

async function readActiveMarker(target) {
  let client = null;
  try {
    client = await CDP({ target: target.id, host: CDP_HOST, port: CDP_PORT });
    const result = await client.Runtime.evaluate({
      expression: `(() => {
        try {
          const marker = window.${ACTIVE_MARKER};
          return marker ? JSON.stringify(marker) : '';
        } catch (_) {
          return '';
        }
      })()`,
      returnByValue: true,
    });

    const raw = result && result.result ? result.result.value : '';
    if (!raw) return null;

    const marker = JSON.parse(raw);
    if (!marker || marker.source !== 'chrome-inspect-extension') return null;
    return marker;
  } catch (_) {
    return null;
  } finally {
    if (client) {
      try { await client.close(); } catch (_) {}
    }
  }
}

async function findMarkedTarget() {
  const targets = await listPageTargets();
  const marked = [];

  for (const target of targets) {
    const marker = await readActiveMarker(target);
    if (marker) {
      marked.push({ target, marker });
    }
  }

  marked.sort((a, b) => (b.marker.timestamp || 0) - (a.marker.timestamp || 0));
  return marked[0] || null;
}

async function findPanelSelectedTarget() {
  const targets = await listPageTargets();
  const panels = targets.filter(target => {
    try {
      const url = new URL(target.url);
      return url.protocol === 'chrome-extension:' &&
        url.pathname.endsWith('/src/panel/panel.html') &&
        url.searchParams.has('tabId');
    } catch (_) {
      return false;
    }
  });

  for (const panel of panels) {
    const selectedTab = await readPanelSelectedTab(panel);
    if (!selectedTab || !selectedTab.url) continue;

    const target = targets.find(candidate =>
      candidate.type === 'page' &&
      candidate.id !== panel.id &&
      candidate.url === selectedTab.url
    );
    if (target) return { target, marker: { source: 'chrome-inspect-panel', timestamp: Date.now() } };
  }

  return null;
}

async function readPanelSelectedTab(target) {
  let client = null;
  try {
    client = await CDP({ target: target.id, host: CDP_HOST, port: CDP_PORT });
    const result = await client.Runtime.evaluate({
      expression: `new Promise((resolve) => {
        try {
          const tabId = Number(new URL(location.href).searchParams.get('tabId'));
          if (!tabId || !chrome || !chrome.tabs) {
            resolve('');
            return;
          }
          chrome.tabs.get(tabId, (tab) => {
            if (chrome.runtime.lastError || !tab) {
              resolve('');
              return;
            }
            resolve(JSON.stringify({
              id: tab.id,
              title: tab.title || '',
              url: tab.url || ''
            }));
          });
        } catch (_) {
          resolve('');
        }
      })`,
      awaitPromise: true,
      returnByValue: true,
    });

    const raw = result && result.result ? result.result.value : '';
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  } finally {
    if (client) {
      try { await client.close(); } catch (_) {}
    }
  }
}

async function closeActiveClient() {
  if (!activeClient) return;

  try {
    await activeClient.close();
  } catch (_) {}

  activeClient = null;
}

async function attachActiveTarget(target) {
  const sameTarget = activeTarget && activeTarget.id === target.id && activeClient;
  if (sameTarget) {
    activeTarget = normalizeTarget(target);
    return { changed: false };
  }

  await closeActiveClient();

  activeTarget = normalizeTarget(target);
  requests = [];
  nextRequestId = 0;
  requestsByCdpId.clear();
  responseMetaByCdpId.clear();

  activeClient = await CDP({ target: target.id, host: CDP_HOST, port: CDP_PORT });
  const { Network, Page } = activeClient;

  await Network.enable();
  await Page.enable().catch(() => {});

  Network.requestWillBeSent((params) => {
    const req = {
      id: ++nextRequestId,
      requestId: params.requestId,
      url: params.request.url,
      method: params.request.method,
      headers: params.request.headers || {},
      postData: params.request.postData || null,
      timestamp: params.timestamp,
      wallTime: params.wallTime,
      type: params.type || '',
      status: null,
      statusText: null,
      responseHeaders: {},
      responseBody: null,
      duration: null,
      _startTime: params.timestamp,
    };

    requests.push(req);
    requestsByCdpId.set(params.requestId, req);
    if (requests.length > MAX_REQUESTS) {
      const removed = requests.shift();
      if (removed) {
        requestsByCdpId.delete(removed.requestId);
        responseMetaByCdpId.delete(removed.requestId);
      }
    }
  });

  Network.responseReceived((params) => {
    const req = requestsByCdpId.get(params.requestId);
    if (!req) return;

    req.status = params.response.status;
    req.statusText = params.response.statusText || '';
    req.responseHeaders = params.response.headers || {};
    responseMetaByCdpId.set(params.requestId, params.response);
  });

  Network.loadingFinished(async (params) => {
    const req = requestsByCdpId.get(params.requestId);
    if (!req) return;

    req.duration = params.timestamp - req._startTime;
    await fillResponseBody(req, params.requestId);
  });

  Network.loadingFailed((params) => {
    const req = requestsByCdpId.get(params.requestId);
    if (!req) return;

    req.statusText = params.errorText || req.statusText || 'Network Error';
    req.duration = params.timestamp - req._startTime;
  });

  Page.frameNavigated((params) => {
    if (params.frame && params.frame.parentId) return;

    requests = [];
    nextRequestId = 0;
    requestsByCdpId.clear();
    responseMetaByCdpId.clear();
  });

  activeClient.on('disconnect', () => {
    activeClient = null;
    activeTarget = null;
    requests = [];
    nextRequestId = 0;
    requestsByCdpId.clear();
    responseMetaByCdpId.clear();
    console.error('[MCP] 当前监听页面已断开');
  });

  console.error(`[MCP] 已监听活动页面: ${target.url}`);
  return { changed: true };
}

async function fillResponseBody(req, requestId) {
  if (!activeClient) return;
  if (!isTextResponse(responseMetaByCdpId.get(requestId))) return;

  try {
    const body = await activeClient.Network.getResponseBody({ requestId });
    req.responseBody = body.body || null;
    if (body.base64Encoded && req.responseBody) {
      req.responseBody = Buffer.from(req.responseBody, 'base64').toString('utf-8');
    }
    if (req.responseBody && req.responseBody.length > MAX_BODY_LENGTH) {
      req.responseBody = req.responseBody.substring(0, MAX_BODY_LENGTH) + '\n... [truncated]';
    }
  } catch (_) {}
}

function isTextResponse(response) {
  if (!response || !response.headers) return false;

  const contentType = getHeader(response.headers, 'content-type').toLowerCase();
  if (!contentType) return false;

  return contentType.includes('json') ||
    contentType.includes('text') ||
    contentType.includes('javascript') ||
    contentType.includes('xml') ||
    contentType.includes('x-www-form-urlencoded');
}

function getHeader(headers, name) {
  const expected = name.toLowerCase();
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === expected) return String(value || '');
  }
  return '';
}

function normalizeTarget(target) {
  return {
    id: target.id,
    title: target.title || '',
    url: target.url || '',
  };
}

function requireActiveTarget() {
  if (!activeClient || !activeTarget) {
    return {
      content: [{
        type: 'text',
        text: '尚未同步活动页面。请先在目标页面点击扩展图标，然后调用 sync_active_target。',
      }],
      isError: true,
    };
  }
  return null;
}

function findRequest(requestId) {
  return requests.find(req => req.id === requestId) || null;
}

// ====== MCP Server ======

const server = new Server(
  {
    name: 'chrome-inspect-mcp',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'sync_active_target',
        description:
          '同步扩展当前选中的活动页面。先在目标页面点击 Chrome Inspect 扩展图标，再调用本工具开始只监听该页面。',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'current_target',
        description: '查看 MCP 当前正在监听的页面。',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'list_targets',
        description: '列出当前 Chrome 中所有可调试页面标签，仅用于排查 sync_active_target 找不到页面的情况。',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'list_requests',
        description:
          '列出当前活动页面中拦截到的网络请求。返回 URL、方法、状态码、耗时、类型等信息。',
        inputSchema: {
          type: 'object',
          properties: {
            url_filter: {
              type: 'string',
              description: '可选：按 URL 关键词过滤请求',
            },
            method_filter: {
              type: 'string',
              description: '可选：按 HTTP 方法过滤，如 GET、POST',
            },
            limit: {
              type: 'number',
              description: '可选：返回的最大条数，默认 50',
            },
          },
        },
      },
      {
        name: 'get_request_detail',
        description:
          '获取当前活动页面指定请求的详细信息，包括请求头、响应头、请求体、响应体摘要。',
        inputSchema: {
          type: 'object',
          properties: {
            request_id: {
              type: 'number',
              description: '请求 ID（从 list_requests 返回的 id 字段）',
            },
          },
          required: ['request_id'],
        },
      },
      {
        name: 'get_response_body',
        description: '获取当前活动页面指定请求的完整响应体文本，最长返回 20 万字符。',
        inputSchema: {
          type: 'object',
          properties: {
            request_id: {
              type: 'number',
              description: '请求 ID',
            },
          },
          required: ['request_id'],
        },
      },
      {
        name: 'resend_request',
        description:
          '在当前活动页面重新发送一个已拦截的请求。可修改 method、headers、body 后重发。',
        inputSchema: {
          type: 'object',
          properties: {
            request_id: {
              type: 'number',
              description: '要重发的请求 ID',
            },
            override_method: {
              type: 'string',
              description: '可选：覆盖原请求的 HTTP 方法',
            },
            override_headers: {
              type: 'object',
              description: '可选：覆盖请求头（JSON 对象）',
            },
            override_body: {
              type: 'string',
              description: '可选：覆盖请求体',
            },
          },
          required: ['request_id'],
        },
      },
      {
        name: 'clear_requests',
        description: '清空当前活动页面的请求记录。',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case 'sync_active_target':
      return handleSyncActiveTarget();
    case 'current_target':
      return handleCurrentTarget();
    case 'list_targets':
      return handleListTargets();
    case 'list_requests':
      return handleListRequests(args || {});
    case 'get_request_detail':
      return handleGetRequestDetail(args || {});
    case 'get_response_body':
      return handleGetResponseBody(args || {});
    case 'resend_request':
      return handleResendRequest(args || {});
    case 'clear_requests':
      return handleClearRequests();
    default:
      return { content: [{ type: 'text', text: `未知工具: ${name}` }], isError: true };
  }
});

// ====== tool handlers ======

async function handleSyncActiveTarget() {
  try {
    const marked = await findMarkedTarget() || await findPanelSelectedTarget();
    if (!marked) {
      return {
        content: [{
          type: 'text',
          text: `未找到扩展选中的活动页面。请先在目标页面点击 Chrome Inspect 扩展图标，再重试。`,
        }],
        isError: true,
      };
    }

    const { changed } = await attachActiveTarget(marked.target);
    return {
      content: [{
        type: 'text',
        text: `${changed ? '已同步并开始监听' : '已在监听'}活动页面:\n${activeTarget.title || '(无标题)'}\n${activeTarget.url}`,
      }],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `同步活动页面失败: ${err.message}` }],
      isError: true,
    };
  }
}

function handleCurrentTarget() {
  if (!activeTarget) {
    return {
      content: [{ type: 'text', text: '当前没有正在监听的页面。请先调用 sync_active_target。' }],
    };
  }

  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        target: activeTarget,
        requestCount: requests.length,
      }, null, 2),
    }],
  };
}

async function handleListTargets() {
  try {
    const targets = await listPageTargets();
    const text = targets
      .map((target, index) => {
        const active = activeTarget && activeTarget.id === target.id ? ' *current*' : '';
        return `[${index}] ${target.title || '(无标题)'} - ${target.url}${active}`;
      })
      .join('\n');

    return {
      content: [{
        type: 'text',
        text: targets.length === 0
          ? '未发现可调试页面'
          : `可调试页面 (${targets.length}):\n\n${text}`,
      }],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `获取页面列表失败: ${err.message}` }],
      isError: true,
    };
  }
}

function handleListRequests(args) {
  const missing = requireActiveTarget();
  if (missing) return missing;

  const { url_filter, method_filter, limit = 50 } = args;
  let filtered = requests.slice();

  if (url_filter) {
    const f = url_filter.toLowerCase();
    filtered = filtered.filter(req => req.url.toLowerCase().includes(f));
  }
  if (method_filter) {
    const f = method_filter.toUpperCase();
    filtered = filtered.filter(req => req.method === f);
  }

  filtered.sort((a, b) => b.id - a.id);
  filtered = filtered.slice(0, limit);

  const text = filtered.map(req =>
    `[${req.id}] ${req.method} ${req.status || 'PENDING'} - ${req.url} (${req.duration != null ? Math.round(req.duration * 1000) + 'ms' : '-'}) [${req.type}]`
  ).join('\n');

  return {
    content: [{
      type: 'text',
      text: filtered.length === 0
        ? `当前页面暂无请求记录。\n${activeTarget.url}`
        : `当前页面 ${activeTarget.url}\n共 ${filtered.length} 条请求:\n\n${text}\n\n提示：使用 get_request_detail 查看请求详情（需要传入 request_id）。`,
    }],
  };
}

function handleGetRequestDetail(args) {
  const missing = requireActiveTarget();
  if (missing) return missing;

  const found = findRequest(args.request_id);
  if (!found) {
    return {
      content: [{ type: 'text', text: `未找到当前页面请求 ID: ${args.request_id}` }],
      isError: true,
    };
  }

  const detail = {
    id: found.id,
    url: found.url,
    method: found.method,
    status: found.status,
    statusText: found.statusText,
    type: found.type,
    duration: found.duration != null ? Math.round(found.duration * 1000) + 'ms' : '-',
    requestHeaders: found.headers,
    postData: found.postData,
    responseHeaders: found.responseHeaders,
    responseBody: found.responseBody
      ? found.responseBody.substring(0, 50000)
      : null,
  };

  return {
    content: [{ type: 'text', text: JSON.stringify(detail, null, 2) }],
  };
}

function handleGetResponseBody(args) {
  const missing = requireActiveTarget();
  if (missing) return missing;

  const found = findRequest(args.request_id);
  if (!found) {
    return {
      content: [{ type: 'text', text: `未找到当前页面请求 ID: ${args.request_id}` }],
      isError: true,
    };
  }

  if (!found.responseBody) {
    return {
      content: [{ type: 'text', text: '该请求无响应体（可能是二进制资源、请求尚未完成，或 CDP 未获取到）。' }],
    };
  }

  return {
    content: [{ type: 'text', text: found.responseBody.substring(0, MAX_BODY_LENGTH) }],
  };
}

async function handleResendRequest(args) {
  const missing = requireActiveTarget();
  if (missing) return missing;

  const found = findRequest(args.request_id);
  if (!found) {
    return {
      content: [{ type: 'text', text: `未找到当前页面请求 ID: ${args.request_id}` }],
      isError: true,
    };
  }

  try {
    const method = args.override_method || found.method;
    const headers = args.override_headers || found.headers || {};
    const body = args.override_body !== undefined ? args.override_body : found.postData;

    const result = await activeClient.Runtime.evaluate({
      expression: `(${async function (url, method, headers, body) {
        try {
          const init = { method };
          if (headers && Object.keys(headers).length > 0) init.headers = headers;
          if (body != null && body !== '' && method !== 'GET' && method !== 'HEAD') {
            init.body = body;
          }
          const resp = await fetch(url, init);
          const text = await resp.text();
          return JSON.stringify({
            success: true,
            status: resp.status,
            statusText: resp.statusText,
            body: text.substring(0, 5000)
          });
        } catch (e) {
          return JSON.stringify({ error: e.message || 'Network Error' });
        }
      }.toString()})(${JSON.stringify(found.url)}, ${JSON.stringify(method)}, ${JSON.stringify(headers)}, ${JSON.stringify(body)})`,
      awaitPromise: true,
      returnByValue: true,
    });

    const value = result && result.result ? result.result.value : '{}';
    return {
      content: [{
        type: 'text',
        text: `重发请求结果:\n${JSON.stringify(JSON.parse(value), null, 2)}`,
      }],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `重发失败: ${err.message}` }],
      isError: true,
    };
  }
}

function handleClearRequests() {
  const missing = requireActiveTarget();
  if (missing) return missing;

  requests = [];
  nextRequestId = 0;
  requestsByCdpId.clear();
  responseMetaByCdpId.clear();

  return {
    content: [{ type: 'text', text: '已清空当前活动页面请求记录。' }],
  };
}

// ====== startup ======

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[MCP] Chrome Inspect MCP Server 已启动');
  console.error('[MCP] 请先在目标页面点击扩展图标，再调用 sync_active_target');
}

main().catch((err) => {
  console.error('[MCP] 启动失败:', err);
  process.exit(1);
});
