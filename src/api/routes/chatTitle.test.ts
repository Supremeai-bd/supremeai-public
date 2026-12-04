// @vitest-environment node
// বাংলা মন্তব্য (#591/#582): unified `/api/chat/title` — Node ও Edge একই Hono কপি চালায়।
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../app';
import { CHAT_TITLE_MAX_BODY_BYTES, buildHeuristicChatTitle, sanitizeChatTitle } from './chatTitle';

const ENV = { SUPREMEAI_CORE_URL: 'https://core.example.test' };
const AUTH = { Authorization: 'Bearer user-session-token' };

function llmFetch(content: string, status = 200) {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

function post(app: ReturnType<typeof createApiApp>, body: unknown, headers = AUTH) {
  return app.request(
    '/api/chat/title',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    ENV
  );
}

afterEach(() => vi.restoreAllMocks());

describe('POST /api/chat/title (unified Hono route)', () => {
  it('relays to the core gateway LLM, forwards the caller auth and sanitizes the title', async () => {
    const fetchMock = llmFetch('Title: "Supabase Login Form Setup."\nextra line');
    const app = createApiApp({ fetch: fetchMock });

    const res = await post(app, { message: 'can you build a login form with supabase auth' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ title: 'Supabase Login Form Setup', source: 'llm' });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://core.example.test/v1/chat/completions');
    expect((init!.headers as Record<string, string>).Authorization).toBe(AUTH.Authorization);
    const payload = JSON.parse(String(init!.body));
    expect(payload.stream).toBe(false);
    expect(payload.max_tokens).toBe(24);
    expect(payload.messages[1].content).toContain('login form');
  });

  it('accepts the OpenAI-style messages[] body the Edge copy supported', async () => {
    const fetchMock = llmFetch('বাংলা কবিতা লেখা');
    const app = createApiApp({ fetch: fetchMock });
    const res = await post(app, {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'বৃষ্টি নিয়ে একটা কবিতা লেখো' }] }],
    });
    expect(await res.json()).toEqual({ title: 'বাংলা কবিতা লেখা', source: 'llm' });
  });

  it('falls back to a deterministic heuristic when the gateway fails or answers junk', async () => {
    const down = createApiApp({
      fetch: vi.fn(async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });
    const res = await post(down, {
      message: 'please explain https://www.example.com/docs routing',
    });
    expect(await res.json()).toEqual({
      title: 'explain example.com routing',
      source: 'heuristic',
    });

    const junk = createApiApp({ fetch: llmFetch('..') });
    expect(await (await post(junk, { message: 'Write a poem about rain' })).json()).toEqual({
      title: 'Write a poem about rain',
      source: 'heuristic',
    });

    const http500 = createApiApp({ fetch: llmFetch('Ignored', 500) });
    expect((await (await post(http500, { message: 'hello world' })).json()).source).toBe(
      'heuristic'
    );
  });

  it('titles attachment-only messages from the file name', async () => {
    const app = createApiApp({ fetch: llmFetch('') });
    const res = await post(app, {
      attachmentName: 'q3_sales-report.pdf',
      attachmentMimeType: 'application/pdf',
    });
    expect(await res.json()).toEqual({ title: 'File: q3 sales report', source: 'heuristic' });
  });

  it('keeps the strict Node validation: 400 on empty or malformed input', async () => {
    const fetchMock = llmFetch('never');
    const app = createApiApp({ fetch: fetchMock });
    expect((await post(app, {})).status).toBe(400);
    expect((await post(app, { message: '   ' })).status).toBe(400);
    expect((await post(app, '{not json')).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects oversized bodies with 413 before any upstream call', async () => {
    const fetchMock = llmFetch('never');
    const app = createApiApp({ fetch: fetchMock });
    const res = await post(app, { message: 'x'.repeat(CHAT_TITLE_MAX_BODY_BYTES + 10) });
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers non-POST methods with 405 + Allow', async () => {
    const app = createApiApp();
    const res = await app.request('/api/chat/title', { method: 'GET' }, ENV);
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('POST');
  });
});

describe('chat title helpers', () => {
  it('sanitizes prefixes, quotes, trailing punctuation and long titles on a word boundary', () => {
    expect(sanitizeChatTitle('  \n# Topic: “Deploying Workers”!!')).toBe('Deploying Workers');
    expect(sanitizeChatTitle('**Title:** Redis Cache Tuning.')).toBe('Redis Cache Tuning');
    expect(sanitizeChatTitle('1. Budget Review')).toBe('Budget Review');
    // আসল শুরুর সংখ্যা (list marker নয়) অক্ষত থাকে
    expect(sanitizeChatTitle('2026 Budget Plan')).toBe('2026 Budget Plan');
    expect(sanitizeChatTitle('3D Printing Basics')).toBe('3D Printing Basics');
    const long = sanitizeChatTitle(
      'Designing a resilient multi region Postgres failover strategy for production'
    );
    expect(long.length).toBeLessThanOrEqual(46);
    expect(long.endsWith(' ')).toBe(false);
  });

  it('builds heuristic titles from text, code-stripped content and images', () => {
    expect(buildHeuristicChatTitle('```js\nconst a = 1\n``` fix this bug please')).toBe(
      'fix this bug please'
    );
    expect(buildHeuristicChatTitle('', 'IMG_2041.png', 'image/png')).toBe('Image: IMG 2041');
    expect(buildHeuristicChatTitle('')).toBe('New Conversation');
  });
});
