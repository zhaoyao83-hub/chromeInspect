# 待完成功能（网络调试能力）

基于当前版本 `ea79b97`，以下为仍缺失的关键网络调试功能，按优先级排列。

## 高优先级

1. **修复关闭扩展后 Hook 残留**
   - 现状：扩展停用后，Chrome 不会撤销已注入到打开标签页的内容脚本，`window.fetch` / `XMLHttpRequest.prototype` 的 Hook 与 `window.__chromeInspectRules__` 仍留在页面 MAIN world，Mapping/Replace 继续生效。
   - 方案：content.js 周期性通过 `chrome.runtime.sendMessage` 向 background 证明扩展存活；失活后通知 MAIN world 还原原生方法并清空规则（同步存活检查 + 心跳超时兜底，避免后台标签页定时器节流）。
   - 相关文件：`src/content/content.js`、`src/content/interceptor.js`、`src/background/background.js`、`manifest.json`。

2. **扩大请求捕获范围**
   - 现状：只 Hook `XMLHttpRequest` 与 `window.fetch`（`src/content/interceptor.js:188`、`src/content/interceptor.js:314`）。
   - 缺失：WebSocket、sendBeacon、EventSource(SSE)、`<script>` / `<img>` / `<link>` 静态资源、Worker 内请求。
   - 说明：当前「静态资源过滤」实际只能筛出通过 fetch/XHR 加载的资源。

3. **真实 Timing 与瀑布图（Waterfall）**
   - 现状：Timing Tab 仅显示总耗时与一条 `duration / 10` 进度条。
   - 缺失：DNS / TCP / TLS / TTFB / 内容下载分解、请求瀑布图与并发视图。

4. **Initiator 调用栈**
   - 缺失：请求发起堆栈，无法定位是哪段业务代码发出的请求。

## 中优先级

5. **持久化、导出与大小信息**
   - 现状：请求仅存内存，页面刷新/导航即清空（`src/background/background.js:205`）；响应体截断 200KB（`src/content/interceptor.js:423`）。
   - 缺失：HAR 导出/导入、会话快照、Size / Content-Length / 压缩类型列、大响应完整查看。

6. **重发保真度**
   - 现状：`resendCurrentRequest` 在 MAIN world 直接 `fetch`，不保留原 XHR 的 `withCredentials`、`responseType`、凭证模式等细节。
   - 缺失：高保真重发、批量重发、只重发失败请求。

7. **列表与分析能力**
   - 缺失：按 Status / Time / Size 排序、失败请求聚合、两次请求 Payload/Response Diff。

8. **规则系统增强（Mapping / Replace）**
   - 缺失：正则匹配、一次性/次数限制、规则导入导出、全局启停开关、与 MCP 共享规则。
   - 现状：规则仅支持精确 / 忽略查询参数 / 包含匹配，持久化在 `chrome.storage.local`。

## 健壮性

9. **内存上限与清理**
   - 现状：`capturedRequests` 与 `allRequests` 无条数上限，长时间抓包会持续增长。
   - 缺失：请求条数上限、按时间自动清理、手动清理单条请求。
