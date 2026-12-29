# Changelog

本文件记录 `dsh-enhance-prompt` 的对外变更。版本号遵循 [SemVer](https://semver.org/lang/zh-CN/)。

## Unreleased

### 变更

- **Antigravity 插件改为关键词自动润色并继续执行（移除侧边栏 UI）**：
  - 新增 `hooks.json` + `hooks/pre-invocation.js`（`PreInvocation` Hook）与 `rules/AGENTS.md`，更新 `skills/enhance-prompt/SKILL.md`。
  - **仅当**用户提示词包含「润色提示词 / 帮我润色 / 优化提示词 / 增强提示词 / enhance prompt」等关键词且为本轮首次调用（`invocationNum === 0`）时触发：已配 API Key 则自动调用 `enhanceWithFetch` 注入润色结果，未配 Key 则回退由内置模型先润色，随后**直接按润色后的提示词继续执行任务**（明确说「只润色不执行」时仅输出改写结果）。
  - 普通对话与明显针对文章/文案/周报/邮件的内容润色不会触发。
  - 移除侧边栏 / 侧边面板 MCP App UI（`mcp-app/` 与 `assets/logo.svg`），`mcp_config.json` 切回零依赖的 `${PLUGIN_ROOT}/bin/mcp.js`。

- **文档**：
  - 新增英文 README `README.en.md`，中英文 README 互加语言切换入口。
  - 删除 README 中所有 DSH Go 相关内容（不再支持 DSH Go 原生界面）。
  - 兼容性声明更新：支持当前 DSH 最新版本 `0.4.0-rc.1`（已实测加载），`engines.dsh`、`dsh.engines.dsh` 与 `@deepseek-ai/dsh-llm` peer 范围放宽为 `>=0.2.0-rc.2 <0.4.0 || >=0.3.0-0 <0.4.0 || >=0.4.0-rc.1 <0.5.0-0`。
- **首次发布到 npm**：`@geed239/dsh-enhance-prompt@0.3.1` 首次发布到 npm（此前只能从 GitHub 源安装）。

## 0.3.0 — 2026-12-17

### 新增

- **跨 Agent 兼容层**：新增不依赖 DSH 运行时的 `lib/core.js`，DSH 宿主、MCP 与 CLI 共用提示词模板、输入校验、配置解析和统计逻辑。
- **MCP stdio 服务**（`bin/mcp.js`）：提供 `enhance_prompt` 与 `enhance_prompt_stats` 工具，可直接接入 Codex、反重力 Antigravity、Claude Code、Cursor、Gemini CLI 等支持 stdio MCP 的 Agent。
- **CLI**（`bin/enhance-prompt.js`）：支持文本参数、stdin 管道、`--json`、`--check`、`--stats` 与 `--target`，方便不支持 MCP 的 Agent 或终端脚本调用。
- **目标 profile**：`generic` / `dsh` / `codex` / `antigravity` / `agent`；只有显式指定时追加对应 Agent 的指导，默认输出保持不变。
- **独立模型接口配置**：支持 OpenAI 兼容接口（DeepSeek、OpenAI、Gemini OpenAI 兼容端点、OpenRouter、本地 Ollama 等）与 Anthropic Messages 接口；配置优先级为显式参数 > 环境变量 > `~/.dsh-enhance-prompt/config.json` > 默认值。
- **配置示例**：`examples/codex.config.toml`、`examples/antigravity.mcp_config.json`、`examples/generic.mcp_config.json`、`examples/config.json`。
- **测试**：新增 `node:test` 单元与集成测试，覆盖提示词默认值、目标 profile、OpenAI/Anthropic 解析、错误映射、CLI 与 MCP 全流程。

### 修复

- **DSH 版本范围**：`engines.dsh` / `dsh.engines.dsh` 从 `>=0.2.0-rc.2 <0.3.0` 放宽到 `>=0.2.0-rc.2 <0.4.0`，`@deepseek-ai/dsh-llm` peer 范围同步放宽，兼容当前 0.3.0-rc.3。

### 保持不变

- DSH 输入框 ✨ 按钮、`conversation.input.right` 槽位、`POST /enhance-prompt`、DSH Go 原生胶囊的默认行为与配置不变。
- 默认 `generic` / `dsh` 系统提示词与 v0.2.0 完全一致。

## 0.2.0 — 2026-10-31

### 修复

- **移动端（DSH Go 网页模式）按钮与「管理模型」重叠、点不到**：按钮不再用 `insertAdjacentElement` 抢发送按钮左侧的位置，改为注册宿主官方槽位 `conversation.input.right`（list 槽位，`id: "enhance-prompt"`、`order: 10`）。位置变成「模型选择器左侧、与麦克风同一行」，由宿主的 flex 布局统一排布，窄屏折行时随行移动，不会再压住模型管理入口。
- 槽位注册失败时自动降级：宿主没有 `slots` 服务、`require('react')` 不可用、或注册抛错（老版本宿主）时，1.5 秒后退回原来的 DOM 方案，按钮仍然可用。
- 依赖边界：`@deepseek-ai/cordis`、`@deepseek-ai/dsh-llm`、`@deepseek-ai/schemastery` 从 `dependencies` 移出，只保留在 `peerDependencies`（范围与 DSH 宿主一致）。插件目录内自带的 `node_modules` 副本已移除，运行期改用宿主提供的同一份包，避免同一进程里出现两份框架包（`cordis` 的 Context / Service 身份分叉、`dsh-llm` 版本分叉）。此前 `dependencies` 里钉的是 `dsh-llm@0.2.1-rc.5`、`schemastery@3.18.5`，而 DSH 0.2.0-rc.2 宿主自带的是 `0.2.0-rc.2` / `3.18.4`，两者并存。

### 新增

- **DSH Go 原生界面入口**：`package.json` 加 `dshGo` 清单（v1、`wants: ["draft"]`、`composer.actions` 里一个 `id: "enhance"` 的「增强提示词」胶囊），宿主端用 `ctx.inject(['dshGo'])` 注册处理：读当前草稿 → 走同一套 `enhanceOnce` 单轮改写 → 以延后效果（`pending` + 60 s）把结果 `insert` 回输入框。
  - 没有 dsh-go 桥接的主机（SSH 主机现在还装不了桥接、DSH Remote 中转）上，`ctx.inject(['dshGo'])` 的回调不执行，插件与网页版行为完全不变——这就是回退路径。
  - 新增配置 `nativeCapsule`（默认 `true`）：关掉只影响原生胶囊，网页版 ✨ 不受影响。
  - 限制：原生协议没有「替换输入框」效果，只能 `insert`（≤2000 字），所以原生胶囊是插入而不是替换。
- 宿主端把改写逻辑抽成 `enhanceOnce(ctx, cfg, text, { signal, timeoutMs, provider, model })`，HTTP 路由与原生胶囊共用；胶囊的 `signal` 会传递给 `ctx.llm.stream()`，用户取消/超时会中止模型调用。
- 手机命中区：按钮视觉仍是 28×28，用 `::after` 把命中区上下各扩 8px（28×44），左右不扩张，避免抢相邻按钮的点击；`touch-action: manipulation` 去掉移动端双击缩放延迟。
- 槽位模式与 DOM 模式共用同一套读草稿 / 请求 / 写回逻辑，行为（含「草稿被改动就只复制不覆盖」）保持一致。

### 验证

- 无头 Chrome（CDP，`Emulation.setDeviceMetricsOverride`）在 390×844、360×844、320×844 三档宽度实测：按钮出现在 trailing 行内、与模型选择器间距 8–12px、`elementFromPoint` 命中按钮自身；模拟点击后拦截 `/enhance-prompt` 返回假结果，输入框内容被正确替换。
- 注意：输入卡片左侧仍被会话侧栏占位（hero 状态下卡片起点 x=72），DSH Go 手机布局把侧栏收进页头后空间更宽。

## 0.1.0 — 2026-10-28

首个公开发布。

### 新增

- 输入框工具栏 ✨ 按钮：把当前草稿交给 LLM 做**一次单轮改写**，写回输入框，发送前可自行修改。
- 宿主机端精确路由 `POST /enhance-prompt`（`GET` 返回累计统计），通过 `ctx.effect` 跟随插件生命周期注册与释放；live reload 时等旧路由释放后再重试注册，避免 `duplicate exact route`。
- 改写走 DSH 原生 `ctx.llm.stream()`：`tools` 天然为空，不建会话、不写历史。
- 写回优先走 composer 的 `inputActions.setDraft`（Lexical 整段替换），失败时退回编辑命令，再失败复制到剪贴板；不直接改 `contenteditable`。
- 请求期间草稿若被改动，只复制结果，不覆盖新输入或文件引用。
- 草稿长度上限 `maxInputChars`（默认 5000），超限直接拒绝，不浪费一次调用。
- provider / model 解析顺序：请求体 → 当前会话选择 → 插件配置；解析不出来返回 `code: no_model`。
- 右键按钮查看累计输入/输出 token、调用次数、失败次数（本地 `stats.json`）。
- 跟随语言：中文进中文出，英文进英文出。

### 已知限制

- 按钮依赖 composer 的 DOM 结构定位，上游改版可能导致按钮不出现（不报错）。
- 只处理当前草稿，不支持选中片段。
- 统计为本地文件口径，不参与云端计量。
