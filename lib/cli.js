/**
 * dsh-enhance-prompt — 命令行入口
 *
 * 给 Codex、Antigravity、Claude Code、Cursor 等任何能执行命令的 Agent 使用。
 * 默认只输出改写后的提示词，适合直接管道回输入框或脚本。
 */
import fs from 'node:fs';
import {
  defaultStatsFile,
  enhanceWithFetch,
  loadStats,
  resolveConfig,
  resolveEndpoint,
} from './core.js';

const PACKAGE = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const HELP = `dsh-enhance-prompt ${PACKAGE.version}

用法:
  enhance-prompt [选项] [提示词文本]
  echo "帮我写个脚本" | enhance-prompt
  enhance-prompt --stdin --target codex < draft.txt

选项:
  --target <name>          目标 Agent: generic | dsh | codex | antigravity | agent
  --backend <name>         接口协议: openai（默认，OpenAI 兼容）| anthropic
  --base-url <url>         模型接口地址（也可用 ENHANCE_PROMPT_BASE_URL）
  --model <name>           模型名（也可用 ENHANCE_PROMPT_MODEL）
  --max-tokens <n>         输出 token 上限，默认 8192
  --timeout-ms <n>         超时毫秒，默认 60000
  --max-input-chars <n>    输入长度上限，默认 5000
  --config <path>          配置文件路径，默认 ~/.dsh-enhance-prompt/config.json
  --stats-file <path>      统计文件路径
  --api-key-env <name>     API key 所在环境变量名（推荐，避免把 key 写进命令行）
  --stdin                  从标准输入读取提示词
  --json                   输出 JSON（包含 tokens 与累计统计）
  --stats                  查看累计统计
  --check                  只检查配置与接口地址，不调用模型
  -h, --help               显示帮助
  -v, --version            显示版本

环境变量:
  ENHANCE_PROMPT_API_KEY / ENHANCE_PROMPT_BASE_URL / ENHANCE_PROMPT_MODEL
  ENHANCE_PROMPT_TARGET / ENHANCE_PROMPT_BACKEND / ENHANCE_PROMPT_STATS_FILE
  也兼容 DSH_ENHANCE_* 前缀，以及 DEEPSEEK_API_KEY / OPENAI_API_KEY /
  GEMINI_API_KEY / OPENROUTER_API_KEY 等常见 provider 环境变量。

示例:
  enhance-prompt --target codex "把这个脚本改成支持子目录"
  enhance-prompt --target antigravity --json "给这个项目加单元测试"
`;

const VALUE_OPTIONS = new Map([
  ['--config', 'configFile'],
  ['--target', 'target'],
  ['--backend', 'backend'],
  ['--base-url', 'baseUrl'],
  ['--model', 'model'],
  ['--max-tokens', 'maxTokens'],
  ['--timeout-ms', 'timeoutMs'],
  ['--max-input-chars', 'maxInputChars'],
  ['--stats-file', 'statsFile'],
  ['--api-key-env', 'apiKeyEnv'],
]);

function parseArgs(argv) {
  const out = {
    _: [],
    json: false,
    check: false,
    stats: false,
    stdin: false,
    help: false,
    version: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      out._.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '-h' || arg === '--help') {
      out.help = true;
      continue;
    }
    if (arg === '-v' || arg === '--version') {
      out.version = true;
      continue;
    }
    if (arg === '--json') {
      out.json = true;
      continue;
    }
    if (arg === '--check') {
      out.check = true;
      continue;
    }
    if (arg === '--stats') {
      out.stats = true;
      continue;
    }
    if (arg === '--stdin') {
      out.stdin = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const equal = arg.indexOf('=');
      const name = equal >= 0 ? arg.slice(0, equal) : arg;
      let value = equal >= 0 ? arg.slice(equal + 1) : undefined;
      const key = VALUE_OPTIONS.get(name);
      if (!key) throw new Error(`未知参数: ${name}`);
      if (value === undefined) {
        i += 1;
        value = argv[i];
      }
      if (value === undefined) throw new Error(`参数 ${name} 需要一个值`);
      out[key] = value;
      continue;
    }
    out._.push(arg);
  }
  return out;
}

async function readStdin(stream) {
  let text = '';
  if (typeof stream.setEncoding === 'function') stream.setEncoding('utf8');
  for await (const chunk of stream) text += chunk;
  return text;
}

function overridesFrom(args) {
  return {
    configFile: args.configFile,
    target: args.target,
    backend: args.backend,
    baseUrl: args.baseUrl,
    model: args.model,
    maxTokens: args.maxTokens,
    timeoutMs: args.timeoutMs,
    maxInputChars: args.maxInputChars,
    statsFile: args.statsFile,
    apiKeyEnv: args.apiKeyEnv,
  };
}

/**
 * @param {string[]} argv
 * @param {{stdin?: NodeJS.ReadableStream, stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream}} io
 * @returns {Promise<number>} exit code
 */
export async function runCli(argv = process.argv.slice(2), io = {}) {
  const stdin = io.stdin ?? process.stdin;
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;

  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    stderr.write(`${String(error?.message ?? error)}\n`);
    return 2;
  }

  if (args.help) {
    stdout.write(HELP);
    return 0;
  }
  if (args.version) {
    stdout.write(`${PACKAGE.version}\n`);
    return 0;
  }

  const overrides = overridesFrom(args);
  try {
    if (args.stats) {
      let statsFile = args.statsFile;
      if (!statsFile) {
        try {
          statsFile = resolveConfig(overrides).statsFile;
        } catch {
          statsFile = defaultStatsFile();
        }
      }
      stdout.write(`${JSON.stringify(loadStats(statsFile), null, 2)}\n`);
      return 0;
    }

    if (args.check) {
      const config = resolveConfig(overrides);
      let endpoint = null;
      let ready = true;
      let error = null;
      try {
        endpoint = resolveEndpoint(config);
      } catch (e) {
        ready = false;
        error = String(e?.message ?? e);
      }
      const summary = {
        ready,
        backend: config.backend,
        baseUrl: config.baseUrl,
        endpoint: endpoint ? endpoint.url : null,
        model: config.model,
        target: config.target,
        maxTokens: config.maxTokens,
        timeoutMs: config.timeoutMs,
        maxInputChars: config.maxInputChars,
        apiKeyConfigured: Boolean(config.apiKey),
        statsFile: config.statsFile,
        configFile: config.configFile,
        error,
      };
      stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
      return ready ? 0 : 1;
    }

    let text = args._.join(' ');
    if (args.stdin || text === '') {
      if (args.stdin || !stdin.isTTY) {
        const piped = await readStdin(stdin);
        text = text === '' ? piped : `${text}\n${piped}`;
      }
    }
    if (text.trim() === '') {
      stderr.write('没有输入文本。传入文本参数，或通过管道/--stdin 提供内容。\n');
      return 2;
    }

    const result = await enhanceWithFetch(text, overrides);
    if (args.json) {
      stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else if (result.ok) {
      stdout.write(`${result.text}\n`);
    } else {
      stderr.write(`增强失败（${result.code}）：${result.error}\n`);
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    stderr.write(`增强失败：${String(error?.message ?? error)}\n`);
    return 1;
  }
}
