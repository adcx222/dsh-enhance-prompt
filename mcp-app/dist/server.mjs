// src/server.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPrompt,
  defaultConfigFile,
  defaultStatsFile,
  enhanceWithFetch,
  loadConfigFile,
  loadStats,
  normalizeBackend,
  normalizeTarget,
  resolveConfig,
  resolveEndpoint,
  TARGETS
} from "../../lib/core.js";
var __dirname = path.dirname(fileURLToPath(import.meta.url));
var APP_URI = "ui://enhance-prompt/app.html";
var APP_HTML_PATH = path.resolve(
  process.env.ENHANCE_PROMPT_APP_HTML || path.join(__dirname, "app.html")
);
var MAX_HISTORY_ITEMS = 50;
var PACKAGE_VERSION = readPackageVersion();
function readPackageVersion() {
  try {
    const pkgPath = path.resolve(__dirname, "..", "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    return typeof pkg.version === "string" ? pkg.version : "0.3.0";
  } catch {
    return "0.3.0";
  }
}
function getHistoryFile() {
  if (process.env.ENHANCE_PROMPT_HISTORY_FILE) {
    return process.env.ENHANCE_PROMPT_HISTORY_FILE;
  }
  return path.join(path.dirname(defaultConfigFile()), "history.json");
}
function loadHistory() {
  const file = getHistoryFile();
  try {
    if (!existsSync(file)) return [];
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(parsed?.items)) {
      return parsed.items.slice(0, MAX_HISTORY_ITEMS);
    }
    if (Array.isArray(parsed)) {
      return parsed.slice(0, MAX_HISTORY_ITEMS);
    }
  } catch {
  }
  return [];
}
function writeJsonAtomic(file, data) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, JSON.stringify(data, null, 2), "utf8");
  renameSync(temp, file);
}
function appendHistory(item) {
  const entry = {
    ...item,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const next = [entry, ...loadHistory()].slice(0, MAX_HISTORY_ITEMS);
  try {
    writeJsonAtomic(getHistoryFile(), { items: next });
  } catch {
  }
  return next;
}
function getSafeConfigSummary() {
  let configFile = defaultConfigFile();
  let statsFile = defaultStatsFile();
  let resolved;
  let fileConfig = {};
  let configError = null;
  try {
    resolved = resolveConfig({});
    configFile = resolved.configFile;
    statsFile = resolved.statsFile;
    try {
      fileConfig = loadConfigFile(configFile);
    } catch {
      fileConfig = {};
    }
  } catch (err) {
    configError = err instanceof Error ? err.message : String(err);
    resolved = {
      backend: "openai",
      baseUrl: "",
      apiKey: "",
      apiKeyEnv: "",
      model: "",
      target: "antigravity",
      maxTokens: 8192,
      timeoutMs: 6e4,
      maxInputChars: 5e3,
      headers: {},
      configFile,
      statsFile
    };
  }
  let ready = false;
  let readinessError = configError;
  if (!configError) {
    try {
      resolveEndpoint(resolved);
      ready = true;
    } catch (err) {
      readinessError = err instanceof Error ? err.message : String(err);
    }
  }
  const fileHasApiKey = typeof fileConfig.apiKey === "string" && fileConfig.apiKey.trim().length > 0;
  const apiKeySource = fileHasApiKey ? "config" : resolved.apiKey ? "env" : "none";
  return {
    ready,
    readinessError,
    config: {
      backend: resolved.backend,
      baseUrl: resolved.baseUrl,
      model: resolved.model,
      target: resolved.target,
      maxTokens: resolved.maxTokens,
      timeoutMs: resolved.timeoutMs,
      maxInputChars: resolved.maxInputChars,
      apiKeyEnv: resolved.apiKeyEnv || "",
      apiKeyConfigured: Boolean(resolved.apiKey),
      apiKeySource,
      configFile,
      statsFile,
      platform: os.platform()
    }
  };
}
function getFullState(extra = {}) {
  const { ready, readinessError, config } = getSafeConfigSummary();
  const stats = loadStats(config.statsFile);
  const history = loadHistory();
  return {
    ready,
    readinessError,
    config,
    stats,
    history,
    targets: [...TARGETS],
    ...extra
  };
}
function buildFallbackPromptText(input, target) {
  const prompt = buildPrompt(input, normalizeTarget(target || "antigravity"));
  return [
    prompt.system,
    "",
    "USER INPUT:",
    input.trim(),
    "",
    "\u8BF7\u4EC5\u8F93\u51FA\u6539\u5199\u540E\u7684\u63D0\u793A\u8BCD\u6B63\u6587\uFF0C\u4E0D\u8981\u56DE\u7B54\u539F\u95EE\u9898\uFF0C\u4E5F\u4E0D\u8981\u6267\u884C\u539F\u4EFB\u52A1\u3002"
  ].join("\n");
}
function errorResult(message, code) {
  return {
    isError: true,
    content: [{ type: "text", text: String(message) }],
    structuredContent: {
      success: false,
      code,
      error: String(message)
    }
  };
}
var server = new McpServer({
  name: "dsh-enhance-prompt",
  version: PACKAGE_VERSION
});
registerAppTool(
  server,
  "open_enhance_prompt",
  {
    title: "\u63D0\u793A\u8BCD\u589E\u5F3A",
    description: "\u6253\u5F00\u63D0\u793A\u8BCD\u589E\u5F3A\u9762\u677F\uFF08\u5DE6\u4FA7\u680F\u4E0E\u4FA7\u8FB9\u9762\u677F\uFF09\uFF0C\u628A\u968F\u624B\u5199\u7684\u8349\u7A3F\u4E00\u952E\u6539\u5199\u4E3A\u7ED3\u6784\u6E05\u6670\u3001\u7EA6\u675F\u660E\u786E\u7684\u63D0\u793A\u8BCD\uFF0C\u5E76\u652F\u6301\u914D\u7F6E\u6A21\u578B\u3001\u5386\u53F2\u8BB0\u5F55\u4E0E token \u7EDF\u8BA1\u3002",
    inputSchema: {
      initialDraft: z.string().optional().describe("Optional draft text to preload in the editor."),
      target: z.enum(["generic", "dsh", "codex", "antigravity", "agent"]).optional().describe("Optional target profile to preselect.")
    },
    annotations: { readOnlyHint: true },
    _meta: {
      ui: { resourceUri: APP_URI },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "global", title: "\u63D0\u793A\u8BCD\u589E\u5F3A" },
          { type: "aux_pane", title: "\u63D0\u793A\u8BCD\u589E\u5F3A" }
        ]
      }
    }
  },
  async (args) => {
    const state = getFullState({
      initialDraft: typeof args?.initialDraft === "string" ? args.initialDraft : void 0,
      initialTarget: typeof args?.target === "string" ? normalizeTarget(args.target) : void 0
    });
    const statusText = state.ready ? `\u63D0\u793A\u8BCD\u589E\u5F3A\u9762\u677F\u5DF2\u6253\u5F00\uFF08\u6A21\u578B\uFF1A${state.config.model}\uFF0C\u76EE\u6807\uFF1A${state.config.target}\uFF09\u3002` : `\u63D0\u793A\u8BCD\u589E\u5F3A\u9762\u677F\u5DF2\u6253\u5F00\uFF08\u5F53\u524D\u672A\u914D\u7F6E\u5916\u90E8 API Key\uFF0C\u53EF\u5728\u9762\u677F\u300C\u914D\u7F6E\u300D\u586B\u5199\u6216\u76F4\u63A5\u590D\u5236\u6DA6\u8272\u6307\u4EE4\u7ED9\u5BF9\u8BDD\uFF09\u3002`;
    return {
      content: [{ type: "text", text: statusText }],
      structuredContent: state
    };
  }
);
server.registerTool(
  "enhance_prompt",
  {
    title: "\u589E\u5F3A\u63D0\u793A\u8BCD",
    description: "Rewrite a rough draft into a clearer, more specific prompt for the target agent. Use this when the user asks to enhance, polish, or expand a prompt. It only rewrites the prompt and does not execute the request.",
    inputSchema: {
      text: z.string().describe("The original draft to rewrite."),
      target: z.enum(["generic", "dsh", "codex", "antigravity", "agent"]).optional().describe(
        "Target agent profile. codex and antigravity add agent-specific guidance; generic/dsh keep the original DSH prompt behavior."
      )
    }
  },
  async (args) => {
    const text = typeof args.text === "string" ? args.text : "";
    if (text.trim() === "") return errorResult("text is required", "empty_input");
    const startedAt = Date.now();
    const result = await enhanceWithFetch(text, { target: args.target });
    const elapsedMs = Date.now() - startedAt;
    if (!result.ok) {
      return errorResult(result.error, result.code);
    }
    appendHistory({
      target: result.target,
      input: text.trim(),
      output: result.text,
      model: result.model,
      backend: result.backend,
      tokens: result.tokens,
      inputChars: text.trim().length,
      outputChars: result.text.length,
      elapsedMs
    });
    return {
      content: [{ type: "text", text: result.text }],
      structuredContent: {
        success: true,
        text: result.text,
        chars: result.text.length,
        target: result.target,
        backend: result.backend,
        model: result.model,
        tokens: result.tokens,
        elapsedMs,
        cumulative: result.cumulative
      }
    };
  }
);
server.registerTool(
  "enhance_prompt_stats",
  {
    title: "\u589E\u5F3A\u7EDF\u8BA1",
    description: "Read cumulative token and call statistics for this prompt enhancer.",
    annotations: { readOnlyHint: true }
  },
  async () => {
    let statsFile = defaultStatsFile();
    try {
      statsFile = resolveConfig({}).statsFile;
    } catch {
    }
    const stats = loadStats(statsFile);
    return {
      content: [{ type: "text", text: JSON.stringify(stats, null, 2) }],
      structuredContent: stats
    };
  }
);
server.registerTool(
  "app_get_state",
  {
    title: "\u8BFB\u53D6\u9762\u677F\u72B6\u6001",
    description: "App-only: get masked config status, stats, and history.",
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ["app"] } }
  },
  async () => {
    const state = getFullState();
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: state
    };
  }
);
server.registerTool(
  "app_enhance",
  {
    title: "\u9762\u677F\u4E00\u952E\u589E\u5F3A",
    description: "App-only: run prompt enhancement and return updated history and stats.",
    inputSchema: {
      text: z.string(),
      target: z.enum(["generic", "dsh", "codex", "antigravity", "agent"]).optional()
    },
    _meta: { ui: { visibility: ["app"] } }
  },
  async (args) => {
    const text = typeof args.text === "string" ? args.text : "";
    const startedAt = Date.now();
    const result = await enhanceWithFetch(text, { target: args.target });
    const elapsedMs = Date.now() - startedAt;
    if (!result.ok) {
      const { ready: ready2, readinessError: readinessError2, config: config2 } = getSafeConfigSummary();
      return {
        isError: false,
        content: [{ type: "text", text: result.error }],
        structuredContent: {
          success: false,
          code: result.code,
          error: result.error,
          ready: ready2,
          readinessError: readinessError2,
          config: config2,
          stats: result.cumulative,
          history: loadHistory()
        }
      };
    }
    const history = appendHistory({
      target: result.target,
      input: text.trim(),
      output: result.text,
      model: result.model,
      backend: result.backend,
      tokens: result.tokens,
      inputChars: text.trim().length,
      outputChars: result.text.length,
      elapsedMs
    });
    const { ready, readinessError, config } = getSafeConfigSummary();
    return {
      content: [{ type: "text", text: result.text }],
      structuredContent: {
        success: true,
        text: result.text,
        chars: result.text.length,
        inputChars: text.trim().length,
        target: result.target,
        backend: result.backend,
        model: result.model,
        tokens: result.tokens,
        elapsedMs,
        ready,
        readinessError,
        config,
        stats: result.cumulative,
        history
      }
    };
  }
);
server.registerTool(
  "app_build_fallback_prompt",
  {
    title: "\u751F\u6210\u514D Key \u6DA6\u8272\u6307\u4EE4",
    description: "App-only: wrap a draft with dsh-enhance-prompt instructions for built-in chat.",
    inputSchema: {
      text: z.string(),
      target: z.enum(["generic", "dsh", "codex", "antigravity", "agent"]).optional()
    },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ["app"] } }
  },
  async (args) => {
    const promptText = buildFallbackPromptText(args.text, args.target);
    return {
      content: [{ type: "text", text: promptText }],
      structuredContent: { success: true, text: promptText }
    };
  }
);
server.registerTool(
  "app_save_config",
  {
    title: "\u4FDD\u5B58\u914D\u7F6E",
    description: "App-only: update ~/.dsh-enhance-prompt/config.json safely without returning raw keys.",
    inputSchema: {
      backend: z.enum(["openai", "anthropic"]).optional(),
      baseUrl: z.string().optional(),
      model: z.string().optional(),
      target: z.enum(["generic", "dsh", "codex", "antigravity", "agent"]).optional(),
      maxTokens: z.number().int().positive().max(65536).optional(),
      timeoutMs: z.number().int().positive().max(3e5).optional(),
      maxInputChars: z.number().int().positive().max(5e4).optional(),
      apiKeyEnv: z.string().optional(),
      apiKey: z.string().optional(),
      clearApiKey: z.boolean().optional()
    },
    _meta: { ui: { visibility: ["app"] } }
  },
  async (args) => {
    const configFile = defaultConfigFile();
    let existing = {};
    try {
      existing = loadConfigFile(configFile);
    } catch {
      existing = {};
    }
    const next = { ...existing };
    if (args.backend !== void 0) next.backend = normalizeBackend(args.backend);
    if (args.baseUrl !== void 0) next.baseUrl = args.baseUrl.trim();
    if (args.model !== void 0) next.model = args.model.trim();
    if (args.target !== void 0) next.target = normalizeTarget(args.target);
    if (args.maxTokens !== void 0) next.maxTokens = args.maxTokens;
    if (args.timeoutMs !== void 0) next.timeoutMs = args.timeoutMs;
    if (args.maxInputChars !== void 0) next.maxInputChars = args.maxInputChars;
    if (args.apiKeyEnv !== void 0) next.apiKeyEnv = args.apiKeyEnv.trim();
    if (args.clearApiKey === true) {
      next.apiKey = "";
    } else if (typeof args.apiKey === "string" && args.apiKey.trim() !== "") {
      next.apiKey = args.apiKey.trim();
    }
    try {
      writeJsonAtomic(configFile, next);
      const state = getFullState({ saved: true });
      return {
        content: [{ type: "text", text: "\u914D\u7F6E\u5DF2\u4FDD\u5B58" }],
        structuredContent: state
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return errorResult(`\u4FDD\u5B58\u914D\u7F6E\u5931\u8D25: ${msg}`, "save_config_error");
    }
  }
);
server.registerTool(
  "app_delete_history",
  {
    title: "\u5220\u9664\u5355\u6761\u5386\u53F2",
    description: "App-only: remove one entry from history.json.",
    inputSchema: { id: z.string() },
    _meta: { ui: { visibility: ["app"] } }
  },
  async (args) => {
    const next = loadHistory().filter((item) => item.id !== args.id);
    try {
      writeJsonAtomic(getHistoryFile(), { items: next });
    } catch {
    }
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: { history: next }
    };
  }
);
server.registerTool(
  "app_clear_history",
  {
    title: "\u6E05\u7A7A\u5386\u53F2\u8BB0\u5F55",
    description: "App-only: clear prompt enhancement history list.",
    _meta: { ui: { visibility: ["app"] } }
  },
  async () => {
    try {
      writeJsonAtomic(getHistoryFile(), { items: [] });
    } catch {
    }
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: { history: [] }
    };
  }
);
registerAppResource(
  server,
  "Enhance Prompt UI",
  APP_URI,
  {
    description: "DSH \u63D0\u793A\u8BCD\u589E\u5F3A\u4EA4\u4E92\u754C\u9762\uFF08\u5DE6\u4FA7\u680F\u4E0E\u4FA7\u8FB9\u9762\u677F\uFF09",
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: { prefersBorder: false }
    }
  },
  async () => {
    const html = readFileSync(APP_HTML_PATH, "utf8");
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: { prefersBorder: false }
          }
        }
      ]
    };
  }
);
var transport = new StdioServerTransport();
await server.connect(transport);
