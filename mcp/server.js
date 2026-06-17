#!/usr/bin/env node

/**
 * Chrome Inspect MCP Server
 *
 * 通过 CDP (Chrome DevTools Protocol) 连接 Chrome 浏览器，
 * 拦截网络请求并提供 MCP 工具供 AI 客户端调用。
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

// ====== 状态 ======

/** @type {Map<string, Array>} 按 targetId 存储请求 */
const requestsByTarget = new Map();
/** @type {Map<string, string>} targetId -> URL 映射 */
const targetUrls = new Map();
/** @type {Map<string, CDP.Client>} targetId -> CDP 客户端 */
const cdpClients = new Map();

let nextRequestId = 0;

// ====== CDP 连接管理 ======

/**
 * 连接到 Chrome 远程调试端口，监听所有标签页的网络请求
 */
async function connectCDP() {
  try {
    const targets = await CDP.List({ host: '127.0.0.1', port: 9222 });
    console.error(`[MCP] 发现 ${targets.length} 个可调试目标`);

    for (const target of targets) {
      if (target.type === 'page') {
        await attachToTarget(target);
      }
    }
    console.error(`[MCP] 已连接 ${cdpClients.size} 个页面`);
  } catch (err) {
    console.error('[MCP] 连接 Chrome 失败，请确保 Chrome 以 --remote-debugging-port=9222 启动');
    console.error('[MCP] 错误详情:', err.message);
  }
}

/**
 * 连接单个页面目标，启用 Network 域监听
 */
async function attachToTarget(target) {
  try {
    const client = await CDP({ target: target.id, host: '127.0.0.1', port: 9222 });
    cdpClients.set(target.id, client);
    targetUrls.set(target.id, target.url);

    if (!requestsByTarget.has(target.id)) {
      requestsByTarget.set(target.id, []);
    }

    const { Network, Page } = client;

    await Network.enable();

    // 监听请求发送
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
      requestsByTarget.get(target.id).push(req);
      // 限制最大存储 1000 条
      if (requestsByTarget.get(target.id).length > 1000) {
        requestsByTarget.get(target.id).shift();
      }
    });

    // 监听响应到达
    Network.responseReceived(async (params) => {
      const list = requestsByTarget.get(target.id);
      const req = list.find(r => r.requestId === params.requestId);
      if (!req) return;

      req.status = params.response.status;
      req.statusText = params.response.statusText || '';
      req.responseHeaders = params.response.headers || {};

      // 尝试获取响应体（仅限 JSON/文本）
      try {
        const contentType = (params.response.headers['content-type'] || '').toLowerCase();
        if (contentType.includes('json') || contentType.includes('text') ||
            contentType.includes('javascript') || contentType.includes('xml')) {
          const body = await Network.getResponseBody({ requestId: params.requestId });
          req.responseBody = body.body || null;
          if (body.base64Encoded && req.responseBody) {
            try {
              req.responseBody = Buffer.from(req.responseBody, 'base64').toString('utf-8');
            } catch (_) {}
          }
          // 截断过长响应
          if (req.responseBody && req.responseBody.length > 200000) {
            req.responseBody = req.responseBody.substring(0, 200000) + '\n... [truncated]';
          }
        }
      } catch (_) {}

      req.duration = params.timestamp - req._startTime;
    });

    // 监听页面导航（清空旧请求）
    Page.frameNavigated(() => {
      requestsByTarget.set(target.id, []);
    });

    // 监听目标关闭
    client.on('disconnect', () => {
      cdpClients.delete(target.id);
      targetUrls.delete(target.id);
      console.error(`[MCP] 目标断开: ${target.id}`);
    });

    console.error(`[MCP] 已监听: ${target.url}`);
  } catch (err) {
    console.error(`[MCP] 连接目标 ${target.id} 失败:`, err.message);
  }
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

/**
 * 列出可用工具
 */
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'list_requests',
        description:
          '列出当前监听页面中拦截到的所有网络请求。返回请求列表，包含 URL、方法、状态码、耗时、类型等信息。',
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
          '获取指定请求的详细信息，包括请求头、响应头、请求体（POST/PUT）、响应体。通过请求 ID 定位。',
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
        name: 'resend_request',
        description:
          '重新发送一个已拦截的请求。可修改 method、headers、body 后重发。注意：重发请求会自动被拦截并出现在请求列表中。',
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
        description: '清空所有已拦截的请求记录。',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'list_targets',
        description: '列出当前 Chrome 中所有可监听的页面标签（targets），包含 URL 和标题。',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'get_response_body',
        description:
          '获取指定请求的完整响应体文本。对于大响应会自动截断到 20 万字符。',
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
    ],
  };
});

/**
 * 处理工具调用
 */
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case 'list_requests':
      return handleListRequests(args || {});
    case 'get_request_detail':
      return handleGetRequestDetail(args || {});
    case 'resend_request':
      return handleResendRequest(args || {});
    case 'clear_requests':
      return handleClearRequests();
    case 'list_targets':
      return handleListTargets();
    case 'get_response_body':
      return handleGetResponseBody(args || {});
    default:
      return { content: [{ type: 'text', text: `未知工具: ${name}` }], isError: true };
  }
});

// ====== 工具实现 ======

function handleListRequests(args) {
  const { url_filter, method_filter, limit = 50 } = args;
  let all = [];
  for (const [targetId, reqs] of requestsByTarget) {
    const pageUrl = targetUrls.get(targetId) || targetId;
    for (const r of reqs) {
      all.push({ ...r, _pageUrl: pageUrl, _targetId: targetId });
    }
  }

  // 过滤
  if (url_filter) {
    const f = url_filter.toLowerCase();
    all = all.filter(r => r.url.toLowerCase().includes(f));
  }
  if (method_filter) {
    const f = method_filter.toUpperCase();
    all = all.filter(r => r.method === f);
  }

  // 排序（最新在前）并截断
  all.sort((a, b) => b.id - a.id);
  all = all.slice(0, limit);

  const text = all.map(r =>
    `[${r.id}] ${r.method} ${r.status || 'PENDING'} - ${r.url} (${r.duration != null ? Math.round(r.duration * 1000) + 'ms' : '-'}) [${r.type}]`
  ).join('\n');

  return {
    content: [
      {
        type: 'text',
        text: all.length === 0
          ? '暂无请求记录。请确保已连接 Chrome 并在页面中操作。'
          : `共 ${all.length} 条请求:\n\n${text}\n\n提示：使用 get_request_detail 查看请求详情（需要传入 request_id）。`,
      },
    ],
  };
}

function handleGetRequestDetail(args) {
  const { request_id } = args;
  let found = null;
  for (const [, reqs] of requestsByTarget) {
    found = reqs.find(r => r.id === request_id);
    if (found) break;
  }

  if (!found) {
    return {
      content: [{ type: 'text', text: `未找到请求 ID: ${request_id}` }],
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
    content: [
      {
        type: 'text',
        text: JSON.stringify(detail, null, 2),
      },
    ],
  };
}

async function handleResendRequest(args) {
  const { request_id, override_method, override_headers, override_body } = args;

  // 查找请求
  let found = null;
  let foundTargetId = null;
  for (const [tid, reqs] of requestsByTarget) {
    found = reqs.find(r => r.id === request_id);
    if (found) { foundTargetId = tid; break; }
  }

  if (!found) {
    return {
      content: [{ type: 'text', text: `未找到请求 ID: ${request_id}` }],
      isError: true,
    };
  }

  const client = cdpClients.get(foundTargetId);
  if (!client) {
    return {
      content: [{ type: 'text', text: '目标页面已断开连接' }],
      isError: true,
    };
  }

  // 在页面中执行 fetch 重发
  try {
    const method = override_method || found.method;
    const headers = override_headers || found.headers || {};
    const body = override_body !== undefined ? override_body : found.postData;

    const result = await client.Runtime.evaluate({
      expression: `
        (async () => {
          try {
            const init = { method: '${method}' };
            const h = ${JSON.stringify(headers)};
            if (Object.keys(h).length > 0) init.headers = h;
            if ('${method}' !== 'GET' && '${method}' !== 'HEAD') {
              init.body = ${body ? JSON.stringify(body) : 'undefined'};
            }
            const resp = await fetch('${found.url.replace(/'/g, "\\'")}', init);
            const txt = await resp.text();
            return JSON.stringify({ success: true, status: resp.status, body: txt.substring(0, 5000) });
          } catch (e) {
            return JSON.stringify({ error: e.message || 'Network Error' });
          }
        })()
      `,
      awaitPromise: true,
    });

    return {
      content: [
        {
          type: 'text',
          text: `重发请求结果:\n${JSON.stringify(JSON.parse(result.result.value), null, 2)}`,
        },
      ],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `重发失败: ${err.message}` }],
      isError: true,
    };
  }
}

function handleClearRequests() {
  requestsByTarget.clear();
  nextRequestId = 0;
  return {
    content: [{ type: 'text', text: '已清空所有请求记录。' }],
  };
}

async function handleListTargets() {
  try {
    const targets = await CDP.List({ host: '127.0.0.1', port: 9222 });
    const text = targets
      .filter(t => t.type === 'page')
      .map((t, i) => `[${i}] ${t.title || '(无标题)'} - ${t.url}`)
      .join('\n');
    return {
      content: [
        {
          type: 'text',
          text: targets.length === 0
            ? '未发现可调试页面'
            : `可调试页面 (${targets.filter(t => t.type === 'page').length}):\n\n${text}`,
        },
      ],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `获取页面列表失败: ${err.message}` }],
      isError: true,
    };
  }
}

function handleGetResponseBody(args) {
  const { request_id } = args;
  let found = null;
  for (const [, reqs] of requestsByTarget) {
    found = reqs.find(r => r.id === request_id);
    if (found) break;
  }

  if (!found) {
    return {
      content: [{ type: 'text', text: `未找到请求 ID: ${request_id}` }],
      isError: true,
    };
  }

  if (!found.responseBody) {
    return {
      content: [{ type: 'text', text: '该请求无响应体（可能是二进制资源或未获取到）' }],
    };
  }

  return {
    content: [
      {
        type: 'text',
        text: found.responseBody.substring(0, 200000),
      },
    ],
  };
}

// ====== 启动 ======

async function main() {
  // 先连接 CDP
  await connectCDP();

  // 启动 MCP Server (stdio 模式)
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[MCP] Chrome Inspect MCP Server 已启动');
}

main().catch((err) => {
  console.error('[MCP] 启动失败:', err);
  process.exit(1);
});
