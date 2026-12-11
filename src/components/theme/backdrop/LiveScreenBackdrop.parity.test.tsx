import React from 'react';
import { createHash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_THEME_OPTIONS, LIVE_THEMES } from '../../../data/themePresets';
import { LiveScreenBackdrop } from '../LiveScreenBackdrop';

const state = vi.hoisted(() => ({
  current: {} as ReturnType<typeof import('../../../stores/useThemeStore').useThemeStore.getState>,
}));

vi.mock('../../../stores/useThemeStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../stores/useThemeStore')>();
  state.current = actual.useThemeStore.getState();
  return {
    ...actual,
    useThemeStore: (selector: (value: typeof state.current) => unknown) => selector(state.current),
  };
});

describe('LiveScreenBackdrop split-পূর্ব DOM parity', () => {
  it('সব theme, scheme, scrim ও chat-state-এ একই markup রাখে', () => {
    // বাংলা মন্তব্য: এই golden মূল 2,278L ফাইলে capture করা; split-এর পরে update নয়।
    // Canvas pixels নয়: DOM order, SVG paths, filters, CSS ও image refs সুরক্ষিত রাখে।
    const hashes: Record<string, string> = {};
    for (const theme of LIVE_THEMES) {
      for (const scheme of ['light', 'dark'] as const) {
        const scenarios: string[] = [];
        for (const scrim of ['subtle', 'balanced', 'focus'] as const) {
          for (const isChatView of [true, false]) {
            for (const isEmpty of [true, false]) {
              state.current = {
                ...state.current,
                liveTheme: theme.id,
                resolvedScheme: scheme,
                scrimIntensity: scrim,
                motionSpeed: 'normal',
                liveMotion: false,
                themeOptions: { ...DEFAULT_THEME_OPTIONS },
              };
              const markup = renderToStaticMarkup(
                <LiveScreenBackdrop isChatView={isChatView} isEmpty={isEmpty} />
              ).replace(/backdrop-noise-[a-zA-Z0-9_-]+/g, 'backdrop-noise-id');
              scenarios.push(`${scrim}/chat=${isChatView}/empty=${isEmpty}:${markup}`);
            }
          }
        }
        hashes[`${theme.id}/${scheme}`] = createHash('sha256')
          .update(scenarios.join('\n'))
          .digest('hex');
      }
    }
    expect(hashes).toMatchSnapshot();
  });
});
