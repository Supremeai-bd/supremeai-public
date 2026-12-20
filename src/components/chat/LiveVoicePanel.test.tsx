import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LiveVoicePanel } from './LiveVoicePanel';
import { useThemeStore } from '../../stores/useThemeStore';
import { useAppPreferencesStore } from '../../stores/useAppPreferencesStore';
import { EN_DICT, TRANSLATIONS } from '../../utils/i18n';

vi.mock('./LiveVoiceAvatarCanvas', () => ({
  LiveVoiceAvatarCanvas: ({ isDark }: { isDark?: boolean }) => (
    <div data-testid="avatar-canvas" data-dark={String(isDark)} />
  ),
}));

afterEach(() => cleanup());

const renderPanel = () =>
  render(
    <LiveVoicePanel
      isOpen
      status="idle"
      voiceName="Kore"
      liveModelText=""
      levelsRef={{ current: { input: 0, output: 0 } }}
    />
  );

describe('LiveVoicePanel — অবতারের ব্যাকগ্রাউন্ড থিমের সাথে মেলে', () => {
  it('লাইট থিমে কোনো স্থায়ী কালো ব্যাকগ্রাউন্ড নেই, ক্যানভাস লাইট মোড পায়', () => {
    useThemeStore.setState({ resolvedScheme: 'light' } as never);
    renderPanel();
    const panel = screen.getByTestId('live-voice-panel');
    const classes = panel.className.split(/\s+/);
    expect(classes).not.toContain('bg-slate-950/85');
    expect(classes).toContain('bg-transparent');
    expect(classes).toContain('sm:bg-transparent');
    expect(panel.getAttribute('data-theme')).toBe('light');
    expect(screen.getByTestId('avatar-canvas').getAttribute('data-dark')).toBe('false');
  });

  it('ডার্ক থিমে ক্যানভাস ডার্ক মোড পায়; চ্যাটের সাথে আলাদা রঙিন গ্রেডিয়েন্ট নেই', () => {
    useThemeStore.setState({ resolvedScheme: 'dark' } as never);
    renderPanel();
    const panel = screen.getByTestId('live-voice-panel');
    expect(panel.getAttribute('data-theme')).toBe('dark');
    expect(panel.className).not.toMatch(/from-cyan-950|from-slate-50/);
    expect(screen.getByTestId('avatar-canvas').getAttribute('data-dark')).toBe('true');
  });
});

// বাংলা মন্তব্য: DB dictionary fixture দিয়ে visible control ও aria-label একই ভাষায় যাচাই।
it('localizes avatar controls from the selected dictionary, not a Bengali/English ternary', () => {
  const previous = TRANSLATIONS.es;
  const language = useAppPreferencesStore.getState().language;
  TRANSLATIONS.es = {
    ...EN_DICT,
    voiceShareScreen: 'Compartir pantalla',
    voiceScreen: 'Pantalla',
    voiceMuteMic: 'Silenciar micrófono',
    voiceMicLive: 'Escuchando',
  };
  useAppPreferencesStore.setState({ language: 'es' });
  try {
    render(
      <LiveVoicePanel
        isOpen
        status="listening"
        voiceName="Kore"
        liveModelText=""
        levelsRef={{ current: { input: 0, output: 0 } }}
        onToggleMute={() => {}}
        onToggleVision={() => {}}
      />
    );
    expect(screen.getByRole('button', { name: 'Compartir pantalla' })).toHaveTextContent(
      'Pantalla'
    );
    expect(screen.getByRole('button', { name: 'Silenciar micrófono' })).toHaveTextContent(
      'Escuchando'
    );
  } finally {
    cleanup();
    if (previous) TRANSLATIONS.es = previous;
    else delete TRANSLATIONS.es;
    useAppPreferencesStore.setState({ language });
  }
});

it('shows a live vision preview while screen share is active and hides it when off', () => {
  const baseProps = {
    isOpen: true,
    status: 'idle' as const,
    voiceName: 'Kore' as const,
    liveModelText: '',
    levelsRef: { current: { input: 0, output: 0 } },
  };
  const { rerender } = render(
    <LiveVoicePanel
      {...baseProps}
      visionMode="screen"
      latestVisionDataUrl="data:image/jpeg;base64,AAAA"
    />
  );
  const preview = screen.getByTestId('live-voice-vision-preview');
  expect(preview.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');

  rerender(
    <LiveVoicePanel
      {...baseProps}
      visionMode="off"
      latestVisionDataUrl="data:image/jpeg;base64,AAAA"
    />
  );
  expect(screen.queryByTestId('live-voice-vision-preview')).toBeNull();
});
