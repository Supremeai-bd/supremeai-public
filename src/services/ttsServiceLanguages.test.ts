import { afterEach, describe, expect, it } from 'vitest';
import { ttsService } from './ttsService';

describe('ttsService — selected language reaches the voice', () => {
  afterEach(() => {
    ttsService.setLanguage('en', { syncRemote: false });
  });

  it('Hindi selection resolves a hi-IN locale and Hindi neural voice (was en-US)', () => {
    const cfg = ttsService.setLanguage('hi', { syncRemote: false });
    expect(cfg.language).toBe('hi');
    expect(cfg.locale).toBe('hi-IN');
    const payload = ttsService.buildSynthesizePayload(ttsService.getSamplePhrase('hi'));
    expect(payload.language).toBe('hi');
    expect(payload.locale).toBe('hi-IN');
    expect(payload.edgeVoice).toMatch(/^hi-IN-/);
  });

  it('a Bangla dialect speaks with the Bangla voice and a dialect sample sentence', () => {
    const cfg = ttsService.setLanguage('bn-ctg', { syncRemote: false });
    expect(cfg.language).toBe('bn-ctg');
    expect(cfg.locale).toMatch(/^bn-/);
    const sample = ttsService.getSamplePhrase('bn-ctg');
    expect(sample).toContain('চাটগাঁইয়া');
    expect(ttsService.buildSynthesizePayload(sample).edgeVoice).toMatch(/^bn-/);
  });
});

// বাংলা মন্তব্য: locale preference কখনো provider-এর fallback voice code দিয়ে overwrite নয়।
describe('TTS locale identity', () => {
  afterEach(() => ttsService.setLanguage('en', { syncRemote: false }));
  it('retains an unlisted locale while reporting its actual fallback voice locale', () => {
    const config = ttsService.setLanguage('it', { syncRemote: false });
    expect(config.language).toBe('it');
    expect(config.locale).toBe('en-US');
    expect(ttsService.getConfig().language).toBe('it');
  });
  it('retains a regional locale while resolving a supported voice family', () => {
    const config = ttsService.setLanguage('es-mx', { syncRemote: false });
    expect(config.language).toBe('es-mx');
    expect(config.edgeVoice).toMatch(/^es-/);
  });
});
