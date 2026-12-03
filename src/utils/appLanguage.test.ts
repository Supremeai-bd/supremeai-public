import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_APP_LANGUAGE_CODES,
  dialectInstructionFor,
  dialectVoiceInstructionFor,
  htmlLangFor,
  textDirectionFor,
  responseLanguageInstructionFor,
  isBanglaAppLanguage,
  normalizeSupportedLanguage,
  toChatLanguage,
} from './appLanguage';
import { APP_LANGUAGE_OPTIONS } from './i18n';

describe('appLanguage', () => {
  it('lists exactly the languages offered in the settings dropdown', () => {
    expect([...SUPPORTED_APP_LANGUAGE_CODES].sort()).toEqual(
      APP_LANGUAGE_OPTIONS.map((o) => String(o.id)).sort()
    );
  });

  it('keeps supported codes (including Bangla dialects) and falls back otherwise', () => {
    expect(normalizeSupportedLanguage('bn-ctg')).toBe('bn-ctg');
    expect(normalizeSupportedLanguage(' BN-SYL ')).toBe('bn-syl');
    expect(normalizeSupportedLanguage('fr')).toBe('fr');
    expect(normalizeSupportedLanguage('klingon')).toBe('en');
    expect(normalizeSupportedLanguage(undefined, 'bn')).toBe('bn');
    expect(normalizeSupportedLanguage(42, 'bn-raj')).toBe('bn-raj');
  });

  it('maps every Bangla variant to "bn" for chat/TTS backends', () => {
    expect(toChatLanguage('bn-nkh')).toBe('bn');
    expect(toChatLanguage('bn')).toBe('bn');
    expect(toChatLanguage('es')).toBe('en');
    expect(toChatLanguage(null)).toBe('en');
  });

  it('uses a valid <html lang> for dialects', () => {
    expect(htmlLangFor('bn-ctg')).toBe('bn');
    expect(htmlLangFor('ja')).toBe('ja');
    expect(htmlLangFor('nope')).toBe('en');
  });

  it('adds a dialect hint to the system prompt only for regional dialects', () => {
    expect(dialectInstructionFor('bn-ctg')).toContain('Chittagonian');
    expect(dialectInstructionFor('bn-syl')).toContain('Sylheti');
    expect(dialectInstructionFor('bn')).toBe('');
    expect(dialectInstructionFor('en')).toBe('');
  });

  // বাংলা মন্তব্য (root-fix #dialect): ডায়ালেক্ট = বাচনভঙ্গি, বিষয় নয় — অঞ্চল-লিক বন্ধ।
  it('dialect hint is a speech-style setting and never leaks the region into content', () => {
    const ins = dialectInstructionFor('bn-raj');
    expect(ins).toContain('রাজশাহী');
    expect(ins).toContain('NOT a topic');
    expect(ins).toContain('NEVER set or mention this region');
    // টেক্সট-লেভেল ডায়ালেক্ট: আসল শব্দ-রূপ ও উদাহরণ থাকতে হবে
    expect(ins).toContain('কইল');
    // স্মার্ট স্প্লিট: টেকনিক্যাল = প্রমিত বাংলা
    expect(ins).toContain('প্রমিত বাংলা');
  });

  it('gives the live-avatar voice a delivery hint only for dialects', () => {
    expect(dialectVoiceInstructionFor('bn-raj')).toContain('Varendra');
    expect(dialectVoiceInstructionFor('bn-ctg')).toContain('Chittagonian coastal');
    expect(dialectVoiceInstructionFor('bn')).toBe('');
    expect(dialectVoiceInstructionFor('en')).toBe('');
  });

  it('recognizes dialect codes as Bangla everywhere', () => {
    expect(isBanglaAppLanguage('bn-raj')).toBe(true);
    expect(isBanglaAppLanguage('bn-ctg')).toBe(true);
    expect(isBanglaAppLanguage('bn')).toBe(true);
    expect(isBanglaAppLanguage('en')).toBe(false);
    expect(isBanglaAppLanguage('hi')).toBe(false);
    expect(isBanglaAppLanguage(null)).toBe(false);
  });
});

// বাংলা মন্তব্য: voice capability ও selected locale এক জিনিস নয়; নতুন locale যেন English না হয়।
describe('selected locale contract', () => {
  it.each(['it', 'es-mx', 'zh-hant-tw', 'sr-latn', 'bn-ctg'])(
    'preserves valid locale %s without another allowlist entry',
    (locale) => {
      expect(normalizeSupportedLanguage(locale)).toBe(locale);
    }
  );
  it.each(['', 'not-a-language-code', '../en', '<script>', 'x', 'abcd'])('rejects %j', (code) => {
    expect(normalizeSupportedLanguage(code)).toBe('en');
  });
  it('sets direction by language/script and clears RTL for a subsequent LTR selection', () => {
    expect(textDirectionFor('ar')).toBe('rtl');
    expect(textDirectionFor('fa-ir')).toBe('rtl');
    expect(textDirectionFor('az-arab')).toBe('rtl');
    expect(textDirectionFor('az-latn')).toBe('ltr');
    expect(textDirectionFor('bn-ctg')).toBe('ltr');
    expect(htmlLangFor('zh-hant-tw')).toBe('zh-hant-tw');
  });
  it('uses the exact selected language for text and spoken replies, permitting an explicit user override', () => {
    expect(responseLanguageInstructionFor('es-mx')).toContain('es-mx');
    expect(responseLanguageInstructionFor('es-mx')).toContain('explicitly');
    expect(responseLanguageInstructionFor('bn-ctg')).toContain('Chittagonian');
    expect(responseLanguageInstructionFor('it')).not.toContain('Default to English');
  });
});
