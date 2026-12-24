import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChatMessageItem } from './ChatMessageItem';
import { ChatThread } from '../ChatThread';
import type { ChatMessage, ModelDetail, RolePersona } from '../../types';
import { useSpeechHighlightStore } from '../../stores/useSpeechHighlightStore';

afterEach(() => cleanup());

const ROLE: RolePersona = {
  id: 'generalist',
  name: 'Supreme Generalist',
  description: 'Assistant',
  systemPrompt: '',
  icon: 'Sparkles',
};

const MODEL: ModelDetail = {
  id: 'gemini-2.5-flash',
  name: 'Gemini Flash',
  provider: 'Google',
  description: 'Fast model',
  contextWindow: '1M',
  badge: 'Free',
};

describe('ChatMessageItem & ChatThread (#430)', () => {
  it('renders inline pie/donut chart, syntax-highlighted code, MathML, and content-visibility', () => {
    const msg: ChatMessage = {
      id: 'm-ai-1',
      role: 'assistant',
      timestamp: Date.now(),
      content: [
        'Formula: $a^2 + b^2 = c^2$',
        '```ts',
        'const total = 100;',
        '```',
        '```chart',
        '{"type":"donut","title":"Pool Share","unit":"%","data":[{"label":"Gemini","value":60},{"label":"Groq","value":40}]}',
        '```',
      ].join('\n'),
    };

    const { container } = render(
      <ChatMessageItem message={msg} activeRole={ROLE} activeModel={MODEL} />
    );

    expect(screen.getByTestId('chat-inline-pie-chart')).toBeTruthy();
    expect(screen.getByText('Gemini')).toBeTruthy();
    expect(container.querySelector('math')).toBeTruthy();
    expect(container.querySelector('msup')).toBeTruthy();
    expect(container.querySelector('code.language-ts span.text-purple-400')).toBeTruthy();
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.contentVisibility).toBe('auto');
  });

  it('stops forced auto-scroll during streaming when user scrolls up and shows New messages below pill', () => {
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'Hello', timestamp: Date.now() - 2000 },
      { id: 'a1', role: 'assistant', content: 'Hi there', timestamp: Date.now() - 1000 },
    ];

    const { container, rerender } = render(
      <ChatThread
        messages={messages}
        activeRole={ROLE}
        activeModel={MODEL}
        isStreaming={true}
        streamingContent="Chunk 1"
        onSendPrompt={vi.fn()}
        error={null}
      />
    );

    const viewport = container.querySelector('.chat-scroll-clean') as HTMLDivElement;
    Object.defineProperty(viewport, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(viewport, 'clientHeight', { value: 300, configurable: true });
    viewport.scrollTop = 100;

    // Simulate user scrolling up away from bottom (1000 - 100 - 300 = 600 > 120)
    fireEvent.scroll(viewport);
    expect(screen.getByTestId('new-messages-below-btn')).toBeTruthy();

    // Subsequent streaming chunk must NOT overwrite viewport.scrollTop while user is scrolled up
    rerender(
      <ChatThread
        messages={messages}
        activeRole={ROLE}
        activeModel={MODEL}
        isStreaming={true}
        streamingContent="Chunk 1 + Chunk 2"
        onSendPrompt={vi.fn()}
        error={null}
      />
    );
    expect(viewport.scrollTop).toBe(100);
  });
});

describe('read-aloud paragraph highlight', () => {
  it('marks the paragraph matching the spoken segment as active', () => {
    const content =
      'First paragraph talks about alpha beta gamma.\n\nSecond paragraph talks about gamma delta epsilon.';
    const msg: ChatMessage = { id: 'r-1', role: 'assistant', timestamp: Date.now(), content };
    render(<ChatMessageItem message={msg} activeRole={ROLE} activeModel={MODEL} />);
    expect(screen.queryByTestId('reading-block')).toBeNull();

    act(() => {
      useSpeechHighlightStore.getState().beginReading(content);
      useSpeechHighlightStore.getState().setSegment('Second paragraph talks about');
    });

    expect(screen.getByTestId('reading-paragraph-1').getAttribute('data-active')).toBe('true');
    expect(screen.getByTestId('reading-paragraph-0').getAttribute('data-active')).toBe('false');

    act(() => {
      useSpeechHighlightStore.getState().clear();
    });
    expect(screen.queryByTestId('reading-block')).toBeNull();
    const md = document.querySelector('.markdown-body');
    expect(md?.getAttribute('data-active')).toBe('false');
  });

  it('stays untouched while another message is being read', () => {
    const mine: ChatMessage = {
      id: 'r-2',
      role: 'assistant',
      timestamp: Date.now(),
      content: 'My own paragraph one.\n\nMy own paragraph two.',
    };
    render(<ChatMessageItem message={mine} activeRole={ROLE} activeModel={MODEL} />);
    act(() => {
      useSpeechHighlightStore.getState().beginReading('Some other message entirely.');
      useSpeechHighlightStore.getState().setSegment('Some other message');
    });
    expect(screen.queryByTestId('reading-block')).toBeNull();
    const md = document.querySelector('.markdown-body');
    expect(md?.getAttribute('data-active')).toBe('false');
    act(() => {
      useSpeechHighlightStore.getState().clear();
    });
  });
});

describe('OA-005 screenshot preview rendering', () => {
  it('styles hosted markdown images as lazy bordered previews', () => {
    const msg: ChatMessage = {
      id: 'shot-1',
      role: 'assistant',
      timestamp: Date.now(),
      content:
        'Page snapshot: ![page snapshot](https://sb.supabase.co/storage/v1/object/public/chat-screenshots/session/2026-12-24/shot-a.png)',
    };
    const { container } = render(
      <ChatMessageItem message={msg} activeRole={ROLE} activeModel={MODEL} />
    );
    const img = container.querySelector('.markdown-body img') as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.getAttribute('src')).toContain('chat-screenshots/session/2026-12-24/shot-a.png');
    expect(img.getAttribute('alt')).toBe('page snapshot');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.className).toContain('max-w-full');
    expect(img.className).toContain('rounded-lg');
  });

  it('renders hosted URL attachments as inline images', () => {
    const msg: ChatMessage = {
      id: 'shot-2',
      role: 'user',
      timestamp: Date.now(),
      content: 'ei link er screenshot dao',
      attachments: [
        {
          name: 'satellite-shot.jpg',
          mimeType: 'image/jpeg',
          data: 'https://sb.supabase.co/storage/v1/object/public/chat-screenshots/session/2026-12-24/shot-b.jpg',
        },
      ],
    };
    const { container } = render(
      <ChatMessageItem message={msg} activeRole={ROLE} activeModel={MODEL} />
    );
    const img = container.querySelector('img[src*="shot-b.jpg"]') as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.getAttribute('alt')).toBe('satellite-shot.jpg');
  });
});
