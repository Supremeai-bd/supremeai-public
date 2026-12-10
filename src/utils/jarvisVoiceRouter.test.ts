import { describe, expect, it } from 'vitest';
import { classifySpokenJarvisCommand, computeJarvisToggleState } from './jarvisVoiceRouter';

describe('jarvisVoiceRouter', () => {
  it('keeps jarvis and live voice strictly synchronized across toggle & desync states', () => {
    // Both off -> turns both cleanly ON
    expect(computeJarvisToggleState(false, false)).toEqual({
      nextJarvisEnabled: true,
      nextLiveVoiceOpen: true,
      action: 'enable',
    });

    // Desync case 1: persisted jarvisEnabled=true after reload while liveVoiceOpen=false
    // Clicking toggle MUST turn BOTH OFF instead of re-opening live voice!
    expect(computeJarvisToggleState(true, false)).toEqual({
      nextJarvisEnabled: false,
      nextLiveVoiceOpen: false,
      action: 'disable',
    });

    // Desync case 2: liveVoiceOpen=true while jarvisEnabled=false
    expect(computeJarvisToggleState(false, true)).toEqual({
      nextJarvisEnabled: false,
      nextLiveVoiceOpen: false,
      action: 'disable',
    });

    // Normal ON -> OFF
    expect(computeJarvisToggleState(true, true)).toEqual({
      nextJarvisEnabled: false,
      nextLiveVoiceOpen: false,
      action: 'disable',
    });
  });

  it('routes voice UI commands directly to dashboard actions', () => {
    const darkCmd = classifySpokenJarvisCommand({ transcript: 'Hey Jarvis, turn on dark mode' });
    expect(darkCmd.kind).toBe('dashboard_action');
    expect(darkCmd.dashboardMatch.action).toBe('toggle_dark_mode');
    expect(darkCmd.shouldInterruptLiveReply).toBe(true);

    const bnCmd = classifySpokenJarvisCommand({ transcript: 'জার্ভিস, বাংলায় কথা বলো' });
    expect(bnCmd.kind).toBe('dashboard_action');
    expect(bnCmd.dashboardMatch.action).toBe('switch_lang_bn');

    const themeCmd = classifySpokenJarvisCommand({ transcript: 'Switch to Aurora theme' });
    expect(themeCmd.kind).toBe('dashboard_action');
    expect(themeCmd.dashboardMatch.action).toBe('set_live_theme');
    expect(themeCmd.dashboardMatch.payload).toBe('aurora-borealis');

    const stopCmd = classifySpokenJarvisCommand({ transcript: 'Jarvis stop' });
    expect(stopCmd.kind).toBe('dashboard_action');
    expect(stopCmd.dashboardMatch.action).toBe('disable_jarvis');
  });

  it('routes actionable spoken requests to autonomous task execution', () => {
    const buildCmd = classifySpokenJarvisCommand({
      transcript: 'Hey Jarvis, build me an invoice calculator website',
    });
    expect(buildCmd.kind).toBe('autonomous_task');
    expect(buildCmd.primaryGoal).toBe('build_app');
    expect(buildCmd.autoOpenDockTab).toBe('preview');

    const searchCmd = classifySpokenJarvisCommand({
      transcript: 'আজকের ডলারের দাম সার্চ করে দাও',
    });
    expect(searchCmd.kind).toBe('autonomous_task');
    expect(searchCmd.primaryGoal).toBe('live_web');

    const scheduleCmd = classifySpokenJarvisCommand({
      transcript: 'Remind me every day at 9am to check https://example.com',
    });
    expect(scheduleCmd.kind).toBe('autonomous_task');
    expect(scheduleCmd.primaryGoal).toBe('schedule_task');
  });

  it('STT হ্যালুসিনেশন/ফিলার পরিষ্কার করে এবং বাংলা প্রত্যয়-ভয়েস কমান্ড ধরে', () => {
    // বাংলা মন্তব্য: Whisper-এর "ধন্যবাদ।" শুধু-হ্যালুসিনেশন — কোনো টাস্ক নয়
    const hallucination = classifySpokenJarvisCommand({ transcript: 'ধন্যবাদ।' });
    expect(hallucination.kind).toBe('live_chat');
    expect(hallucination.cleanedTranscript).toBe('');

    // ফিলার/স্টটার বাদ দিয়ে আসল কমান্ড
    const cleanup = classifySpokenJarvisCommand({
      transcript: 'um, ami ami ami ekta dashboard banate chai',
    });
    expect(cleanup.kind).toBe('autonomous_task');
    expect(cleanup.primaryGoal).toBe('build_app');
    expect(cleanup.cleanedTranscript).not.toContain('um');
    expect(cleanup.cleanedTranscript).not.toContain('ami ami');

    // বাংলা ক্রিয়া-প্রত্যয়, যা আগের ইংরেজি ম্যাচার মিস করত
    expect(classifySpokenJarvisCommand({ transcript: 'ডার্ক মোড করেন' }).dashboardMatch.action).toBe(
      'toggle_dark_mode'
    );
    expect(
      classifySpokenJarvisCommand({ transcript: 'জার্ভিস, বাংলায় কথা বলেন' }).dashboardMatch.action
    ).toBe('switch_lang_bn');
    expect(classifySpokenJarvisCommand({ transcript: 'ভয়েস মোড বন্ধ' }).dashboardMatch.action).toBe(
      'disable_jarvis'
    );
  });

  it('কথা-বলার পেস-নিয়ন্ত্রণ live_chat-এ রাখে, টাস্ক হিসেবে চালায় না', () => {
    const slower = classifySpokenJarvisCommand({ transcript: 'একটু আস্তে বলো' });
    expect(slower.kind).toBe('live_chat');
    expect(slower.spokenControl).toBe('slower');
    expect(slower.shouldInterruptLiveReply).toBe(false);

    const repeat = classifySpokenJarvisCommand({ transcript: 'আবার বলো' });
    expect(repeat.spokenControl).toBe('repeat');

    // সাধারণ বাক্যে পেস-নিয়ন্ত্রণ ভুলভাবে ধরা পড়বে না
    const normal = classifySpokenJarvisCommand({
      transcript: 'ধীরগতির ইন্টারনেট নিয়ে একটা ব্লগ লিখে দাও',
    });
    expect(normal.spokenControl).toBeUndefined();
  });

  it('keeps casual conversational remarks in live_chat', () => {
    const chatCmd = classifySpokenJarvisCommand({
      transcript: 'How are you doing today?',
    });
    expect(chatCmd.kind).toBe('live_chat');
    expect(chatCmd.shouldInterruptLiveReply).toBe(false);
  });
});
