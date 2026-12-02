/**
 * বাংলা মন্তব্য: SupremeAI VS Code Chat Sidebar — পরিচ্ছন্ন ও মিনিমাল IDE চ্যাট ভিউ।
 * অপ্রয়োজনীয় ড্রপডাউন মেনু সরিয়ে Smart Auto-Routing, সরাসরি Web Studio Sign-In ও রিয়েল-টাইম সিঙ্ক রাখা হয়েছে।
 */
import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import {
  AppLanguage,
  ThemeMode,
  ThinkingLevel,
  buildEffectiveSystemInstruction,
  thinkingLevelToReasoningEffort,
  tierToModel,
} from './models';
import { UnifiedVsixState, VsCodeSyncEngine } from './sync_client';
import { warnUserKeyRejected } from './authNotice';
import { gatewayFetch } from './gatewayAuth';

const DEFAULT_GATEWAY_URL = 'https://supremeai-studio.pages.dev';

export class SupremeAIChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'supremeai.chat';
  private view: vscode.WebviewView | undefined;
  private unsubscribeSync: (() => void) | null = null;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly syncEngine: VsCodeSyncEngine
  ) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.context.extensionUri],
    };
    webviewView.webview.html = this.getHtml(webviewView.webview, this.syncEngine.getState());

    this.unsubscribeSync?.();
    this.unsubscribeSync = this.syncEngine.onDidChangeState((state) => {
      this.post({ type: 'sync_state', state });
    });
    webviewView.onDidDispose(() => {
      this.unsubscribeSync?.();
      this.unsubscribeSync = null;
    });

    webviewView.webview.onDidReceiveMessage(async (msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ready') {
        this.post({ type: 'sync_state', state: this.syncEngine.getState() });
      } else if (msg.type === 'update_options' && msg.patch && typeof msg.patch === 'object') {
        const p = msg.patch as Record<string, unknown>;
        await this.syncEngine.updateOptions({
          ...(typeof p.selectedModelId === 'string' ? { selectedModelId: p.selectedModelId } : {}),
          ...(typeof p.autoModelRouting === 'boolean'
            ? { autoModelRouting: p.autoModelRouting }
            : {}),
          ...(typeof p.activeRoleId === 'string' ? { activeRoleId: p.activeRoleId } : {}),
          ...(typeof p.customInstruction === 'string'
            ? { customInstruction: p.customInstruction }
            : {}),
          ...(p.language === 'en' || p.language === 'bn'
            ? { language: p.language as AppLanguage }
            : {}),
          ...(typeof p.thinkingLevel === 'string'
            ? { thinkingLevel: p.thinkingLevel as ThinkingLevel }
            : {}),
          ...(typeof p.temperature === 'number' ? { temperature: p.temperature } : {}),
          ...(typeof p.enableSearchGrounding === 'boolean'
            ? { enableSearchGrounding: p.enableSearchGrounding }
            : {}),
          ...(typeof p.themeMode === 'string' ? { themeMode: p.themeMode as ThemeMode } : {}),
        });
      } else if (msg.type === 'sync_now') {
        await this.syncEngine.pullNow();
        this.post({ type: 'sync_state', state: this.syncEngine.getState() });
      } else if (msg.type === 'new_session') {
        this.syncEngine.createNewSession();
      } else if (msg.type === 'send') {
        const text = String(msg.text || '').trim();
        if (!text) return;
        const currentState = this.syncEngine.getState();
        const requestedModel = currentState.autoModelRouting
          ? 'auto'
          : tierToModel(String(currentState.selectedModelId || 'auto'));

        this.post({ type: 'user', text });
        this.post({ type: 'thinking' });
        try {
          const reply = await this.callGateway(text, requestedModel, currentState);
          await this.syncEngine.recordChatTurn(text, reply, requestedModel);
          this.post({ type: 'assistant', text: reply });
        } catch (err) {
          const e = err instanceof Error ? err.message : String(err);
          this.post({ type: 'error', text: e });
        }
      } else if (msg.type === 'clear') {
        this.syncEngine.clearActiveSession();
        this.post({ type: 'cleared' });
      } else if (msg.type === 'transcribe') {
        // বাংলা মন্তব্য: VS Code Webview থেকে রেকর্ড করা অডিও Node এক্সটেনশন হোস্টের মাধ্যমে `/api/transcribe`-এ পাঠানো হয়
        const audioData = String(msg.audioData || '').trim();
        const mimeType = String(msg.mimeType || 'audio/webm').trim();
        const language = String(msg.language || 'en').trim();
        if (!audioData) return;
        try {
          const transcript = await this.transcribeVoice(audioData, mimeType, language);
          this.post({ type: 'transcript', text: transcript });
        } catch (err) {
          const e = err instanceof Error ? err.message : String(err);
          this.post({ type: 'error', text: e });
        }
      } else if (msg.type === 'sign_in') {
        await vscode.commands.executeCommand('supremeai.signIn');
      } else if (msg.type === 'open_web') {
        const cfg = vscode.workspace.getConfiguration('supremeai');
        const webUrl = (cfg.get<string>('syncUrl', DEFAULT_GATEWAY_URL) || DEFAULT_GATEWAY_URL)
          .trim()
          .replace(/\/+$/, '');
        await vscode.env.openExternal(vscode.Uri.parse(webUrl));
      } else if (
        msg.type === 'secure_get' ||
        msg.type === 'secure_set' ||
        msg.type === 'secure_remove'
      ) {
        const secretKey = String(msg.key || '');
        try {
          if (msg.type === 'secure_get') {
            const value = secretKey ? await this.context.secrets.get(secretKey) : null;
            this.post({ type: 'secure_get_result', reqId: msg.reqId, value: value ?? null });
          } else if (msg.type === 'secure_set' && secretKey) {
            await this.context.secrets.store(secretKey, String(msg.value ?? ''));
          } else if (msg.type === 'secure_remove' && secretKey) {
            await this.context.secrets.delete(secretKey);
          }
        } catch {
          if (msg.type === 'secure_get') {
            this.post({ type: 'secure_get_result', reqId: msg.reqId, value: null });
          }
        }
      }
    });
  }

  private async resolveGatewayCredentials(): Promise<{ gatewayUrl: string; apiKey: string }> {
    const config = vscode.workspace.getConfiguration('supremeai');
    const gatewayUrl = config.get<string>('gatewayUrl', DEFAULT_GATEWAY_URL);
    let secretToken: string;
    try {
      secretToken = (await this.context.secrets.get('supremeai.authToken')) || '';
    } catch {
      secretToken = '';
    }
    const apiKey =
      config.get<string>('apiKey', '').trim() ||
      secretToken.trim() ||
      process.env.SUPREMEAI_API_KEY ||
      '';
    return { gatewayUrl, apiKey };
  }

  private async callGateway(
    userText: string,
    model: string,
    state: UnifiedVsixState
  ): Promise<string> {
    const { gatewayUrl, apiKey } = await this.resolveGatewayCredentials();

    const activeSession = state.sessions.find((s) => s.id === state.activeSessionId);
    const history = (activeSession?.messages || []).slice(-12).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const systemContent = buildEffectiveSystemInstruction(
      state.activeRoleId,
      state.customInstruction,
      state.language
    );

    const messages = [
      { role: 'system', content: systemContent },
      ...history,
      { role: 'user', content: userText },
    ];

    const gatewayModel = tierToModel(model);
    const res = await gatewayFetch(
      '/v1/chat/completions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: gatewayModel,
          messages,
          stream: false,
          temperature: state.temperature,
          max_tokens: state.maxOutputTokens,
          reasoning_effort: thinkingLevelToReasoningEffort(state.thinkingLevel),
          runConfig: {
            thinking_level: state.thinkingLevel,
            google_search: state.enableSearchGrounding,
          },
        }),
      },
      { gatewayUrl, apiKey, onUserKeyRejected: warnUserKeyRejected }
    );

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Gateway HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      text?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content =
      typeof data?.choices?.[0]?.message?.content === 'string'
        ? data.choices[0].message.content
        : typeof data?.text === 'string'
          ? data.text
          : null;
    if (typeof content !== 'string') {
      throw new Error('Invalid gateway response payload');
    }
    return content;
  }

  private async transcribeVoice(
    audioData: string,
    mimeType: string,
    language: string
  ): Promise<string> {
    const { gatewayUrl, apiKey } = await this.resolveGatewayCredentials();

    const res = await gatewayFetch(
      '/api/transcribe',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioData, mimeType, language }),
      },
      { gatewayUrl, apiKey, onUserKeyRejected: warnUserKeyRejected }
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Voice transcription HTTP ${res.status}: ${body.slice(0, 160)}`);
    }
    const data = (await res.json()) as { transcript?: string; text?: string };
    return String(data?.transcript || data?.text || '').trim();
  }

  private post(data: unknown): void {
    this.view?.webview.postMessage(data);
  }

  private getHtml(webview: vscode.Webview, initialState: UnifiedVsixState): string {
    const nonce = getNonce();
    const initialJson = JSON.stringify({ state: initialState }).replace(/</g, '\\u003c');

    return `<!DOCTYPE html>
<html lang="${initialState.language}">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; media-src blob: data:;" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SupremeAI Chat</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: var(--vscode-font-family); font-size: 12px; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); margin: 0; display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
    #header { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 7px 8px; border-bottom: 1px solid var(--vscode-panel-border); font-size: 11px; flex-wrap: wrap; }
    .sync-pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--vscode-panel-border); cursor: pointer; background: transparent; color: var(--vscode-foreground); font-size: 10px; }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: #10b981; display: inline-block; }
    .dot.guest { background: #94a3b8; }
    .dot.offline { background: #f59e0b; }
    button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; border-radius: 4px; padding: 4px 8px; cursor: pointer; font-size: 11px; white-space: nowrap; }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
    #messages { flex: 1; overflow-y: auto; padding: 10px 8px; display: flex; flex-direction: column; gap: 8px; }
    .empty-hint { margin: auto; text-align: center; opacity: 0.7; font-size: 11px; line-height: 1.5; padding: 16px; }
    .msg { padding: 8px 10px; border-radius: 6px; max-width: 100%; white-space: pre-wrap; word-break: break-word; line-height: 1.45; }
    .msg.user { background: var(--vscode-inputOption-activeBackground); align-self: flex-end; }
    .msg.assistant { background: var(--vscode-editor-inactiveSelectionBackground); align-self: flex-start; }
    .msg.error { background: var(--vscode-inputValidation-errorBackground); color: var(--vscode-errorForeground); }
    .msg.thinking { opacity: 0.65; font-style: italic; }
    #inputbar { display: flex; gap: 6px; padding: 8px; border-top: 1px solid var(--vscode-panel-border); }
    #input { flex: 1; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 4px; padding: 6px 8px; resize: none; font-family: inherit; font-size: 12px; }
  </style>
</head>
<body>
  <div id="header">
    <button id="syncBtn" class="sync-pill" title="Click to sync with Web, Desktop & Mobile">
      <span id="syncDot" class="dot"></span>
      <span id="syncLabel">Synced</span>
    </button>
    <div style="display:flex;align-items:center;gap:4px;">
      <button id="signInBtn" title="Open SupremeAI Web Studio to Sign In">Sign In</button>
      <button id="openWebBtn" class="secondary" style="display:none;" title="Open SupremeAI Web Studio">Studio ↗</button>
      <button id="newSessionBtn" class="secondary" title="New Chat">+ New</button>
      <button id="clear" class="secondary" title="Clear Chat">Clear</button>
      <button id="langBtn" class="secondary" title="Switch EN / বাংলা">EN</button>
    </div>
  </div>

  <div id="messages"></div>

  <div id="inputbar">
    <textarea id="input" rows="2" placeholder="Ask SupremeAI..."></textarea>
    <button id="micBtn" class="secondary" title="Voice Input (BN / EN)">🎙️</button>
    <button id="send">Send</button>
  </div>

  <script nonce="${nonce}">
    const BOOT = ${initialJson};
    const vscode = acquireVsCodeApi();
    const elLangBtn = document.getElementById('langBtn');
    const elSyncDot = document.getElementById('syncDot');
    const elSyncLabel = document.getElementById('syncLabel');
    const elSignInBtn = document.getElementById('signInBtn');
    const elOpenWebBtn = document.getElementById('openWebBtn');
    const messagesEl = document.getElementById('messages');
    const inputEl = document.getElementById('input');
    const micBtn = document.getElementById('micBtn');
    const sendBtn = document.getElementById('send');

    let currentState = BOOT.state;
    let pendingThinkingEl = null;

    function append(cls, text) {
      const emptyEl = messagesEl.querySelector('.empty-hint');
      if (emptyEl) emptyEl.remove();
      const div = document.createElement('div');
      div.className = 'msg ' + cls;
      div.textContent = text;
      messagesEl.appendChild(div);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      return div;
    }

    function renderEmptyHint(st) {
      if (messagesEl.children.length > 0) return;
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.textContent = st.language === 'bn'
        ? 'SupremeAI প্রস্তুত — কোড, ডিবাগ বা আর্কিটেকচার নিয়ে যেকোনো প্রশ্ন লিখুন।'
        : 'SupremeAI Ready — ask anything about your code, debugging, or architecture.';
      messagesEl.appendChild(hint);
    }

    function renderState(st) {
      currentState = st;
      elLangBtn.textContent = st.language === 'bn' ? 'বাংলা' : 'EN';
      inputEl.placeholder = st.language === 'bn' ? 'SupremeAI-কে জিজ্ঞাসা করুন...' : 'Ask SupremeAI...';
      sendBtn.textContent = st.language === 'bn' ? 'পাঠান' : 'Send';

      const isLive = st.connectionStatus === 'live';
      elSyncDot.className = 'dot ' + (st.connectionStatus || 'guest');
      elSyncLabel.textContent = isLive
        ? (st.language === 'bn' ? 'লাইভ সিঙ্কড' : 'Live Synced')
        : st.connectionStatus === 'offline'
          ? 'Offline'
          : (st.language === 'bn' ? 'গেস্ট মোড' : 'Guest');

      elSignInBtn.style.display = isLive ? 'none' : 'inline-block';
      elSignInBtn.textContent = st.language === 'bn' ? 'সাইন ইন' : 'Sign In';
      elOpenWebBtn.style.display = isLive ? 'inline-block' : 'none';

      if (!pendingThinkingEl) {
        const active = (st.sessions || []).find((s) => s.id === st.activeSessionId);
        messagesEl.innerHTML = '';
        for (const msg of (active?.messages || [])) {
          append(msg.role === 'user' ? 'user' : 'assistant', msg.content);
        }
        renderEmptyHint(st);
      }
    }

    renderState(currentState);

    document.getElementById('syncBtn').addEventListener('click', () => {
      vscode.postMessage({ type: 'sync_now' });
    });
    elSignInBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'sign_in' });
    });
    elOpenWebBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'open_web' });
    });
    elLangBtn.addEventListener('click', () => {
      const next = currentState.language === 'bn' ? 'en' : 'bn';
      vscode.postMessage({ type: 'update_options', patch: { language: next } });
    });
    document.getElementById('newSessionBtn').addEventListener('click', () => {
      vscode.postMessage({ type: 'new_session' });
    });
    document.getElementById('clear').addEventListener('click', () => {
      vscode.postMessage({ type: 'clear' });
    });

    let activeRecorder = null;
    let activeStream = null;
    let recordedChunks = [];

    function stopMicHardware() {
      if (activeStream) {
        activeStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
        activeStream = null;
      }
      activeRecorder = null;
      micBtn.textContent = '🎙️';
    }

    micBtn.addEventListener('click', async () => {
      if (activeRecorder && activeRecorder.state !== 'inactive') {
        activeRecorder.stop();
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
        append('error', currentState.language === 'bn'
          ? 'এই পরিবেশে মাইক্রোফোন উপলব্ধ নয়। Studio ↗ খুলে ভয়েস ব্যবহার করুন।'
          : 'Microphone unavailable in this Webview. Open Studio ↗ for voice input.');
        return;
      }
      try {
        activeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        recordedChunks = [];
        activeRecorder = new MediaRecorder(activeStream);
        activeRecorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
        };
        activeRecorder.onstop = async () => {
          const mimeType = (activeRecorder && activeRecorder.mimeType) || 'audio/webm';
          stopMicHardware();
          if (!recordedChunks.length) return;
          const blob = new Blob(recordedChunks, { type: mimeType });
          const buf = await blob.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = '';
          for (let i = 0; i < bytes.length; i += 0x8000) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          }
          vscode.postMessage({
            type: 'transcribe',
            audioData: btoa(bin),
            mimeType: mimeType.split(';')[0] || 'audio/webm',
            language: currentState.language || 'en',
          });
        };
        activeRecorder.start(250);
        micBtn.textContent = '⏹️';
      } catch (_) {
        stopMicHardware();
        append('error', currentState.language === 'bn'
          ? 'VS Code-এ মাইক্রোফোন পারমিশন ব্লক করা আছে। OS সেটিংসে VS Code-এর মাইক চালু করুন অথবা Studio ↗ খুলুন।'
          : 'Microphone permission blocked in VS Code. Allow microphone access for VS Code in OS settings or open Studio ↗.');
      }
    });

    function send() {
      const text = inputEl.value.trim();
      if (!text) return;
      vscode.postMessage({ type: 'send', text });
      inputEl.value = '';
    }
    sendBtn.addEventListener('click', send);
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    });

    window.addEventListener('message', (event) => {
      const m = event.data;
      if (!m) return;
      if (m.type === 'sync_state' && m.state) {
        renderState(m.state);
      } else if (m.type === 'transcript') {
        const spoken = String(m.text || '').trim();
        if (spoken) {
          inputEl.value = inputEl.value.trim() ? inputEl.value.trim() + ' ' + spoken : spoken;
          inputEl.focus();
        }
      } else if (m.type === 'user') {
        append('user', m.text);
      } else if (m.type === 'thinking') {
        pendingThinkingEl = append('thinking', currentState.language === 'bn' ? 'চিন্তা করছে...' : 'Thinking...');
      } else if (m.type === 'assistant') {
        if (pendingThinkingEl) { pendingThinkingEl.remove(); pendingThinkingEl = null; }
        append('assistant', m.text);
      } else if (m.type === 'error') {
        if (pendingThinkingEl) { pendingThinkingEl.remove(); pendingThinkingEl = null; }
        append('error', 'Error: ' + m.text);
      } else if (m.type === 'cleared') {
        pendingThinkingEl = null;
        messagesEl.innerHTML = '';
        renderEmptyHint(currentState);
      }
    });

    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
  }
}

function getNonce(): string {
  return crypto.randomBytes(16).toString('hex');
}
