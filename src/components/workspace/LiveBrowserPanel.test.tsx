import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LiveBrowserPanel,
  shouldPreferLiveBrowser,
  describeLiveBrowserFailure,
  shouldRetryLiveBrowserConnect,
} from './LiveBrowserPanel';
import {
  checkLiveBrowserUrl,
  createLiveBrowserSession,
  issueLiveBrowserToken,
  listLiveBrowserSessions,
  setLiveBrowserControl,
} from '../../services/liveBrowserService';

vi.mock('../../services/liveBrowserService', () => ({
  checkLiveBrowserUrl: vi.fn().mockResolvedValue(undefined),
  closeLiveBrowserSession: vi.fn().mockResolvedValue(undefined),
  createLiveBrowserSession: vi.fn(),
  issueLiveBrowserToken: vi.fn(),
  listLiveBrowserSessions: vi.fn(),
  setLiveBrowserControl: vi.fn(),
}));

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];
  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  sent: string[] = [];

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(message: string): void {
    this.sent.push(message);
  }

  open(): void {
    this.readyState = MockWebSocket.OPEN;
  }

  message(payload: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  close(code = 1000, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason, wasClean: true } as CloseEvent);
  }
}

class MockImage {
  static instances: MockImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private currentSrc = '';

  constructor() {
    MockImage.instances.push(this);
  }

  set src(value: string) {
    this.currentSrc = value;
    this.onload?.();
  }

  get src(): string {
    return this.currentSrc;
  }
}

const sessions = [{ session_id: 'session-1', label: 'Research', url: 'https://example.test/' }];

async function selectLoadedSession(): Promise<void> {
  const sessionSelect = await screen.findByRole('combobox', { name: 'Browser session' });
  // বাংলা মন্তব্য: combobox আগে render হলেও API থেকে session option পরে আসতে পারে।
  await screen.findByRole('option', {
    name: `${sessions[0].label} · ${sessions[0].session_id.slice(0, 12)}`,
  });
  fireEvent.change(sessionSelect, { target: { value: sessions[0].session_id } });
}

async function connectSelectedSession(): Promise<MockWebSocket> {
  await selectLoadedSession();
  fireEvent.click(screen.getByTestId('live-browser-take-control'));
  await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
  const socket = MockWebSocket.instances[0];
  await act(async () => {
    socket.open();
    socket.message({ type: 'ready', width: 1280, height: 720, format: 'jpeg' });
  });
  expect(await screen.findByText('Live', { exact: true })).toBeTruthy();
  return socket;
}

async function handBackControl(socket: MockWebSocket): Promise<void> {
  fireEvent.click(screen.getByTestId('live-browser-hand-back'));
  await waitFor(() => expect(setLiveBrowserControl).toHaveBeenLastCalledWith('ai'));
  expect(socket.sent.map((message) => JSON.parse(message))).toContainEqual({ type: 'release' });
}

beforeEach(() => {
  MockWebSocket.instances = [];
  MockImage.instances = [];
  vi.mocked(listLiveBrowserSessions).mockResolvedValue(sessions);
  vi.mocked(createLiveBrowserSession).mockResolvedValue({
    session_id: 'session-new',
    label: 'Live browser',
    url: 'https://example.test/',
  });
  vi.mocked(setLiveBrowserControl).mockResolvedValue(undefined);
  vi.mocked(issueLiveBrowserToken).mockResolvedValue({
    token: 'lv1.session-1.token',
    session_id: 'session-1',
    ws_url: 'wss://browser.example.test/ws/sessions/session-1',
    expires_in: 300,
    expires_at: 123,
  });
  vi.stubGlobal('WebSocket', MockWebSocket);
  vi.stubGlobal('Image', MockImage);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('shouldPreferLiveBrowser', () => {
  it('keeps readable article pages in fast reader mode', () => {
    expect(
      shouldPreferLiveBrowser({
        url: 'https://docs.example.test/guide',
        statusCode: 200,
        html: '<main><h1>Guide</h1><p>Readable documentation.</p></main>',
        textPreview: 'Readable documentation with enough text to read directly.',
      })
    ).toBe(false);
  });

  it('prefers Chromium for challenge pages and empty JavaScript app shells', () => {
    expect(
      shouldPreferLiveBrowser({
        url: 'https://example.test/cdn-cgi/challenge-platform/',
        statusCode: 403,
        html: '',
        textPreview: '',
      })
    ).toBe(true);
    expect(
      shouldPreferLiveBrowser({
        url: 'https://app.example.test/',
        statusCode: 200,
        html: '<div id="root"></div><script type="module" src="/app.js"></script>',
        textPreview: '',
      })
    ).toBe(true);
  });

  it('does not treat unsupported schemes as live-browser targets', () => {
    expect(
      shouldPreferLiveBrowser({
        url: 'file:///tmp/page.html',
        statusCode: 403,
        html: '<div id="root"><script></script></div>',
        textPreview: '',
      })
    ).toBe(false);
  });
});

describe('LiveBrowserPanel', () => {
  it('waits for the selected session option before starting a connection', async () => {
    let resolveSessions!: (loadedSessions: typeof sessions) => void;
    vi.mocked(listLiveBrowserSessions).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSessions = resolve;
        })
    );
    render(<LiveBrowserPanel />);
    const connecting = connectSelectedSession();

    await waitFor(() => expect(listLiveBrowserSessions).toHaveBeenCalledOnce());
    expect(setLiveBrowserControl).not.toHaveBeenCalled();
    expect(MockWebSocket.instances).toHaveLength(0);

    await act(async () => resolveSessions(sessions));
    const socket = await connecting;
    expect(setLiveBrowserControl).toHaveBeenCalledWith('human');
    await handBackControl(socket);
  });

  it('pauses AI before opening its owner-signed WebSocket and hands control back safely', async () => {
    render(<LiveBrowserPanel initialUrl="https://example.test/" />);
    const socket = await connectSelectedSession();
    expect(setLiveBrowserControl).toHaveBeenCalledWith('human');
    expect(issueLiveBrowserToken).toHaveBeenCalledWith('session-1');
    expect(vi.mocked(setLiveBrowserControl).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(issueLiveBrowserToken).mock.invocationCallOrder[0]
    );
    const socketUrl = new URL(socket.url);
    expect(socketUrl.protocol).toBe('wss:');
    expect(socketUrl.searchParams.get('token')).toBe('lv1.session-1.token');

    vi.mocked(setLiveBrowserControl).mockImplementation(async (mode) => {
      if (mode === 'ai') expect(socket.readyState).toBe(MockWebSocket.CLOSED);
    });
    await handBackControl(socket);
    expect(screen.queryByTestId('live-browser-hand-back')).toBeNull();
    expect(screen.getByText('Offline', { exact: true })).toBeTruthy();
  });

  it('rejects an insecure WebSocket target and resumes AI on setup failure', async () => {
    vi.mocked(issueLiveBrowserToken).mockResolvedValueOnce({
      token: 'token',
      session_id: 'session-1',
      ws_url: 'ws://localhost:8000/ws/sessions/session-1',
      expires_in: 300,
      expires_at: 123,
    });
    render(<LiveBrowserPanel />);
    await selectLoadedSession();
    fireEvent.click(screen.getByTestId('live-browser-take-control'));

    expect(await screen.findByRole('alert')).toHaveTextContent(/unsafe WebSocket URL/);
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(setLiveBrowserControl).toHaveBeenNthCalledWith(1, 'human');
    expect(setLiveBrowserControl).toHaveBeenNthCalledWith(2, 'ai');
  });

  it('does not open a socket if the panel unmounts while its signed token is pending', async () => {
    let resolveToken!: (value: Awaited<ReturnType<typeof issueLiveBrowserToken>>) => void;
    vi.mocked(issueLiveBrowserToken).mockImplementationOnce(
      () => new Promise((resolve) => (resolveToken = resolve))
    );
    const { unmount } = render(<LiveBrowserPanel />);
    await selectLoadedSession();
    fireEvent.click(screen.getByTestId('live-browser-take-control'));
    await waitFor(() => expect(issueLiveBrowserToken).toHaveBeenCalledWith('session-1'));

    unmount();
    await waitFor(() => expect(setLiveBrowserControl).toHaveBeenLastCalledWith('ai'));
    await act(async () => {
      resolveToken({
        token: 'lv1.session-1.token',
        session_id: 'session-1',
        ws_url: 'wss://browser.example.test/ws/sessions/session-1',
        expires_in: 300,
        expires_at: 123,
      });
    });
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it('scales canvas clicks into the fixed 1280 × 720 frame coordinate space', async () => {
    render(<LiveBrowserPanel />);
    const socket = await connectSelectedSession();
    const canvas = screen.getByTestId('live-browser-canvas');
    Object.defineProperty(canvas, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 10, top: 20, width: 640, height: 360 }),
    });

    fireEvent.click(canvas, { clientX: 170, clientY: 110, button: 0 });
    expect(socket.sent.map((message) => JSON.parse(message))).toContainEqual({
      type: 'input',
      action: 'click',
      data: { x: 320, y: 180, vw: 1280, vh: 720, button: 'left' },
    });
    await handBackControl(socket);
  });

  it('draws valid screencast frames and ignores malformed frame payloads', async () => {
    render(<LiveBrowserPanel />);
    const socket = await connectSelectedSession();
    const canvas = screen.getByTestId('live-browser-canvas');
    const drawImage = vi.fn();
    Object.defineProperty(canvas, 'getContext', {
      configurable: true,
      value: () => ({ drawImage }),
    });
    await act(async () => {
      socket.message({ type: 'frame', data: 'aGVsbG8=' });
    });
    expect(drawImage).toHaveBeenCalledOnce();
    expect(MockImage.instances.at(-1)?.src).toBe('data:image/jpeg;base64,aGVsbG8=');
    const callsBeforeInvalid = drawImage.mock.calls.length;
    await act(async () => {
      socket.message({ type: 'frame', data: 'not valid base64!' });
    });
    expect(drawImage).toHaveBeenCalledTimes(callsBeforeInvalid);
    await handBackControl(socket);
  });

  it('starts an owner-checked session only after validating its HTTP(S) target', async () => {
    render(<LiveBrowserPanel initialUrl="https://example.test/path" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start live browser' }));
    await waitFor(() => expect(createLiveBrowserSession).toHaveBeenCalledOnce());
    expect(checkLiveBrowserUrl).toHaveBeenCalledTimes(1);
    expect(checkLiveBrowserUrl).toHaveBeenCalledWith('https://example.test/path');
    expect(createLiveBrowserSession).toHaveBeenCalledWith(
      expect.stringMatching(/^Live browser/),
      'https://example.test/path'
    );
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    const socket = MockWebSocket.instances[0];
    await act(async () => {
      socket.open();
      socket.message({ type: 'ready' });
    });
    await handBackControl(socket);
  });

  it('rejects non-HTTP navigation before calling the URL check endpoint', async () => {
    render(<LiveBrowserPanel initialUrl="https://example.test/" />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Live browser address' }), {
      target: { value: 'javascript://example.test/alert(1)' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/HTTP or HTTPS/);
    expect(checkLiveBrowserUrl).not.toHaveBeenCalled();
  });

  it('maps a dead or refusing backend (close 1006) to an actionable message and retries once', async () => {
    render(<LiveBrowserPanel initialUrl="https://example.test/" />);
    await selectLoadedSession();
    fireEvent.click(screen.getByTestId('live-browser-take-control'));
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    await act(async () => {
      MockWebSocket.instances[0].close(1006);
    });
    expect(await screen.findByText(/waking up|unreachable/i)).toBeTruthy();
    // idle spin-up থাকলে প্রথম 1006 স্বাভাবিক — প্যানেল নিজেই একবার আবার চেষ্টা করে।
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(2), {
      timeout: 6000,
      interval: 250,
    });
    const socket = MockWebSocket.instances[1];
    await act(async () => {
      socket.open();
      socket.message({ type: 'ready', width: 1280, height: 720, format: 'jpeg' });
    });
    expect(await screen.findByText('Live', { exact: true })).toBeTruthy();
  });
});

describe('live browser failure diagnostics', () => {
  it('explains close 1006 as waking-up-or-refused instead of a bare connection failure', () => {
    const message = describeLiveBrowserFailure(
      new Error('Live browser closed before ready (1006).')
    );
    expect(message).toContain('code 1006');
    expect(message).toContain('waking up');
    expect(
      shouldRetryLiveBrowserConnect(new Error('Live browser closed before ready (1006).'))
    ).toBe(true);
    expect(
      shouldRetryLiveBrowserConnect(new Error('Live browser closed before ready (5003).'))
    ).toBe(false);
    expect(
      describeLiveBrowserFailure(new Error('Live browser closed before ready (5003).'))
    ).toContain('code 5003');
    expect(
      describeLiveBrowserFailure(new Error('Live browser did not become ready in time.'))
    ).toContain('waking up');
    expect(
      describeLiveBrowserFailure(new Error('The browser backend returned an unsafe WebSocket URL.'))
    ).toContain('unsafe WebSocket URL');
    expect(describeLiveBrowserFailure('not an error')).toBe(
      'Could not connect to the live browser.'
    );
  });
});
