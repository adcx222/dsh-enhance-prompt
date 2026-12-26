---
name: enhance-prompt
description: Rewrite a rough prompt draft into a clearer, structured prompt using the dsh-enhance-prompt MCP tools (enhance_prompt and enhance_prompt_stats), CLI, or built-in rewrite rules. Use when the user asks to enhance, polish, rewrite, or expand a prompt, or view enhancer token/call stats.
---

# Enhance Prompt (`dsh-enhance-prompt`)

Use this skill when the user wants to rewrite or polish a prompt draft without executing the underlying request yet, or check usage statistics.

## Workflow

0. **Interactive Sidebar / Side Pane UI (`open_enhance_prompt`)**:
   - The plugin also provides an interactive MCP App panel in the left sidebar (`global`) and side pane (`aux_pane`) titled **提示词增强**.
   - Call `open_enhance_prompt` (with optional `initialDraft` and `target`) when the user asks to open the prompt enhancer panel.

1. **Try MCP Tool first (when external API key is configured)**:
   - Call `enhance_prompt` with `{ "text": "<user draft>", "target": "antigravity" }` (or another explicit target requested by the user: `generic`, `dsh`, `codex`, `antigravity`, `agent`).
   - Call `enhance_prompt_stats` with `{}` when the user asks for cumulative call/token statistics.
   - Return the rewritten prompt directly to the user; do **not** execute the rewritten task unless the user asks afterwards.

2. **Fallback to Built-in Antigravity Model (when no external API key is configured)**:
   - If `enhance_prompt` fails with `no_api_key`, `no_base_url`, or `no_model` (or if the user wants to use Antigravity's built-in Gemini session without an external API key), perform the rewrite directly following `dsh-enhance-prompt`'s exact rules:
     - Do not answer the request; only rewrite it.
     - Do not invent technologies, tools, paths, or facts.
     - Reply in the input's language, with no labels or wrapper quotes.
     - Target length: Chinese output 200-350 characters; English output 300-450 characters.
     - For `antigravity` target: keep any workspace, file, artifact, and tool details supplied by the user; state the goal, constraints, and concrete verification steps.
     - Output only the rewritten prompt (unless the user explicitly asked for extra explanation).

## External API Configuration (`config.json`)

For the MCP server (`bin/mcp.js`) and CLI (`bin/enhance-prompt.js`), configuration lives at `%USERPROFILE%\.dsh-enhance-prompt\config.json` (or `ENHANCE_PROMPT_*` / `GEMINI_API_KEY` env vars).
