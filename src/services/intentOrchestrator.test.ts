import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildMemoryContextPrompt,
  detectAiLabIntent,
  detectChatImageIntent,
  detectDirectDashboardActionWithPayload,
  detectPromptLanguage,
  detectVideoStudioIntent,
  isContentCreationPrompt,
  isRunLastCodeCommand,
  loadUserMemory,
  orchestrateUserIntent,
  sanitizeSemanticFeatures,
  toBrainSemanticIntentHint,
} from './intentOrchestrator';
import {
  stubAnalyzerIntent as stubAnalyzer,
  stubAnalyzerUnavailable,
} from '../test/analyzerFetchStub';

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

  it('direct matcher gains spoken suffix forms from the shared patterns', () => {
    // Suffix-tolerant voice forms now single-sourced in voiceIntent and
    // OR-ed into the typed direct matcher (previously typed-only misses).
    expect(detectDirectDashboardActionWithPayload('বাংলা বলেন', false).action).toBe(
      'switch_lang_bn'
    );
    expect(detectDirectDashboardActionWithPayload('কালো থিম করেন', false).action).toBe(
      'toggle_dark_mode'
    );
    expect(detectDirectDashboardActionWithPayload('ইংরেজিতে কন', false).action).toBe(
      'switch_lang_en'
    );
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

describe('Video Studio chat-trigger (detectVideoStudioIntent)', () => {
  it('routes EN/BN/Banglish video-creation phrases with cleaned idea + aspect', () => {
    const en = detectVideoStudioIntent('make a 20 second reels video for my coffee shop offer');
    expect(en?.idea).toContain('coffee shop');
    expect(en?.aspectRatio).toBe('9:16');

    const bn = detectVideoStudioIntent('আমাদের কফি শপের জন্য একটা ভিডিও বানাও');
    expect(bn?.idea).toContain('কফি শপ');

    const banglish = detectVideoStudioIntent('ekta promo video banao amar dokaner jonno');
    expect(banglish?.idea).toContain('dokaner');

    const yt = detectVideoStudioIntent('make a youtube video about healthy food habits');
    expect(yt?.aspectRatio).toBe('16:9');
  });

  it('opens the studio on bare mention without inventing an idea', () => {
    const open = detectVideoStudioIntent('video studio kholo');
    expect(open).not.toBeNull();
    expect(open?.idea).not.toContain('studio');
  });

  it('leaves questions and unrelated chat alone', () => {
    expect(detectVideoStudioIntent('how to make a video with my phone?')).toBeNull();
    expect(detectVideoStudioIntent('what is a reels video?')).toBeNull();
    expect(detectVideoStudioIntent('summarize this article about reels marketing')).toBeNull();
  });

  it('orchestrateUserIntent returns open_video_studio, but animate stays AI Lab', async () => {
    const video = await orchestrateUserIntent({
      promptText: 'ekta reels video banao coffee shop er jonno',
    });
    expect(video.dashboardAction).toBe('open_video_studio');
    const payload = JSON.parse(video.actionPayload || '{}') as {
      idea: string;
      aspectRatio?: string;
    };
    expect(payload.idea).toContain('coffee shop');
    expect(payload.aspectRatio).toBe('9:16');

    const animated = await orchestrateUserIntent({
      promptText: 'animate this image into a video',
      attachment: {
        name: 'room.jpg',
        mimeType: 'image/jpeg',
        data: 'data:image/jpeg;base64,AAAA',
      },
    });
    expect(animated.dashboardAction).toBe('open_ai_lab');
  });
});

describe('Chat image generation (detectChatImageIntent)', () => {
  it('creates (not clarifies) for EN/BN/Banglish create-image phrases', () => {
    // ব্যবহারকারীর আসল কেস: "create a image of flower"
    const en = detectChatImageIntent('create a image of flower');
    expect(en?.prompt).toContain('flower');
    expect(en?.prompt).not.toMatch(/create/i);

    const bn = detectChatImageIntent('একটা ফুলের ছবি বানাও');
    expect(bn?.prompt).toContain('ফুলের');

    const banglish = detectChatImageIntent('ekta chhobi banao sunset er');
    expect(banglish?.prompt).toContain('sunset');
  });

  it('maps aspect hints from the phrase', () => {
    expect(detectChatImageIntent('make a phone wallpaper of mountains')?.aspectRatio).toBe('9:16');
    expect(detectChatImageIntent('generate a landscape image of a lake')?.aspectRatio).toBe('16:9');
    expect(detectChatImageIntent('draw a cat')?.aspectRatio).toBeUndefined();
  });

  it('leaves questions, animate, code-to-image and attached-image edits to other paths', () => {
    expect(detectChatImageIntent('how to create an image with AI?')).toBeNull();
    expect(detectChatImageIntent('animate this image')).toBeNull();
    expect(detectChatImageIntent('code to image of a chart')).toBeNull();
    expect(
      detectChatImageIntent('create a cartoon version of this image', {
        name: 'me.jpg',
        mimeType: 'image/jpeg',
        data: 'data:image/jpeg;base64,AAAA',
      })
    ).toBeNull();
    expect(detectChatImageIntent('search for images of cats')).toBeNull();
    expect(detectChatImageIntent('what is a beautiful flower?')).toBeNull();
  });
});

describe('orchestrateUserIntent answer-source planning', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('falls back to signal-based sources when the analyzer is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      })
    );
    const result = await orchestrateUserIntent({ promptText: 'what do u know about me' });
    expect(result.source).toBe('heuristic');
    expect(result.answerSources).toEqual(['memories', 'profile']);
  });

  it('lets the analyzer semantic plan override the fallback (unknown ids dropped)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              source: 'gemini',
              intent: { answerSources: ['history', 'bogus-source', 'memories'] },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
      )
    );
    const result = await orchestrateUserIntent({
      promptText: 'did we talk about my Comilla move before?',
    });
    expect(result.source).toBe('gemini');
    expect(result.answerSources).toEqual(['memories', 'history']);
  });

  it('merges semantic contract v2 fields (sanitized) and builds a Tiny Brain hint', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              source: 'gemini',
              intent: {
                brainGoal: 'ai_lab.animate_image',
                confidence: 1.7,
                semanticFeatures: ['animate_image', 'bogus_feature', 'animate_image'],
                preferredCapabilities: ['image_animate', 'bad name!'],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
      )
    );
    const result = await orchestrateUserIntent({
      promptText: 'what did we discuss about the picnic plans?',
    });
    expect(result.brainGoal).toBe('ai_lab.animate_image');
    expect(result.confidence).toBe(1);
    expect(result.abstain).toBeUndefined();
    expect(result.semanticFeatures).toEqual(['animate_image']);
    expect(result.preferredCapabilities).toEqual(['image_animate']);
    const hint = toBrainSemanticIntentHint(result);
    expect(hint).toMatchObject({
      goal: 'ai_lab.animate_image',
      confidence: 1,
      abstain: false,
      preferred_capabilities: ['image_animate'],
    });
  });

  it('turns low analyzer confidence into an explicit abstain', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              source: 'gemini',
              intent: { brainGoal: 'general', confidence: 0.2 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
      )
    );
    const result = await orchestrateUserIntent({
      promptText: 'what did we discuss about the picnic plans?',
    });
    expect(result.confidence).toBe(0.2);
    expect(result.abstain).toBe(true);
    expect(toBrainSemanticIntentHint(result)).toMatchObject({ abstain: true });
  });
});

describe('semantic contract v2 sanitizers + brain hint builder', () => {
  it('drops unknown/duplicate features and non-array input', () => {
    expect(sanitizeSemanticFeatures(['generate_image', 'nope', 'generate_image', 7])).toEqual([
      'generate_image',
    ]);
    expect(sanitizeSemanticFeatures('generate_image')).toBeUndefined();
  });

  it('returns null hint when the analyzer supplied no v2 meaning', () => {
    expect(
      toBrainSemanticIntentHint({
        primaryGoal: 'chat',
        enableSearchGrounding: false,
        needsClarification: false,
        recommendedThinkingLevel: 'LOW',
      })
    ).toBeNull();
  });

  it('falls back to semantic features as preferred capabilities for the brain', () => {
    const hint = toBrainSemanticIntentHint({
      primaryGoal: 'chat',
      brainGoal: 'create_video',
      confidence: 0.8,
      semanticFeatures: ['create_video'],
      enableSearchGrounding: false,
      needsClarification: false,
      recommendedThinkingLevel: 'MEDIUM',
    });
    expect(hint).toMatchObject({
      goal: 'create_video',
      complexity: 'medium',
      preferred_capabilities: ['create_video'],
    });
  });
});

describe('orchestrateUserIntent analyzer-first studio/image arbitration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('analyzer open_ai_lab wins and the detector supplies the payload', async () => {
    stubAnalyzer({
      primaryGoal: 'dashboard_action',
      dashboardAction: 'open_ai_lab',
      answerSources: ['web'],
    });
    const result = await orchestrateUserIntent({
      promptText: 'animate this image golden hour light',
      attachment: {
        name: 'sunset.jpg',
        mimeType: 'image/jpeg',
        data: 'data:image/jpeg;base64,AAAA',
      },
    });
    expect(result.source).toBe('gemini');
    expect(result.dashboardAction).toBe('open_ai_lab');
    expect(result.answerSources).toEqual(['web']);
    const payload = JSON.parse(result.actionPayload || '{}') as { section: string; seed: string };
    expect(payload.section).toBe('animate-image');
    expect(payload.seed).toContain('golden hour');
  });

  it('detector still decides studio routing when the analyzer returns plain chat', async () => {
    stubAnalyzer({
      primaryGoal: 'chat',
      dashboardAction: 'none',
      answerSources: ['history'],
    });
    const result = await orchestrateUserIntent({
      promptText: 'ekta reels video banao coffee shop er jonno',
    });
    expect(result.source).toBe('gemini');
    expect(result.dashboardAction).toBe('open_video_studio');
    expect(result.answerSources).toEqual(['history']);
    const payload = JSON.parse(result.actionPayload || '{}') as {
      idea: string;
      aspectRatio?: string;
    };
    expect(payload.idea).toContain('coffee shop');
    expect(payload.aspectRatio).toBe('9:16');
  });

  it('analyzer build goal overrides the video keyword detector', async () => {
    stubAnalyzer({
      primaryGoal: 'build_app',
      enableProjectBuilder: true,
      dashboardAction: 'none',
    });
    const result = await orchestrateUserIntent({
      promptText: 'make a reels video app landing page',
    });
    expect(result.primaryGoal).toBe('build_app');
    expect(result.dashboardAction).toBe('none');
  });

  it('passes the generate_image goal + sanitized payload; drops malformed payloads', async () => {
    stubAnalyzer({
      primaryGoal: 'generate_image',
      dashboardAction: 'none',
      actionPayload: JSON.stringify({ prompt: 'a red rose', aspectRatio: '16:9' }),
    });
    const ok = await orchestrateUserIntent({ promptText: 'create a image of a flower' });
    expect(ok.primaryGoal).toBe('generate_image');
    expect(ok.actionPayload).toContain('a red rose');

    stubAnalyzer({
      primaryGoal: 'generate_image',
      dashboardAction: 'none',
      actionPayload: 'not json!!',
    });
    const bad = await orchestrateUserIntent({ promptText: 'create a image of a flower' });
    expect(bad.primaryGoal).toBe('generate_image');
    expect(bad.actionPayload).toBeUndefined();
  });

  it('detectPromptLanguage uses the shared Banglish markers', () => {
    expect(detectPromptLanguage('dhonnobad bondhu, ami bhalo achi')).toBe('banglish');
    expect(detectPromptLanguage('hello there friend')).toBe('en');
    expect(detectPromptLanguage('আমি ভালো আছি')).toBe('bn');
  });
});

describe('preferredResponseStyle: analyzer-first, regex fallback', () => {
  const clearMemory = () => window.localStorage.removeItem('supremeai_user_memory_v1');

  it('learns concise from an analyzer paraphrase with no keyword signal', async () => {
    clearMemory();
    stubAnalyzer({ primaryGoal: 'chat', preferredResponseStyle: 'concise' });
    const result = await orchestrateUserIntent({
      promptText: 'in a nutshell please, what is photosynthesis?',
    });
    expect(result.preferredResponseStyle).toBe('concise');
    expect(loadUserMemory().preferredResponseStyle).toBe('concise');
  });

  it('lets analyzer detailed override a regex concise signal', async () => {
    clearMemory();
    stubAnalyzer({ primaryGoal: 'chat', preferredResponseStyle: 'detailed' });
    const result = await orchestrateUserIntent({
      promptText: 'give me a brief step by step guide to brewing tea',
    });
    expect(result.preferredResponseStyle).toBe('detailed');
    expect(loadUserMemory().preferredResponseStyle).toBe('detailed');
  });

  it('falls back to the prompt regex when the analyzer is unavailable', async () => {
    clearMemory();
    stubAnalyzerUnavailable();
    await orchestrateUserIntent({ promptText: 'give me a brief answer about gravity' });
    expect(loadUserMemory().preferredResponseStyle).toBe('concise');
  });

  // বাংলা মন্তব্য (#1129 A): story/poem prompt-এ analyzer ভুল করে build_app/code
  // dock বললেও শেষ ফলাফল chat + dock none হতে হবে; code-artifact prompt অপরিবর্তিত।
  it('content prompts never open the code dock even if the analyzer says build (#1129)', async () => {
    stubAnalyzer({
      primaryGoal: 'build_app',
      autoOpenDockTab: 'code',
      enableProjectBuilder: true,
    });
    const en = await orchestrateUserIntent({ promptText: 'akta golpo create koro' });
    expect(en.primaryGoal).toBe('chat');
    expect(en.autoOpenDockTab).toBe('none');
    expect(en.enableProjectBuilder).toBe(false);

    const bn = await orchestrateUserIntent({ promptText: 'একটা গল্প তৈরি করো' });
    expect(bn.primaryGoal).toBe('chat');
    expect(bn.autoOpenDockTab).toBe('none');
    expect(bn.enableProjectBuilder).toBe(false);
  });

  it('code-artifact prompts keep the analyzer build decision (#1129 positive control)', async () => {
    stubAnalyzer({
      primaryGoal: 'build_app',
      autoOpenDockTab: 'code',
      enableProjectBuilder: true,
    });
    const result = await orchestrateUserIntent({
      promptText: 'create a calculator app for me',
    });
    expect(result.primaryGoal).toBe('build_app');
    expect(result.autoOpenDockTab).toBe('code');
  });
});

describe('intent dock paraphrase regression (#1294)', () => {
  // Fixture pinning slice-A verb+noun co-requirement (#1129): a creation verb
  // alone is never code evidence — content nouns route to chat/none even when
  // the analyzer (stubbed here) insists on build_app/code; code-artifact nouns
  // preserve the build decision. Known coverage gap for follow-up slices
  // B/C/D: content nouns such as "blog"/"caption" are not yet in
  // CONTENT_CREATION_NOUN, so those prompts are intentionally NOT in this set.
  const CONTENT_PROMPTS: string[] = [
    'akta golpo create koro',
    'একটা গল্প তৈরি করো',
    'ekta kobita likhe dao',
    'আমার জন্য একটা কবিতা লিখে দাও',
    'write me a poem about the monsoon rain',
    'create a short story for kids',
    'bacchader jonno ekta kahini baniye dao',
    'একটা চিঠি লিখে দাও বন্ধুর জন্য',
    'write an essay about clean water',
    'ekta uponyas lekhar idea dao',
    'আমাকে একটা প্রবন্ধ লিখে দাও',
    'tell me a story about a river',
  ];

  const CODE_PROMPTS: string[] = [
    'create a calculator app for me',
    'build a todo app with local storage',
    'ekta website baniye dao',
    'আমার জন্য একটা ওয়েবসাইট তৈরি করো',
    'fix the bug in the login script',
    'login function ta fix koro',
    'make a dashboard component in React',
    'একটা portfolio page বানাও',
    'deploy the docker project',
    'refactor the plugin code',
    'একটা গেম বানাও',
    'write a script to resize images',
  ];

  it('content paraphrases never open the code dock', async () => {
    for (const promptText of CONTENT_PROMPTS) {
      window.localStorage.removeItem('supremeai_user_memory_v1');
      stubAnalyzer({
        primaryGoal: 'build_app',
        autoOpenDockTab: 'code',
        enableProjectBuilder: true,
      });
      const result = await orchestrateUserIntent({ promptText });
      expect(result.primaryGoal, promptText).toBe('chat');
      expect(result.autoOpenDockTab, promptText).toBe('none');
      expect(result.enableProjectBuilder, promptText).toBe(false);
    }
  });

  it('code paraphrases keep the build decision', async () => {
    for (const promptText of CODE_PROMPTS) {
      window.localStorage.removeItem('supremeai_user_memory_v1');
      stubAnalyzer({
        primaryGoal: 'build_app',
        autoOpenDockTab: 'code',
        enableProjectBuilder: true,
      });
      const result = await orchestrateUserIntent({ promptText });
      expect(result.primaryGoal, promptText).toBe('build_app');
      expect(result.autoOpenDockTab, promptText).toBe('code');
      expect(result.enableProjectBuilder, promptText).toBe(true);
    }
  });

  it('mixed content+code nouns resolve to code (precedence pin)', async () => {
    window.localStorage.removeItem('supremeai_user_memory_v1');
    stubAnalyzer({
      primaryGoal: 'build_app',
      autoOpenDockTab: 'code',
      enableProjectBuilder: true,
    });
    const result = await orchestrateUserIntent({
      promptText: 'write a story about a robot that builds an app',
    });
    expect(result.primaryGoal).toBe('build_app');
    expect(result.autoOpenDockTab).toBe('code');
  });

  it('isContentCreationPrompt unit pins', () => {
    expect(isContentCreationPrompt('ekta kobita likho')).toBe(true);
    expect(isContentCreationPrompt('একটা গল্প লিখো')).toBe(true);
    expect(isContentCreationPrompt('make a website')).toBe(false);
    expect(isContentCreationPrompt('write a story about an app')).toBe(false);
    expect(isContentCreationPrompt('what is the weather today')).toBe(false);
    expect(isContentCreationPrompt('ekta blog likho')).toBe(true);
    expect(isContentCreationPrompt('photo er jonno caption dao')).toBe(true);
    expect(isContentCreationPrompt('একটা ব্লগ লিখো')).toBe(true);
    expect(isContentCreationPrompt('blog website baniye dao')).toBe(false);
  });
});
