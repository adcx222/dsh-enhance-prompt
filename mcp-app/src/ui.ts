import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps/app-with-deps';

interface ConfigInfo {
  backend: 'openai' | 'anthropic';
  baseUrl: string;
  model: string;
  target: string;
  maxTokens: number;
  timeoutMs: number;
  maxInputChars: number;
  apiKeyEnv: string;
  apiKeyConfigured: boolean;
  apiKeySource: 'config' | 'env' | 'none';
  configFile: string;
  statsFile: string;
}

interface StatsInfo {
  inputTokens: number;
  outputTokens: number;
  calls: number;
  failures: number;
  since: string;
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

interface AppState {
  ready: boolean;
  readinessError: string | null;
  config: ConfigInfo;
  stats: StatsInfo;
  history: HistoryItem[];
  initialDraft?: string;
  initialTarget?: string;
  saved?: boolean;
}

const PROVIDER_PRESETS: Record<
  string,
  { backend: 'openai' | 'anthropic'; baseUrl: string; model: string; apiKeyEnv: string }
> = {
  gemini: {
    backend: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    apiKeyEnv: 'GEMINI_API_KEY',
  },
  deepseek: {
    backend: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
  },
  openai: {
    backend: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKeyEnv: 'OPENAI_API_KEY',
  },
  anthropic: {
    backend: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-20250514',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
  },
  ollama: {
    backend: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5-coder',
    apiKeyEnv: '',
  },
};

// Elements
const statusPill = document.getElementById('statusPill') as HTMLButtonElement;
const statusText = document.getElementById('statusText') as HTMLSpanElement;
const headerSub = document.getElementById('headerSub') as HTMLDivElement;
const historyCount = document.getElementById('historyCount') as HTMLSpanElement;
const warnBanner = document.getElementById('warnBanner') as HTMLDivElement;
const warnText = document.getElementById('warnText') as HTMLSpanElement;
const errorBanner = document.getElementById('errorBanner') as HTMLDivElement;
const errorText = document.getElementById('errorText') as HTMLSpanElement;
const draftInput = document.getElementById('draftInput') as HTMLTextAreaElement;
const outputText = document.getElementById('outputText') as HTMLTextAreaElement;
const inputCount = document.getElementById('inputCount') as HTMLSpanElement;
const outputCount = document.getElementById('outputCount') as HTMLSpanElement;
const outputDelta = document.getElementById('outputDelta') as HTMLSpanElement;
const outputTokens = document.getElementById('outputTokens') as HTMLSpanElement;
const outputTime = document.getElementById('outputTime') as HTMLSpanElement;
const enhanceBtn = document.getElementById('enhanceBtn') as HTMLButtonElement;
const enhanceIcon = document.getElementById('enhanceIcon') as HTMLSpanElement;
const enhanceLabel = document.getElementById('enhanceLabel') as HTMLSpanElement;
const copyWrapBtn = document.getElementById('copyWrapBtn') as HTMLButtonElement;
const sendToChatForPolishBtn = document.getElementById('sendToChatForPolishBtn') as HTMLButtonElement;
const copyOutBtn = document.getElementById('copyOutBtn') as HTMLButtonElement;
const reuseBtn = document.getElementById('reuseBtn') as HTMLButtonElement;
const undoBtn = document.getElementById('undoBtn') as HTMLButtonElement;
const compareBtn = document.getElementById('compareBtn') as HTMLButtonElement;
const compareBox = document.getElementById('compareBox') as HTMLDivElement;
const compareOrig = document.getElementById('compareOrig') as HTMLDivElement;
const compareEnh = document.getElementById('compareEnh') as HTMLDivElement;
const attachCtxBtn = document.getElementById('attachCtxBtn') as HTMLButtonElement;
const sendOutBtn = document.getElementById('sendOutBtn') as HTMLButtonElement;
const clearInputBtn = document.getElementById('clearInputBtn') as HTMLButtonElement;
const surfaceHint = document.getElementById('surfaceHint') as HTMLSpanElement;

// History elements
const historySearch = document.getElementById('historySearch') as HTMLInputElement;
const historyList = document.getElementById('historyList') as HTMLDivElement;
const clearHistoryBtn = document.getElementById('clearHistoryBtn') as HTMLButtonElement;
const confirmClearHistoryBtn = document.getElementById('confirmClearHistoryBtn') as HTMLButtonElement;
const cancelClearHistoryBtn = document.getElementById('cancelClearHistoryBtn') as HTMLButtonElement;

// Stats elements
const statCalls = document.getElementById('statCalls') as HTMLSpanElement;
const statFailures = document.getElementById('statFailures') as HTMLSpanElement;
const statInputTokens = document.getElementById('statInputTokens') as HTMLSpanElement;
const statOutputTokens = document.getElementById('statOutputTokens') as HTMLSpanElement;
const statTotalTokens = document.getElementById('statTotalTokens') as HTMLSpanElement;
const statSince = document.getElementById('statSince') as HTMLDivElement;
const refreshStatsBtn = document.getElementById('refreshStatsBtn') as HTMLButtonElement;

// Settings elements
const configPathHint = document.getElementById('configPathHint') as HTMLSpanElement;
const cfgBackend = document.getElementById('cfgBackend') as HTMLSelectElement;
const cfgTarget = document.getElementById('cfgTarget') as HTMLSelectElement;
const cfgBaseUrl = document.getElementById('cfgBaseUrl') as HTMLInputElement;
const cfgModel = document.getElementById('cfgModel') as HTMLInputElement;
const cfgMaxTokens = document.getElementById('cfgMaxTokens') as HTMLInputElement;
const cfgApiKeyEnv = document.getElementById('cfgApiKeyEnv') as HTMLInputElement;
const cfgApiKey = document.getElementById('cfgApiKey') as HTMLInputElement;
const apiKeyStatusHint = document.getElementById('apiKeyStatusHint') as HTMLSpanElement;
const saveConfigBtn = document.getElementById('saveConfigBtn') as HTMLButtonElement;
const clearKeyBtn = document.getElementById('clearKeyBtn') as HTMLButtonElement;

const toastEl = document.getElementById('toast') as HTMLDivElement;

// State
let state: AppState | null = null;
let currentTarget = 'antigravity';
let isEnhancing = false;
let canMessage = false;
let canUpdateContext = false;
let lastOriginalDraft = '';
let undoDraft: string | null = null;
let showCompare = false;
let toastTimer: number | null = null;
let pendingClearKey = false;
let appliedInitialDraft = false;

const app = new App({ name: 'DSH Enhance Prompt', version: '0.3.0' }, {});

function esc(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg: string) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
  }, 2400);
}

function showError(msg: string) {
  errorText.textContent = msg;
  errorBanner.style.display = 'flex';
}

function hideError() {
  errorBanner.style.display = 'none';
}

async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for restricted clipboard contexts
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function switchTab(tab: string) {
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll<HTMLElement>('.view').forEach((view) => {
    view.classList.toggle('active', view.id === `view-${tab}`);
  });
  if (tab === 'history') {
    resetClearHistoryConfirm();
    renderHistory();
  } else if (tab === 'stats') {
    renderStats();
  } else if (tab === 'settings') {
    fillSettingsForm();
  }
}

function selectTarget(target: string) {
  currentTarget = target || 'antigravity';
  document.querySelectorAll<HTMLButtonElement>('[data-target]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.target === currentTarget);
  });
}

function updateCounts() {
  const maxChars = state?.config?.maxInputChars ?? 5000;
  const inLen = draftInput.value.trim().length;
  inputCount.textContent = `${inLen} / ${maxChars} 字`;
  inputCount.style.color = inLen > maxChars ? 'var(--ep-err-fg)' : '';

  const outLen = outputText.value.trim().length;
  outputCount.textContent = `${outLen} 字`;
  const hasOut = outLen > 0;
  copyOutBtn.disabled = !hasOut;
  reuseBtn.disabled = !hasOut;
  compareBtn.disabled = !hasOut || !lastOriginalDraft;
  attachCtxBtn.disabled = !hasOut;
  sendOutBtn.disabled = !hasOut;

  if (hasOut && lastOriginalDraft) {
    const diff = outLen - lastOriginalDraft.length;
    outputDelta.style.display = 'inline-block';
    outputDelta.textContent = diff >= 0 ? `+${diff} 字` : `${diff} 字`;
  } else {
    outputDelta.style.display = 'none';
  }

  if (showCompare && hasOut && lastOriginalDraft) {
    compareBox.style.display = 'grid';
    compareOrig.textContent = lastOriginalDraft;
    compareEnh.textContent = outputText.value;
  } else {
    compareBox.style.display = 'none';
  }
}

function renderStatus() {
  if (!state) return;
  const { ready, readinessError, config, history } = state;
  historyCount.textContent = String(history?.length ?? 0);

  if (ready) {
    statusPill.className = 'status-pill ok';
    statusText.textContent = `就绪 · ${config.model}`;
    headerSub.textContent = `后端：${config.backend === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'} · 默认目标：${config.target}`;
    warnBanner.style.display = 'none';
  } else {
    statusPill.className = 'status-pill warn';
    statusText.textContent = '待配置 API Key';
    headerSub.textContent = '配置 Key 或 Ollama 后一键直连增强，也可免 Key 复制润色指令';
    warnText.textContent = readinessError
      ? `${readinessError}（仍可使用「复制润色指令」免 Key 润色）`
      : '尚未配置模型 API Key，请前往「配置」填写或直接复制润色指令。';
    warnBanner.style.display = 'flex';
  }
}

function renderStats() {
  const s = state?.stats;
  if (!s) return;
  statCalls.textContent = String(s.calls ?? 0);
  statFailures.textContent = String(s.failures ?? 0);
  statInputTokens.textContent = String(s.inputTokens ?? 0);
  statOutputTokens.textContent = String(s.outputTokens ?? 0);
  statTotalTokens.textContent = String((s.inputTokens ?? 0) + (s.outputTokens ?? 0));
  const sinceText = s.since ? new Date(s.since).toLocaleString('zh-CN', { hour12: false }) : '未知';
  statSince.textContent = `统计自：${sinceText}`;
}

function fillSettingsForm() {
  const c = state?.config;
  if (!c) return;
  pendingClearKey = false;
  cfgBackend.value = c.backend || 'openai';
  cfgTarget.value = c.target || 'antigravity';
  cfgBaseUrl.value = c.baseUrl || '';
  cfgModel.value = c.model || '';
  cfgMaxTokens.value = String(c.maxTokens || 8192);
  cfgApiKeyEnv.value = c.apiKeyEnv || '';
  cfgApiKey.value = '';
  configPathHint.textContent = c.configFile ? c.configFile.split(/[/\\]/).slice(-2).join('/') : '';

  if (c.apiKeySource === 'config') {
    apiKeyStatusHint.textContent = '已保存于本机 config.json（留空则保持不变）';
    clearKeyBtn.style.display = 'inline-flex';
  } else if (c.apiKeySource === 'env') {
    apiKeyStatusHint.textContent = `已从环境变量读取${c.apiKeyEnv ? ` (${c.apiKeyEnv})` : ''}`;
    clearKeyBtn.style.display = 'none';
  } else {
    apiKeyStatusHint.textContent = c.apiKeyEnv
      ? `未检测到环境变量 ${c.apiKeyEnv}，可在此直接填写 Key 或改用本地 Ollama`
      : '当前未配置 Key（本地 Ollama 可免 Key）';
    clearKeyBtn.style.display = 'none';
  }
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderHistory() {
  const list = state?.history ?? [];
  const q = historySearch.value.trim().toLowerCase();
  const filtered = q
    ? list.filter(
        (item) =>
          item.input.toLowerCase().includes(q) ||
          item.output.toLowerCase().includes(q) ||
          item.target.toLowerCase().includes(q),
      )
    : list;

  clearHistoryBtn.disabled = list.length === 0;

  if (filtered.length === 0) {
    historyList.innerHTML = `<div class="empty">${
      list.length === 0 ? '还没有增强历史记录，先在「改写」页增强一条提示词吧。' : '没有匹配搜索条件的历史记录。'
    }</div>`;
    return;
  }

  historyList.innerHTML = filtered
    .map((item) => {
      const tokens = item.tokens
        ? `${(item.tokens.input ?? 0) + (item.tokens.output ?? 0)} tok`
        : '';
      return `
        <div class="history-item" data-id="${esc(item.id)}">
          <div class="history-head">
            <span>
              <span class="badge">${esc(item.target)}</span>
              ${tokens ? `<span>${esc(tokens)}</span>` : ''}
              <span>${item.inputChars}→${item.outputChars} 字</span>
            </span>
            <span style="display:inline-flex;align-items:center;gap:6px;">
              <span>${esc(formatTimeShort(item.createdAt))}</span>
              <button class="btn ghost sm" data-action="copy" data-id="${esc(item.id)}" type="button">复制</button>
              <button class="btn ghost sm" data-action="delete" data-id="${esc(item.id)}" type="button" style="color:var(--ep-err-fg);">删除</button>
            </span>
          </div>
          <div class="history-input">${esc(item.input)}</div>
          <div class="history-output">${esc(item.output)}</div>
        </div>
      `;
    })
    .join('');
}

function applyState(next: AppState) {
  state = next;
  if (!appliedInitialDraft && next.initialDraft) {
    draftInput.value = next.initialDraft;
    appliedInitialDraft = true;
  }
  if (next.initialTarget) {
    selectTarget(next.initialTarget);
  } else if (next.config?.target && !appliedInitialDraft) {
    selectTarget(next.config.target);
  }
  renderStatus();
  renderStats();
  renderHistory();
  updateCounts();
}

function updateCapabilitiesUI() {
  const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
  canMessage = Boolean(caps?.message);
  canUpdateContext = Boolean(caps?.updateModelContext);

  sendToChatForPolishBtn.style.display = canMessage ? 'inline-flex' : 'none';
  sendOutBtn.style.display = canMessage ? 'inline-flex' : 'none';
  attachCtxBtn.style.display = canUpdateContext ? 'inline-flex' : 'none';

  surfaceHint.textContent = canMessage
    ? '侧边面板模式：支持一键发送到当前对话'
    : '左侧栏全局模式：可复制结果或润色指令粘贴到任意对话';
}

function setBusy(busy: boolean) {
  isEnhancing = busy;
  enhanceBtn.disabled = busy;
  if (busy) {
    enhanceIcon.innerHTML = '<span class="spinner" aria-hidden="true"></span>';
    enhanceLabel.textContent = '增强中…';
  } else {
    enhanceIcon.textContent = '✨';
    enhanceLabel.textContent = '一键增强';
  }
}

async function refreshState() {
  try {
    const res = await app.callServerTool({ name: 'app_get_state', arguments: {} });
    if (res?.structuredContent) {
      applyState(res.structuredContent as unknown as AppState);
    }
  } catch (err) {
    showError(`读取状态失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function runEnhance() {
  if (isEnhancing) return;
  hideError();
  const text = draftInput.value.trim();
  if (!text) {
    showToast('先输入一段草稿再增强');
    draftInput.focus();
    return;
  }

  setBusy(true);
  lastOriginalDraft = text;
  try {
    const res = await app.callServerTool({
      name: 'app_enhance',
      arguments: { text, target: currentTarget },
    });
    const data = res?.structuredContent as Record<string, unknown> | undefined;
    if (!data) {
      showError('增强服务返回了空响应');
      return;
    }
    if (state && data.config && data.stats && Array.isArray(data.history)) {
      state = {
        ...state,
        ready: Boolean(data.ready),
        readinessError: (data.readinessError as string | null) ?? null,
        config: data.config as ConfigInfo,
        stats: data.stats as StatsInfo,
        history: data.history as HistoryItem[],
      };
      renderStatus();
      renderStats();
      renderHistory();
    }

    if (data.success === true && typeof data.text === 'string') {
      outputText.value = data.text;
      const tokens = data.tokens as { input: number | null; output: number | null } | null;
      if (tokens && (tokens.input !== null || tokens.output !== null)) {
        outputTokens.style.display = 'inline-block';
        outputTokens.textContent = `输入 ${tokens.input ?? 0} / 输出 ${tokens.output ?? 0} tok`;
      } else {
        outputTokens.style.display = 'none';
      }
      if (typeof data.elapsedMs === 'number') {
        outputTime.style.display = 'inline-block';
        outputTime.textContent = `${(data.elapsedMs / 1000).toFixed(1)}s`;
      } else {
        outputTime.style.display = 'none';
      }
      updateCounts();
      showToast('增强完成，已保存至历史');
    } else {
      const msg = String(data.error || '增强失败');
      showError(msg);
      if (
        data.code === 'no_api_key' ||
        data.code === 'no_base_url' ||
        data.code === 'no_model' ||
        data.code === 'auth_required'
      ) {
        showToast('可点「复制润色指令」免 Key 润色，或去「配置」设置');
      }
    }
  } catch (err) {
    showError(`调用失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setBusy(false);
  }
}

async function getWrappedPrompt(): Promise<string | null> {
  const text = draftInput.value.trim();
  if (!text) {
    showToast('先输入一段草稿');
    draftInput.focus();
    return null;
  }
  const res = await app.callServerTool({
    name: 'app_build_fallback_prompt',
    arguments: { text, target: currentTarget },
  });
  const data = res?.structuredContent as { text?: string } | undefined;
  return data?.text ?? null;
}

function resetClearHistoryConfirm() {
  clearHistoryBtn.style.display = 'inline-flex';
  confirmClearHistoryBtn.style.display = 'none';
  cancelClearHistoryBtn.style.display = 'none';
}

// Event listeners
document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.tab) switchTab(btn.dataset.tab);
  });
});

statusPill.addEventListener('click', () => switchTab('settings'));
document.getElementById('goSettingsBtn')?.addEventListener('click', () => switchTab('settings'));
document.getElementById('dismissErrorBtn')?.addEventListener('click', hideError);

document.querySelectorAll<HTMLButtonElement>('[data-target]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.target) selectTarget(btn.dataset.target);
  });
});

document.querySelectorAll<HTMLButtonElement>('[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => {
    draftInput.value = btn.dataset.sample || '';
    updateCounts();
    draftInput.focus();
  });
});

document.querySelectorAll<HTMLButtonElement>('[data-provider]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = btn.dataset.provider ? PROVIDER_PRESETS[btn.dataset.provider] : null;
    if (!preset) return;
    cfgBackend.value = preset.backend;
    cfgBaseUrl.value = preset.baseUrl;
    cfgModel.value = preset.model;
    cfgApiKeyEnv.value = preset.apiKeyEnv;
    if (btn.dataset.provider === 'ollama') {
      pendingClearKey = false;
      cfgApiKey.value = '';
    }
    showToast(`已填入 ${btn.textContent?.trim() || '预设'}，记得点「保存配置」`);
  });
});

draftInput.addEventListener('input', updateCounts);
draftInput.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    void runEnhance();
  }
});

outputText.addEventListener('input', updateCounts);

clearInputBtn.addEventListener('click', () => {
  draftInput.value = '';
  updateCounts();
  draftInput.focus();
});

enhanceBtn.addEventListener('click', () => void runEnhance());

copyWrapBtn.addEventListener('click', async () => {
  try {
    const wrapped = await getWrappedPrompt();
    if (!wrapped) return;
    const ok = await copyText(wrapped);
    showToast(ok ? '已复制润色指令，粘贴到任意对话即可免 Key 润色' : '复制失败，请手动复制');
  } catch (err) {
    showError(`生成指令失败：${err instanceof Error ? err.message : String(err)}`);
  }
});

sendToChatForPolishBtn.addEventListener('click', async () => {
  if (!canMessage) return;
  try {
    const wrapped = await getWrappedPrompt();
    if (!wrapped) return;
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: wrapped }],
    });
    showToast('已发给当前对话进行润色');
  } catch (err) {
    showError(`发送失败：${err instanceof Error ? err.message : String(err)}`);
  }
});

copyOutBtn.addEventListener('click', async () => {
  const ok = await copyText(outputText.value);
  if (ok) {
    copyOutBtn.classList.add('success');
    copyOutBtn.textContent = '✓ 已复制';
    showToast('增强结果已复制到剪贴板');
    window.setTimeout(() => {
      copyOutBtn.classList.remove('success');
      copyOutBtn.textContent = '复制结果';
    }, 1500);
  } else {
    showToast('复制失败，请选中文本按 Ctrl+C');
  }
});

reuseBtn.addEventListener('click', () => {
  if (!outputText.value.trim()) return;
  undoDraft = draftInput.value;
  draftInput.value = outputText.value.trim();
  undoBtn.style.display = 'inline-flex';
  updateCounts();
  draftInput.focus();
  showToast('已回填至草稿框，可继续增强');
});

undoBtn.addEventListener('click', () => {
  if (undoDraft === null) return;
  draftInput.value = undoDraft;
  undoDraft = null;
  undoBtn.style.display = 'none';
  updateCounts();
  showToast('已撤销回填');
});

compareBtn.addEventListener('click', () => {
  showCompare = !showCompare;
  compareBtn.textContent = showCompare ? '收起对比' : '对比原稿';
  updateCounts();
});

attachCtxBtn.addEventListener('click', async () => {
  if (!canUpdateContext || !outputText.value.trim()) return;
  try {
    await app.updateModelContext({
      content: [
        {
          type: 'text',
          text: outputText.value.trim(),
          _meta: {
            'com.google.antigravity/ui': {
              label: '增强后的提示词',
              description: `${outputText.value.trim().length} 字 · ${currentTarget}`,
            },
          },
        },
      ],
    });
    showToast('已附加到对话输入框上下文');
  } catch (err) {
    showError(`附加上下文失败：${err instanceof Error ? err.message : String(err)}`);
  }
});

sendOutBtn.addEventListener('click', async () => {
  if (!canMessage || !outputText.value.trim()) return;
  try {
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: outputText.value.trim() }],
    });
    showToast('已发送到当前对话');
  } catch (err) {
    showError(`发送失败：${err instanceof Error ? err.message : String(err)}`);
  }
});

// History events
historySearch.addEventListener('input', renderHistory);

historyList.addEventListener('click', async (e) => {
  const targetEl = e.target as HTMLElement;
  const actionBtn = targetEl.closest<HTMLButtonElement>('[data-action]');
  if (actionBtn) {
    e.stopPropagation();
    const id = actionBtn.dataset.id || '';
    const action = actionBtn.dataset.action;
    if (action === 'copy') {
      const item = state?.history.find((h) => h.id === id);
      if (item) {
        const ok = await copyText(item.output);
        showToast(ok ? '已复制该条增强结果' : '复制失败');
      }
    } else if (action === 'delete') {
      try {
        const res = await app.callServerTool({
          name: 'app_delete_history',
          arguments: { id },
        });
        const data = res?.structuredContent as { history?: HistoryItem[] } | undefined;
        if (state && Array.isArray(data?.history)) {
          state.history = data.history;
          historyCount.textContent = String(data.history.length);
          renderHistory();
          showToast('已删除该条记录');
        }
      } catch (err) {
        showError(`删除失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return;
  }

  const card = targetEl.closest<HTMLElement>('.history-item');
  if (card?.dataset.id) {
    const item = state?.history.find((h) => h.id === card.dataset.id);
    if (item) {
      draftInput.value = item.input;
      outputText.value = item.output;
      lastOriginalDraft = item.input;
      selectTarget(item.target);
      updateCounts();
      switchTab('editor');
      showToast('已恢复该条记录到编辑区');
    }
  }
});

clearHistoryBtn.addEventListener('click', () => {
  clearHistoryBtn.style.display = 'none';
  confirmClearHistoryBtn.style.display = 'inline-flex';
  cancelClearHistoryBtn.style.display = 'inline-flex';
});

cancelClearHistoryBtn.addEventListener('click', resetClearHistoryConfirm);

confirmClearHistoryBtn.addEventListener('click', async () => {
  try {
    await app.callServerTool({ name: 'app_clear_history', arguments: {} });
    if (state) state.history = [];
    historyCount.textContent = '0';
    resetClearHistoryConfirm();
    renderHistory();
    showToast('已清空历史记录');
  } catch (err) {
    showError(`清空失败：${err instanceof Error ? err.message : String(err)}`);
  }
});

// Stats events
refreshStatsBtn.addEventListener('click', async () => {
  await refreshState();
  showToast('统计已刷新');
});

// Settings events
clearKeyBtn.addEventListener('click', () => {
  pendingClearKey = true;
  cfgApiKey.value = '';
  apiKeyStatusHint.textContent = '将在保存时清除 config.json 中保存的 API Key';
  showToast('点击「保存配置」生效');
});

saveConfigBtn.addEventListener('click', async () => {
  saveConfigBtn.disabled = true;
  saveConfigBtn.textContent = '保存中…';
  hideError();
  try {
    const maxTokensNum = Number.parseInt(cfgMaxTokens.value, 10);
    const args: Record<string, unknown> = {
      backend: cfgBackend.value === 'anthropic' ? 'anthropic' : 'openai',
      baseUrl: cfgBaseUrl.value.trim(),
      model: cfgModel.value.trim(),
      target: cfgTarget.value,
      apiKeyEnv: cfgApiKeyEnv.value.trim(),
    };
    if (Number.isFinite(maxTokensNum) && maxTokensNum > 0) {
      args.maxTokens = maxTokensNum;
    }
    if (pendingClearKey) {
      args.clearApiKey = true;
    } else if (cfgApiKey.value.trim() !== '') {
      args.apiKey = cfgApiKey.value.trim();
    }

    const res = await app.callServerTool({ name: 'app_save_config', arguments: args });
    if (res?.isError) {
      const data = res.structuredContent as { error?: string } | undefined;
      showError(data?.error || '保存配置失败');
      return;
    }
    if (res?.structuredContent) {
      applyState(res.structuredContent as unknown as AppState);
      selectTarget(cfgTarget.value);
      fillSettingsForm();
      showToast('配置已保存');
    }
  } catch (err) {
    showError(`保存失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    saveConfigBtn.disabled = false;
    saveConfigBtn.textContent = '保存配置';
  }
});

// MCP App lifecycle handlers (registered before connect)
app.ontoolinput = ({ arguments: args }) => {
  if (args && typeof args === 'object') {
    const a = args as Record<string, unknown>;
    if (typeof a.initialDraft === 'string' && a.initialDraft) {
      draftInput.value = a.initialDraft;
      appliedInitialDraft = true;
      updateCounts();
    }
    if (typeof a.target === 'string' && a.target) {
      selectTarget(a.target);
    }
  }
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    applyState(result.structuredContent as unknown as AppState);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  updateCapabilitiesUI();
  updateCounts();

  window.setTimeout(() => {
    if (!state) {
      void refreshState();
    }
  }, 150);
}

void init();
