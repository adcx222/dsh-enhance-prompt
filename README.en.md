# dsh-enhance-prompt

English | [中文](README.md)

[![npm](https://img.shields.io/npm/v/@geed239%2Fdsh-enhance-prompt)](https://www.npmjs.com/package/@geed239/dsh-enhance-prompt)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![dsh](https://img.shields.io/badge/dsh-0.2.0--rc.2%20–%200.4.0--rc.1-2ea44f)](https://github.com/deepseek-ai)

Adds a ✨ button to the [DSH (DeepSeek Harness)](https://github.com/deepseek-ai) input box: turn a rough draft into a clear, well-constrained prompt with one click. The same rewriting capability is also exposed to Codex, Antigravity, and other agents through MCP and CLI.

> A plugin for DSH Desktop / dsh web in `dsh.bundle` form; install it with `dsh plugin add` or from the plugin marketplace.
>
> Compatible with DSH `0.2.0-rc.2` and above, below `0.5.0` — **supports the current latest DSH release `0.4.0-rc.1`** (tested on 0.4.0-rc.1; 0.3.x remains supported).

## Three ways to use it

| Usage | Entry point | Changes default behavior? |
|---|---|---|
| One-click enhance in the DSH input box | Web ✨ button | No — keeps the v0.2.0 default prompting and model selection |
| Codex / Antigravity / other MCP agents | `enhance_prompt` tool from `bin/mcp.js` | No — configure the MCP server as needed |
| Terminal / agents without MCP | `bin/enhance-prompt.js` CLI | No — call it on demand |

---

## What problem does it solve?

What you type is often not a prompt but a passing thought — "write me a script to rename files in batch", "how do I fix this error". Given only that sentence, the model has to guess your OS, your rules, and your boundaries; guess wrong and you spend several rounds going back and forth.

This plugin inserts one step before sending: it reads the draft in your input box, hands it to an LLM for a **single-turn rewrite** that expands your intent into actionable constraints, and writes the result back into the input box. You can look it over first — edit it if you're not happy, send it once you are.

It **only rewrites, never executes** — it does not answer the request, call tools, create sessions, or write history. Rewriting happens on your own model routing via DSH's native `ctx.llm.stream()`.

## What it looks like

Input (13 Chinese characters):

```
帮我写个脚本批量重命名文件
```

After clicking ✨ (203 Chinese characters):

```
请帮我写一个用于批量重命名文件的脚本。为准确实现，请先向我确认：使用的操作系统和可运行的脚本环境；
目标文件夹路径及是否处理子文件夹；要匹配的文件类型或文件名规则；具体重命名规则（如查找替换、
添加前后缀、顺序编号、日期、大小写转换等）；是否保留扩展名；重名冲突如何处理；是否需要预览、
确认、备份或撤销。请根据确认结果提供完整脚本、使用说明和示例，并默认先执行预览模式，列出将要
改名的文件及前后名称，避免误改。
```

## Features

- **Lives in the official slot**: a pure icon button (28×28) registered in the host's `conversation.input.right` slot, on the same row as the microphone and to the left of the model selector; position is managed by the host's flex layout, and on narrow screens the whole row wraps so the button never covers the model manager or the send button
- **Tap-friendly on mobile**: visual size 28×28, hit area extended 8px above and below (28×44) without encroaching on its neighbors; `touch-action: manipulation` removes the double-tap zoom delay
- **Single turn, no tools**: goes through `ctx.llm.stream()`, so `tools` is empty by design and the safety boundary is guaranteed by the API itself
- **No history pollution**: creates no session and writes no conversation records — it is just a text rewrite
- **Follows the language**: Chinese in, Chinese out; English in, English out; no language labels
- **Writes back through the official entry point**: prefers the composer's `inputActions.setDraft` (Lexical editor); falls back to the edit command, then to clipboard copy — it never modifies `contenteditable` directly
- **Never overwrites new input**: if the draft changes while the request is in flight, the result is only copied to the clipboard and does not overwrite what you just typed or your file references
- **Visible usage**: right-click the button to see cumulative input/output tokens, call count, and failure count
- **Configurable model**: follows the current session's model selection by default, or you can pin one in the config
- **Cross-agent reuse**: the same package also exports an MCP stdio server and a CLI, so Codex, Antigravity, Claude Code, Cursor, Gemini CLI, and others can call `enhance_prompt` directly without porting the DSH UI

## Installation

### From the plugin marketplace

In DSH, open **Settings → Plugin Marketplace**, search for `dsh-enhance-prompt`, and click install.

> The npm package name is `@geed239/dsh-enhance-prompt` while the repository name stays `dsh-enhance-prompt`; it is normal that the two differ.

### Command-line installation (directly from GitHub)

Before the marketplace lists it, or if you want the latest code on the `main` branch, install directly from the GitHub source:

```sh
dsh plugin --profile web add github:adcx222/dsh-enhance-prompt
```

### Manual installation

1. Clone or extract the repository to `%APPDATA%\dsh-desktop\harness\plugins\dsh-enhance-prompt`
2. Add the following to `dependencies` in `profiles/web/package.json`:

   ```json
   "@geed239/dsh-enhance-prompt": "link:../../plugins/dsh-enhance-prompt"
   ```

3. Add `"@geed239/dsh-enhance-prompt"` to the `dsh.profile.bundles` array in the same file
4. Run `harness\.desktop-bin\pnpm.cmd install`
5. Restart DSH

To uninstall, reverse the steps: remove it from `dsh.profile.bundles` and `dependencies`, run `pnpm install` once, restart, and delete the directory.

## Using it with other agents (Codex / Antigravity / others)

Agents outside DSH do not load the DSH plugin UI. This plugin exposes the same rewriting capability through two generic entry points:

| Entry point | Works with | Notes |
|---|---|---|
| MCP stdio server `bin/mcp.js` | Agents that support MCP, such as Codex, Antigravity, Claude Code, Cursor, Gemini CLI | Provides the `enhance_prompt` and `enhance_prompt_stats` tools for the agent to call |
| CLI `bin/enhance-prompt.js` | Any agent or terminal that can run commands | Outputs only the rewritten text by default; add `--json` for JSON |

The ✨ button in the DSH input box and `POST /enhance-prompt` keep their existing behavior and are unaffected. MCP/CLI does not read the DSH session's model selection and needs a separately configured model endpoint (see below).

### 1. Prepare a model endpoint

Environment variables are recommended (do not put keys in the repository):

| Variable | Description |
|---|---|
| `ENHANCE_PROMPT_API_KEY` | Model API key; you can also use `ENHANCE_PROMPT_API_KEY_ENV` to name which environment variable to read |
| `ENHANCE_PROMPT_BASE_URL` | Endpoint URL; OpenAI-compatible appends `/chat/completions` by default, Anthropic appends `/v1/messages` by default |
| `ENHANCE_PROMPT_MODEL` | Model name |
| `ENHANCE_PROMPT_BACKEND` | `openai` (default, OpenAI-compatible) or `anthropic` |
| `ENHANCE_PROMPT_TARGET` | Default target profile: `generic` / `dsh` / `codex` / `antigravity` / `agent` |

Common keys such as `DEEPSEEK_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, and `OPENROUTER_API_KEY` are also auto-detected. For example, with DeepSeek:

```sh
export ENHANCE_PROMPT_API_KEY="sk-..."
export ENHANCE_PROMPT_BASE_URL="https://api.deepseek.com/v1"
export ENHANCE_PROMPT_MODEL="deepseek-chat"
```

Alternatively, copy `examples/config.json` to `~/.dsh-enhance-prompt/config.json` (on Windows this is usually `%USERPROFILE%\.dsh-enhance-prompt\config.json`) and reference an environment variable with `apiKeyEnv`. Configuration precedence: explicit arguments > environment variables > config file > defaults.

A local OpenAI-compatible service (such as Ollama) can work without a key: `ENHANCE_PROMPT_BASE_URL=http://127.0.0.1:11434/v1 ENHANCE_PROMPT_MODEL=qwen2.5-coder`.

### 2. Codex

Merge the `[mcp_servers.enhance_prompt]` section of `examples/codex.config.toml` into Codex's `config.toml` (usually `~/.codex/config.toml`; on Windows, use your actual `CODEX_HOME`), and point `args` at your actual installation directory:

```toml
[mcp_servers.enhance_prompt]
command = "node"
args = ["D:/path/to/dsh-enhance-prompt/bin/mcp.js"]
env_vars = ["ENHANCE_PROMPT_API_KEY"]
startup_timeout_sec = 20
tool_timeout_sec = 90

[mcp_servers.enhance_prompt.env]
ENHANCE_PROMPT_BASE_URL = "https://api.deepseek.com/v1"
ENHANCE_PROMPT_MODEL = "deepseek-chat"
ENHANCE_PROMPT_TARGET = "codex"
```

`env_vars` passes the `ENHANCE_PROMPT_API_KEY` from your current shell through to the MCP process; you can also use `apiKeyEnv` in the shared config file instead. To verify:

```sh
codex mcp list
```

In Codex, just say "enhance this prompt", or ask it to call the `enhance_prompt` tool (passing `target` as `codex`).

### 3. Antigravity (auto-polish on keywords, then continue executing)

#### Option A: install as an Antigravity plugin (recommended, no secondary UI needed)

Clone this repository to `~/.gemini/config/plugins/dsh-enhance-prompt`:

```sh
git clone https://github.com/adcx222/dsh-enhance-prompt.git ~/.gemini/config/plugins/dsh-enhance-prompt
```

The plugin bundles `plugin.json`, `mcp_config.json`, `hooks.json`, `hooks/pre-invocation.js`, `rules/AGENTS.md`, and `skills/enhance-prompt/SKILL.md`, so **no sidebar or any secondary UI needs to be opened**:

- **Triggered only when keywords are present**: such as "polish the prompt", "help me polish", "optimize the prompt", "enhance the prompt", "rewrite the prompt", "enhance prompt", "polish prompt", etc. Ordinary conversation **will not** trigger it, and content polishing clearly aimed at an article, copy, weekly report, or email will not misfire either.
- **Continues executing automatically after polishing**: on the first model call of the turn (`invocationNum === 0`), the `PreInvocation` hook automatically calls `enhance_prompt` (`target: "antigravity"`) to polish and injects the result into the current conversation; the model then continues working on the task using the polished prompt.
- **Works without an API key**: if no external model key is configured, it automatically falls back to Antigravity's built-in model, polishes according to the `dsh-enhance-prompt` rules first, and then continues executing.
- **Polish only, no execution**: if the message explicitly says "only polish, don't execute" or "do not execute", it outputs only the polished prompt and does not perform the original task.

#### Option B: configure only the headless MCP server

Antigravity App / IDE / CLI can also simply use `mcp_config.json` to connect to `bin/mcp.js`. The global path is `~/.gemini/config/mcp_config.json`, and the workspace path is `.agents/mcp_config.json`. Merge the `mcpServers.enhance-prompt` entry from `examples/antigravity.mcp_config.json` into it:

```json
{
  "mcpServers": {
    "enhance-prompt": {
      "command": "node",
      "args": ["D:/path/to/dsh-enhance-prompt/bin/mcp.js"],
      "env": {
        "ENHANCE_PROMPT_API_KEY": "<your-api-key>",
        "ENHANCE_PROMPT_BASE_URL": "https://api.deepseek.com/v1",
        "ENHANCE_PROMPT_MODEL": "deepseek-chat",
        "ENHANCE_PROMPT_TARGET": "antigravity"
      }
    }
  }
}
```

On the CLI, use `agy mcp list` to confirm it is loaded; you can also replace `ENHANCE_PROMPT_API_KEY` with `ENHANCE_PROMPT_API_KEY_ENV: "DEEPSEEK_API_KEY"` to read the key from the parent process environment and avoid writing it in plaintext in JSON.

### 4. Other agents

Any client that supports stdio MCP can use the same structure (the exact field names depend on the client):

```json
{
  "mcpServers": {
    "enhance-prompt": {
      "command": "node",
      "args": ["D:/path/to/dsh-enhance-prompt/bin/mcp.js"],
      "env": {
        "ENHANCE_PROMPT_API_KEY": "<your-api-key>",
        "ENHANCE_PROMPT_BASE_URL": "https://api.deepseek.com/v1",
        "ENHANCE_PROMPT_MODEL": "deepseek-chat",
        "ENHANCE_PROMPT_TARGET": "agent"
      }
    }
  }
}
```

MCP tools:

- `enhance_prompt`: takes `{ "text": "...", "target": "codex" }` and returns the rewritten prompt; it only rewrites, never executes.
- `enhance_prompt_stats`: returns cumulative call/token statistics.

Agents without MCP support can call the CLI directly:

```sh
node bin/enhance-prompt.js --target codex "把这个脚本改成支持子目录"
node bin/enhance-prompt.js --json --target antigravity "给项目补测试"
echo "草稿" | node bin/enhance-prompt.js --stdin
node bin/enhance-prompt.js --check
```

`--check` only validates the configuration; it does not call the model and does not print the API key.

### 5. Target profiles

| target | Effect |
|---|---|
| `generic` (default) | Keeps the original prompt, appends no agent guidance |
| `dsh` | Same as `generic`; used by default for the DSH entry point |
| `codex` | Appends Codex-oriented guidance: repository/file/command context, acceptance criteria, and verification steps |
| `antigravity` | Appends Antigravity-oriented guidance: workspace/file/artifact context, constraints, and verification steps |
| `agent` | Generic coding-agent guidance; aliases such as `claude`, `cursor`, `gemini`, and `copilot` map here |

Target profiles only append guidance; they do not change the core constraints of "rewrite only, do not answer, do not fabricate".

### 6. Cross-agent limitations

- MCP/CLI requires its own model endpoint configuration; the DSH model selection is not synced automatically.
- MCP/CLI statistics are written to `~/.dsh-enhance-prompt/stats.json` (changeable via `ENHANCE_PROMPT_STATS_FILE`); the DSH input box still writes to `stats.json` in the plugin directory — the two are counted separately.
- MCP/CLI only rewrites the prompt and never writes the result back into any agent's input box; the calling agent or the user decides what to do with it.
- Non-local endpoints require an API key; local OpenAI-compatible services (localhost/127.0.0.1) work without one.

## Configuration

Configuration lives under `config` in `cordis.patch.yml`:

```yaml
- insert:
    - id: enhance-prompt
      name: '@geed239/dsh-enhance-prompt'
      config:
        provider: ''
        model: ''
        maxTokens: 8192
        timeoutMs: 60000
        maxInputChars: 5000
```

| Field | Default | Description |
|---|---|---|
| `provider` | empty | Model provider; leave empty to follow the current session's model selection |
| `model` | empty | Model name; leave empty for the same behavior |
| `maxTokens` | `8192` | Output limit for a single rewrite; reasoning models count their thinking tokens against this too, so too small a value can leave you without the actual text |
| `timeoutMs` | `60000` | Request timeout |
| `maxInputChars` | `5000` | Maximum draft length; longer drafts are rejected outright so a call is not wasted |

`provider` / `model` are resolved in this order: request body → current session selection → configuration. If neither can be resolved, the endpoint returns `code: no_model` instead of requesting with an empty model name.

## How it works

```
Browser side lib/client.js            Host side lib/index.js
─────────────────────────            ────────────────────────
Register slot conversation.input.right
   ↓  (host renders the ✨ button, same row as the model selector)
   ↓  click
Read draft (composer projection, including @ file references)
   ↓
POST /enhance-prompt  ───────────────▶  validate length / resolve provider+model
{ text }                                    ↓
                                       ctx.llm.stream() single turn, no tools
                                            ↓
                                       assemble text block, strip wrapping quotes
                                            ↓
                                       record token usage → stats.json
   ◀──────────────────────────────────  { success, text, tokens }
   ↓
inputActions.setDraft writes back (Lexical)
```

The button prefers the official slot `conversation.input.right` (a list slot, registered with `id: "enhance-prompt"` and `order: 10`). Only when the host has no `slots` service, `react` is unavailable, or slot registration throws (older hosts) does it fall back after 1.5 seconds to the legacy DOM approach: find the composer card and `insertAdjacentElement` a button to the left of the send/stop button. Both paths share the same read-draft / request / write-back logic.

The host side registers the exact route `POST /enhance-prompt` on `webServer`, while `GET` returns cumulative statistics. The route is registered/released with the plugin lifecycle via `ctx.effect`; on live reload it waits for the old route to be released before retrying registration, so a `duplicate exact route` error cannot wedge the endpoint.

The DSH host side, MCP, and CLI share the prompt templates, input validation, target profiles, configuration parsing, and statistics logic in `lib/core.js`; DSH still goes through `ctx.llm.stream()` with the current session's model, while MCP/CLI use their own configured OpenAI-compatible or Anthropic endpoints. The two paths do not affect each other.

## Prompt design

The system prompt used for rewriting is deliberately narrow:

```
- Do not answer the request; only rewrite it.
- Do not invent technologies, tools, or facts.
- Reply in the input's language, with no labels.
- Chinese output: 200-350 characters. English: 300-450 characters.
- Output only the rewritten prompt.
```

It is narrow for a reason: once it is allowed to "helpfully answer", it starts fabricating tech stacks and facts you never mentioned, and the rewrite ends up further off than the original draft. The character ranges keep the output specific enough without bloating into a requirements document.

The default `generic` / `dsh` profiles use the text above verbatim; only when `codex`, `antigravity`, or `agent` is explicitly specified is the corresponding agent guidance appended, with the core constraints unchanged.

## Known limitations

- **Slot first, DOM fallback**: normally the button is rendered by the host slot (`conversation.input.right`) and its position follows the host layout; only old hosts without the `slots` service fall back to DOM insertion (which relies on the composer structure: editor + send button + file input), and an upstream redesign may then break the selectors so the button does not appear (without throwing an error).
- **Mobile layout**: in narrow containers (≤560px) the host wraps the entire toolbar and the button moves with the row, never overlapping the model manager, microphone, or send button; tested with headless Chrome at 390×844 / 360×844 / 320×844 (common mobile web widths), where `elementFromPoint` hit-testing always landed on the button itself.
- **Write-back prefers the official InputActions**: `inputActions.setDraft` is Lexical's whole-draft replacement entry point; only when that service is unavailable does it fall back to `execCommand('selectAll')`, and it no longer writes `textContent` directly, avoiding editor state drifting out of sync with the DOM and breaking the input box or file references.
- **No overwriting new input during enhancement**: if you keep typing or adding files while the request is in flight, the result is only copied to the clipboard and does not overwrite the current draft.
- **Statistics are local files**: the DSH entry writes `stats.json` in the plugin directory; MCP/CLI writes `~/.dsh-enhance-prompt/stats.json` by default, changeable with `ENHANCE_PROMPT_STATS_FILE`. The two are counted separately and neither is part of any cloud metering.
- **One draft at a time**: only the current draft in the input box is processed; selected fragments are not handled separately.
- **Data flow**: when you click the button, the current draft is sent with that single rewrite request to the model you selected (or configured), with the same data boundary as asking normally in the same session; the plugin itself does not upload or persist the draft and only writes token usage into local `stats.json`.

## Development

The repository has no build step; files under `lib/` and `bin/` are the artifacts:

- `lib/index.js` — host side (ESM, depends on `BlockAssembler` / `createUserMessage` from `@deepseek-ai/dsh-llm`)
- `lib/client.js` — browser side (`window.__ModuleLoader__.load` module wrapper)
- `lib/core.js` — cross-agent shared core (prompts, target profiles, configuration, OpenAI/Anthropic requests, statistics)
- `lib/cli.js` / `bin/enhance-prompt.js` — CLI entry point
- `lib/mcp.js` / `bin/mcp.js` — MCP stdio server exposing `enhance_prompt` / `enhance_prompt_stats`
- `examples/` — Codex, Antigravity, generic MCP, and shared configuration examples
- `test/` — `node:test` unit and integration tests (CLI and MCP use a local mock endpoint)
- `cordis.patch.yml` — bundle patch that registers the plugin entry

After making changes, restart DSH or wait for HMR to recompose.

Run the tests (no dependencies to install):

```sh
npm test
```

### Dependency boundary (important)

`@deepseek-ai/*` packages ship with the DSH host. This plugin declares only an acceptable range in `peerDependencies` — **do not add them to `dependencies`, and do not `npm install` them in the plugin directory**:

- The host's module fallback resolution (`resources/host-module-fallback.mjs`) uses the same package from the DSH installation directory when resolution in the plugin directory fails. So the plugin directory **should not** contain `node_modules`.
- Once `node_modules/@deepseek-ai/*` exists in the plugin directory, Node prefers the local copy, and the same process ends up with two copies of `dsh-llm` / `cordis` / `schemastery`. When `cordis`'s Context / Service identity diverges from the host's, service injection fails or behaves oddly; `dsh-llm` message and chunk classes may also run into identity checks across copies.
- Declaring only `peerDependencies` has another benefit: the plugin always follows the host's copy, so upgrading DSH never leaves the plugin on an old version while the host runs a new one.

If you need TypeScript types or local debugging, put versions in `devDependencies` and install temporarily; delete `node_modules` when done and do not let it stay in the runtime directory.

## License

[MIT](LICENSE)
