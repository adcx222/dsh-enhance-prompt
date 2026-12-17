/**
 * dsh-enhance-prompt — MCP stdio 服务
 *
 * 不依赖第三方 SDK，手写最小 JSON-RPC 2.0 / MCP 协议，方便 Codex、Antigravity
 * 以及其他支持 stdio MCP 的 Agent 直接拉起。stdout 只写协议消息，诊断信息走 stderr。
 */
import fs from 'node:fs';
import readline from 'node:readline';
import { defaultStatsFile, enhanceWithFetch, loadStats, resolveConfig } from './core.js';

const PACKAGE = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const PROTOCOL_VERSION = '2024-11-05';
const TARGET_ENUM = ['generic', 'dsh', 'codex', 'antigravity', 'agent'];

export const TOOLS = [
  {
    name: 'enhance_prompt',
    description:
      'Rewrite a rough draft into a clearer, more specific prompt for the target agent. Use this when the user asks to enhance, polish, or expand a prompt. It only rewrites the prompt and does not execute the request.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The original draft to rewrite.',
        },
        target: {
          type: 'string',
          enum: TARGET_ENUM,
          default: 'generic',
          description:
            'Target agent profile. codex and antigravity add agent-specific guidance; generic/dsh keep the original DSH prompt behavior.',
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'enhance_prompt_stats',
    description: 'Read cumulative token and call statistics for this prompt enhancer.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function toolError(message, code) {
  return {
    isError: true,
    content: [{ type: 'text', text: String(message) }],
    structuredContent: { success: false, code: code ?? 'error', error: String(message) },
  };
}

async function callTool(params) {
  const name = params && typeof params.name === 'string' ? params.name : '';
  const args = params && params.arguments && typeof params.arguments === 'object' ? params.arguments : {};

  if (name === 'enhance_prompt') {
    const text = typeof args.text === 'string' ? args.text : '';
    if (text.trim() === '') return toolError('text is required', 'empty_input');
    const result = await enhanceWithFetch(text, { target: args.target });
    if (!result.ok) return toolError(result.error, result.code);
    return {
      content: [{ type: 'text', text: result.text }],
      structuredContent: {
        success: true,
        text: result.text,
        chars: result.text.length,
        target: result.target,
        backend: result.backend,
        model: result.model,
        tokens: result.tokens,
        cumulative: result.cumulative,
      },
    };
  }

  if (name === 'enhance_prompt_stats') {
    let statsFile = defaultStatsFile();
    try {
      statsFile = resolveConfig({}).statsFile;
    } catch {
      // 统计查询不因配置文件损坏而失败，退回默认路径。
    }
    const stats = loadStats(statsFile);
    return {
      content: [{ type: 'text', text: JSON.stringify(stats, null, 2) }],
      structuredContent: stats,
    };
  }

  return toolError(`未知工具: ${name}`, 'unknown_tool');
}

export async function handleMessage(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return rpcError(null, -32600, 'Invalid Request');
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;
  if (isNotification) return null;

  try {
    switch (method) {
      case 'initialize':
        return rpcResult(id, {
          protocolVersion:
            params && typeof params.protocolVersion === 'string'
              ? params.protocolVersion
              : PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'dsh-enhance-prompt', version: PACKAGE.version },
        });
      case 'ping':
        return rpcResult(id, {});
      case 'tools/list':
        return rpcResult(id, { tools: TOOLS });
      case 'tools/call':
        return rpcResult(id, await callTool(params));
      case 'resources/list':
        return rpcResult(id, { resources: [] });
      case 'prompts/list':
        return rpcResult(id, { prompts: [] });
      case 'logging/setLevel':
        return rpcResult(id, {});
      default:
        return rpcError(id, -32601, `Method not found: ${String(method ?? '')}`);
    }
  } catch (error) {
    return rpcError(id, -32603, String(error?.message ?? error));
  }
}

/**
 * 启动 stdio MCP 服务。
 * @param {{input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream}} io
 */
export function startMcpServer(io = {}) {
  const input = io.input ?? process.stdin;
  const output = io.output ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const rl = readline.createInterface({ input, crlfDelay: Infinity });

  const write = (payload) => {
    try {
      output.write(`${JSON.stringify(payload)}\n`);
    } catch (error) {
      stderr.write(`[enhance-prompt] MCP write failed: ${String(error?.message ?? error)}\n`);
    }
  };

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (trimmed === '') return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      write(rpcError(null, -32700, 'Parse error'));
      return;
    }
    const messages = Array.isArray(parsed) ? parsed : [parsed];
    for (const message of messages) {
      handleMessage(message)
        .then((response) => {
          if (response) write(response);
        })
        .catch((error) => {
          if (message && message.id !== undefined && message.id !== null) {
            write(rpcError(message.id, -32603, String(error?.message ?? error)));
          }
        });
    }
  });

  rl.on('error', (error) => {
    stderr.write(`[enhance-prompt] MCP input error: ${String(error?.message ?? error)}\n`);
  });

  return {
    close() {
      rl.close();
    },
  };
}
