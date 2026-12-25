import { describe, expect, it } from 'vitest';
import {
  buildMemoryContextPrompt,
  detectAiLabIntent,
  detectDirectDashboardActionWithPayload,
  isRunLastCodeCommand,
  orchestrateUserIntent,
} from './intentOrchestrator';

describe('intentOrchestrator smart commands & adaptive memory', () => {
  it('supports natural EN/BN/Banglish direct dashboard commands', () => {
    expect(detectDirectDashboardActionWithPayload('dark mode koro', false).action).toBe(
      'toggle_dark_mode'
    );
    expect(detectDirectDashboardActionWithPayload('বাংলায় কথা বলো', false).action).toBe(
      'switch_lang_bn'
    );
    expect(detectDirectDashboardActionWithPayload('switch to english', false).action).toBe(
      'switch_lang_en'
    );
    expect(detectDirectDashboardActionWithPayload('turn on developer tools', false).action).toBe(
      'open_workspace_dock'
    );
    expect(detectDirectDashboardActionWithPayload('still background', false).action).toBe(
      'toggle_theme_motion'
    );
    const theme = detectDirectDashboardActionWithPayload('set cyberpunk theme', false);
    expect(theme.action).toBe('set_live_theme');
    expect(theme.payload).toBe('cyberpunk');
  });

  it('embeds learned brevity and language preferences cleanly into memory prompt', () => {
    const prompt = buildMemoryContextPrompt({
      preferredLanguage: 'bn',
      recentTopics: ['ecommerce', 'invoice'],
      interactionCount: 4,
      developerAffinityScore: 0,
      preferredResponseStyle: 'concise',
      updatedAt: Date.now(),
    });
    expect(prompt).toMatch(/Bengali/);
    expect(prompt).toMatch(/brief, direct answers/i);
    expect(prompt).toMatch(/ecommerce, invoice/);
  });
});

describe('run-last-code voice/chat command (replaces chat Run/Preview buttons)', () => {
  it('detects short EN / BN / Banglish run commands', () => {
    for (const phrase of [
      'run it',
      'Run',
      'preview',
      'please run the code',
      'show me the preview',
      'run it again',
      'চালাও',
      'কোডটা চালাও',
      'প্রিভিউ দেখাও',
      'রান করো',
      'chalao',
      'eta chalao',
      'preview dekhao',
      'run koro',
    ]) {
      expect(isRunLastCodeCommand(phrase), phrase).toBe(true);
      expect(detectDirectDashboardActionWithPayload(phrase, false).action, phrase).toBe(
        'run_last_code'
      );
    }
  });

  it('does not hijack real requests that merely mention running', () => {
    for (const phrase of [
      'run a marathon',
      'show me how to run a node server',
      'preview of the new iphone',
      'write code to run',
      'how do I run python',
      'chalao ekta website',
      'open settings',
    ]) {
      expect(isRunLastCodeCommand(phrase), phrase).toBe(false);
    }
  });
});

describe('AI Lab chat-trigger (detectAiLabIntent)', () => {
  const imageAttachment = {
    name: 'sunset.jpg',
    mimeType: 'image/jpeg',
    data: 'data:image/jpeg;base64,AAAA',
  };

  it('routes animate requests (EN/BN/Banglish) to Animate Image with seed + image', () => {
    const en = detectAiLabIntent('animate this image of a sunset over the ocean');
    expect(en?.section).toBe('animate-image');
    expect(en?.seed).toContain('sunset');

    const bn = detectAiLabIntent('ছবিটা অ্যানিমেট করো', imageAttachment);
    expect(bn?.section).toBe('animate-image');
    expect(bn?.image?.data).toContain('base64');

    const banglish = detectAiLabIntent('photo ta animate koro cinematic vabe', imageAttachment);
    expect(banglish?.section).toBe('animate-image');
    expect(banglish?.seed).toContain('cinematic');
  });

  it('routes smart-search and code-to-image phrases to their Lab panels', () => {
    expect(detectAiLabIntent('smart search for similar images of mountains')?.section).toBe(
      'smart-search'
    );
    expect(detectAiLabIntent('একই রকম ছবি খুঁজে দাও')?.section).toBe('smart-search');
    expect(detectAiLabIntent('code to image: a blue circle chart')?.section).toBe('code-to-image');
    expect(detectAiLabIntent('svg code ta png image banaw')?.section).toBe('code-to-image');
  });

  it('only claims deep-research / web-search when the user mentions the Lab', () => {
    expect(detectAiLabIntent('AI Lab-এ deep research করো climate change নিয়ে')?.section).toBe(
      'deep-research'
    );
    expect(detectAiLabIntent('AI Lab google search latest typescript version')?.section).toBe(
      'web-search'
    );
    expect(detectAiLabIntent('ai lab kholo')?.section).toBe('deep-research');
  });

  it('leaves inline chat paths alone (no Lab mention, no dedicated feature word)', () => {
    expect(detectAiLabIntent('ajker khobor search koro')).toBeNull();
    expect(detectAiLabIntent('deep research report on quantum computing')).toBeNull();
    expect(detectAiLabIntent('animate the button in CSS')).toBeNull();
    expect(detectAiLabIntent('build a dashboard app')).toBeNull();
    expect(detectAiLabIntent('what is the weather today?')).toBeNull();
  });

  it('orchestrateUserIntent returns open_ai_lab before any server call', async () => {
    const result = await orchestrateUserIntent({
      promptText: 'animate this image golden hour light',
      attachment: imageAttachment,
    });
    expect(result.dashboardAction).toBe('open_ai_lab');
    const payload = JSON.parse(result.actionPayload || '{}') as {
      section: string;
      seed: string;
      image?: { data: string };
    };
    expect(payload.section).toBe('animate-image');
    expect(payload.seed).toContain('golden hour');
    expect(payload.image?.data).toContain('base64');
  });
});
