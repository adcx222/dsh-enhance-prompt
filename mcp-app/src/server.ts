import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
  TARGETS,
} from '../../lib/core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://enhance-prompt/app.html';
const APP_HTML_PATH = path.resolve(
  process.env.ENHANCE_PROMPT_APP_HTML || path.join(__dirname, 'app.html'),
);
const MAX_HISTORY_ITEMS = 50;

const PACKAGE_VERSION = readPackageVersion();

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, '..', '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.3.0';
  } catch {
    return '0.3.0';
  }
}

interface HistoryItem {
  id: string;
  createdAt: string;
  target: string;
  input: string;
  output: string;
  model: string;
  backend: string;
  tokens: { input: number | null; output: number | null } | null;
  inputChars: number;
  outputChars: number;
  elapsedMs?: number;
}

function getHistoryFile(): string {
  if (process.env.ENHANCE_PROMPT_HISTORY_FILE) {
    return process.env.ENHANCE_PROMPT_HISTORY_FILE;
  }
  return path.join(path.dirname(defaultConfigFile()), 'history.json');
}

function loadHistory(): HistoryItem[] {
  const file = getHistoryFile();
  try {
    if (!existsSync(file)) return [];
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (Array.isArray(parsed?.items)) {
      return parsed.items.slice(0, MAX_HISTORY_ITEMS) as HistoryItem[];
    }
    if (Array.isArray(parsed)) {
      return parsed.slice(0, MAX_HISTORY_ITEMS) as HistoryItem[];
    }
  } catch {
    // Ignore corrupt history file
  }
  return [];
}

function writeJsonAtomic(file: string, data: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8');
  renameSync(temp, file);
}

function appendHistory(item: Omit<HistoryItem, 'id' | 'createdAt'>): HistoryItem[] {
  const entry: HistoryItem = {
    ...item,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  };
  const next = [entry, ...loadHistory()].slice(0, MAX_HISTORY_ITEMS);
  try {
    writeJsonAtomic(getHistoryFile(), { items: next });
  } catch {
    // Non-fatal if history cannot be persisted
  }
  return next;
}

function getSafeConfigSummary() {
  let configFile = defaultConfigFile();
  let statsFile = defaultStatsFile();
  let resolved: ReturnType<typeof resolveConfig>;
  let fileConfig: Record<string, unknown> = {};
  let configError: string | null = null;

  try {
    resolved = resolveConfig({});
    configFile = resolved.configFile;
    statsFile = resolved.statsFile;
    try {
      fileConfig = loadConfigFile(configFile) as Record<string, unknown>;
    } catch {
      fileConfig = {};
    }
  } catch (err) {
    configError = err instanceof Error ? err.message : String(err);
    resolved = {
      backend: 'openai',
      baseUrl: '',
      apiKey: '',
      apiKeyEnv: '',
      model: '',
      target: 'antigravity',
      maxTokens: 8192,
      timeoutMs: 60000,
      maxInputChars: 5000,
      headers: {},
      configFile,
      statsFile,
    };
  }

  let ready = false;
  let readinessError: string | null = configError;
  if (!configError) {
    try {
      resolveEndpoint(resolved);
      ready = true;
    } catch (err) {
      readinessError = err instanceof Error ? err.message : String(err);
    }
  }

  const fileHasApiKey =
    typeof fileConfig.apiKey === 'string' && fileConfig.apiKey.trim().length > 0;
  const apiKeySource = fileHasApiKey
    ? 'config'
    : resolved.apiKey
      ? 'env'
      : 'none';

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
      apiKeyEnv: resolved.apiKeyEnv || '',
      apiKeyConfigured: Boolean(resolved.apiKey),
      apiKeySource,
      configFile,
      statsFile,
      platform: os.platform(),
    },
  };
}

function getFullState(extra: Record<string, unknown> = {}) {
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
    ...extra,
  };
}

function buildFallbackPromptText(input: string, target?: string): string {
  const prompt = buildPrompt(input, normalizeTarget(target || 'antigravity'));
  return [
    prompt.system,
    '',
    'USER INPUT:',
    input.trim(),
    '',
    '请仅输出改写后的提示词正文，不要回答原问题，也不要执行原任务。',
  ].join('\n');
}

function errorResult(message: string, code: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: String(message) }],
    structuredContent: {
      success: false,
      code,
      error: String(message),
    },
  };
}

const server = new McpServer({
  name: 'dsh-enhance-prompt',
  version: PACKAGE_VERSION,
});

// 1. UI Launcher Tool — visible in left sidebar (global) and side pane "+" menu (aux_pane)
registerAppTool(
  server,
  'open_enhance_prompt',
  {
    title: '提示词增强',
    description:
      '打开提示词增强面板（左侧栏与侧边面板），把随手写的草稿一键改写为结构清晰、约束明确的提示词，并支持配置模型、历史记录与 token 统计。',
    inputSchema: {
      initialDraft: z.string().optional().describe('Optional draft text to preload in the editor.'),
      target: z
        .enum(['generic', 'dsh', 'codex', 'antigravity', 'agent'])
        .optional()
        .describe('Optional target profile to preselect.'),
    },
    annotations: { readOnlyHint: true },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: '提示词增强' },
          { type: 'aux_pane', title: '提示词增强' },
        ],
      },
    },
  },
  async (args) => {
    const state = getFullState({
      initialDraft: typeof args?.initialDraft === 'string' ? args.initialDraft : undefined,
      initialTarget: typeof args?.target === 'string' ? normalizeTarget(args.target) : undefined,
    });
    const statusText = state.ready
      ? `提示词增强面板已打开（模型：${state.config.model}，目标：${state.config.target}）。`
      : `提示词增强面板已打开（当前未配置外部 API Key，可在面板「配置」填写或直接复制润色指令给对话）。`;
    return {
      content: [{ type: 'text' as const, text: statusText }],
      structuredContent: state,
    };
  },
);

// 2. Original public tool: enhance_prompt
server.registerTool(
  'enhance_prompt',
  {
    title: '增强提示词',
    description:
      'Rewrite a rough draft into a clearer, more specific prompt for the target agent. Use this when the user asks to enhance, polish, or expand a prompt. It only rewrites the prompt and does not execute the request.',
    inputSchema: {
      text: z.string().describe('The original draft to rewrite.'),
      target: z
        .enum(['generic', 'dsh', 'codex', 'antigravity', 'agent'])
        .optional()
        .describe(
          'Target agent profile. codex and antigravity add agent-specific guidance; generic/dsh keep the original DSH prompt behavior.',
        ),
    },
  },
  async (args) => {
    const text = typeof args.text === 'string' ? args.text : '';
    if (text.trim() === '') return errorResult('text is required', 'empty_input');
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
      elapsedMs,
    });
    return {
      content: [{ type: 'text' as const, text: result.text }],
      structuredContent: {
        success: true,
        text: result.text,
        chars: result.text.length,
        target: result.target,
        backend: result.backend,
        model: result.model,
        tokens: result.tokens,
        elapsedMs,
        cumulative: result.cumulative,
      },
    };
  },
);

// 3. Original public tool: enhance_prompt_stats
server.registerTool(
  'enhance_prompt_stats',
  {
    title: '增强统计',
    description: 'Read cumulative token and call statistics for this prompt enhancer.',
    annotations: { readOnlyHint: true },
  },
  async () => {
    let statsFile = defaultStatsFile();
    try {
      statsFile = resolveConfig({}).statsFile;
    } catch {
      // Fallback to default stats path
    }
    const stats = loadStats(statsFile);
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(stats, null, 2) }],
      structuredContent: stats,
    };
  },
);

// 4. App-only tools (hidden from model)
server.registerTool(
  'app_get_state',
  {
    title: '读取面板状态',
    description: 'App-only: get masked config status, stats, and history.',
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  async () => {
    const state = getFullState();
    return {
      content: [{ type: 'text' as const, text: 'ok' }],
      structuredContent: state,
    };
  },
);

server.registerTool(
  'app_enhance',
  {
    title: '面板一键增强',
    description: 'App-only: run prompt enhancement and return updated history and stats.',
    inputSchema: {
      text: z.string(),
      target: z.enum(['generic', 'dsh', 'codex', 'antigravity', 'agent']).optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args) => {
    const text = typeof args.text === 'string' ? args.text : '';
    const startedAt = Date.now();
    const result = await enhanceWithFetch(text, { target: args.target });
    const elapsedMs = Date.now() - startedAt;

    if (!result.ok) {
      const { ready, readinessError, config } = getSafeConfigSummary();
      return {
        isError: false,
        content: [{ type: 'text' as const, text: result.error }],
        structuredContent: {
          success: false,
          code: result.code,
          error: result.error,
          ready,
          readinessError,
          config,
          stats: result.cumulative,
          history: loadHistory(),
        },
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
      elapsedMs,
    });

    const { ready, readinessError, config } = getSafeConfigSummary();
    return {
      content: [{ type: 'text' as const, text: result.text }],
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
        history,
      },
    };
  },
);

server.registerTool(
  'app_build_fallback_prompt',
  {
    title: '生成免 Key 润色指令',
    description: 'App-only: wrap a draft with dsh-enhance-prompt instructions for built-in chat.',
    inputSchema: {
      text: z.string(),
      target: z.enum(['generic', 'dsh', 'codex', 'antigravity', 'agent']).optional(),
    },
    annotations: { readOnlyHint: true },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args) => {
    const promptText = buildFallbackPromptText(args.text, args.target);
    return {
      content: [{ type: 'text' as const, text: promptText }],
      structuredContent: { success: true, text: promptText },
    };
  },
);

server.registerTool(
  'app_save_config',
  {
    title: '保存配置',
    description: 'App-only: update ~/.dsh-enhance-prompt/config.json safely without returning raw keys.',
    inputSchema: {
      backend: z.enum(['openai', 'anthropic']).optional(),
      baseUrl: z.string().optional(),
      model: z.string().optional(),
      target: z.enum(['generic', 'dsh', 'codex', 'antigravity', 'agent']).optional(),
      maxTokens: z.number().int().positive().max(65536).optional(),
      timeoutMs: z.number().int().positive().max(300000).optional(),
      maxInputChars: z.number().int().positive().max(50000).optional(),
      apiKeyEnv: z.string().optional(),
      apiKey: z.string().optional(),
      clearApiKey: z.boolean().optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args) => {
    const configFile = defaultConfigFile();
    let existing: Record<string, unknown> = {};
    try {
      existing = loadConfigFile(configFile) as Record<string, unknown>;
    } catch {
      existing = {};
    }

    const next: Record<string, unknown> = { ...existing };
    if (args.backend !== undefined) next.backend = normalizeBackend(args.backend);
    if (args.baseUrl !== undefined) next.baseUrl = args.baseUrl.trim();
    if (args.model !== undefined) next.model = args.model.trim();
    if (args.target !== undefined) next.target = normalizeTarget(args.target);
    if (args.maxTokens !== undefined) next.maxTokens = args.maxTokens;
    if (args.timeoutMs !== undefined) next.timeoutMs = args.timeoutMs;
    if (args.maxInputChars !== undefined) next.maxInputChars = args.maxInputChars;
    if (args.apiKeyEnv !== undefined) next.apiKeyEnv = args.apiKeyEnv.trim();

    if (args.clearApiKey === true) {
      next.apiKey = '';
    } else if (typeof args.apiKey === 'string' && args.apiKey.trim() !== '') {
      next.apiKey = args.apiKey.trim();
    }

    try {
      writeJsonAtomic(configFile, next);
      const state = getFullState({ saved: true });
      return {
        content: [{ type: 'text' as const, text: '配置已保存' }],
        structuredContent: state,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return errorResult(`保存配置失败: ${msg}`, 'save_config_error');
    }
  },
);

server.registerTool(
  'app_delete_history',
  {
    title: '删除单条历史',
    description: 'App-only: remove one entry from history.json.',
    inputSchema: { id: z.string() },
    _meta: { ui: { visibility: ['app'] } },
  },
  async (args) => {
    const next = loadHistory().filter((item) => item.id !== args.id);
    try {
      writeJsonAtomic(getHistoryFile(), { items: next });
    } catch {
      // ignore
    }
    return {
      content: [{ type: 'text' as const, text: 'ok' }],
      structuredContent: { history: next },
    };
  },
);

server.registerTool(
  'app_clear_history',
  {
    title: '清空历史记录',
    description: 'App-only: clear prompt enhancement history list.',
    _meta: { ui: { visibility: ['app'] } },
  },
  async () => {
    try {
      writeJsonAtomic(getHistoryFile(), { items: [] });
    } catch {
      // ignore
    }
    return {
      content: [{ type: 'text' as const, text: 'ok' }],
      structuredContent: { history: [] },
    };
  },
);

// 5. MCP App HTML resource
registerAppResource(
  server,
  'Enhance Prompt UI',
  APP_URI,
  {
    description: 'DSH 提示词增强交互界面（左侧栏与侧边面板）',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: { prefersBorder: false },
    },
  },
  async () => {
    const html = readFileSync(APP_HTML_PATH, 'utf8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: { prefersBorder: false },
          },
        },
      ],
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
