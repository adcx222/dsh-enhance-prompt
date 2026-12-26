/**
 * dsh-enhance-prompt — Antigravity PreInvocation Hook
 *
 * 仅在用户输入（lastUserInput）包含「润色提示词 / 帮我润色 / 优化提示词 / 增强提示词」
 * 等明确关键词且为本轮首次模型调用（invocationNum === 0）时触发：
 * - 若已配置外部模型 API，直接调用 enhanceWithFetch 改写，并将结果注入本轮上下文；
 * - 若未配置外部 API Key，注入精简指令让 Antigravity 内置模型先润色再按润色结果执行；
 * - 其他普通消息直接返回 {}，零副作用、零额外调用。
 *
 * 异常情况下一律 fail open（输出 {} 并以 0 退出），避免阻断正常对话。
 */
import { enhanceWithFetch, resolveConfig, resolveEndpoint } from '../lib/core.js';

const STRONG_TRIGGER_RE =
  /(?:润色|优化|增强|改写)\s*(?:一下|下)?\s*(?:我的|这段|这个|该)?\s*提示词|提示词\s*(?:润色|优化|增强|改写)|先润色|润色\s*(?:后|再)\s*(?:执行|干活|做|写|帮我)|(?:enhance|polish|optimize|rewrite|improve)\s+(?:this\s+|my\s+)?prompt/i;

const SHORT_TRIGGER_RE =
  /(?:帮我|请|先帮我)?润色(?:一下|下)?|^润色\s*[:：,\s]/i;

const CONTENT_ONLY_RE =
  /润色(?:一下|下)?(?:这|那|本|该|我[的]?|我们[的]?|你[的]?)?(?:段|篇|个|份|封|句|条|则|张)?\s*(?:文章|文案|论文|邮件|周报|日报|月报|报告|简历|小说|故事|翻译|译文|英文|句子|段落|措辞|文字|演讲稿|回复|评论|标题|摘要|简介|合同|公告|通知)/i;

const REWRITE_ONLY_RE =
  /(?:只|仅|只要|只需)(?:做|帮我)?\s*(?:润色|优化|增强|改写)|不要执行|不执行|先别执行|别执行|only\s+(?:rewrite|polish|enhance)|do\s+not\s+execute|don['’]t\s+execute/i;

const STRIP_PREFIX_RE =
  /^(?:请你?|麻烦|帮我|先)?(?:润色|优化|增强|改写)(?:一下|下)?(?:我的|这段|这个)?(?:提示词)?(?:后|再)?(?:执行|干活|做|处理)?\s*[:：，,。\s]*/i;

export function detectPolishIntent(rawInput) {
  const input = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!input) return { triggered: false, rewriteOnly: false, draft: '' };

  const strong = STRONG_TRIGGER_RE.test(input);
  const short = SHORT_TRIGGER_RE.test(input);
  if (!strong && !short) {
    return { triggered: false, rewriteOnly: false, draft: '' };
  }
  // 明显是在润色文章/文案/周报等内容，而不是润色提示词时，不触发。
  if (!strong && CONTENT_ONLY_RE.test(input)) {
    return { triggered: false, rewriteOnly: false, draft: '' };
  }

  const rewriteOnly = REWRITE_ONLY_RE.test(input);
  const stripped = input.replace(STRIP_PREFIX_RE, '').trim();
  const draft = stripped.length >= 2 ? stripped : input;
  return { triggered: true, rewriteOnly, draft };
}

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(data));
  });
}

function formatBlockquote(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
    .join('\n');
}

function buildInjectResult(systemMessage, userMarkdown) {
  const messageObj = { systemMessage };
  if (userMarkdown) {
    messageObj.metadata = { user_markdown: userMarkdown };
  }
  return {
    injectSteps: [{ systemMessage: messageObj }],
    terminationBehavior: '',
  };
}

function canCallExternalApi() {
  try {
    const cfg = resolveConfig({});
    resolveEndpoint(cfg);
    return { ready: true, config: cfg };
  } catch (err) {
    return { ready: false, code: err?.code || 'config_error', error: String(err?.message ?? err) };
  }
}

export async function handlePreInvocation(payload) {
  if (!payload || typeof payload !== 'object') return {};
  // 只在每轮首次模型调用触发，避免工具回调循环中重复润色。
  if (Number(payload.invocationNum) !== 0) return {};

  const rawInput = typeof payload.lastUserInput === 'string' ? payload.lastUserInput : '';
  const intent = detectPolishIntent(rawInput);
  if (!intent.triggered) return {};

  const modeInstruction = intent.rewriteOnly
    ? '用户明确要求只润色不执行：请仅输出润色后的提示词正文，不要执行原任务。'
    : '请充分理解以下润色后的提示词，并直接按它继续执行任务（不要停留在只输出润色文本）。';

  const check = canCallExternalApi();
  if (!check.ready) {
    const fallbackNotice = intent.rewriteOnly
      ? [
          '检测到用户要求润色提示词（当前未配置外部 API Key）。',
          '请直接使用你自身的能力，按 dsh-enhance-prompt 规则将用户需求润色为清晰、具体的提示词：',
          '- 不回答原问题、不执行原任务，不编造不存在的路径/工具/事实；',
          '- 跟随输入语言；中文约 200-350 字，英文约 300-450 字；',
          '- 直接输出润色后的提示词。',
        ].join('\n')
      : [
          '检测到用户在提示词中包含润色关键词（当前未配置外部 enhance-prompt API Key）。',
          '请严格按以下两步处理：',
          '1. 先按 dsh-enhance-prompt 规则将用户的原始需求润色为清晰、具体、可执行的提示词（不编造不存在的路径/工具/事实），并用简短引用块展示给用户；',
          '2. 立即按照润色后的提示词理解目标、约束与验收步骤，直接继续执行任务。',
        ].join('\n');
    return buildInjectResult(fallbackNotice, '');
  }

  const timeoutMs = Math.min(check.config.timeoutMs || 20000, 20000);
  const result = await enhanceWithFetch(intent.draft, {
    target: 'antigravity',
    timeoutMs,
  });

  if (!result.ok) {
    const failNotice = [
      `检测到润色关键词，但调用外部 enhance-prompt API 失败（${result.code || 'error'}：${result.error || '未知错误'}）。`,
      intent.rewriteOnly
        ? '请直接使用你自身能力按 dsh-enhance-prompt 规则润色用户提示词并输出，不要执行原任务。'
        : '请直接使用你自身能力先按 dsh-enhance-prompt 规则润色用户需求并简要展示，然后直接按润色后的提示词继续执行任务。',
    ].join('\n');
    return buildInjectResult(failNotice, '');
  }

  const userMarkdown = intent.rewriteOnly
    ? `**已自动润色提示词（仅润色，不执行）：**\n\n${formatBlockquote(result.text)}`
    : `**已自动润色提示词，正在按润色后的需求执行：**\n\n${formatBlockquote(result.text)}`;

  const systemMessage = [
    `[dsh-enhance-prompt 已自动调用并完成润色 | model=${result.model} | target=${result.target}]`,
    '润色后的提示词如下：',
    result.text,
    '',
    modeInstruction,
  ].join('\n');

  return buildInjectResult(systemMessage, userMarkdown);
}

async function main() {
  const raw = await readStdin();
  if (!raw || !raw.trim()) {
    process.stdout.write('{}');
    return;
  }
  const payload = JSON.parse(raw);
  const output = await handlePreInvocation(payload);
  process.stdout.write(JSON.stringify(output));
}

// 仅作为 CLI 入口直接运行时执行，便于单元测试 import handlePreInvocation / detectPolishIntent。
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch(() => {
    process.stdout.write('{}');
  });
}
