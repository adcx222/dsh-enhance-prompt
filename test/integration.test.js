import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { PassThrough, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { runCli } from '../lib/cli.js';
import { startMcpServer } from '../lib/mcp.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-enhance-prompt-it-'));
const requestBodies = [];
let server;
let baseUrl;

const ENV_KEYS = [
  'ENHANCE_PROMPT_CONFIG',
  'ENHANCE_PROMPT_BASE_URL',
  'ENHANCE_PROMPT_API_KEY',
  'ENHANCE_PROMPT_MODEL',
  'ENHANCE_PROMPT_STATS_FILE',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function startMockServer() {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        let body = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          body = {};
        }
        requestBodies.push({ url: req.url, body });
        if (req.url !== '/v1/chat/completions') {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'not found' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: body.messages?.[0]?.content?.includes('OpenAI Codex')
                    ? 'MCP enhanced for Codex'
                    : 'CLI enhanced prompt',
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
        );
      });
    });
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
      resolve();
    });
  });
}

function configureEnv(statsFile) {
  process.env.ENHANCE_PROMPT_CONFIG = path.join(tempRoot, 'missing-config.json');
  process.env.ENHANCE_PROMPT_BASE_URL = baseUrl;
  process.env.ENHANCE_PROMPT_API_KEY = 'test-secret-key';
  process.env.ENHANCE_PROMPT_MODEL = 'mock-model';
  process.env.ENHANCE_PROMPT_STATS_FILE = statsFile;
}

function captureStream() {
  const chunks = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });
  return { stream, text: () => Buffer.concat(chunks).toString('utf8') };
}

await startMockServer();

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('CLI --check 不泄露 key，--json 可完成一次改写', async () => {
  const statsFile = path.join(tempRoot, 'cli-stats.json');
  configureEnv(statsFile);

  const checkOut = captureStream();
  const checkErr = captureStream();
  const checkCode = await runCli(['--check'], {
    stdin: new PassThrough(),
    stdout: checkOut.stream,
    stderr: checkErr.stream,
  });
  assert.equal(checkCode, 0, checkErr.text());
  const summary = JSON.parse(checkOut.text());
  assert.equal(summary.ready, true);
  assert.equal(summary.model, 'mock-model');
  assert.equal(summary.apiKeyConfigured, true);
  assert.equal(summary.endpoint, `${baseUrl}/chat/completions`);
  assert.equal(checkOut.text().includes('test-secret-key'), false);

  const out = captureStream();
  const err = captureStream();
  const code = await runCli(['--json', '--target', 'codex', 'please help me write a script'], {
    stdin: new PassThrough(),
    stdout: out.stream,
    stderr: err.stream,
  });
  assert.equal(code, 0, err.text());
  const result = JSON.parse(out.text());
  assert.equal(result.ok, true);
  assert.equal(result.text, 'MCP enhanced for Codex');
  assert.equal(result.target, 'codex');
  assert.equal(result.cumulative.calls, 1);
  assert.equal(result.cumulative.inputTokens, 10);
  assert.equal(requestBodies.at(-1).body.messages[0].content.includes('OpenAI Codex'), true);
});

test('MCP stdio：initialize、tools/list、enhance_prompt、stats 全流程', async () => {
  const statsFile = path.join(tempRoot, 'mcp-stats.json');
  configureEnv(statsFile);

  const input = new PassThrough();
  const output = new PassThrough();
  const stderr = new PassThrough();
  let stderrText = '';
  stderr.setEncoding('utf8');
  stderr.on('data', (chunk) => {
    stderrText += chunk;
  });

  const serverHandle = startMcpServer({ input, output, stderr });
  const rl = readline.createInterface({ input: output });
  const lines = [];
  const waiters = [];
  rl.on('line', (line) => {
    if (waiters.length > 0) waiters.shift()(line);
    else lines.push(line);
  });
  const nextLine = () =>
    lines.length > 0
      ? Promise.resolve(lines.shift())
      : new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`MCP response timeout; stderr=${stderrText}`)), 10000);
          waiters.push((line) => {
            clearTimeout(timer);
            resolve(line);
          });
        });
  const request = async (payload) => {
    input.write(`${JSON.stringify(payload)}\n`);
    return JSON.parse(await nextLine());
  };

  try {
    const init = await request({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    });
    assert.equal(init.result.serverInfo.name, 'dsh-enhance-prompt');
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.equal(init.result.capabilities.tools !== undefined, true);

    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    const list = await request({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    assert.deepEqual(
      list.result.tools.map((tool) => tool.name),
      ['enhance_prompt', 'enhance_prompt_stats'],
    );
    assert.equal(list.result.tools[0].inputSchema.required[0], 'text');

    const call = await request({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'enhance_prompt', arguments: { text: 'rough draft', target: 'codex' } },
    });
    assert.equal(call.result.isError, undefined);
    assert.equal(call.result.content[0].text, 'MCP enhanced for Codex');
    assert.equal(call.result.structuredContent.target, 'codex');
    assert.equal(call.result.structuredContent.tokens.input, 10);
    assert.equal(requestBodies.at(-1).body.messages[0].content.includes('OpenAI Codex'), true);

    const stats = await request({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'enhance_prompt_stats', arguments: {} },
    });
    assert.equal(stats.result.structuredContent.calls, 1);
    assert.equal(stats.result.structuredContent.outputTokens, 5);
  } finally {
    input.end();
    serverHandle.close();
    rl.close();
  }
});
