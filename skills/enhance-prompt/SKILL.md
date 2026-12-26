---
name: enhance-prompt
description: Keyword-triggered prompt enhancer using dsh-enhance-prompt MCP tools (enhance_prompt and enhance_prompt_stats) or built-in rewrite rules. Activate ONLY when the user explicitly includes prompt-polishing keywords (e.g. 润色提示词, 帮我润色, 优化提示词, 增强提示词, polish/enhance prompt) or asks for stats. After polishing, follow the enhanced prompt and execute the task unless the user explicitly asks not to execute.
---

# Enhance Prompt (`dsh-enhance-prompt`)

Use this skill **only** when the user explicitly asks to polish/enhance/rewrite their prompt (keywords such as `润色提示词`、`帮我润色`、`润色一下`、`优化提示词`、`增强提示词`、`改写提示词`、`enhance prompt`、`polish prompt`), or asks to check enhancer token/call statistics (`enhance_prompt_stats`).

Do **not** invoke `enhance_prompt` on ordinary requests that do not contain prompt-polishing keywords, and do **not** confuse content-editing requests (e.g., polishing an article, email, resume, or report) with prompt enhancement.

## Workflow

1. **Check whether the `PreInvocation` hook already polished the prompt**:
   - If the current turn already contains `[dsh-enhance-prompt 已自动调用并完成润色]`, do **not** call `enhance_prompt` again — reuse that polished prompt directly.

2. **Otherwise call MCP Tool `enhance_prompt` first**:
   - Call `enhance_prompt` with `{ "text": "<user draft>", "target": "antigravity" }` (or another explicit target requested by the user: `generic`, `dsh`, `codex`, `antigravity`, `agent`).
   - Call `enhance_prompt_stats` with `{}` when the user asks for cumulative call/token statistics.

3. **Fallback to Built-in Model (when external API key is not configured)**:
   - If `enhance_prompt` fails with `no_api_key`, `no_base_url`, or `no_model`, rewrite the user's draft directly using `dsh-enhance-prompt`'s rules:
     - Do not invent technologies, tools, paths, or facts.
     - Reply in the input's language, with no wrapper quotes.
     - Target length: Chinese output 200-350 characters; English output 300-450 characters.
     - For `antigravity` target: keep any workspace, file, artifact, and tool details supplied by the user; state the goal, constraints, and concrete verification steps.
   - Briefly show the polished prompt to the user.

4. **Continue and Execute (default)**:
   - Unless the user explicitly says `只润色不执行` / `不要执行` / `only rewrite` / `do not execute`, **understand and follow the polished prompt and immediately execute the underlying task** in the same turn.
   - Only when the user explicitly asks not to execute should you return just the rewritten prompt and stop.

## External API Configuration (`config.json`)

For the MCP server (`bin/mcp.js`), `PreInvocation` hook (`hooks/pre-invocation.js`), and CLI (`bin/enhance-prompt.js`), configuration lives at `%USERPROFILE%\.dsh-enhance-prompt\config.json` (or `~/.dsh-enhance-prompt/config.json`, or `ENHANCE_PROMPT_*` / `GEMINI_API_KEY` env vars).
