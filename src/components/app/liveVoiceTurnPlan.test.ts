// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildDashboardActionConfirmation, planLiveVoiceTurn } from './liveVoiceTurnPlan';
import { classifySpokenJarvisCommand } from '../../utils/jarvisVoiceRouter';

/**
 * বাংলা মন্তব্য: App.tsx থেকে সরানো লাইভ-ভয়েস টার্ন-প্ল্যানিং — আগে এই শাখাগুলো
 * (dashboard action, pace-control, autonomous task, plain chat) কোনো ইউনিট-টেস্টেই ছিল না।
 */

function plan(transcript: string, extra?: { fromTeardown?: boolean }) {
  return planLiveVoiceTurn({
    userText: transcript,
    assistantText: 'ok',
    fromTeardown: extra?.fromTeardown,
    classification: classifySpokenJarvisCommand({ transcript }),
  });
}

describe('planLiveVoiceTurn', () => {
  it('keeps teardown / empty turns as plain appends (no action)', () => {
    expect(
      planLiveVoiceTurn({
        userText: '',
        assistantText: 'bye',
        classification: classifySpokenJarvisCommand({ transcript: '' }),
      })
    ).toEqual({ kind: 'append', user: '', assistant: 'bye' });

    expect(plan('ডার্ক মোড করো', { fromTeardown: true }).kind).toBe('append');
  });

  it('maps spoken dashboard commands to a single action plan', () => {
    const dark = plan('ডার্ক মোড করেন');
    expect(dark).toMatchObject({ kind: 'dashboard_action', action: 'toggle_dark_mode' });

    const theme = plan('switch to aurora theme');
    expect(theme).toMatchObject({ kind: 'dashboard_action', action: 'set_live_theme' });
    expect(theme.kind === 'dashboard_action' && theme.payload).toBe('aurora-borealis');
  });

  it('routes explicit voice-off to disable_jarvis instead of toggling', () => {
    expect(plan('ভয়েস মোড বন্ধ')).toEqual({ kind: 'disable_jarvis' });
    expect(plan('জার্ভিস বন্ধ')).toEqual({ kind: 'disable_jarvis' });
  });

  it('keeps pace-control out of the chat/task pipeline', () => {
    expect(plan('একটু আস্তে বলো')).toMatchObject({
      kind: 'speech_control',
      control: 'slower',
    });
    expect(plan('আবার বলো')).toMatchObject({ kind: 'speech_control', control: 'repeat' });
  });

  it('forwards real tasks and keeps pure conversation as append', () => {
    expect(plan('আমার দোকানের জন্য একটা ইনভয়েস অ্যাপ বানাও')).toMatchObject({
      kind: 'autonomous_task',
      language: 'bn',
    });
    expect(plan('তুমি কেমন আছো')).toMatchObject({ kind: 'append' });
  });

  it('builds bilingual confirmation strings for dashboard actions', () => {
    expect(
      buildDashboardActionConfirmation({
        action: 'run_last_code',
        handled: false,
        language: 'bn',
      })
    ).toContain('কোনো কোড এখনো পাইনি');
    expect(
      buildDashboardActionConfirmation({
        action: 'toggle_dark_mode',
        handled: true,
        language: 'en',
      })
    ).toBe('Done — updated your workspace right away.');
    // বাংলা মন্তব্য: ডায়ালেক্ট কোডও বাংলা কনফার্মেশন পায় (Issue #307)
    expect(
      buildDashboardActionConfirmation({
        action: 'toggle_dark_mode',
        handled: true,
        language: 'bn-ctg',
      })
    ).toContain('সম্পন্ন');
  });
});
