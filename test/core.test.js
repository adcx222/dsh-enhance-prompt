import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SYSTEM_PROMPT,
  USER_TEMPLATE,
  buildPrompt,
  enhanceWithFetch,
  loadStats,
  normalizeTarget,
  resolveConfig,
  stripWrappingQuotes,
  validateInput,
} from '../lib/core.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-enhance-prompt-core-'));
}

function mockFetch(payload, options = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    return {
      ok: options.ok ?? true,
      status: options.status ?? 200,
      text: async () => JSON.stringify(payload),
    };
  };
  return { calls, fetchImpl };
}

test('默认提示词与 v0.2.0 保持一致', () => {
  const prompt = buildPrompt('hello world');
  assert.equal(prompt.system, SYSTEM_PROMPT);
  assert.equal(prompt.user, USER_TEMPLATE.replace('{input}', 'hello world'));
  assert.equal(prompt.target, 'generic');
});

test('目标 Agent profile 只在显式指定时追加指导', () => {
  assert.match(buildPrompt('x', 'codex').system, /OpenAI Codex/);
  assert.match(buildPrompt('x', 'antigravity').system, /Google Antigravity/);
  assert.match(buildPrompt('x', 'agent').system, /general-purpose coding agent/);
  assert.equal(buildPrompt('x', 'dsh').system, SYSTEM_PROMPT);
  assert.equal(normalizeTarget('claude'), 'agent');
  assert.equal(normalizeTarget('cursor'), 'agent');
  assert.equal(normalizeTarget('unknown-agent'), 'generic');
});

test('输入校验、去引号与配置优先级', () => {
  assert.equal(validateInput('   ').code, 'empty_input');
  assert.equal(validateInput('123456', 5).code, 'too_long');
  assert.equal(validateInput('  hello  ', 5).text, 'hello');
  assert.equal(stripWrappingQuotes('"quoted"'), 'quoted');
  assert.equal(stripWrappingQuotes('“中文引号”'), '中文引号');

  const dir = tempDir();
  try {
    const configFile = path.join(dir, 'config.json');
    fs.writeFileSync(configFile, JSON.stringify({ model: 'file-model', target: 'codex' }));
    const fromEnv = resolveConfig({
      configFile,
      env: { ENHANCE_PROMPT_MODEL: 'env-model' },
    });
    assert.equal(fromEnv.model, 'env-model');
    assert.equal(fromEnv.target, 'codex');
    const explicit = resolveConfig({
      configFile,
      env: { ENHANCE_PROMPT_MODEL: 'env-model' },
      model: 'explicit-model',
    });
    assert.equal(explicit.model, 'explicit-model');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OpenAI 兼容接口：解析正文、token、统计与 Codex 目标指导', async () => {
  const dir = tempDir();
  try {
    const statsFile = path.join(dir, 'stats.json');
    const { calls, fetchImpl } = mockFetch({
      choices: [{ message: { content: '"Enhanced prompt."' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 12, completion_tokens: 7 },
    });
    const result = await enhanceWithFetch('rough draft', {
      configFile: path.join(dir, 'missing.json'),
      env: {},
      baseUrl: 'https://example.test/v1',
      apiKey: 'test-key',
      model: 'test-model',
      target: 'codex',
      statsFile,
      fetchImpl,
    });
    assert.equal(result.ok, true);
    assert.equal(result.text, 'Enhanced prompt.');
    assert.deepEqual(result.tokens, { input: 12, output: 7 });
    assert.equal(result.target, 'codex');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://example.test/v1/chat/completions');
    assert.equal(calls[0].init.headers.authorization, 'Bearer test-key');
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.model, 'test-model');
    assert.equal(body.max_tokens, 8192);
    assert.equal(body.stream, false);
    assert.match(body.messages[0].content, /OpenAI Codex/);
    assert.equal(body.messages[1].content, USER_TEMPLATE.replace('{input}', 'rough draft'));
    const stats = loadStats(statsFile);
    assert.equal(stats.calls, 1);
    assert.equal(stats.failures, 0);
    assert.equal(stats.inputTokens, 12);
    assert.equal(stats.outputTokens, 7);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Anthropic Messages 接口：请求结构、正文与 token', async () => {
  const dir = tempDir();
  try {
    const statsFile = path.join(dir, 'stats.json');
    const { calls, fetchImpl } = mockFetch({
      content: [{ type: 'text', text: 'Claude enhanced.' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 9, output_tokens: 4 },
    });
    const result = await enhanceWithFetch('draft', {
      configFile: path.join(dir, 'missing.json'),
      env: {},
      backend: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'test-key',
      model: 'claude-test',
      statsFile,
      fetchImpl,
    });
    assert.equal(result.ok, true);
    assert.equal(result.text, 'Claude enhanced.');
    assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(calls[0].init.headers['x-api-key'], 'test-key');
    assert.equal(calls[0].init.headers['anthropic-version'], '2023-06-01');
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.system, SYSTEM_PROMPT);
    assert.deepEqual(body.messages, [{ role: 'user', content: USER_TEMPLATE.replace('{input}', 'draft') }]);
    assert.equal(result.tokens.input, 9);
    assert.equal(result.tokens.output, 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP 401 映射为 auth_required 并计入失败统计', async () => {
  const dir = tempDir();
  try {
    const statsFile = path.join(dir, 'stats.json');
    const { fetchImpl } = mockFetch({ error: { message: 'bad key' } }, { ok: false, status: 401 });
    const result = await enhanceWithFetch('draft', {
      configFile: path.join(dir, 'missing.json'),
      env: {},
      baseUrl: 'https://example.test/v1',
      apiKey: 'bad',
      model: 'm',
      statsFile,
      fetchImpl,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'auth_required');
    assert.match(result.error, /bad key/);
    assert.equal(loadStats(statsFile).failures, 1);
    assert.equal(loadStats(statsFile).calls, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('非本地接口缺少 API key 时明确报 no_api_key', async () => {
  const dir = tempDir();
  try {
    const result = await enhanceWithFetch('draft', {
      configFile: path.join(dir, 'missing.json'),
      env: {},
      baseUrl: 'https://example.test/v1',
      model: 'm',
      statsFile: path.join(dir, 'stats.json'),
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'no_api_key');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('请求超时返回 timeout', async () => {
  const dir = tempDir();
  try {
    const fetchImpl = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const error = new Error('This operation was aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    const result = await enhanceWithFetch('draft', {
      configFile: path.join(dir, 'missing.json'),
      env: {},
      baseUrl: 'https://example.test/v1',
      apiKey: 'k',
      model: 'm',
      timeoutMs: 1000,
      statsFile: path.join(dir, 'stats.json'),
      fetchImpl,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'timeout');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
