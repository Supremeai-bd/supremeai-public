import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  Hand,
  LoaderCircle,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  checkLiveBrowserUrl,
  closeLiveBrowserSession,
  createLiveBrowserSession,
  issueLiveBrowserToken,
  listLiveBrowserSessions,
  setLiveBrowserControl,
  type LiveBrowserSession,
} from '../../services/liveBrowserService';

const FRAME_WIDTH = 1280;
const FRAME_HEIGHT = 720;
const MAX_FRAME_BASE64_LENGTH = 6_000_000;
const READY_TIMEOUT_MS = 15_000;
const CONNECT_RETRY_DELAY_MS = 2_500;

/**
 * বাংলা মন্তব্য (2027-01-02): WebSocket upgrade-এর HTTP status JS-এ পাওয়া যায় না —
 * dead host আর 403 দুটোই browser-এ error+close(1006) হয়ে আসে। তাই close code-ই
 * একমাত্র নির্ভরযোগ্য সংকেত: একই "Could not connect" বার্তায় গুটিয়ে না ফেলে
 * code অনুযায়ী সত্যিকারের কারণ ও পরবর্তী পদক্ষেপ দেখাই (Render free tier-এ idle
 * পরে প্রথম কানেক্টে spin-up লাগে — retry বার্তাও সেখান থেকে)।
 */
export function describeLiveBrowserFailure(error: unknown): string {
  if (!(error instanceof Error) || !error.message) {
    return 'Could not connect to the live browser.';
  }
  const closeMatch = /closed before ready \((\d+)\)/.exec(error.message);
  if (closeMatch) {
    return closeMatch[1] === '1006'
      ? 'The live browser did not answer (code 1006). It may be waking up after idle or refusing this session — wait a few seconds and take control again.'
      : `The live browser closed before it was ready (code ${closeMatch[1]}).`;
  }
  if (/did not become ready in time/.test(error.message)) {
    return 'The live browser did not become ready in time. It may be waking up after idle — wait a few seconds and take control again.';
  }
  return error.message;
}

export function shouldRetryLiveBrowserConnect(error: unknown): boolean {
  return error instanceof Error && /closed before ready \(1006\)/.test(error.message);
}
const MOVE_THROTTLE_MS = 40;

type ConnectionState = 'idle' | 'connecting' | 'connected' | 'error';
type ControlMode = 'ai' | 'human';

export interface LiveBrowserResponseHint {
  url: string;
  statusCode: number | null;
  html: string;
  textPreview: string;
}

/**
 * Reader-এ interstitial বা খালি SPA shell এলে Live mode-কে default করে।
 * বাংলা মন্তব্য: সাধারণ article-এ reader fast থাকে; login/challenge ও JS app-এ Chromium দরকার।
 */
export function shouldPreferLiveBrowser(response: LiveBrowserResponseHint): boolean {
  let target: URL;
  try {
    target = new URL(response.url);
  } catch {
    return false;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;

  if ([401, 403, 429].includes(response.statusCode ?? 0)) return true;
  if (
    /\/sorry\/|\/cdn-cgi\/challenge-platform/i.test(target.pathname) ||
    /anomaly-modal|g-recaptcha|unusual traffic|verify you are human/i.test(response.html)
  ) {
    return true;
  }

  const appShell =
    /<(?:div|main)[^>]*\bid=["'](?:root|app|app-root|__next|__nuxt)["']/i.test(response.html) ||
    /__NEXT_DATA__|__NUXT__|data-reactroot/i.test(response.html);
  const includesScript = /<script\b/i.test(response.html);
  return appShell && includesScript && response.textPreview.trim().length < 240;
}

function normalizedHttpUrl(raw: string): string {
  const value = raw.trim();
  if (!value || value.length > 2048) throw new Error('Enter a URL up to 2048 characters.');
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  const parsed = new URL(candidate);
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw new Error('Live browser URLs must use HTTP or HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs must not contain embedded credentials.');
  }
  return parsed.toString();
}

function sessionAddress(rawUrl: string | undefined): string {
  if (!rawUrl || rawUrl === 'about:blank') return '';
  try {
    return normalizedHttpUrl(rawUrl);
  } catch {
    return '';
  }
}

function createSocketUrl(rawUrl: string, token: string): string {
  const socketUrl = new URL(rawUrl);
  if (
    socketUrl.protocol !== 'wss:' ||
    !socketUrl.hostname ||
    socketUrl.username ||
    socketUrl.password ||
    socketUrl.search ||
    socketUrl.hash ||
    !token
  ) {
    throw new Error('The browser backend returned an unsafe WebSocket URL.');
  }
  socketUrl.searchParams.set('token', token);
  return socketUrl.toString();
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export interface LiveBrowserPanelProps {
  initialUrl?: string;
  onExit?: () => void;
}

export const LiveBrowserPanel: React.FC<LiveBrowserPanelProps> = ({ initialUrl = '', onExit }) => {
  const [sessions, setSessions] = useState<LiveBrowserSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [address, setAddress] = useState(() => sessionAddress(initialUrl));
  const [connection, setConnection] = useState<ConnectionState>('idle');
  const [controlMode, setControlMode] = useState<ControlMode>('ai');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const humanControlRef = useRef(false);
  const connectionGenerationRef = useRef(0);
  const resumedGenerationRef = useRef<number | null>(null);
  const frameSequenceRef = useRef(0);
  const lastDrawnFrameRef = useRef(0);
  const lastMoveAtRef = useRef(0);

  useEffect(() => setAddress(sessionAddress(initialUrl)), [initialUrl]);

  const loadSessions = useCallback(async () => {
    try {
      setSessions(await listLiveBrowserSessions());
      setError('');
    } catch (caught) {
      setError(errorMessage(caught, 'Could not load browser sessions.'));
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const drawFrame = useCallback((data: string) => {
    if (!data || data.length > MAX_FRAME_BASE64_LENGTH || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      return;
    }
    const sequence = ++frameSequenceRef.current;
    const image = new Image();
    image.onload = () => {
      if (sequence < lastDrawnFrameRef.current) return;
      const canvas = canvasRef.current;
      const context = canvas?.getContext('2d');
      if (!canvas || !context) return;
      if (canvas.width !== FRAME_WIDTH) canvas.width = FRAME_WIDTH;
      if (canvas.height !== FRAME_HEIGHT) canvas.height = FRAME_HEIGHT;
      context.drawImage(image, 0, 0, FRAME_WIDTH, FRAME_HEIGHT);
      lastDrawnFrameRef.current = sequence;
    };
    image.src = `data:image/jpeg;base64,${data}`;
  }, []);

  const closeSocket = useCallback((sendRelease: boolean) => {
    const socket = socketRef.current;
    socketRef.current = null;
    if (!socket) return;
    if (sendRelease && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: 'release' }));
      } catch {
        // বাংলা মন্তব্য: socket বন্ধ হয়ে গেলে release বাদ যাবে; owner pause API-ই authoritative।
      }
    }
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      socket.close(1000, 'Live browser panel closed');
    }
  }, []);

  const resumeControl = useCallback(async (generation: number): Promise<boolean> => {
    if (resumedGenerationRef.current === generation) return true;
    resumedGenerationRef.current = generation;
    humanControlRef.current = false;
    try {
      await setLiveBrowserControl('ai');
      setControlMode('ai');
      return true;
    } catch {
      // বাংলা মন্তব্য: owner resume না হলে human-control state রেখে পুনরায় চেষ্টা চালু রাখি।
      humanControlRef.current = true;
      setControlMode('human');
      return false;
    }
  }, []);

  const handleSocketMessage = useCallback(
    (raw: unknown, socket: WebSocket) => {
      if (socketRef.current !== socket || typeof raw !== 'string') return;
      if (raw.length > MAX_FRAME_BASE64_LENGTH + 4096) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      const message = parsed as Record<string, unknown>;
      if (message.type === 'ready') {
        setConnection('connected');
        setError('');
      } else if (message.type === 'frame' && typeof message.data === 'string') {
        drawFrame(message.data);
      } else if (message.type === 'input_ack') {
        const result = message.result;
        if (result && typeof result === 'object') {
          const detail = result as Record<string, unknown>;
          if (typeof detail.url === 'string') setAddress(detail.url.slice(0, 2048));
          if (detail.status === 'error' && typeof detail.error === 'string') {
            setError(detail.error.slice(0, 300));
          }
        }
      } else if (message.type === 'error') {
        setError(
          typeof message.message === 'string'
            ? message.message.slice(0, 300)
            : 'Live browser error.'
        );
      } else if (message.type === 'released') {
        closeSocket(false);
        humanControlRef.current = false;
        setControlMode('ai');
        setConnection('idle');
      }
    },
    [closeSocket, drawFrame]
  );

  const connectToSession = useCallback(
    async (session: LiveBrowserSession, options?: { allowRetry?: boolean }): Promise<void> => {
      const allowRetry = options?.allowRetry !== false;
      const generation = ++connectionGenerationRef.current;
      closeSocket(false);
      setBusy(true);
      setError('');
      setConnection('connecting');
      setSelectedSessionId(session.session_id);
      let controlTaken = false;
      let socket: WebSocket | null = null;
      try {
        // বাংলা মন্তব্য: AI owner-pause সফল না হওয়া পর্যন্ত remote input socket খোলা হয় না।
        await setLiveBrowserControl('human');
        humanControlRef.current = true;
        controlTaken = true;
        setControlMode('human');
        if (generation !== connectionGenerationRef.current) {
          if (!(await resumeControl(generation))) {
            setConnection('error');
            setError('Could not restore AI control after the live-browser view closed.');
          }
          return;
        }
        const token = await issueLiveBrowserToken(session.session_id);
        if (generation !== connectionGenerationRef.current) return;
        socket = new WebSocket(createSocketUrl(token.ws_url, token.token));
        socketRef.current = socket;

        let settled = false;
        let resolveReady!: () => void;
        let rejectReady!: (reason: Error) => void;
        const readyPromise = new Promise<void>((resolve, reject) => {
          resolveReady = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          rejectReady = (reason) => {
            if (settled) return;
            settled = true;
            reject(reason);
          };
        });
        const timeout = window.setTimeout(
          () => rejectReady(new Error('Live browser did not become ready in time.')),
          READY_TIMEOUT_MS
        );
        socket.onmessage = (event) => {
          handleSocketMessage(event.data, socket as WebSocket);
          if (typeof event.data === 'string') {
            try {
              if ((JSON.parse(event.data) as { type?: unknown }).type === 'ready') resolveReady();
            } catch {
              // বাংলা মন্তব্য: malformed packet স্বাভাবিক fail-closed message path-এ উপেক্ষিত।
            }
          }
        };
        // বাংলা মন্তব্য: upgrade ব্যর্থ হলে onerror-এর পরেই onclose আসে — code সহ reject
        // করার জন্য onerror-এ reject নয়; onclose-ই authoritative (onerror শুধু তাড়াতাড়ি রেস)।
        socket.onerror = () => undefined;
        socket.onclose = (event) => {
          if (!settled) rejectReady(new Error(`Live browser closed before ready (${event.code}).`));
          if (socketRef.current !== socket) return;
          socketRef.current = null;
          if (humanControlRef.current) {
            setConnection('error');
            setError('The live stream disconnected. Hand back to AI before leaving the session.');
          } else {
            setConnection('idle');
          }
        };
        try {
          await readyPromise;
        } finally {
          window.clearTimeout(timeout);
        }
      } catch (caught) {
        if (
          generation !== connectionGenerationRef.current &&
          resumedGenerationRef.current === generation
        ) {
          return;
        }
        // বাংলা মন্তব্য: idle-পরে spin-up-এ প্রথম 1006 স্বাভাবিক — একবারই স্বয়ংক্রিয় retry,
        // generation বদলালে (user অন্য কিছু করে ফেললে) retry বাতিল।
        if (
          allowRetry &&
          generation === connectionGenerationRef.current &&
          shouldRetryLiveBrowserConnect(caught)
        ) {
          setError('The live browser is unreachable or waking up — retrying…');
          await new Promise((resolve) => window.setTimeout(resolve, CONNECT_RETRY_DELAY_MS));
          if (generation === connectionGenerationRef.current) {
            return connectToSession(session, { allowRetry: false });
          }
        }
        if (socket && socketRef.current === socket) closeSocket(false);
        let handBackFailed = false;
        if (controlTaken && resumedGenerationRef.current !== generation) {
          handBackFailed = !(await resumeControl(generation));
        }
        if (!humanControlRef.current) setControlMode('ai');
        setConnection('error');
        setError(
          handBackFailed
            ? 'Could not restore AI control. Use Hand back to AI to retry.'
            : describeLiveBrowserFailure(caught)
        );
        throw caught;
      } finally {
        setBusy(false);
      }
    },
    [closeSocket, handleSocketMessage, resumeControl]
  );

  useEffect(
    () => () => {
      const generation = connectionGenerationRef.current;
      connectionGenerationRef.current += 1;
      const shouldResume = humanControlRef.current;
      closeSocket(true);
      if (shouldResume) {
        resumedGenerationRef.current = generation;
        humanControlRef.current = false;
        void setLiveBrowserControl('ai').catch(() => undefined);
      }
    },
    [closeSocket]
  );

  const takeControl = async () => {
    const session = sessions.find((item) => item.session_id === selectedSessionId);
    if (!session) {
      setError('Select an available browser session first.');
      return;
    }
    try {
      await connectToSession(session);
    } catch {
      // The connection error is shown in the panel.
    }
  };

  const createSession = async (targetUrl?: string) => {
    setBusy(true);
    setError('');
    try {
      const safeUrl = targetUrl ? normalizedHttpUrl(targetUrl) : undefined;
      if (safeUrl) await checkLiveBrowserUrl(safeUrl);
      const session = await createLiveBrowserSession(
        `Live browser ${new Date().toLocaleTimeString()}`,
        safeUrl
      );
      setSessions((current) => [
        session,
        ...current.filter((item) => item.session_id !== session.session_id),
      ]);
      setSelectedSessionId(session.session_id);
      setAddress(safeUrl || sessionAddress(session.url));
      await connectToSession(session);
    } catch (caught) {
      setError(errorMessage(caught, 'Could not create a browser session.'));
    } finally {
      setBusy(false);
    }
  };

  const navigate = async (event?: React.FormEvent) => {
    event?.preventDefault();
    try {
      const safeUrl = normalizedHttpUrl(address);
      setError('');
      if (!selectedSessionId) {
        await createSession(safeUrl);
        return;
      }
      await checkLiveBrowserUrl(safeUrl);
      if (!humanControlRef.current) {
        const session = sessions.find((item) => item.session_id === selectedSessionId);
        if (!session) throw new Error('Select an available browser session first.');
        await connectToSession(session);
      }
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        throw new Error('The live browser socket is not connected.');
      }
      socket.send(JSON.stringify({ type: 'input', action: 'navigate', data: { url: safeUrl } }));
      setAddress(safeUrl);
    } catch (caught) {
      setError(errorMessage(caught, 'Could not navigate the live browser.'));
    }
  };

  const sendInput = (action: string, data: Record<string, unknown> = {}): boolean => {
    const socket = socketRef.current;
    if (!humanControlRef.current || !socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type: 'input', action, data }));
    return true;
  };

  const handBackToAi = async () => {
    if (!humanControlRef.current) return;
    const generation = connectionGenerationRef.current;
    connectionGenerationRef.current += 1;
    setBusy(true);
    try {
      // বাংলা মন্তব্য: socket release আগে, AI resume পরে—দুই পক্ষ একই সময়ে page চালায় না।
      closeSocket(true);
      if (!(await resumeControl(generation))) {
        throw new Error('Could not hand control back to AI.');
      }
      setConnection('idle');
      setError('');
    } catch (caught) {
      // বাংলা মন্তব্য: resume ব্যর্থ হলে human-mode দেখিয়ে আবার hand-back চেষ্টা করার সুযোগ রাখি।
      humanControlRef.current = true;
      setControlMode('human');
      setConnection('error');
      setError(errorMessage(caught, 'Could not hand control back to AI.'));
    } finally {
      setBusy(false);
    }
  };

  const closeSelectedSession = async () => {
    if (!selectedSessionId) return;
    if (humanControlRef.current) {
      await handBackToAi();
      if (humanControlRef.current) return;
    }
    try {
      await closeLiveBrowserSession(selectedSessionId);
      setSessions((current) => current.filter((item) => item.session_id !== selectedSessionId));
      setSelectedSessionId('');
      setConnection('idle');
    } catch (caught) {
      setError(errorMessage(caught, 'Could not close the browser session.'));
    }
  };

  const exitLiveView = async () => {
    if (humanControlRef.current) {
      await handBackToAi();
      if (humanControlRef.current) return;
    }
    onExit?.();
  };

  const dispatchPointerInput = (
    event: React.MouseEvent<HTMLCanvasElement> | React.PointerEvent<HTMLCanvasElement>,
    action: 'click' | 'mousemove'
  ) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (action === 'mousemove') {
      if (event.timeStamp - lastMoveAtRef.current < MOVE_THROTTLE_MS) return;
      lastMoveAtRef.current = event.timeStamp;
    }
    if (action === 'click') event.currentTarget.focus();
    sendInput(action, {
      x: Math.max(0, ((event.clientX - rect.left) * FRAME_WIDTH) / rect.width),
      y: Math.max(0, ((event.clientY - rect.top) * FRAME_HEIGHT) / rect.height),
      vw: FRAME_WIDTH,
      vh: FRAME_HEIGHT,
      ...(action === 'click' ? { button: event.button === 2 ? 'right' : 'left' } : {}),
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      if (['w', 'r', 't', 'l', 'n'].includes(event.key.toLowerCase())) event.preventDefault();
      return;
    }
    if (event.key.length === 1) {
      event.preventDefault();
      sendInput('type', { text: event.key });
      return;
    }
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    event.preventDefault();
    sendInput('keydown', { key: event.key === ' ' ? 'Space' : event.key });
  };

  const handleWheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    sendInput('wheel', { delta_x: event.deltaX, delta_y: event.deltaY });
  };

  const connectionLabel =
    connection === 'connected' ? 'Live' : connection === 'connecting' ? 'Connecting' : 'Offline';

  return (
    <section
      data-testid="live-browser-panel"
      className="flex min-h-0 flex-1 flex-col bg-slate-950 text-slate-100"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
        <div className="flex items-center gap-2">
          <Monitor className="h-4 w-4 text-cyan-400" />
          <div>
            <h2 className="text-xs font-semibold">Live remote browser</h2>
            <p className="text-[10px] text-slate-400">
              Direct, authenticated WebSocket · {FRAME_WIDTH} × {FRAME_HEIGHT}
            </p>
          </div>
          <span
            role="status"
            aria-live="polite"
            className={`ml-1 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] ${connection === 'connected' ? 'bg-emerald-500/15 text-emerald-300' : connection === 'connecting' ? 'bg-amber-500/15 text-amber-300' : 'bg-slate-800 text-slate-400'}`}
          >
            {connection === 'connected' ? (
              <Wifi className="h-3 w-3" />
            ) : connection === 'connecting' ? (
              <LoaderCircle className="h-3 w-3 animate-spin" />
            ) : (
              <WifiOff className="h-3 w-3" />
            )}
            {connectionLabel}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {controlMode === 'human' && (
            <button
              type="button"
              data-testid="live-browser-hand-back"
              onClick={() => void handBackToAi()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-400 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Hand back to AI
            </button>
          )}
          <button
            type="button"
            onClick={() => void exitLiveView()}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-cyan-400 disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" /> Back to reader
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-3 py-2">
        <label className="flex min-w-[180px] flex-1 items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px]">
          <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <select
            aria-label="Browser session"
            value={selectedSessionId}
            disabled={controlMode === 'human' || busy}
            onChange={(event) => {
              const id = event.target.value;
              const session = sessions.find((item) => item.session_id === id);
              setSelectedSessionId(id);
              setAddress(sessionAddress(session?.url) || sessionAddress(initialUrl));
            }}
            className="w-full bg-transparent text-slate-100 outline-none disabled:opacity-60"
          >
            <option value="" className="bg-slate-900">
              Select session…
            </option>
            {sessions.map((session) => (
              <option key={session.session_id} value={session.session_id} className="bg-slate-900">
                {session.label} · {session.session_id.slice(0, 12)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void loadSessions()}
          aria-label="Refresh browser sessions"
          title="Refresh sessions"
          disabled={busy}
          className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:text-cyan-300 disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          data-testid="live-browser-new-session"
          onClick={() => void createSession(address.trim() || undefined)}
          disabled={busy || controlMode === 'human'}
          className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] text-cyan-200 disabled:opacity-50"
        >
          {busy ? (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}{' '}
          New session
        </button>
        <button
          type="button"
          data-testid="live-browser-take-control"
          onClick={() => void takeControl()}
          disabled={busy || !selectedSessionId || controlMode === 'human'}
          className="inline-flex items-center gap-1 rounded-lg bg-cyan-400 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 disabled:opacity-50"
        >
          <Hand className="h-3.5 w-3.5" /> Take control
        </button>
        <button
          type="button"
          aria-label="Close selected browser session"
          title="Close selected browser session"
          onClick={() => void closeSelectedSession()}
          disabled={busy || !selectedSessionId}
          className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:text-rose-300 disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <form
        onSubmit={(event) => void navigate(event)}
        className="flex items-center gap-1.5 border-b border-slate-800 px-3 py-2"
      >
        <button
          type="button"
          aria-label="Back"
          title="Back"
          onClick={() => sendInput('back')}
          disabled={connection !== 'connected'}
          className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Forward"
          title="Forward"
          onClick={() => sendInput('forward')}
          disabled={connection !== 'connected'}
          className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Reload"
          title="Reload"
          onClick={() => void navigate()}
          disabled={busy || !address}
          className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <input
          aria-label="Live browser address"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="https://example.com"
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-[11px] outline-none focus:border-cyan-400"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-cyan-400 px-3 py-1.5 text-[11px] font-semibold text-slate-950 disabled:opacity-50"
        >
          Go
        </button>
      </form>

      {error && (
        <p
          role="alert"
          className="border-b border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </p>
      )}

      <div className="relative flex min-h-[220px] flex-1 items-center justify-center overflow-hidden bg-black p-2">
        <div className="relative aspect-video w-full max-w-[1280px] max-h-full">
          <canvas
            ref={canvasRef}
            width={FRAME_WIDTH}
            height={FRAME_HEIGHT}
            tabIndex={0}
            aria-label="Live browser screen; focus and type to interact"
            data-testid="live-browser-canvas"
            onClick={(event) => dispatchPointerInput(event, 'click')}
            onPointerMove={(event) => dispatchPointerInput(event, 'mousemove')}
            onKeyDown={handleKeyDown}
            onWheel={handleWheel}
            onContextMenu={(event) => event.preventDefault()}
            className="absolute inset-0 h-full w-full touch-none bg-slate-900 object-contain outline-none focus:ring-1 focus:ring-cyan-400"
          />
          {connection !== 'connected' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/85 px-6 text-center">
              <Monitor className="h-8 w-8 text-cyan-400/70" />
              <p className="max-w-md text-xs text-slate-300">
                {connection === 'connecting'
                  ? 'Authenticating and opening the direct browser stream…'
                  : 'Choose a session and take control, or create a new browser session.'}
              </p>
              {connection === 'idle' && !selectedSessionId && (
                <button
                  type="button"
                  onClick={() => void createSession(address.trim() || undefined)}
                  disabled={busy || controlMode === 'human'}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" /> Start live browser
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
