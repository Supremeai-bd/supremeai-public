import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SORA_PROMPT_TEXT,
  SUPREMEAI_CAMPAIGN_SPEC,
  addSceneToSpec,
  applyThemePaletteToSpec,
  buildSmartIdeaVideoSpec,
  duplicateSceneInSpec,
  exportVideoSpecToSrt,
  fitSceneDurationsToAudio,
  getActiveSceneAtTime,
  getVideoDimensions,
  moveSceneInSpec,
  parseCodeToVideoSpec,
  parseTextPromptToVideoSpec,
  removeSceneFromSpec,
  serializeVideoSpecToCode,
} from './videoScriptSchema';

// বাংলা মন্তব্য: ভিডিও প্রম্পট পার্সার, স্মার্ট আইডিয়া জেনারেটর, স্টোরিবোর্ড CRUD, অটো-ফিট ও SRT এক্সপোর্টের ইউনিট টেস্ট।

describe('videoScriptSchema', () => {
  it('ships the 55-second 9:16 5-scene SupremeAI launch campaign spec', () => {
    expect(SUPREMEAI_CAMPAIGN_SPEC.aspectRatio).toBe('9:16');
    expect(SUPREMEAI_CAMPAIGN_SPEC.totalDurationSec).toBe(55);
    expect(SUPREMEAI_CAMPAIGN_SPEC.scenes).toHaveLength(5);
    expect(SUPREMEAI_CAMPAIGN_SPEC.sloganPrimary).toBe('BEYOND AI LIMITATIONS.');
    expect(SUPREMEAI_CAMPAIGN_SPEC.sloganSecondary).toBe('INTELLIGENCE THAT EVOLVES.');
    expect(SUPREMEAI_CAMPAIGN_SPEC.subtitleMode).toBe('karaoke-bn');
  });

  it('compiles the structured Sora text prompt into 5 timed bilingual scenes', () => {
    const compiled = parseTextPromptToVideoSpec(DEFAULT_SORA_PROMPT_TEXT);
    expect(compiled.scenes).toHaveLength(5);
    expect(compiled.totalDurationSec).toBe(55);
    expect(compiled.scenes[0].headline).toBe('WHAT IF AI COULD EVOLVE?');
    expect(compiled.scenes[0].voiceoverBn).toContain('AI প্রতিদিন বদলাচ্ছে');
    expect(compiled.scenes[2].keywords).toHaveLength(5);
    expect(compiled.scenes[3].keywords).toContain('THE FUTURE IS MODULAR');
    expect(compiled.scenes[4].ctaPrimary).toBe('DISCOVER THE FUTURE WITH SUPREMEAI');
  });

  it('generates topic-aware Bangla storyboards from one-line cafe, ecommerce, and course ideas', () => {
    const cafeSpec = buildSmartIdeaVideoSpec(
      'আমাদের নতুন কফি শপ "Aroma Cafe"-র জন্য ২০ সেকেন্ডের রিলস বানাও, সাথে ২০% ছাড়!'
    );
    expect(cafeSpec.brandName).toBe('AROMA CAFE');
    expect(cafeSpec.scenes.length).toBe(4);
    expect(cafeSpec.totalDurationSec).toBe(20);
    expect(cafeSpec.scenes[0].visualMode).toBe('product-showcase');
    expect(cafeSpec.scenes[2].badgeText).toContain('২০%');

    const shopSpec = buildSmartIdeaVideoSpec(
      '"Style Mart" ফ্যাশন শপের নতুন পাঞ্জাবিতে ৩০% ডিসকাউন্ট ও ৳১২৯০ অফার'
    );
    expect(shopSpec.brandName).toBe('STYLE MART');
    expect(shopSpec.musicMood).toBe('upbeat');
    expect(shopSpec.scenes[0].priceBadge).toContain('৳');

    const courseSpec = buildSmartIdeaVideoSpec(
      '"NextGen Academy" ওয়েব ডেভেলপমেন্ট কোর্সের টিউটোরিয়াল প্রমো'
    );
    expect(courseSpec.brandName).toBe('NEXTGEN ACADEMY');
    expect(courseSpec.scenes[0].visualMode).toBe('educational-explainer');
  });

  it('supports full storyboard CRUD (add, duplicate, move, delete) and re-normalizes timeline', () => {
    const withAdded = addSceneToSpec(SUPREMEAI_CAMPAIGN_SPEC, 'scene-2');
    expect(withAdded.scenes).toHaveLength(6);
    expect(withAdded.scenes[2].startSec).toBe(14);
    expect(withAdded.scenes[3].startSec).toBe(21);

    const withDup = duplicateSceneInSpec(SUPREMEAI_CAMPAIGN_SPEC, 'scene-1');
    expect(withDup.scenes).toHaveLength(6);
    expect(withDup.scenes[1].title).toContain('(Copy)');

    const movedDown = moveSceneInSpec(SUPREMEAI_CAMPAIGN_SPEC, 'scene-1', 'down');
    expect(movedDown.scenes[0].id).toBe('scene-2');
    expect(movedDown.scenes[1].id).toBe('scene-1');
    expect(movedDown.scenes[0].startSec).toBe(0);

    const removed = removeSceneFromSpec(SUPREMEAI_CAMPAIGN_SPEC, 'scene-3');
    expect(removed.scenes).toHaveLength(4);
    expect(removed.totalDurationSec).toBe(42);
  });

  it('auto-fits scene durations to actual decoded TTS voiceover lengths with padding', () => {
    const fitted = fitSceneDurationsToAudio(
      SUPREMEAI_CAMPAIGN_SPEC,
      {
        'scene-1': 8.2,
        'scene-2': 10.0,
      },
      0.8
    );
    expect(fitted.scenes[0].endSec - fitted.scenes[0].startSec).toBeCloseTo(9.0, 1);
    expect(fitted.scenes[1].startSec).toBeCloseTo(9.0, 1);
    expect(fitted.scenes[1].endSec - fitted.scenes[1].startSec).toBeCloseTo(10.8, 1);
  });

  it('computes Full HD 1080p and preview 720p dimensions accurately across aspect ratios', () => {
    expect(getVideoDimensions('9:16', '1080p')).toEqual({ width: 1080, height: 1920 });
    expect(getVideoDimensions('16:9', '1080p')).toEqual({ width: 1920, height: 1080 });
    expect(getVideoDimensions('1:1', '1080p')).toEqual({ width: 1080, height: 1080 });
    expect(getVideoDimensions('9:16', '720p')).toEqual({ width: 720, height: 1280 });
  });

  it('round-trips declarative JSON video code cleanly including custom media and theme fields', () => {
    const themed = applyThemePaletteToSpec(SUPREMEAI_CAMPAIGN_SPEC, '#10b981', '#06b6d4');
    themed.brandLogoDataUrl = 'data:image/png;base64,AAAA';
    themed.scenes[0].mediaDataUrl = 'data:image/jpeg;base64,BBBB';
    themed.scenes[0].priceBadge = '৳৯৯০';

    const code = serializeVideoSpecToCode(themed);
    const parsed = parseCodeToVideoSpec(code);
    expect(parsed.error).toBeUndefined();
    expect(parsed.spec?.brandLogoDataUrl).toBe('data:image/png;base64,AAAA');
    expect(parsed.spec?.scenes[0].mediaDataUrl).toBe('data:image/jpeg;base64,BBBB');
    expect(parsed.spec?.scenes[0].priceBadge).toBe('৳৯৯০');
    expect(parsed.spec?.scenes[2].accentHex).toBe('#10b981');

    const invalid = parseCodeToVideoSpec('{ broken json');
    expect(invalid.spec).toBeUndefined();
    expect(invalid.error).toContain('Invalid JSON syntax');
  });

  it('resolves active scene boundaries and exports valid SRT timestamps', () => {
    expect(getActiveSceneAtTime(SUPREMEAI_CAMPAIGN_SPEC, 0).scene.id).toBe('scene-1');
    expect(getActiveSceneAtTime(SUPREMEAI_CAMPAIGN_SPEC, 10).scene.id).toBe('scene-2');
    expect(getActiveSceneAtTime(SUPREMEAI_CAMPAIGN_SPEC, 20).scene.id).toBe('scene-3');
    expect(getActiveSceneAtTime(SUPREMEAI_CAMPAIGN_SPEC, 35).scene.id).toBe('scene-4');
    expect(getActiveSceneAtTime(SUPREMEAI_CAMPAIGN_SPEC, 50).scene.id).toBe('scene-5');

    const srt = exportVideoSpecToSrt(SUPREMEAI_CAMPAIGN_SPEC);
    expect(srt).toContain('00:00:00,000 --> 00:00:06,000');
    expect(srt).toContain('00:00:42,000 --> 00:00:55,000');
    expect(srt).toContain('SupremeAI');
  });
});
