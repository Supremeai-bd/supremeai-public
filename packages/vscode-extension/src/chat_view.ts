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
import { renderSafeMarkdown } from './webview_markdown';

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
        try {
          const parsed = vscode.Uri.parse(webUrl, true);
          if (parsed.scheme === 'https' || parsed.scheme === 'http') {
            await vscode.env.openExternal(parsed);
          } else {
            this.post({ type: 'error', text: 'Refused to open unsupported URL scheme.' });
          }
        } catch {
          this.post({ type: 'error', text: 'Invalid web Studio URL configured.' });
        }
      } else if (
        msg.type === 'secure_get' ||
        msg.type === 'secure_set' ||
        msg.type === 'secure_remove'
      ) {
        const secretKey = String(msg.key || '');
        const isAllowedSecretKey = /^supremeai\.webview\.[A-Za-z0-9._-]{1,64}$/.test(secretKey);
        if (!isAllowedSecretKey) {
          if (msg.type === 'secure_get') {
            this.post({ type: 'secure_get_result', reqId: msg.reqId, value: null });
          }
          return;
        }
        try {
          if (msg.type === 'secure_get') {
            const value = await this.context.secrets.get(secretKey);
            this.post({ type: 'secure_get_result', reqId: msg.reqId, value: value ?? null });
          } else if (msg.type === 'secure_set') {
            await this.context.secrets.store(secretKey, String(msg.value ?? ''));
          } else if (msg.type === 'secure_remove') {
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
    /* বাংলা মন্তব্য (#512): আগে body 12 / header 11 / pill 10px — VS Code-এর নিজস্ব font-size (ডিফল্ট 13px) অনুসরণ।
       সব রং native --vscode-* token, তাই light/dark/high-contrast থিম অক্ষত; HC-তে contrastBorder দৃশ্যমান হয়। */
    body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size, 13px); line-height: 1.5; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); margin: 0; display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
    #header { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 8px; border-bottom: 1px solid var(--vscode-panel-border); font-size: 12px; flex-wrap: wrap; }
    .header-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
    .sync-pill { display: inline-flex; align-items: center; gap: 6px; min-height: 26px; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--vscode-panel-border); cursor: pointer; background: transparent; color: var(--vscode-foreground); font-size: 12px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; display: inline-block; flex-shrink: 0; }
    .dot.guest { background: #94a3b8; }
    .dot.offline { background: #f59e0b; }
    button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: 1px solid var(--vscode-button-border, transparent); border-radius: 4px; min-height: 26px; padding: 4px 10px; cursor: pointer; font-family: inherit; font-size: 12px; white-space: nowrap; }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
    button.sync-pill { background: transparent; color: var(--vscode-foreground); }
    button[aria-pressed="true"] { outline: 1px solid var(--vscode-focusBorder); }
    /* keyboard focus — VS Code-এর নিজস্ব focusBorder */
    button:focus-visible, #input:focus-visible, #messages:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
    #messages { flex: 1; overflow-y: auto; padding: 12px 10px; display: flex; flex-direction: column; gap: 10px; }
    .empty-hint { margin: auto; text-align: center; color: var(--vscode-descriptionForeground); font-size: var(--vscode-font-size, 13px); line-height: 1.55; padding: 16px; }
    .msg { padding: 8px 11px; border-radius: 6px; max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.55; border: 1px solid var(--vscode-contrastBorder, transparent); }
    .msg.user { background: var(--vscode-inputOption-activeBackground); align-self: flex-end; }
    .msg.assistant { background: var(--vscode-editor-inactiveSelectionBackground); align-self: flex-start; white-space: normal; }
    .msg.error { background: var(--vscode-inputValidation-errorBackground); color: var(--vscode-errorForeground); border-color: var(--vscode-inputValidation-errorBorder, transparent); }
    .msg.thinking { color: var(--vscode-descriptionForeground); font-style: italic; }
    /* safe markdown (renderSafeMarkdown — কেবল DOM node, কোনো HTML string নয়) */
    .msg.assistant > :first-child { margin-top: 0; }
    .msg.assistant > :last-child { margin-bottom: 0; }
    .msg.assistant p { margin: 0.45em 0; white-space: pre-wrap; }
    .msg.assistant h3, .msg.assistant h4, .msg.assistant h5 { margin: 0.8em 0 0.35em; line-height: 1.35; font-weight: 600; }
    .msg.assistant h3 { font-size: 1.2em; }
    .msg.assistant h4 { font-size: 1.1em; }
    .msg.assistant h5 { font-size: 1em; }
    .msg.assistant ul, .msg.assistant ol { margin: 0.45em 0; padding-left: 1.4em; }
    .msg.assistant li { margin: 0.2em 0; }
    .msg.assistant code { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.92em; background: var(--vscode-textCodeBlock-background); padding: 0.1em 0.35em; border-radius: 3px; }
    .msg.assistant pre { margin: 0.6em 0; padding: 8px 10px; overflow-x: auto; background: var(--vscode-textCodeBlock-background); border: 1px solid var(--vscode-contrastBorder, var(--vscode-panel-border)); border-radius: 4px; white-space: pre; }
    .msg.assistant pre code { background: transparent; padding: 0; font-size: var(--vscode-editor-font-size, 0.92em); }
    #inputbar { display: flex; gap: 6px; padding: 8px; border-top: 1px solid var(--vscode-panel-border); align-items: flex-end; }
    #input { flex: 1; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); border-radius: 4px; padding: 6px 8px; resize: none; font-family: inherit; font-size: var(--vscode-font-size, 13px); line-height: 1.45; }
    #input::placeholder { color: var(--vscode-input-placeholderForeground); }
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
  </style>
</head>
<body>
  <div id="header">
    <button id="syncBtn" type="button" class="sync-pill" title="Click to sync with Web, Desktop & Mobile">
      <span id="syncDot" class="dot" aria-hidden="true"></span>
      <span id="syncLabel" aria-live="polite">Synced</span>
    </button>
    <div class="header-actions">
      <button id="signInBtn" type="button" title="Open SupremeAI Web Studio to Sign In">Sign In</button>
      <button id="openWebBtn" type="button" class="secondary" style="display:none;" title="Open SupremeAI Web Studio">Studio ↗</button>
      <button id="newSessionBtn" type="button" class="secondary" title="New Chat">+ New</button>
      <button id="clear" type="button" class="secondary" title="Clear Chat">Clear</button>
      <button id="langBtn" type="button" class="secondary" title="Switch EN / বাংলা" aria-label="Language: English. Switch to Bangla">EN</button>
    </div>
  </div>

  <div id="messages" role="log" aria-live="polite" aria-label="SupremeAI conversation" tabindex="0"></div>

  <div id="inputbar">
    <label for="input" class="sr-only" id="inputLabel">Message SupremeAI</label>
    <textarea id="input" rows="2" placeholder="Ask SupremeAI..."></textarea>
    <button id="micBtn" type="button" class="secondary" title="Voice Input (BN / EN)" aria-label="Start voice input" aria-pressed="false"><span aria-hidden="true">🎙️</span></button>
    <button id="send" type="button">Send</button>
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

    // বাংলা মন্তব্য: নিরাপদ markdown renderer (webview_markdown.ts) — কেবল createElement/textContent।
    ${renderSafeMarkdown.toString()}

    function append(cls, text) {
      const emptyEl = messagesEl.querySelector('.empty-hint');
      if (emptyEl) emptyEl.remove();
      const div = document.createElement('div');
      div.className = 'msg ' + cls;
      if (cls === 'assistant') {
        renderSafeMarkdown(document, div, String(text || ''));
      } else {
        div.textContent = text;
      }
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
      elLangBtn.setAttribute('aria-label', st.language === 'bn' ? 'ভাষা: বাংলা। ইংরেজিতে বদলান' : 'Language: English. Switch to Bangla');
      document.documentElement.lang = st.language === 'bn' ? 'bn' : 'en';
      document.getElementById('inputLabel').textContent = st.language === 'bn' ? 'SupremeAI-কে বার্তা' : 'Message SupremeAI';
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
        messagesEl.replaceChildren();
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
      micBtn.firstElementChild.textContent = '🎙️';
      micBtn.setAttribute('aria-pressed', 'false');
      micBtn.setAttribute('aria-label', currentState.language === 'bn' ? 'ভয়েস ইনপুট শুরু করুন' : 'Start voice input');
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
        micBtn.firstElementChild.textContent = '⏹️';
        micBtn.setAttribute('aria-pressed', 'true');
        micBtn.setAttribute('aria-label', currentState.language === 'bn' ? 'রেকর্ডিং থামান' : 'Stop recording');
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
        messagesEl.replaceChildren();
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
