// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  analyzeVoiceCommand,
  cleanVoiceTranscript,
  detectSpeechControlCommand,
  detectSpokenDashboardAction,
  extractSpokenTopic,
  isUsableVoiceTranscript,
  normalizeSpokenNumbers,
  resolveSttLanguageHint,
  stripVoiceWakePrefix,
  buildVoiceContextNote,
  buildSpeechControlConfirmation,
} from './voiceIntent';

/**
 * বাংলা মন্তব্য: ভয়েস-বুদ্ধিমত্তা স্তরের রিগ্রেশন — STT হ্যালুসিনেশন, স্টটার, filler,
 * বাংলা/বাংলিশ প্রত্যয়-ভয়েস কমান্ড, পেস-নিয়ন্ত্রণ ও ভাষা-হিন্ট কেস।
 */

describe('cleanVoiceTranscript — STT noise & hallucination removal', () => {
  it('drops classic Whisper hallucination sentences', () => {
    expect(cleanVoiceTranscript('ধন্যবাদ।')).toBe('');
    expect(cleanVoiceTranscript('Thank you for watching!')).toBe('');
    expect(cleanVoiceTranscript('Please subscribe to my channel')).toBe('');
    expect(cleanVoiceTranscript('আমাদের চ্যানেলে সাবস্ক্রাইব করুন')).toBe('');
    expect(cleanVoiceTranscript('subtitles by amara.org')).toBe('');
    expect(cleanVoiceTranscript('...')).toBe('');
  });

  it('removes fillers, stutters and trailing noise markers', () => {
    expect(cleanVoiceTranscript('um, ami ekta app banate chai')).toBe('ami ekta app banate chai');
    expect(cleanVoiceTranscript('আমি আমি আমি একটা ছবি চাই')).toBe('আমি একটা ছবি চাই');
    expect(cleanVoiceTranscript('what is up, you know, with the server')).toBe(
      'what is up, with the server'
    );
    expect(cleanVoiceTranscript('আজকের খবর বলো [music]')).toBe('আজকের খবর বলো');
    expect(cleanVoiceTranscript('আজকের খবর বলো (হাসি) [no speech] (laughs)')).toBe('আজকের খবর বলো');
    const repeatedNoise = Array.from({ length: 64 }, (_, index) =>
      index % 2 === 0 ? '(হাসি)' : '[music]'
    ).join(' ');
    expect(cleanVoiceTranscript(`আজকের খবর বলো ${repeatedNoise}`)).toBe('আজকের খবর বলো');
    expect(cleanVoiceTranscript('আজকের (music) খবর বলো')).toBe('আজকের (music) খবর বলো');
    expect(cleanVoiceTranscript('hey, ok, build me a dashboard')).toBe('build me a dashboard');
  });

  it('repairs common Banglish/Bangla STT spelling noise without changing meaning', () => {
    expect(cleanVoiceTranscript('কিতা করস তুয়ে')).toContain('কী করস তুয়ে');
    expect(cleanVoiceTranscript('বানাইয়া দাও')).toBe('বানিয়ে দাও');
    expect(cleanVoiceTranscript('কেমোন আছেন')).toBe('কেমন আছেন');
  });

  it('keeps genuine short commands intact (no over-cleaning)', () => {
    for (const phrase of ['চালাও', 'run it', 'ডার্ক মোড করো', 'আজকের ডলারের দাম বলো']) {
      expect(cleanVoiceTranscript(phrase), phrase).toBe(phrase);
    }
  });

  it('normalizes Unicode (NFC) so decomposed Bangla matches matchers', () => {
    const decomposed = 'দু\u09BF\u09A8'; // "দিন" with decomposed i-kar
    expect(cleanVoiceTranscript(decomposed)).toBe(decomposed.normalize('NFC'));
  });
});

describe('isUsableVoiceTranscript', () => {
  it('rejects empty, punctuation-only and hallucination-only transcripts', () => {
    expect(isUsableVoiceTranscript('')).toBe(false);
    expect(isUsableVoiceTranscript('  ... ')).toBe(false);
    expect(isUsableVoiceTranscript('ধন্যবাদ।')).toBe(false);
    expect(isUsableVoiceTranscript('a')).toBe(false);
  });

  it('accepts real speech', () => {
    expect(isUsableVoiceTranscript('আজকের আবহাওয়া বলো')).toBe(true);
    expect(isUsableVoiceTranscript('ok')).toBe(true);
  });
});

describe('detectSpokenDashboardAction — Bangla suffix-tolerant voice commands', () => {
  it('matches Bengali verb-endings the English matcher misses', () => {
    expect(detectSpokenDashboardAction('ডার্ক মোড করেন').action).toBe('toggle_dark_mode');
    expect(detectSpokenDashboardAction('লাইট থিম কইরা দেন').action).toBe('toggle_light_mode');
    expect(detectSpokenDashboardAction('বাংলায় কথা বলেন').action).toBe('switch_lang_bn');
    expect(detectSpokenDashboardAction('ইংরেজিতে কন').action).toBe('switch_lang_en');
  });

  it('routes mic & voice-mode phrases to the right action', () => {
    expect(detectSpokenDashboardAction('ভয়েস মোড চালু করো').action).toBe('toggle_voice');
    // বাংলা মন্তব্য: স্পষ্ট "বন্ধ" = force-off; toggle নয় (state-mismatch এড়াতে)
    expect(detectSpokenDashboardAction('মাইক বন্ধ করো').action).toBe('disable_jarvis');
    expect(detectSpokenDashboardAction('ভয়েস মোড বন্ধ').action).toBe('disable_jarvis');
    expect(detectSpokenDashboardAction('জার্ভিস বন্ধ').action).toBe('disable_jarvis');
  });

  it('handles admin-only spoken navigation safely', () => {
    expect(detectSpokenDashboardAction('সার্ভার হেলথ দেখাও', false).action).toBe('none');
    expect(detectSpokenDashboardAction('সার্ভার হেলথ দেখাও', true).action).toBe('open_admin_health');
  });

  it('never hijacks normal conversation', () => {
    expect(detectSpokenDashboardAction('ডার্ক মোড কীভাবে কাজ করে').action).toBe('none');
    expect(detectSpokenDashboardAction('আমাদের গ্রামের গল্প বলো').action).toBe('none');
    expect(detectSpokenDashboardAction('').action).toBe('none');
  });

  it('accepts the shared kor/enable verb forms without firing on questions', () => {
    expect(detectSpokenDashboardAction('dark mode kor').action).toBe('toggle_dark_mode');
    expect(detectSpokenDashboardAction('light mode enable').action).toBe('toggle_light_mode');
    expect(detectSpokenDashboardAction('ডার্ক মোড কীভাবে কাজ করে').action).toBe('none');
  });
});

describe('detectSpeechControlCommand — conversational pace control', () => {
  it('detects slower / repeat / volume requests', () => {
    expect(detectSpeechControlCommand('একটু আস্তে বলো')).toBe('slower');
    expect(detectSpeechControlCommand('please speak slower')).toBe('slower');
    expect(detectSpeechControlCommand('আবার বলো')).toBe('repeat');
    expect(detectSpeechControlCommand('say that again')).toBe('repeat');
    expect(detectSpeechControlCommand('আরো জোরে বলো')).toBe('louder');
    expect(detectSpeechControlCommand('দ্রুত বলো')).toBe('faster');
  });

  it('does not treat ordinary sentences as pace control', () => {
    expect(detectSpeechControlCommand('ধীরগতির ইন্টারনেট সমস্যা নিয়ে একটা ব্লগ লেখো')).toBeNull();
    expect(detectSpeechControlCommand('')).toBeNull();
  });
});

describe('analyzeVoiceCommand — single entry point', () => {
  it('prefers a supplied English direct match over spoken heuristics', () => {
    const result = analyzeVoiceCommand({
      transcript: 'Hey Jarvis, turn on dark mode',
      directMatch: { action: 'toggle_dark_mode' },
    });
    expect(result).toMatchObject({
      kind: 'dashboard_action',
      dashboardAction: 'toggle_dark_mode',
      cleanedTranscript: 'turn on dark mode',
    });
  });

  it('classifies spoken controls and plain chat distinctly', () => {
    expect(analyzeVoiceCommand({ transcript: 'আস্তে বলো' }).kind).toBe('speech_control');
    expect(analyzeVoiceCommand({ transcript: 'তুমি কেমন আছো?' }).kind).toBe('none');
  });
});

describe('language & context helpers', () => {
  it('maps dialect codes to provider-safe STT language hints', () => {
    expect(resolveSttLanguageHint('bn-ctg')).toBe('bn');
    expect(resolveSttLanguageHint('bn')).toBe('bn');
    expect(resolveSttLanguageHint('es')).toBe('es');
    expect(resolveSttLanguageHint('en-GB')).toBe('en');
    expect(resolveSttLanguageHint(undefined)).toBe('en');
    expect(resolveSttLanguageHint('not a code')).toBe('en');
  });

  it('strips wake prefixes and builds a voice context note', () => {
    expect(stripVoiceWakePrefix('Hey Jarvis, build a shop app')).toBe('build a shop app');
    const note = buildVoiceContextNote('ami ekta app banate chai');
    expect(note).toContain('[VOICE INPUT');
    expect(note).toMatch(/incomplete|Banglish|Bengali/i);
  });

  it('extracts a compact topic and normalizes spoken numbers', () => {
    expect(extractSpokenTopic('আমার দোকানের জন্য একটা ইনভয়েস অ্যাপ বানাও')).toContain('দোকানের');
    expect(extractSpokenTopic('')).toBe('');
    expect(normalizeSpokenNumbers('পাঁচশ টাকা')).toBe('500 টাকা');
    expect(normalizeSpokenNumbers('তিনটা রিপোর্ট')).toBe('3টা রিপোর্ট');
  });
});

describe('buildSpeechControlConfirmation', () => {
  it('answers in the app language instead of always Bengali', () => {
    expect(buildSpeechControlConfirmation('slower', 'en')).toBe('Okay, speaking a little slower.');
    expect(buildSpeechControlConfirmation('louder', 'bn')).toContain('জোরে');
  });

  it('accepts regional Bangla codes and stays silent for repeat', () => {
    expect(buildSpeechControlConfirmation('faster', 'bn-ctg')).toContain('দ্রুত');
    expect(buildSpeechControlConfirmation('repeat', 'bn')).toBeNull();
    expect(buildSpeechControlConfirmation('repeat', 'en')).toBeNull();
  });
});
