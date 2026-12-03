import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatService } from './chatService';
import { stripBulkyAudioAttachmentsForStorage } from '../utils/imageAttachmentUtils';
import { onRequest as transcribeOnRequest } from '../../functions/api/transcribe';
import type { ChatMessage, ChatSession } from '../types';
import type { PagesContext } from '../../functions/_lib/edgeHelpers';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Voice & cross-platform bridge fixes (#438, #441)', () => {
  it('strips bulky >4KB audio/* base64 blobs before localStorage persistence while preserving transcripts and images', () => {
    const bigAudio = 'data:audio/webm;base64,' + 'A'.repeat(8192);
    const smallImage = 'data:image/png;base64,' + 'B'.repeat(6000);
    const sessions: ChatSession[] = [
      {
        id: 's1',
        title: 'Voice Session',
        createdAt: 1,
        updatedAt: 2,
        model: 'supreme-core',
        roleId: 'generalist',
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: 'Voice note',
            timestamp: 1,
            attachment: {
              name: 'voice.webm',
              mimeType: 'audio/webm',
              data: bigAudio,
              extractedText: 'হ্যালো সুপ্রিম এআই',
            },
            attachments: [
              {
                name: 'voice.webm',
                mimeType: 'audio/webm',
                data: bigAudio,
                extractedText: 'হ্যালো সুপ্রিম এআই',
              },
              {
                name: 'diagram.png',
                mimeType: 'image/png',
                data: smallImage,
              },
            ],
          },
        ],
      },
    ];

    const stripped = stripBulkyAudioAttachmentsForStorage(sessions);
    const msg = stripped[0].messages[0];
    expect(msg.attachment?.data).toBe('');
    expect(msg.attachment?.extractedText).toBe('হ্যালো সুপ্রিম এআই');
    expect(msg.attachments?.[0].data).toBe('');
    expect(msg.attachments?.[1].data).toBe(smallImage);
    // Original in-memory session remains intact for playback
    expect(sessions[0].messages[0].attachment?.data).toBe(bigAudio);
  });

  it('attaches an AbortSignal timeout to upstream /api/transcribe and cascades cleanly on upstream timeout', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    const seenSignals: Array<AbortSignal | null | undefined> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const href = String(url);
        seenSignals.push(init?.signal);
        if (href.endsWith('/api/transcribe')) {
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        }
        // Tier-2 Groq Whisper STT fallback succeeds
        return new Response(JSON.stringify({ text: 'Hello from Tier-2 STT' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );

    const fakeAudioBase64 = btoa('fake-audio-binary-content-1234567890');
    const req = new Request('https://supremeai-studio.pages.dev/api/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://supremeai-studio.pages.dev' },
      body: JSON.stringify({ audioData: fakeAudioBase64, mimeType: 'audio/webm' }),
    });

    const ctx = {
      request: req,
      env: {
        SUPREMEAI_UPSTREAM_ORIGIN: 'https://gateway.example',
        GROQ_API_KEY: 'gsk_dummy_short',
      },
    } as unknown as PagesContext;

    const res = await transcribeOnRequest(ctx);
    expect(res.status).toBe(200);
    const payload = (await res.json()) as { transcript?: string };
    expect(payload.transcript).toBe('Hello from Tier-2 STT');
    expect(seenSignals[0]).toBeInstanceOf(AbortSignal);
    expect(timeoutSpy).toHaveBeenCalledWith(8_000);
  });

  it.each(['', 'Please summarize'])(
    'keeps audio out of image_url and retains Gemini parts with prompt %j',
    async (content) => {
      let capturedBody: {
        messages?: Array<{ role: string; content: unknown; parts?: unknown[] }>;
      } = {};
      const encoder = new TextEncoder();
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        if (init?.body) {
          capturedBody = JSON.parse(String(init.body));
        }
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n')
              );
              controller.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        );
      });

      const messages: ChatMessage[] = [
        {
          id: 'u1',
          role: 'user',
          content,
          timestamp: 1000,
          attachment: {
            name: 'voice-note.webm',
            mimeType: 'audio/webm;codecs=opus',
            data: 'data:audio/webm;base64,UklGRg==',
          },
        },
      ];

      await chatService.streamChat({
        model: 'supreme-core',
        messages,
        onChunk: () => {},
        onDone: () => {},
        onError: (err) => {
          throw err;
        },
      });

      const userEntry = capturedBody.messages?.find((m) => m.role === 'user');
      expect(userEntry).toBeDefined();
      expect(typeof userEntry?.content).toBe('string');
      expect(String(userEntry?.content)).toContain('Voice message attached');
      expect(JSON.stringify(userEntry?.content)).not.toContain('image_url');
      expect(JSON.stringify(userEntry?.parts)).toContain('audio/webm');
    }
  );
});
