import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifySpokenJarvisCommand, computeJarvisToggleState } from './jarvisVoiceRouter';
import {
  stubAnalyzerIntent as stubAnalyzer,
  stubAnalyzerUnavailable,
} from '../test/analyzerFetchStub';

describe('jarvisVoiceRouter', () => {
  beforeEach(() => {
    // Analyzer unreachable by default in this suite — keyword fallback path.
    stubAnalyzerUnavailable();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps jarvis and live voice strictly synchronized across toggle & desync states', async () => {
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

  it('routes voice UI commands directly to dashboard actions', async () => {
    const darkCmd = await classifySpokenJarvisCommand({
      transcript: 'Hey Jarvis, turn on dark mode',
    });
    expect(darkCmd.kind).toBe('dashboard_action');
    expect(darkCmd.dashboardMatch.action).toBe('toggle_dark_mode');
    expect(darkCmd.shouldInterruptLiveReply).toBe(true);

    const bnCmd = await classifySpokenJarvisCommand({ transcript: 'জার্ভিস, বাংলায় কথা বলো' });
    expect(bnCmd.kind).toBe('dashboard_action');
    expect(bnCmd.dashboardMatch.action).toBe('switch_lang_bn');

    const themeCmd = await classifySpokenJarvisCommand({ transcript: 'Switch to Aurora theme' });
    expect(themeCmd.kind).toBe('dashboard_action');
    expect(themeCmd.dashboardMatch.action).toBe('set_live_theme');
    expect(themeCmd.dashboardMatch.payload).toBe('aurora-borealis');

    const stopCmd = await classifySpokenJarvisCommand({ transcript: 'Jarvis stop' });
    expect(stopCmd.kind).toBe('dashboard_action');
    expect(stopCmd.dashboardMatch.action).toBe('disable_jarvis');
  });

  it('routes actionable spoken requests to autonomous task execution', async () => {
    const buildCmd = await classifySpokenJarvisCommand({
      transcript: 'Hey Jarvis, build me an invoice calculator website',
    });
    expect(buildCmd.kind).toBe('autonomous_task');
    expect(buildCmd.primaryGoal).toBe('build_app');
    expect(buildCmd.autoOpenDockTab).toBe('preview');

    const searchCmd = await classifySpokenJarvisCommand({
      transcript: 'আজকের ডলারের দাম সার্চ করে দাও',
    });
    expect(searchCmd.kind).toBe('autonomous_task');
    expect(searchCmd.primaryGoal).toBe('live_web');

    const scheduleCmd = await classifySpokenJarvisCommand({
      transcript: 'Remind me every day at 9am to check https://example.com',
    });
    expect(scheduleCmd.kind).toBe('autonomous_task');
    expect(scheduleCmd.primaryGoal).toBe('schedule_task');
  });

  it('STT হ্যালুসিনেশন/ফিলার পরিষ্কার করে এবং বাংলা প্রত্যয়-ভয়েস কমান্ড ধরে', async () => {
    // বাংলা মন্তব্য: Whisper-এর "ধন্যবাদ।" শুধু-হ্যালুসিনেশন — কোনো টাস্ক নয়
    const hallucination = await classifySpokenJarvisCommand({ transcript: 'ধন্যবাদ।' });
    expect(hallucination.kind).toBe('live_chat');
    expect(hallucination.cleanedTranscript).toBe('');

    // ফিলার/স্টটার বাদ দিয়ে আসল কমান্ড
    const cleanup = await classifySpokenJarvisCommand({
      transcript: 'um, ami ami ami ekta dashboard banate chai',
    });
    expect(cleanup.kind).toBe('autonomous_task');
    expect(cleanup.primaryGoal).toBe('build_app');
    expect(cleanup.cleanedTranscript).not.toContain('um');
    expect(cleanup.cleanedTranscript).not.toContain('ami ami');

    // বাংলা ক্রিয়া-প্রত্যয়, যা আগের ইংরেজি ম্যাচার মিস করত
    expect(
      (await classifySpokenJarvisCommand({ transcript: 'ডার্ক মোড করেন' })).dashboardMatch.action
    ).toBe('toggle_dark_mode');
    expect(
      (await classifySpokenJarvisCommand({ transcript: 'জার্ভিস, বাংলায় কথা বলেন' })).dashboardMatch
        .action
    ).toBe('switch_lang_bn');
    expect(
      (await classifySpokenJarvisCommand({ transcript: 'ভয়েস মোড বন্ধ' })).dashboardMatch.action
    ).toBe('disable_jarvis');
  });

  it('কথা-বলার পেস-নিয়ন্ত্রণ live_chat-এ রাখে, টাস্ক হিসেবে চালায় না', async () => {
    const slower = await classifySpokenJarvisCommand({ transcript: 'একটু আস্তে বলো' });
    expect(slower.kind).toBe('live_chat');
    expect(slower.spokenControl).toBe('slower');
    expect(slower.shouldInterruptLiveReply).toBe(false);

    const repeat = await classifySpokenJarvisCommand({ transcript: 'আবার বলো' });
    expect(repeat.spokenControl).toBe('repeat');

    // সাধারণ বাক্যে পেস-নিয়ন্ত্রণ ভুলভাবে ধরা পড়বে না
    const normal = await classifySpokenJarvisCommand({
      transcript: 'ধীরগতির ইন্টারনেট নিয়ে একটা ব্লগ লিখে দাও',
    });
    expect(normal.spokenControl).toBeUndefined();
  });

  it('keeps casual conversational remarks in live_chat', async () => {
    const chatCmd = await classifySpokenJarvisCommand({
      transcript: 'How are you doing today?',
    });
    expect(chatCmd.kind).toBe('live_chat');
    expect(chatCmd.shouldInterruptLiveReply).toBe(false);
  });
});

describe('jarvisVoiceRouter analyzer-first routing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('routes a paraphrased build request the keyword templates miss', async () => {
    stubAnalyzer({
      primaryGoal: 'build_app',
      enableProjectBuilder: true,
      dashboardAction: 'none',
      autoOpenDockTab: 'preview',
      inferredLanguage: 'en',
    });
    const result = await classifySpokenJarvisCommand({
      transcript: 'please put together an online presence for my bakery business',
    });
    expect(result.kind).toBe('autonomous_task');
    expect(result.primaryGoal).toBe('build_app');
    expect(result.autoOpenDockTab).toBe('preview');
    expect(result.intent?.source).toBe('gemini');
  });

  it('analyzer plain-chat overrides the spoken-build keyword template', async () => {
    stubAnalyzer({ primaryGoal: 'chat', dashboardAction: 'none', inferredLanguage: 'en' });
    const result = await classifySpokenJarvisCommand({
      transcript: 'build me an invoice calculator website',
    });
    expect(result.kind).toBe('live_chat');
    expect(result.intent?.source).toBe('gemini');
  });

  it('analyzer dashboard action wins for paraphrased UI commands', async () => {
    stubAnalyzer({
      primaryGoal: 'dashboard_action',
      dashboardAction: 'toggle_dark_mode',
      inferredLanguage: 'en',
    });
    const result = await classifySpokenJarvisCommand({
      transcript: 'make the whole app feel darker please',
    });
    expect(result.kind).toBe('dashboard_action');
    expect(result.dashboardMatch.action).toBe('toggle_dark_mode');
  });

  it('falls back to keyword templates when the analyzer is unreachable', async () => {
    stubAnalyzerUnavailable();
    const result = await classifySpokenJarvisCommand({
      transcript: 'build me an invoice calculator website',
    });
    expect(result.kind).toBe('autonomous_task');
    expect(result.primaryGoal).toBe('build_app');
    expect(result.intent).toBeUndefined();
  });

  // Latency decision (2026-12-26): instant local voice paths stay local.
  // Unifying dashboard/speech-control/casual handling behind the analyzer
  // would put a network round-trip in front of every spoken UI command,
  // so these paths must never call fetch — pinned here as a regression
  // guard against reordering the router classification chain.
  it('keeps instant local paths network-free (latency guard)', async () => {
    const fetchSpy = vi.fn(async () => {
      throw new Error('network must not be called for instant voice paths');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const dark = await classifySpokenJarvisCommand({ transcript: 'turn on dark mode' });
    expect(dark.kind).toBe('dashboard_action');
    expect(dark.dashboardMatch.action).toBe('toggle_dark_mode');

    const spokenBn = await classifySpokenJarvisCommand({ transcript: 'ডার্ক মোড করেন' });
    expect(spokenBn.kind).toBe('dashboard_action');
    expect(spokenBn.dashboardMatch.action).toBe('toggle_dark_mode');

    const slower = await classifySpokenJarvisCommand({ transcript: 'একটু আস্তে বলো' });
    expect(slower.kind).toBe('live_chat');
    expect(slower.spokenControl).toBe('slower');

    const casual = await classifySpokenJarvisCommand({
      transcript: 'How are you doing today?',
    });
    expect(casual.kind).toBe('live_chat');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('still consults the analyzer for non-instant utterances (control)', async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            source: 'gemini',
            intent: { primaryGoal: 'chat', dashboardAction: 'none', inferredLanguage: 'en' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    );
    vi.stubGlobal('fetch', fetchSpy);
    const result = await classifySpokenJarvisCommand({
      transcript: 'make the whole app feel darker please',
    });
    expect(fetchSpy).toHaveBeenCalled();
    expect(result.intent?.source).toBe('gemini');
  });
});
