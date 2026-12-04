import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SORA_PROMPT_TEXT,
  SUPREMEAI_CAMPAIGN_SPEC,
  exportVideoSpecToSrt,
  getActiveSceneAtTime,
  parseCodeToVideoSpec,
  parseTextPromptToVideoSpec,
  serializeVideoSpecToCode,
} from './videoScriptSchema';

// বাংলা মন্তব্য: ভিডিও প্রম্পট পার্সার, কোড স্কিমা ভ্যালিডেশন ও SRT সাবটাইটেল এক্সপোর্টের ইউনিট টেস্ট।

describe('videoScriptSchema', () => {
  it('ships the 55-second 9:16 5-scene SupremeAI launch campaign spec', () => {
    expect(SUPREMEAI_CAMPAIGN_SPEC.aspectRatio).toBe('9:16');
    expect(SUPREMEAI_CAMPAIGN_SPEC.totalDurationSec).toBe(55);
    expect(SUPREMEAI_CAMPAIGN_SPEC.scenes).toHaveLength(5);
    expect(SUPREMEAI_CAMPAIGN_SPEC.sloganPrimary).toBe('BEYOND AI LIMITATIONS.');
    expect(SUPREMEAI_CAMPAIGN_SPEC.sloganSecondary).toBe('INTELLIGENCE THAT EVOLVES.');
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

  it('round-trips declarative JSON video code cleanly and rejects malformed syntax', () => {
    const code = serializeVideoSpecToCode(SUPREMEAI_CAMPAIGN_SPEC);
    const parsed = parseCodeToVideoSpec(code);
    expect(parsed.error).toBeUndefined();
    expect(parsed.spec?.scenes).toHaveLength(5);
    expect(parsed.spec?.totalDurationSec).toBe(55);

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
