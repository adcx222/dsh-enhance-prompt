/**
 * dsh-enhance-prompt — 跨 Agent 共享核心
 *
 * 这一层不依赖 DSH 运行时：DSH 宿主、CLI 和 MCP 服务共用提示词、输入校验、
 * 配置解析与本地统计。这样默认的 DSH 入口可以保持不变，其他 Agent 也能复用
 * 同一套改写规则。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 默认系统提示词保持 v0.2.0 原文不变，避免改变 DSH 输入框的默认改写效果。
export const SYSTEM_PROMPT = `Rewrite the user's prompt to be clearer and more specific while keeping its intent.

- Do not answer the request; only rewrite it.
- Do not invent technologies, tools, or facts.
- Reply in the input's language, with no labels.
- Chinese output: 200-350 characters. English: 300-450 characters.
- Output only the rewritten prompt.`;

export const USER_TEMPLATE = `Improve the user prompt below while preserving its intent and language.

USER INPUT:
{input}

Rewrite it into a clearer, more specific prompt for the target AI assistant. Return only the enhanced prompt text.`;

export const TARGETS = Object.freeze(['generic', 'dsh', 'codex', 'antigravity', 'agent']);

const TARGET_ALIASES = new Map([
  ['claude', 'agent'],
  ['claude-code', 'agent'],
  ['cursor', 'agent'],
  ['copilot', 'agent'],
  ['gemini', 'agent'],
  ['gemini-cli', 'agent'],
  ['opencode', 'agent'],
]);

const TARGET_GUIDANCE = Object.freeze({
  codex:
    'The target is OpenAI Codex. Make the rewritten prompt directly actionable for a coding agent: keep any repository, file, command, and environment details supplied by the user; state concrete acceptance criteria and verification steps. Do not invent paths, tools, or facts.',
  antigravity:
    'The target is Google Antigravity. Make the rewritten prompt directly actionable for an agentic IDE: keep any workspace, file, artifact, and tool details supplied by the user; state the goal, constraints, and concrete verification steps. Do not invent paths, tools, or facts.',
  agent:
    'The target is a general-purpose coding agent. Make the rewritten prompt directly actionable: preserve supplied context, state constraints and acceptance criteria, and request verification where appropriate. Do not invent paths, tools, or facts.',
});

export const DEFAULT_CONFIG = Object.freeze({
  backend: 'openai',
  baseUrl: '',
  apiKey: '',
  apiKeyEnv: '',
  model: '',
  target: 'generic',
  maxTokens: 8192,
  timeoutMs: 60000,
  maxInputChars: 5000,
  headers: {},
});

export function normalizeTarget(target) {
  if (typeof target !== 'string' || target.trim() === '') return 'generic';
  const key = target.trim().toLowerCase();
  if (TARGETS.includes(key)) return key;
  return TARGET_ALIASES.get(key) ?? 'generic';
}

export function normalizeBackend(value) {
  const backend = String(value ?? '').trim().toLowerCase();
  if (['anthropic', 'claude', 'messages'].includes(backend)) return 'anthropic';
  return 'openai';
}

export function buildPrompt(text, target = 'generic') {
  const normalized = normalizeTarget(target);
  const guidance = TARGET_GUIDANCE[normalized];
  return {
    system: guidance ? `${SYSTEM_PROMPT}\n\nTarget agent guidance:\n${guidance}` : SYSTEM_PROMPT,
    user: USER_TEMPLATE.replace('{input}', () => String(text ?? '')),
    target: normalized,
  };
}

export function validateInput(text, maxInputChars = DEFAULT_CONFIG.maxInputChars) {
  const value = typeof text === 'string' ? text.trim() : '';
  if (value === '') {
    return { ok: false, code: 'empty_input', error: '输入为空' };
  }
  if (value.length > maxInputChars) {
    return {
      ok: false,
      code: 'too_long',
      error: `输入 ${value.length} 字，超过上限 ${maxInputChars} 字`,
    };
  }
  return { ok: true, text: value };
}

export function stripWrappingQuotes(text) {
  return String(text ?? '').trim().replace(/^["'\u201C\u201D\u2018\u2019]|["'\u201C\u201D\u2018\u2019]$/g, '');
}

export function clip(text, limit) {
  return [...String(text ?? '')].slice(0, limit).join('');
}

export function pickTokens(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const input = usage.inputTokens ?? usage.input ?? usage.promptTokens ?? usage.prompt_tokens ?? usage.input_tokens;
  const output = usage.outputTokens ?? usage.output ?? usage.completionTokens ?? usage.completion_tokens ?? usage.output_tokens;
  if (input === undefined && output === undefined) return null;
  return {
    input: typeof input === 'number' ? input : null,
    output: typeof output === 'number' ? output : null,
  };
}

export function defaultConfigFile() {
  return process.env.ENHANCE_PROMPT_CONFIG || path.join(os.homedir(), '.dsh-enhance-prompt', 'config.json');
}

export function defaultStatsFile() {
  return (
    process.env.ENHANCE_PROMPT_STATS_FILE ||
    process.env.DSH_ENHANCE_STATS_FILE ||
    path.join(os.homedir(), '.dsh-enhance-prompt', 'stats.json')
  );
}

function configError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function positiveInt(value, fallback) {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

export function normalizeConfig(config = {}) {
  const headers =
    config.headers && typeof config.headers === 'object' && !Array.isArray(config.headers)
      ? { ...config.headers }
      : {};
  return {
    ...DEFAULT_CONFIG,
    ...config,
    backend: normalizeBackend(config.backend),
    maxTokens: positiveInt(config.maxTokens, DEFAULT_CONFIG.maxTokens),
    timeoutMs: positiveInt(config.timeoutMs, DEFAULT_CONFIG.timeoutMs),
    maxInputChars: positiveInt(config.maxInputChars, DEFAULT_CONFIG.maxInputChars),
    target: normalizeTarget(config.target),
    headers,
  };
}

export function loadConfigFile(file) {
  if (!file) return {};
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return {};
    throw configError('config_error', `读取配置失败: ${file}: ${String(error?.message ?? error)}`);
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    throw configError('config_error', `配置文件解析失败: ${file}: ${String(error?.message ?? error)}`);
  }
}

function readEnvValue(env, ...names) {
  for (const name of names) {
    const value = env[name];
    if (typeof value === 'string' && value !== '') return value;
  }
  return undefined;
}

function readEnvConfig(env) {
  const config = {};
  const set = (key, ...names) => {
    const value = readEnvValue(env, ...names);
    if (value !== undefined) config[key] = value;
  };
  set('backend', 'ENHANCE_PROMPT_BACKEND', 'DSH_ENHANCE_BACKEND');
  set('baseUrl', 'ENHANCE_PROMPT_BASE_URL', 'DSH_ENHANCE_BASE_URL');
  set('apiKey', 'ENHANCE_PROMPT_API_KEY', 'DSH_ENHANCE_API_KEY');
  set('apiKeyEnv', 'ENHANCE_PROMPT_API_KEY_ENV', 'DSH_ENHANCE_API_KEY_ENV');
  set('model', 'ENHANCE_PROMPT_MODEL', 'DSH_ENHANCE_MODEL');
  set('target', 'ENHANCE_PROMPT_TARGET', 'DSH_ENHANCE_TARGET');
  set('maxTokens', 'ENHANCE_PROMPT_MAX_TOKENS', 'DSH_ENHANCE_MAX_TOKENS');
  set('timeoutMs', 'ENHANCE_PROMPT_TIMEOUT_MS', 'DSH_ENHANCE_TIMEOUT_MS');
  set('maxInputChars', 'ENHANCE_PROMPT_MAX_INPUT_CHARS', 'DSH_ENHANCE_MAX_INPUT_CHARS');
  set('statsFile', 'ENHANCE_PROMPT_STATS_FILE', 'DSH_ENHANCE_STATS_FILE');
  return config;
}

/**
 * 配置优先级：默认值 < 配置文件 < 环境变量 < 显式参数。
 * 没有配置 API key 时，会尝试常见的 provider 环境变量（DeepSeek/OpenAI/Gemini/OpenRouter）。
 */
export function resolveConfig(options = {}) {
  const env = options.env ?? process.env;
  const configFile =
    options.configFile ||
    readEnvValue(env, 'ENHANCE_PROMPT_CONFIG', 'DSH_ENHANCE_CONFIG') ||
    path.join(os.homedir(), '.dsh-enhance-prompt', 'config.json');
  const fileConfig = loadConfigFile(configFile);
  const envConfig = readEnvConfig(env);
  const merged = normalizeConfig({ ...DEFAULT_CONFIG, ...fileConfig, ...envConfig });

  const explicitKeys = [
    'backend',
    'baseUrl',
    'apiKey',
    'apiKeyEnv',
    'model',
    'target',
    'maxTokens',
    'timeoutMs',
    'maxInputChars',
    'statsFile',
  ];
  for (const key of explicitKeys) {
    const value = options[key];
    if (value !== undefined && value !== null && value !== '') merged[key] = value;
  }
  if (options.headers && typeof options.headers === 'object' && !Array.isArray(options.headers)) {
    merged.headers = { ...merged.headers, ...options.headers };
  }

  const normalized = normalizeConfig(merged);
  if (!normalized.statsFile) {
    normalized.statsFile =
      readEnvValue(env, 'ENHANCE_PROMPT_STATS_FILE', 'DSH_ENHANCE_STATS_FILE') ||
      path.join(os.homedir(), '.dsh-enhance-prompt', 'stats.json');
  }
  if (!normalized.apiKey && normalized.apiKeyEnv) {
    normalized.apiKey = env[normalized.apiKeyEnv] || '';
  }

  // 仅在用户没有显式给 key 时按常见 provider 自动补全，避免覆盖已有配置。
  if (!normalized.apiKey) {
    if (normalized.backend === 'anthropic') {
      if (env.ANTHROPIC_API_KEY) normalized.apiKey = env.ANTHROPIC_API_KEY;
    } else if (env.DEEPSEEK_API_KEY) {
      normalized.apiKey = env.DEEPSEEK_API_KEY;
      if (!normalized.baseUrl) normalized.baseUrl = 'https://api.deepseek.com/v1';
      if (!normalized.model) normalized.model = 'deepseek-chat';
    } else if (env.OPENAI_API_KEY) {
      normalized.apiKey = env.OPENAI_API_KEY;
      if (!normalized.baseUrl) normalized.baseUrl = 'https://api.openai.com/v1';
      if (!normalized.model) normalized.model = 'gpt-4o-mini';
    } else if (env.GEMINI_API_KEY || env.GOOGLE_API_KEY) {
      normalized.apiKey = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
      if (!normalized.baseUrl) normalized.baseUrl = 'https://generativelanguage.googleapis.com/v1beta/openai';
      if (!normalized.model) normalized.model = 'gemini-2.5-flash';
    } else if (env.OPENROUTER_API_KEY) {
      normalized.apiKey = env.OPENROUTER_API_KEY;
      if (!normalized.baseUrl) normalized.baseUrl = 'https://openrouter.ai/api/v1';
      if (!normalized.model) normalized.model = 'openai/gpt-4o-mini';
    }
  }

  if (!normalized.baseUrl) {
    normalized.baseUrl =
      normalized.backend === 'anthropic'
        ? readEnvValue(env, 'ANTHROPIC_BASE_URL') || 'https://api.anthropic.com'
        : readEnvValue(env, 'OPENAI_BASE_URL', 'DEEPSEEK_BASE_URL', 'GEMINI_BASE_URL') || '';
  }
  if (!normalized.model) {
    normalized.model =
      normalized.backend === 'anthropic'
        ? readEnvValue(env, 'ANTHROPIC_MODEL') || ''
        : readEnvValue(env, 'OPENAI_MODEL', 'DEEPSEEK_MODEL', 'GEMINI_MODEL') || '';
  }

  return { ...normalized, configFile };
}

function isLocalUrl(baseUrl) {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    return ['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'].includes(hostname);
  } catch {
    return false;
  }
}

export function resolveEndpoint(config) {
  const backend = normalizeBackend(config.backend);
  const baseUrl = String(config.baseUrl ?? '').trim();
  const model = String(config.model ?? '').trim();
  if (!baseUrl) {
    throw configError(
      'no_base_url',
      '未配置模型接口地址（baseUrl）。请设置 ENHANCE_PROMPT_BASE_URL 或配置文件里的 baseUrl',
    );
  }
  if (!model) {
    throw configError(
      'no_model',
      '未配置模型名（model）。请设置 ENHANCE_PROMPT_MODEL 或配置文件里的 model',
    );
  }
  if (!config.apiKey && !isLocalUrl(baseUrl) && config.allowNoKey !== true) {
    throw configError(
      'no_api_key',
      '未配置模型 API key。请设置 ENHANCE_PROMPT_API_KEY、apiKeyEnv 或常见 provider 环境变量',
    );
  }

  const extraHeaders = config.headers && typeof config.headers === 'object' ? config.headers : {};
  if (backend === 'anthropic') {
    let url = baseUrl.replace(/\/+$/, '');
    if (/\/v1$/i.test(url)) url += '/messages';
    else if (!/\/v1\/messages$/i.test(url)) url += '/v1/messages';
    return {
      backend,
      url,
      model,
      headers: {
        'content-type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(config.apiKey ? { 'x-api-key': config.apiKey } : {}),
        ...extraHeaders,
      },
    };
  }

  let url = baseUrl.replace(/\/+$/, '');
  if (!/\/chat\/completions$/i.test(url)) url += '/chat/completions';
  return {
    backend,
    url,
    model,
    headers: {
      'content-type': 'application/json',
      ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
      ...extraHeaders,
    },
  };
}

export function buildRequestBody(backend, config, prompt) {
  if (normalizeBackend(backend) === 'anthropic') {
    return {
      model: config.model,
      max_tokens: config.maxTokens,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
    };
  }
  return {
    model: config.model,
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ],
    max_tokens: config.maxTokens,
    stream: false,
  };
}

function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && part.type === 'text') return typeof part.text === 'string' ? part.text : '';
      return '';
    })
    .join('');
}

function httpErrorCode(status) {
  if (status === 401 || status === 403) return 'auth_required';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  return 'llm_error';
}

export function emptyStats() {
  return { inputTokens: 0, outputTokens: 0, calls: 0, failures: 0, since: new Date().toISOString() };
}

export function loadStats(file = defaultStatsFile()) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...emptyStats(), ...parsed };
  } catch {
    return emptyStats();
  }
}

export function saveStats(file, stats) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(stats, null, 2), 'utf8');
    fs.renameSync(temp, file);
  } catch (error) {
    console.error('[enhance-prompt] stats write failed: ' + String(error?.message ?? error));
  }
}

function sleep(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // 极少数环境不支持 Atomics.wait 时退化为短暂忙等。
    }
  }
}

function withLock(lockFile, fn) {
  let fd = null;
  const deadline = Date.now() + 500;
  while (fd === null && Date.now() < deadline) {
    try {
      fd = fs.openSync(lockFile, 'wx');
    } catch (error) {
      if (!error || error.code !== 'EEXIST') break;
      sleep(10);
    }
  }
  try {
    return fn();
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
      try {
        fs.unlinkSync(lockFile);
      } catch {
        // ignore
      }
    }
  }
}

/** 记一次账：成功失败都计次数，有 usage 才计 token。 */
export function recordStats(file, tokens, success) {
  const target = file || defaultStatsFile();
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  } catch {
    // 目录不可写时仍尝试写入；失败由 saveStats 记录。
  }
  return withLock(target + '.lock', () => {
    const stats = loadStats(target);
    stats.calls += 1;
    if (!success) stats.failures += 1;
    if (tokens !== null && tokens !== undefined) {
      stats.inputTokens += tokens.input ?? 0;
      stats.outputTokens += tokens.output ?? 0;
    }
    saveStats(target, stats);
    return stats;
  });
}

function truncatedError(backend, config, raw) {
  const hint =
    backend === 'anthropic'
      ? `模型输出被 max_tokens（${config.maxTokens}）截断`
      : `模型把 ${config.maxTokens} 个输出 token 用在了思考过程上，没有返回正文；请调大 maxTokens`;
  return raw === ''
    ? hint
    : `模型输出被 max_tokens（${config.maxTokens}）截断；请调大 maxTokens`;
}

/**
 * 用 OpenAI 兼容接口或 Anthropic Messages 接口执行一次单轮改写。
 * 不依赖 DSH，供 CLI 与 MCP 使用；DSH 宿主仍然走 ctx.llm.stream()。
 */
export async function enhanceWithFetch(text, options = {}) {
  const config = resolveConfig(options);
  const input = validateInput(text, config.maxInputChars);
  if (!input.ok) {
    return {
      ok: false,
      code: input.code,
      error: input.error,
      tokens: null,
      cumulative: loadStats(config.statsFile),
    };
  }

  const target = normalizeTarget(options.target ?? config.target);
  const prompt = buildPrompt(input.text, target);

  let endpoint;
  try {
    endpoint = resolveEndpoint(config);
  } catch (error) {
    recordStats(config.statsFile, null, false);
    return {
      ok: false,
      code: error.code || 'config_error',
      error: String(error?.message ?? error),
      tokens: null,
      cumulative: loadStats(config.statsFile),
    };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    recordStats(config.statsFile, null, false);
    return {
      ok: false,
      code: 'unavailable',
      error: '当前 Node 不支持 fetch，请使用 Node 18+',
      tokens: null,
      cumulative: loadStats(config.statsFile),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, config.timeoutMs));
  const external = options.signal;
  const relay = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', relay, { once: true });
  }

  try {
    const response = await fetchImpl(endpoint.url, {
      method: 'POST',
      headers: endpoint.headers,
      body: JSON.stringify(buildRequestBody(endpoint.backend, config, prompt)),
      signal: controller.signal,
    });
    const raw = await response.text();
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = null;
    }

    if (!response.ok) {
      const message =
        data?.error?.message ||
        data?.message ||
        (raw ? raw.slice(0, 500) : `HTTP ${response.status}`);
      recordStats(config.statsFile, null, false);
      return {
        ok: false,
        code: httpErrorCode(response.status),
        error: String(message),
        tokens: null,
        cumulative: loadStats(config.statsFile),
      };
    }
    if (!data || typeof data !== 'object') {
      recordStats(config.statsFile, null, false);
      return {
        ok: false,
        code: 'llm_error',
        error: '模型接口返回了非 JSON 内容',
        tokens: null,
        cumulative: loadStats(config.statsFile),
      };
    }

    let rawText = '';
    let tokens = null;
    let finishReason = null;
    if (endpoint.backend === 'anthropic') {
      rawText = textFromContent(data.content);
      tokens = pickTokens(data.usage);
      finishReason = data.stop_reason ?? null;
    } else {
      const choice = Array.isArray(data.choices) ? data.choices[0] : null;
      rawText = textFromContent(choice?.message?.content);
      tokens = pickTokens(data.usage);
      finishReason = choice?.finish_reason ?? null;
    }

    if (finishReason === 'length' || finishReason === 'max_tokens') {
      recordStats(config.statsFile, tokens, false);
      return {
        ok: false,
        code: 'truncated',
        error: truncatedError(endpoint.backend, config, rawText),
        tokens,
        cumulative: loadStats(config.statsFile),
      };
    }
    if (finishReason === 'content_filter' || finishReason === 'safety') {
      recordStats(config.statsFile, tokens, false);
      return {
        ok: false,
        code: 'content_filtered',
        error: '模型因内容策略未返回改写结果',
        tokens,
        cumulative: loadStats(config.statsFile),
      };
    }

    const enhanced = stripWrappingQuotes(rawText);
    if (enhanced === '') {
      recordStats(config.statsFile, tokens, false);
      return {
        ok: false,
        code: 'llm_error',
        error: '模型返回空结果',
        tokens,
        cumulative: loadStats(config.statsFile),
      };
    }
    recordStats(config.statsFile, tokens, true);
    return {
      ok: true,
      text: enhanced,
      tokens,
      target,
      backend: endpoint.backend,
      model: endpoint.model,
      cumulative: loadStats(config.statsFile),
    };
  } catch (error) {
    const message = String(error?.message ?? error);
    let code = 'llm_error';
    if (controller.signal.aborted) code = 'timeout';
    else if (/fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i.test(message)) code = 'unavailable';
    recordStats(config.statsFile, null, false);
    return {
      ok: false,
      code,
      error: message,
      tokens: null,
      cumulative: loadStats(config.statsFile),
    };
  } finally {
    clearTimeout(timer);
    if (external) external.removeEventListener('abort', relay);
  }
}
