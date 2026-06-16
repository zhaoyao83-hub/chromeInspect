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
- **实时过滤** — 按 URL 或 Method 关键字过滤请求列表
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
├── assets/
│   └── icons/                       # 扩展图标 (16/48/128)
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
