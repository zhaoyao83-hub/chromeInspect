# Chrome Inspect MCP Prompt Samples

这些提示词用于交给其他 AI agent，让它按本项目文档自动完成 MCP 接入、启动检查和抓包验证。

## 自动接入 MCP

```text
你现在在 Chrome Inspect 项目中工作。请先阅读 README.md 的「MCP 使用」章节，然后完成 MCP 自动接入。

要求：
1. 确认项目根目录。
2. 安装 mcp/ 目录依赖。
3. 将 chrome-inspect MCP server 添加到当前 AI 客户端或 Codex 配置中。
4. 确认 MCP 配置包含 command、args、cwd。
5. 如 cwd 缺失，请补上项目 mcp 目录的绝对路径。
6. 重启或提示我重启 AI 客户端，使 MCP server 生效。
7. 启动带 9222 调试端口的 Debug Chrome。
8. 指导我在 Debug Chrome 中重新加载 Chrome Inspect 扩展，并从目标页面点击扩展图标打开 Network 面板。
9. 调用 sync_active_target 和 current_target 验证同步成功。
10. 触发页面请求后调用 list_requests 验证 MCP 能看到请求。

请优先使用 README.md 中的命令。根据当前操作系统选择 macOS、Windows PowerShell 或 Windows CMD 命令。
```

## 验证 MCP 是否可用

```text
请检查 chrome-inspect MCP 是否已经可用。

步骤：
1. 调用 current_target 查看当前监听页面。
2. 如果未同步，调用 list_targets 检查 Chrome 9222 是否可连接。
3. 如果出现 connect ECONNREFUSED 127.0.0.1:9222，请根据 README.md 启动 Debug Chrome。
4. 如果能看到扩展 panel 和目标页面，请调用 sync_active_target。
5. 同步成功后调用 current_target 确认页面标题和 URL。
6. 调用 list_requests limit=20 查看最近请求。

请用简短结论告诉我 MCP 是否已经连通，以及下一步需要我在页面做什么。
```

## 查找指定接口

```text
请用 chrome-inspect MCP 检查当前活动页面是否拦截到了接口：<接口关键词>。

要求：
1. 先调用 current_target 确认当前监听页面正确。
2. 调用 list_requests，使用 url_filter=<接口关键词>，limit=50。
3. 如果找到匹配请求，请选最像业务接口的一条，调用 get_request_detail。
4. 总结 method、url、status、duration、request headers、postData 和响应中的 success/errorCode/errorMessage。
5. 如需完整响应体，再调用 get_response_body。
6. 如果没有找到，请说明可能原因：同步后还没触发请求、目标页不对、过滤关键词不对、Chrome 9222 未连接。

请避免泄露敏感字段的完整值，例如 token、password，只展示必要摘要。
```

示例：

```text
请用 chrome-inspect MCP 检查当前活动页面是否拦截到了接口：login。
```

## 重发请求

```text
请用 chrome-inspect MCP 重发当前活动页面中的请求。

步骤：
1. 先调用 list_requests，找到我要重发的请求 ID。
2. 调用 get_request_detail 确认 method、url、headers、body。
3. 如果我要修改 header/body，请先说明即将修改的字段。
4. 调用 resend_request，并传入 request_id；如果需要覆盖参数，使用 override_method、override_headers、override_body。
5. 总结重发结果中的 status、statusText 和响应摘要。

注意：不要擅自重发可能产生副作用的写操作接口。遇到 POST/PUT/PATCH/DELETE，请先向我确认。
```

## 排障

```text
请帮我排查 chrome-inspect MCP 为什么不能抓到请求。

请按顺序检查：
1. MCP server 是否已配置：查看当前 AI 客户端 MCP 配置或运行 codex mcp get chrome-inspect。
2. Chrome 9222 是否可连接：调用 list_targets。
3. 如果 9222 拒绝连接，请按 README.md 用 Debug Chrome 启动命令处理。
4. Debug Chrome 是否加载了 Chrome Inspect 扩展。
5. 是否从 Debug Chrome 的目标页面点击扩展图标打开 Network 面板。
6. 调用 sync_active_target。
7. 调用 current_target 确认监听的是目标页面。
8. 页面是否在同步之后产生了新的网络请求。
9. 调用 list_requests limit=50 查看是否有请求。

请给出最可能原因和下一步操作，不要一次性输出太多无关解释。
```

## 附录：开发过程提示词表

这张表用于向其他 agent 展示本项目 MCP 能力的形成过程。它不是必须执行的操作清单，而是一个“从需求澄清到实现验证”的对话复盘样例，可帮助 agent 理解设计意图、关键约束和已踩过的坑。

| 轮次 | 用户提示词 | Agent 回答/动作要点 |
|---:|---|---|
| 1 | `pwd` | 确认当前工作目录是项目根目录，后续所有命令都以该目录为基准。 |
| 2 | 查看这个项目“保存到指定目录”的实现情况 | 阅读 Options、Background、Panel 相关代码，区分自动保存与手动另存为，并指出目录权限、降级下载、文件覆盖和失败反馈问题。 |
| 3 | 继续看 MCP 功能 | 阅读 `mcp/server.js`，梳理当前 MCP tools、CDP 抓包方式、启动前提和多页面混杂等问题。 |
| 4 | 如何完善 MCP，AI 如何调用这个 MCP | 给出稳定性改造方向，并说明 AI 客户端通过 stdio MCP 配置启动 server，再调用 `list_requests`、`get_request_detail` 等 tools。 |
| 5 | 是否只针对活动页面监听以减少混淆 | 判断可以简化为单 active target 模型，避免多个 tab 请求混在一起。 |
| 6 | 当前筛选目标是：点击扩展图标后只针对这个页面 | 明确目标模型：扩展点击哪个 tab，MCP 就同步并监听哪个页面；提出页面标记方案。 |
| 7 | 基于这个方案完善 | 修改扩展 background，在点击图标时写入活动页标记；重构 MCP 为单 active target；新增 `sync_active_target`、`current_target`；更新 README。 |
| 8 | 如何启动 MCP | 说明需要先启动带 `--remote-debugging-port=9222` 的 Chrome，再由 AI 客户端按 MCP 配置自动启动 server。 |
| 9 | 配置 MCP server | 使用 `codex mcp add` 添加 `chrome-inspect`，确认 command、args、cwd，并说明需要重启 Codex。 |
| 10 | 重启后做下一步检查 | 调用 MCP tools 检查，发现 MCP 已加载但 Chrome `9222` 端口未连接；启动 Debug Chrome。 |
| 11 | 已在 Debug Chrome 中完成扩展操作，继续检查 | 发现页面标记未写入，进一步定位为扩展 panel 有 `tabId`，于是补充 panel `tabId` fallback。 |
| 12 | 再次重启后继续 | `sync_active_target` 成功，`current_target` 显示已监听目标页，请求列表初始为空。 |
| 13 | 看看是否拦截到 `login` 接口 | 调用 `list_requests url_filter=login`，找到 `doMobileLogin`，再调用 `get_request_detail` 验证 method、status、request body 和响应摘要。 |
| 14 | 更新文档 | 将实际跑通的 MCP 配置、启动、同步、排查和调用示例写入 README。 |
| 15 | README 是否足够给其他 agent 自动接入 MCP | 补充 Agent 自动接入清单，包含依赖安装、MCP 配置、`cwd` 检查、重启、Debug Chrome、扩展重载和验证步骤。 |
| 16 | 是否明确需要“调试版本 Chrome” | 澄清不需要特殊 Chrome 版本，只需要普通 Chrome 用远程调试参数启动。 |
| 17 | 看到两个 Chrome 进程和窗口，是不是同一个可执行文件的不同配置 | 解释普通 Chrome 与 Debug Chrome 是同一 Chrome app 的不同 profile/启动配置；MCP 只连接 Debug Chrome。 |
| 18 | 更新双 Chrome 说明 | 在 README 中补充普通窗口用于日常工作，Debug Chrome 窗口专门用于 MCP 抓包服务。 |
| 19 | 项目结构里没看到 MCP server 文件 | 更新 README 项目结构，加入 `mcp/`、`server.js` 和 Chrome debug 启动脚本。 |
| 20 | 是否使用相对路径更通用 | 将文档中的个人绝对路径改成 `PROJECT_ROOT` / `/path/to/chromeInspect` 形式，并说明客户端不支持变量展开时要替换成绝对路径。 |
| 21 | 添加 Windows 环境适配 | 新增 `start-chrome-debug.ps1`，补充 Windows PowerShell 的 Chrome 启动、依赖安装、MCP 添加和 TOML 配置示例。 |
| 22 | 添加 CMD 版 | 新增 `start-chrome-debug.cmd`，补充 Windows CMD 启动、安装依赖、添加 MCP 和排查说明。 |
| 23 | 写一个 prompt sample 文档 | 新建 `PROMPT_SAMPLE.md`，提供自动接入、验证、查接口、重发请求和排障提示词模板。 |
| 24 | 把开发过程提示词表加入 prompt sample 附件 | 将本表作为附录加入 `PROMPT_SAMPLE.md`，方便其他 agent 理解项目演进和关键设计决策。 |

### 复盘提示词模板

如果希望另一个 agent 继续基于这个过程开展工作，可以直接使用：

```text
请阅读 PROMPT_SAMPLE.md 的「附录：开发过程提示词表」和 README.md 的「MCP 使用」章节。

你的任务：
1. 先用 5-8 句话总结这个项目 MCP 能力的当前状态。
2. 标出 MCP 接入过程中最容易失败的 3 个点。
3. 检查当前环境是否已经完成 MCP 配置。
4. 如果已配置，请调用 current_target / list_targets / sync_active_target 验证链路。
5. 如果未配置，请按 README.md 的 Agent 自动接入清单执行。
6. 验证成功后，用 list_requests 查找一个我指定的接口关键词。

回答要简洁，先给结论，再给下一步操作。
```
