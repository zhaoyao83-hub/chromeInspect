# Chrome Inspect

一个轻量级的 Chrome 浏览器扩展，提供类似 DevTools Network 面板的网络请求监控能力，无需打开 DevTools 即可查看页面所有 XHR 和 Fetch 请求。

## ✨ 功能

- **网络请求拦截** — 自动捕获页面发出的所有 XHR 和 Fetch 请求
- **请求列表** — 以表格展示请求 Method、URL、Status Code、耗时，支持实时更新
- **请求详情** — 点击任意请求查看完整信息
  - **Headers** — Request / Response Headers 完整展示
  - **Payload** — 请求体内容，支持 JSON 格式化
  - **Preview** — JSON 响应树形展开/折叠，一目了然
  - **Response** — 原始响应文本
  - **Timing** — 请求耗时可视化
- **实时过滤** — 按请求类型（XHR / Fetch / 静态资源，默认不勾选静态资源）、URL / Method、接口关键字组合过滤，接口关键字可在已记录请求的 URL、Payload、响应全文中搜索
- **Mapping** — 为指定 URL 配置映射响应，命中后直接返回映射数据，不再请求真实接口（支持 XHR / Fetch）
- **Replace** — 为指定 URL 配置查找替换规则，真实请求返回前替换响应内容
- **零依赖** — 纯 Vanilla JavaScript，不依赖任何框架

## 🚀 快速开始

1. 打开 Chrome → 访问 `chrome://extensions/`
2. 开启右上角 **「开发者模式」**
3. 点击 **「加载已解压的扩展程序」**
4. 选择本项目的 `chromeInspect/` 根目录
5. 安装完成后，打开任意网页，点击工具栏扩展图标即可查看网络请求

> ⚠️ 安装后需要**刷新已打开的页面**，扩展才能开始拦截请求。

## 📁 项目结构

```
chromeInspect/
├── manifest.json                    # Manifest V3 配置
├── PROMPT_SAMPLE.md                 # 给其他 AI agent 使用的 MCP 接入/验证提示词模板
├── start-chrome-debug.sh            # macOS：以 9222 远程调试端口启动 Chrome
├── start-chrome-debug.ps1           # Windows PowerShell：以 9222 远程调试端口启动 Chrome
├── start-chrome-debug.cmd           # Windows CMD：以 9222 远程调试端口启动 Chrome
├── assets/
│   └── icons/                       # 扩展图标 (16/48/128)
├── mcp/                             # MCP Server — 供 AI 客户端通过 CDP 抓包
│   ├── package.json                 # MCP Server 依赖与启动脚本
│   ├── package-lock.json
│   └── server.js                    # MCP tools：同步页面、列请求、看详情、重发等
├── src/
│   ├── popup/                       # 弹出面板 — 网络请求列表 + 详情
│   │   ├── popup.html               # 布局：左侧列表 + 右侧 5 个 Tab
│   │   ├── popup.css                # 深色主题样式
│   │   └── popup.js                 # 列表渲染、搜索过滤、详情展示逻辑
│   ├── background/                  # Service Worker — 消息路由
│   │   └── background.js
│   ├── content/                     # 注入到页面的脚本
│   │   ├── interceptor.js           # 核心拦截器 (document_start 注入到 MAIN world)
│   │   ├── content.js               # UI 通信层 (document_idle)
│   │   └── content.css
│   ├── options/                     # 设置页面
│   │   ├── options.html / css / js
│   └── devtools/                    # DevTools 面板
│       ├── devtools.html / css / js
```

## 🔧 技术原理

### 拦截机制

扩展通过 **双阶段注入** 确保拦截器在页面脚本之前运行：

| 阶段 | 文件 | 注入时机 | 运行世界 | 职责 |
|------|------|----------|----------|------|
| 拦截器 | `interceptor.js` | `document_start` | `MAIN` | 重写 `XMLHttpRequest.prototype` 和 `window.fetch`，在页面脚本执行前完成 Hook |
| UI 层 | `content.js` | `document_idle` | ISOLATED | 通过 `window.__chromeInspectData__` 读取捕获数据，与 Popup 通信 |

### 数据流

```
页面 JS 发起请求
  → interceptor.js Hook 拦截 (MAIN world)
    → 写入 window.__chromeInspectData__
    → 发出 CustomEvent 通知 UI 层
      → content.js 接收事件
        → chrome.runtime.sendMessage → Popup 实时渲染
```

### 请求详情 Tab

- **Headers**: 展示 General 信息、Request Headers、Response Headers
- **Payload**: 请求体，支持 FormData、JSON、URLSearchParams 等多种格式
- **Preview**: JSON 响应树形展示，支持节点折叠展开
- **Response**: 原始响应文本，大文本自动截断 (200KB)
- **Timing**: 请求耗时进度条 + 精确耗时数值

## 🛠 开发调试

- **Popup**: 右键扩展图标 → 检查弹出内容
- **Background**: `chrome://extensions/` → 点击 Service Worker 链接
- **Interceptor**: 在目标页面的 DevTools Console 中可查看 `window.__chromeInspectData__` 对象
- **DevTools Panel**: 打开 DevTools → Chrome Inspect 面板

## 🔌 MCP 使用

项目内置一个 MCP Server，供 AI 客户端通过 Chrome DevTools Protocol 查看、分析和重发当前页面的网络请求。

MCP 只监听 Chrome Inspect 扩展当前打开的 Network 面板所对应的页面，不会混入其他标签页请求。

不需要安装特殊调试版 Chrome，只需要用远程调试参数启动普通 Google Chrome。

### 启动 Chrome 调试端口

macOS:

```bash
./start-chrome-debug.sh
```

或手动启动 macOS Chrome：

```bash
open -a "Google Chrome" --args --remote-debugging-port=9222
```

Windows PowerShell:

```powershell
.\start-chrome-debug.ps1
```

如果 PowerShell 执行策略阻止脚本运行，可以使用：

```powershell
powershell -ExecutionPolicy Bypass -File .\start-chrome-debug.ps1
```

Windows CMD:

```cmd
start-chrome-debug.cmd
```

或手动启动 Windows Chrome：

```powershell
& "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="$env:TEMP\chrome-inspect-debug-profile"
```

Windows CMD 手动启动：

```cmd
"%ProgramFiles%\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%TEMP%\chrome-inspect-debug-profile"
```

如果已有 Chrome 实例导致 `127.0.0.1:9222` 连不上，可以用独立临时 profile 启动一个调试实例。

macOS:

```bash
open -n -a "Google Chrome" --args --remote-debugging-port=9222 --user-data-dir=/tmp/chrome-inspect-debug-profile
```

Windows PowerShell:

```powershell
& "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="$env:TEMP\chrome-inspect-debug-profile"
```

Windows CMD:

```cmd
"%ProgramFiles%\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%TEMP%\chrome-inspect-debug-profile"
```

使用独立 `--user-data-dir` 时，系统里可能同时出现两个 Chrome 窗口或进程：

- 普通 Chrome：使用默认 profile，保留平时的登录态、扩展和标签页。
- Debug Chrome：使用临时 profile，并开启 `127.0.0.1:9222` 调试端口。

它们是同一个 Chrome 可执行文件的不同启动配置，不是两个不同版本。MCP 只连接 Debug Chrome 的 `9222` 端口，因此目标页面、Chrome Inspect 扩展、Network 面板都需要在 Debug Chrome 窗口中操作。

可以同时使用多个 Chrome 窗口：普通 Chrome 窗口继续完成日常工作，配置了远程调试参数的 Debug Chrome 窗口专门用于运行和调试 MCP 抓包服务。

### 配置 AI 客户端

先安装 MCP Server 依赖：

macOS/Linux:

```bash
export PROJECT_ROOT="/path/to/chromeInspect"
cd "$PROJECT_ROOT/mcp"
npm install
```

Windows PowerShell:

```powershell
$env:PROJECT_ROOT = "C:/path/to/chromeInspect"
Set-Location "$env:PROJECT_ROOT/mcp"
npm install
```

Windows CMD:

```cmd
set "PROJECT_ROOT=C:\path\to\chromeInspect"
cd /d "%PROJECT_ROOT%\mcp"
npm install
```

在支持 MCP 的客户端中添加 stdio server：

```json
{
  "mcpServers": {
    "chrome-inspect": {
      "command": "node",
      "args": ["${PROJECT_ROOT}/mcp/server.js"],
      "cwd": "${PROJECT_ROOT}/mcp"
    }
  }
}
```

如果客户端配置文件不支持环境变量展开，请把 `${PROJECT_ROOT}` 替换成项目根目录的绝对路径。Windows 建议使用正斜杠路径，例如 `C:/path/to/chromeInspect/mcp/server.js`，避免 JSON 或 TOML 中反斜杠转义问题。

以 Codex 为例，也可以使用 CLI 添加：

macOS/Linux:

```bash
codex mcp add chrome-inspect -- node "$PROJECT_ROOT/mcp/server.js"
```

Windows PowerShell:

```powershell
codex mcp add chrome-inspect -- node "$env:PROJECT_ROOT/mcp/server.js"
```

Windows CMD:

```cmd
codex mcp add chrome-inspect -- node "%PROJECT_ROOT%\mcp\server.js"
```

Codex CLI 可能只写入 `command` 和 `args`，如果没有 `cwd`，需要在 `~/.codex/config.toml` 中补上：

```toml
[mcp_servers.chrome-inspect]
command = "node"
args = ["/path/to/chromeInspect/mcp/server.js"]
cwd = "/path/to/chromeInspect/mcp"
```

Windows 示例：

```toml
[mcp_servers.chrome-inspect]
command = "node"
args = ["C:/path/to/chromeInspect/mcp/server.js"]
cwd = "C:/path/to/chromeInspect/mcp"
```

添加后确认：

```bash
codex mcp get chrome-inspect
```

修改 MCP 配置或 `mcp/server.js` 后，需要重启 AI 客户端，让 MCP server 重新加载。

### Agent 自动接入清单

给其他 agent 从零接入时，可以按这个顺序执行：

1. 确认项目路径，例如 `/path/to/chromeInspect`。
2. 设置 `PROJECT_ROOT`，macOS/Linux 例如 `export PROJECT_ROOT="/path/to/chromeInspect"`，Windows PowerShell 例如 `$env:PROJECT_ROOT = "C:/path/to/chromeInspect"`，Windows CMD 例如 `set "PROJECT_ROOT=C:\path\to\chromeInspect"`。
3. 安装依赖：macOS/Linux 执行 `cd "$PROJECT_ROOT/mcp" && npm install`；Windows PowerShell 执行 `Set-Location "$env:PROJECT_ROOT/mcp"; npm install`；Windows CMD 执行 `cd /d "%PROJECT_ROOT%\mcp" && npm install`。
4. 添加 MCP：macOS/Linux 执行 `codex mcp add chrome-inspect -- node "$PROJECT_ROOT/mcp/server.js"`；Windows PowerShell 执行 `codex mcp add chrome-inspect -- node "$env:PROJECT_ROOT/mcp/server.js"`；Windows CMD 执行 `codex mcp add chrome-inspect -- node "%PROJECT_ROOT%\mcp\server.js"`。
5. 检查 `codex mcp get chrome-inspect`，确保 `command`、`args` 正确。
6. 若 `cwd` 为空，补写 Codex 配置中的 `cwd`。macOS/Linux 配置通常在 `~/.codex/config.toml`，Windows 通常在 `$HOME\.codex\config.toml`。实际写入时使用项目的绝对路径。
7. 重启 Codex 或对应 AI 客户端。
8. 启动 Chrome 调试端口，必要时使用独立临时 profile。
9. 在 Debug Chrome 中加载或重新加载 Chrome Inspect 扩展。
10. 在 Debug Chrome 的目标页面点击扩展图标，打开 Network 面板。
11. 调用 `sync_active_target`，再用 `current_target` 验证已同步。
12. 在页面中触发请求，用 `list_requests` 验证 MCP 能看到请求。

### 调用流程

1. 启动带 `--remote-debugging-port=9222` 的 Chrome。
2. 重新加载 Chrome Inspect 扩展，确保 Chrome 使用的是最新代码。
3. 在目标页面点击 Chrome Inspect 扩展图标，打开 Network 面板。
4. 让 AI 调用 `sync_active_target`。
5. 在页面中操作产生请求。
6. 让 AI 调用 `list_requests`、`get_request_detail`、`get_response_body` 或 `resend_request`。

同步逻辑优先读取目标页面上的 `window.__CHROME_INSPECT_MCP_ACTIVE__` 标记；如果页面标记不可用，会从扩展 Network 面板 URL 中的 `tabId` 反查目标页面。因此只要扩展面板是从目标页面打开的，MCP 就能锁定正确页面。

### 示例

查看是否抓到登录接口：

```text
list_requests url_filter=login limit=50
```

查看请求详情：

```text
get_request_detail request_id=12
```

获取完整响应体：

```text
get_response_body request_id=12
```

### 排查

| 现象 | 处理 |
|------|------|
| `connect ECONNREFUSED 127.0.0.1:9222` | Chrome 没有以远程调试模式启动。macOS 使用 `open -n ... --user-data-dir=...`，Windows 使用 `.\start-chrome-debug.ps1` 或 `start-chrome-debug.cmd` |
| `当前没有正在监听的页面` | 先在目标页面点击扩展图标，再调用 `sync_active_target` |
| `未找到扩展选中的活动页面` | 重新加载扩展，重新从目标页面打开 Network 面板，再同步 |
| 请求列表为空 | 同步成功后需要在页面中产生新的网络请求 |
| 修改 MCP 代码后行为没变 | 重启 AI 客户端，确保 MCP server 重新启动 |

### MCP Tools

| Tool | 用途 |
|------|------|
| `sync_active_target` | 同步扩展当前选中的活动页面并开始监听 |
| `current_target` | 查看当前 MCP 正在监听的页面 |
| `list_targets` | 列出 Chrome 可调试页面，用于排查 |
| `list_requests` | 列出当前活动页面请求，支持 URL / Method 过滤 |
| `get_request_detail` | 查看指定请求详情 |
| `get_response_body` | 查看指定请求响应体 |
| `resend_request` | 在当前页面重发指定请求 |
| `clear_requests` | 清空当前页面请求记录 |

## 📦 技术栈

- Manifest V3
- Vanilla JavaScript
- Chrome Extension APIs (`tabs`, `scripting`, `storage`, `runtime`)
- CSS3 (深色主题)

## 📄 权限说明

| 权限 | 用途 |
|------|------|
| `activeTab` | 访问当前活动标签页 |
| `scripting` | 注入拦截脚本到页面 |
| `storage` | 保存用户设置 |
| `tabs` | 获取标签页 URL、标题等信息 |
| `host_permissions: <all_urls>` | 在所有页面上运行内容脚本 |
