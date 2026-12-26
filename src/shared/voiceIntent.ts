import { isBanglaAppLanguage } from '../utils/appLanguage';
import type { DashboardActionMatch, DashboardActionType } from '../services/intentOrchestrator';

/**
 * ভয়েস-ইনটেন্ট বুদ্ধিমত্তার একক শেয়ার্ড স্তর (Voice Intelligence Layer)।
 *
 * বাংলা মন্তব্য — root-cause: ভয়েস ইনপুট এখন পর্যন্ত কাঁচা STT আউটপুটকেই "ইউজারের অনুরোধ"
 * ধরে নিত। ফলে:
 *   ১) Whisper/Gemini hallucinated filler ("ধন্যবাদ।", "Thank you for watching!",
 *      "আমাদের চ্যানেলে সাবস্ক্রাইব করুন") দিলে চ্যাটে অর্থহীন টার্ন যেত।
 *   ২) বাংলা/ইংরেজি filler ("um", "you know", "মানে"), স্টটার ("আমি আমি আমি"), ভাঙা
 *      যুক্তাক্ষর/ভুল-এনকোডিং ("অাপনি") অপরিষ্কার থেকে যেত।
 *   ৩) বাস্তব বাংলা/বাংলিশ প্রত্যয় ("ডার্ক মোড করেন", "বাংলায় বলেন", "ভয়েস বন্ধ",
 *      "মাইক বন্ধ") ও কথোপকথন-নিয়ন্ত্রণ ("একটু আস্তে বলো", "আবার বলো") ಹ್ಯুರಿಸ್ಟಿಕ್
 *      ম্যাচার ধরত না — তাই ভয়েস-কমান্ড টাস্ক হিসেবে চলে যেত।
 *
 * ⚠️ বাংলা অক্ষরের জন্য JS `\b` কাজ করে না (ASCII-ভিত্তিক) — তাই সব token-boundary
 * এখানে `(^|[^\p{L}\p{N}])` + `(?![\p{L}\p{N}])` দিয়ে, lookbehind ছাড়া (পুরোনো
 * Safari/WebView-এ syntax error এড়াতে) লেখা হয়েছে।
 *
 * Runtime-neutral: storage/window/process/network কিছুই নেই — browser, Node, Worker একই নিয়ম।
 */

export type VoiceCommandIntentKind = 'dashboard_action' | 'speech_control' | 'none';

export type SpeechControlCommand = 'slower' | 'faster' | 'louder' | 'quieter' | 'repeat';

/** পেস-কন্ট্রোল কমান্ডের ভয়েস-কনফার্মেশন টেবিল (bn + en) — shared, তাই UI/হুক/টেস্ট একই সোর্স। */
const SPEECH_CONTROL_CONFIRMATIONS: Record<
  Exclude<SpeechControlCommand, 'repeat'>,
  { bn: string; en: string }
> = {
  slower: { bn: 'ঠিক আছে, একটু ধীরে বলছি।', en: 'Okay, speaking a little slower.' },
  faster: { bn: 'ঠিক আছে, দ্রুত বলছি।', en: 'Okay, speaking faster.' },
  louder: { bn: 'ঠিক আছে, আরো জোরে বলছি।', en: 'Okay, turning the volume up.' },
  quieter: { bn: 'ঠিক আছে, নিচু স্বরে বলছি।', en: 'Okay, turning the volume down.' },
};

/**
 * বাংলা মন্তব্য: কমান্ডের মৌখিক নিশ্চয়তা ব্যবহারকারীর অ্যাপ-ভাষায় ফেরত দেয়।
 * `repeat`-এর জন্য null — নতুন কিছু বলার দরকার নেই, আগের উত্তরই আবার শোনানো হবে।
 */
export function buildSpeechControlConfirmation(
  control: SpeechControlCommand,
  language: string
): string | null {
  if (control === 'repeat') return null;
  const entry = SPEECH_CONTROL_CONFIRMATIONS[control];
  if (!entry) return null;
  return /^bn/i.test(String(language || '')) ? entry.bn : entry.en;
}

export interface VoiceCommandIntent {
  kind: VoiceCommandIntentKind;
  /** `kind === 'dashboard_action'` হলে প্রযোজ্য অ্যাকশন। */
  dashboardAction: DashboardActionType;
  /** থিম অ্যাকশনের payload (যেমন `aurora-borealis`)। */
  dashboardPayload?: string;
  /** `kind === 'speech_control'` হলে কোন নিয়ন্ত্রণ চাওয়া হয়েছে। */
  speechControl?: SpeechControlCommand;
  /** পরিষ্কার ট্রান্সক্রিপ্ট (wake word বাদ দেওয়া)। */
  cleanedTranscript: string;
}

/** একটি শব্দ-সীমা-নিরাপদ (Unicode-aware, no-lookbehind) regex তৈরি করে। */
function wordRe(body: string, flags = 'iu'): RegExp {
  // বাংলা মন্তব্য: বাংলা স্বরচিহ্ন/কার-ফলা \p{M} (combining mark) — \p{L}-এ ধরা হয় না,
  // তাই প্রতিটি token-class-এ L + M + N একসাথে রাখা বাধ্যতামূলক।
  return new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}])(?:${body})(?![\\p{L}\\p{M}\\p{N}])`, flags);
}

/** STT হ্যালুসিনেশন — সম্পূর্ণ (অথবা শুধু-প্যাডিং) বাক্য, পুরোটাই বাদ যায়। */
const STT_HALLUCINATION_PATTERNS: RegExp[] = [
  /^thank(?:s|\s*you)(?:\s+so\s+much)?(?:,?\s+(?:for\s+watching|for\s+listening))?[.!।\s]*$/iu,
  /^(?:thanks?|thank\s*you)\s+for\s+watching[.!।\s]*$/iu,
  /^please\s+(?:subscribe|like\s+and\s+subscribe)[^.!?]*[.!?]?$/iu,
  /^subscribe\s+to\s+(?:my|our)\s+channel[^.!?]*[.!?]?$/iu,
  /^(?:ধন্যবাদ|ধন্যবাদ\s*ভাই|অনেক\s*ধন্যবাদ)[।!.\s]*$/u,
  /^(?:আমাদের|আমার)\s*(?:ইউটিউব\s*)?চ্যানেল(?:ে|ে\s*)?[^\n]*সাবস্ক্রাইব[^\n]*$/u,
  /^(?:সাবস্ক্রাইব|লাইক\s*ও\s*সাবস্ক্রাইব)[^\n]*কর(?:ে|ুন|বেন)[^\n]*$/u,
  /^(?:transcri(?:bed|ption)\s+by|subtitles?\s+by|amara\.org|otter\.ai|veed\.io)[^\n]*$/iu,
  /^[([]?(?:music|applause|laughter|silence|no\s*speech|inaudible|blank_audio|সংগীত|হাসি|নীরবতা)[\])]?[.\s]*$/iu,
];

/** বাক্যের শুরুতে থাকা অর্থহীন প্যাডিং ("okay so", "alright,") — শুধু প্রথমে। */
// বাংলা মন্তব্য: "hey/hi/hello" শুধু কমা/কোলনসহ ("Hey, build me…") কাটা হয় — নইলে
// "Hello from Tier-2 STT" জাতীয় আসল বাক্যের অংশ মুছে যেত (regression)।
const LEADING_PADDING =
  /^(?:(?:(?:hey|hi|hello)[,:]+\s*)|(?:(?:ok(?:ay)?|alright|so|now|well|hmm)[,:\s-]+))+/iu;

// Whitespace is only before each marker; placing it on both sides of a repeated marker
// makes adjacent STT annotations ambiguous and can trigger exponential regex backtracking.
const STT_TRAILING_NOISE =
  /\s*[([](?:music|applause|laughter|laughs|silence|no\s*speech|inaudible|সংগীত|হাসি|নীরবতা)[\])](?:\s*[([](?:music|applause|laughter|laughs|silence|no\s*speech|inaudible|সংগীত|হাসি|নীরবতা)[\])])*\s*$/giu;

/** ইংরেজি fillers — আলাদা শব্দ হিসেবে, শব্দ-শুরু/শেষে separator সহ। */
const EN_FILLER_REGEX =
  /(?:^|[\s,]+)(?:uh+|um+|erm+|hmm+|mm+|ah+|eh+|you\s+know|i\s+mean|sort\s+of|kind\s+of|like)(?=$|[\s,.!?;])/gi;

/** বাংলা-বাংলিশ filler — অর্থ বদলায় না। */
const BN_FILLER_REGEX =
  /(?:^|[\s,।]+)(?:মানে|মানো|আসলে|তো\s*ভাই|ইয়া\s*রাব|কি\s*যে\s*বলি)(?=$|[\s,।!?])/gu;

/** স্টটার: "আমি আমি আমি" → "আমি" (একই টোকেন পরপর ≥২ বার হলে একবার)। */
const TOKEN_CHARS = '[\\p{L}\\p{M}\\p{N}]';
const REPEATED_TOKEN_REGEX = new RegExp(
  `(^|[\\s,।])(${TOKEN_CHARS}{2,})(?:[\\s,।]+\\2(?=$|[\\s,।!?]))+`,
  'gu'
);

const BN_FIXED_PHRASES: Readonly<Record<string, string>> = {
  ধান্যবাদ: 'ধন্যবাদ',
  কিতা: 'কী',
  শুনো: 'শোনো',
  হইবো: 'হবে',
  কেমোন: 'কেমন',
  বানাইয়া: 'বানিয়ে',
};

/**
 * কাঁচা STT আউটপুট পরিষ্কার করে "মানুষ আসলে যা বলেছে" তার ন্যূনতম বিশ্বস্ত রূপ দেয়।
 * ডায়ালেক্ট শব্দ (কিতা/ভালা/গুইয়া…) ইচ্ছাকৃতভাবে অপরিবর্তিত থাকে — ভুল "সংশোধন" নয়।
 */
export function cleanVoiceTranscript(raw: string): string {
  let text = String(raw || '');
  if (!text.trim()) return '';
  try {
    text = text.normalize('NFC');
  } catch {
    /* বাংলা মন্তব্য: কিছু পুরোনো WebView-এ normalize নেই — কাঁচা টেক্সটই ব্যবহার হবে। */
  }

  // বাংলা মন্তব্য: ভুল-এনকোডিং 'অ'+'া' → 'আ' (STT/টাইপিংয়ে খুব সাধারণ, অর্থ অপরিবর্তিত)।
  text = text.replace(/অা/g, 'আ');

  // লাইন-ধরে হ্যালুসিনেশন/হয়হল্লা বাদ, তারপর এক লাইনে join।
  const keptLines = text
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (STT_HALLUCINATION_PATTERNS.some((re) => re.test(line))) return false;
      return !/^[\s.?!,;:…।\-_'"“”‘’]*$/.test(line);
    });
  text = keptLines
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!text) return '';

  text = text
    .replace(STT_TRAILING_NOISE, ' ')
    .replace(EN_FILLER_REGEX, ' ')
    .replace(BN_FILLER_REGEX, ' ')
    .replace(LEADING_PADDING, ' ')
    .replace(REPEATED_TOKEN_REGEX, '$1$2');

  for (const [wrong, right] of Object.entries(BN_FIXED_PHRASES)) {
    text = text.replace(wordRe(wrong), `$1${right}`);
  }

  text = text
    .replace(/^[\s,;:.!?…।\-–—]+/, '')
    .replace(/[\s,;:…\-–—]+$/, '')
    .replace(/\s+([,।!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return text;
}

/**
 * ট্রান্সক্রিপ্ট দিয়ে দেওয়ার মতো অর্থবহ কিনা — অতি-ছোট, শুধু punctuation, বা
 * প্রায়-নিশ্চিত STT হ্যালুসিনেশন হলে false।
 */
export function isUsableVoiceTranscript(raw: string): boolean {
  const clean = cleanVoiceTranscript(raw);
  if (!clean) return false;
  if (clean.replace(/[\s.?!,;:…।\-_'"“”‘’]/gu, '').length < 2) return false;
  if (STT_HALLUCINATION_PATTERNS.some((re) => re.test(clean))) return false;
  return true;
}

/** বাংলা সংখ্যা-শব্দ → অঙ্ক ("পাঁচশ টাকা" → "500 টাকা")। */
const BN_NUMBER_WORDS: Readonly<Record<string, string>> = {
  একশ: '100',
  পাঁচশ: '500',
  এক: '1',
  দুই: '2',
  দুটো: '2',
  তিন: '3',
  চার: '4',
  পাঁচ: '5',
  ছয়: '6',
  সাত: '7',
  আট: '8',
  নয়: '9',
  দশ: '10',
};

export function normalizeSpokenNumbers(text: string): string {
  // বাংলা মন্তব্য: সংকীর্ণ ও নিরাপদ রূপান্তর — সংখ্যা-শব্দের পরে quantifier (টা/টি/জন/খানা)
  // থাকলে সেটি অটুট রেখে শুধু শব্দটি অঙ্কে বদলায় ("তিনটা" → "3টা"); আর `নয়ন`-এর মতো
  // শব্দের ভেতরের অংশ কখনো বদলাবে না (ডান দিকে L/N থাকলে ম্যাচই হয় না)।
  return String(text || '').replace(
    new RegExp(
      `(^|[^\\p{L}\\p{M}\\p{N}])(পাঁচশ|একশ|দুটো|দুই|তিন|চার|পাঁচ|ছয়|সাত|আট|দশ|নয়|এক)(টা|টি|জন|খানা)?(?![\\p{L}\\p{N}])`,
      'gu'
    ),
    (_match, prefix: string, word: string, quantifier: string | undefined) =>
      `${prefix}${BN_NUMBER_WORDS[word] ?? word}${quantifier || ''}`
  );
}

/**
 * কথোপকথন-নিয়ন্ত্রণ: "একটু আস্তে বলো", "আবার বলো", "volume up" ইত্যাদি।
 * সংকীর্ণ শব্দভান্ডার — সাধারণ বাক্য ভুলভাবে পেস-কন্ট্রোল হিসেবে ধরবে না।
 */
export function detectSpeechControlCommand(text: string): SpeechControlCommand | null {
  const t = String(text || '').trim();
  if (!t || t.split(/\s+/).length > 8) return null;

  // বাংলা মন্তব্য: "আবার বলো" / "repeat" আগে — নইলে "আরো জোরে" ভুলভাবে repeat-এ পড়ত না,
  // তবে "আবার জোরে বলো"-এর মতো মিশ্র বাক্য repeat-ই অর্থবহ।
  if (
    /(?:আবার\s*(?:বলো|বলুন|পড়ো|শোনাও)|repeat(?:\s*(?:that|it))?|say\s+(?:that\s+)?again)/iu.test(t)
  ) {
    return 'repeat';
  }
  if (/(?:ভলিউম|volume)\s*(?:বাড়াও|কমাও|up|down)/iu.test(t) || /(?:louder|quieter)/iu.test(t)) {
    return /(?:কমাও|down|quieter)/iu.test(t) ? 'quieter' : 'louder';
  }
  if (/(?:আরো|আরও)\s*(?:জোরে|উচ্চ\s*স্বরে)|(?:speak\s+up|louder)/iu.test(t)) return 'louder';
  if (/(?:আস্তে|ধীরে|ধীরে\s*ধীরে|slow(?:ly)?|slower)/iu.test(t)) return 'slower';
  if (/(?:দ্রুত|ফাস্ট|fast(?:er)?|quick(?:er)?|hurr(?:y|ier))/iu.test(t)) return 'faster';
  return null;
}

const WAKE_PREFIX_REGEX =
  /^(?:(?:hey|ok|okay|hi|hello)\s+)?(?:jarvis|জার্ভিস|সুপ্রিম|supreme)(?:[,:\-।\s]+|$)/iu;

/** JARVIS/ভয়েস ওয়েক-ওয়ার্ড সরানো (দুই জায়গায় একই নিয়ম)। */
export function stripVoiceWakePrefix(text: string): string {
  const raw = String(text || '').trim();
  const stripped = raw.replace(WAKE_PREFIX_REGEX, '').trim();
  return stripped.length >= 2 ? stripped : raw;
}

/**
 * Shared suffix-tolerant spoken command patterns (BN/EN) — single source
 * for the voice matcher below and the typed direct matcher in
 * intentOrchestrator, which ORs these after its bare-phrase branches.
 * The trailing-verb requirement is deliberate voice semantics: questions
 * like "ডার্ক মোড কীভাবে কাজ করে" must never fire a dashboard action.
 */
export const SPOKEN_DARK_MODE_RE =
  /(?:ডার্ক|কালো|dark)\s*(?:মোড|থিম|mode|theme)?\s*(?:চালু\s*)?(?:করেন|করো|কইরা\s*দেন|দেন|koro|kor|kore\s*den|chalu|on|enable)/iu;
export const SPOKEN_LIGHT_MODE_RE =
  /(?:লাইট|উজ্জ্বল|light)\s*(?:মোড|থিম|mode|theme)?\s*(?:চালু\s*)?(?:করেন|করো|কইরা\s*দেন|দেন|koro|kor|kore\s*den|chalu|on|enable)/iu;
export const SPOKEN_LANG_BN_RE =
  /(?:বাংলা(?:য়|য়)?|bangla(?:y)?)\s*(?:কথা\s*)?(?:বলেন|বলো|কন|করেন|কইরা\s*দেন|bolen|bolo|koro|koren)/iu;
export const SPOKEN_LANG_EN_RE =
  /(?:ইংরেজি(?:তে|য়)?|english)\s*(?:কথা\s*)?(?:বলেন|বলো|কন|করেন|bolen|bolo|koro|koren|reply)/iu;

/**
 * ভয়েসে ড্যাশবোর্ড-অ্যাকশনের বাংলা প্রত্যয়-সহনশীল ম্যাচার। `detectDirectDashboardActionWithPayload`
 * ইংরেজি ফ্রেজ ধরে; এখানে বাংলা ক্রিয়া-রূপ ("করেন", "বলেন", "কইরা দেন") ও মাইক/ভয়েস নিয়ন্ত্রণ যোগ হয়।
 */
export function detectSpokenDashboardAction(
  transcript: string,
  isAdmin = false
): DashboardActionMatch {
  const raw = String(transcript || '').trim();
  if (!raw || raw.length > 160) return { action: 'none' };

  // ⚠️ বাংলা মন্তব্য: wake-word স্ট্রিপ করার *আগে* জার্ভিস-বন্ধ দেখতে হবে, কারণ
  // "জার্ভিস বন্ধ" → strip হলে "বন্ধ" পড়ে অর্থ হারায় (আগের বাগ)।
  if (/(?:জার্ভিস|jarvis)\s*(?:বন্ধ|অফ|থামাও|bondho|bandho|off)/iu.test(raw)) {
    return { action: 'disable_jarvis' };
  }

  // ⚠️ বাংলা মন্তব্য: জার্ভিস-প্যাটার্নের জন্য **raw** টেক্সট দরকার (wake-word নিজেই কমান্ডের
  // অংশ: "জার্ভিস বন্ধ")। তাই spoken-matcher-এ আগে raw, পরে stripped দুই রূপই চেষ্টা করা হয়।
  const stripped = raw.replace(WAKE_PREFIX_REGEX, '').trim();
  const forms = stripped.length >= 2 && stripped !== raw ? [raw, stripped] : [raw];

  // বাংলা মন্তব্য: স্পষ্ট "বন্ধ/অফ/mute" মানে force-off (disable_jarvis), শুধু "চালু/অন"
  // হলে toggle_voice — নইলে ভয়েস চলাকালীন "ভয়েস বন্ধ" বললে আবার অন হয়ে যেত (state-mismatch)।
  const voiceOffPattern =
    /(?:ভয়েস(?:\s*মোড)?|জার্ভিস(?:\s*মোড)?|voice\s*mode|jarvis|মাইক(?:্রোফোন)?|mic(?:rophone)?)\s*(?:বন্ধ|অফ|থামাও|bondho|bandho|off|mute)/iu;
  const t = stripped.length >= 2 ? stripped.toLowerCase() : raw.toLowerCase();
  if (forms.some((form) => voiceOffPattern.test(form))) return { action: 'disable_jarvis' };
  if (
    /(?:ভয়েস\s*মোড|জার্ভিস\s*মোড|voice\s*mode|jarvis)\s*(?:চালু|অন|শুরু|করেন|করো|দেন|daw|dao|koro|korun|chalu|on)/iu.test(
      t
    ) ||
    /(?:মাইক(?:্রোফোন)?|mic|microphone)\s*(?:চালু|অন|unmute|chalu|on)/iu.test(t) ||
    /^(?:ভয়েস|ভয়েস\s*মোড)\s*(?:চালু|অন)?\s*(?:করো|করেন|koro|dao)?$/iu.test(t)
  ) {
    return { action: 'toggle_voice' };
  }

  // বাংলা মন্তব্য: ডার্ক/লাইট মোড — "করেন", "কইরা দেন", "kore den" সহ।
  if (SPOKEN_DARK_MODE_RE.test(t)) {
    return { action: 'toggle_dark_mode' };
  }
  if (SPOKEN_LIGHT_MODE_RE.test(t)) {
    return { action: 'toggle_light_mode' };
  }

  // বাংলা মন্তব্য: ভাষা বদল — "বাংলায় বলেন", "ইংরেজিতে কন", "banglay bolen"।
  if (SPOKEN_LANG_BN_RE.test(t)) {
    return { action: 'switch_lang_bn' };
  }
  if (SPOKEN_LANG_EN_RE.test(t)) {
    return { action: 'switch_lang_en' };
  }

  if (isAdmin) {
    if (/(?:সার্ভার|সিস্টেম|server|system)\s*(?:এর\s*)?(?:হেলথ|স্ট্যাটাস|health|status)/iu.test(t)) {
      return { action: 'open_admin_health' };
    }
    if (wordRe('কাস্টমার|customer|security').test(t)) {
      return { action: 'open_admin_security' };
    }
  }

  return { action: 'none' };
}

/**
 * একক এন্ট্রি-পয়েন্ট: ক্লিন ট্রান্সক্রিপ্ট → (ড্যাশবোর্ড অ্যাকশন | স্পিচ-কন্ট্রোল | সাধারণ কথা)।
 * JARVIS রাউটার, ইনটেন্ট অর্কেস্ট্রেটর ও চ্যাট-ইনপুট সবাই এটিই ব্যবহার করে — সিদ্ধান্ত এক।
 */
export function analyzeVoiceCommand(params: {
  transcript: string;
  isAdmin?: boolean;
  /** আগে থেকে ধরা ড্যাশবোর্ড অ্যাকশন (ইংরেজি ম্যাচার) — থাকলে সেটাই অগ্রাধিকার পায়। */
  directMatch?: DashboardActionMatch;
}): VoiceCommandIntent {
  // বাংলা মন্তব্য: wake-word স্ট্রিপ শুধু *প্রদর্শনের* জন্য — ম্যাচিং raw (clean) টেক্সটে হয়,
  // কারণ "জার্ভিস বন্ধ"-তে wake-word-ই কমান্ডের অংশ।
  const clean = cleanVoiceTranscript(params.transcript);
  const cleanedTranscript = stripVoiceWakePrefix(clean);
  const direct = params.directMatch;
  if (direct && direct.action !== 'none') {
    return {
      kind: 'dashboard_action',
      dashboardAction: direct.action,
      dashboardPayload: direct.payload,
      cleanedTranscript,
    };
  }

  const spoken = detectSpokenDashboardAction(clean, Boolean(params.isAdmin));
  if (spoken.action !== 'none') {
    return {
      kind: 'dashboard_action',
      dashboardAction: spoken.action,
      dashboardPayload: spoken.payload,
      cleanedTranscript,
    };
  }

  const control = detectSpeechControlCommand(clean);
  if (control) {
    return {
      kind: 'speech_control',
      dashboardAction: 'none',
      speechControl: control,
      cleanedTranscript,
    };
  }

  return { kind: 'none', dashboardAction: 'none', cleanedTranscript };
}

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'are',
  'you',
  'this',
  'that',
  'with',
  'have',
  'from',
  'ami',
  'amar',
  'amader',
  'tumi',
  'apni',
  'koro',
  'kore',
  'korte',
  'ekta',
  'akta',
  'ki',
  'ke',
  'keno',
  'dao',
  'den',
  'আমি',
  'আমার',
  'আমাদের',
  'তুমি',
  'আপনি',
  'একটা',
  'একটি',
  'কি',
  'কী',
  'করে',
  'করো',
  'করুন',
  'জন্য',
  'সাথে',
  'আর',
  'ও',
  'দাও',
  'দেন',
  'বলো',
]);

/**
 * ট্রান্সক্রিপ্টের বিষয় (topic) — মেমোরি/টপিক-ম্যাচিং ও পরবর্তী প্রসঙ্গের জন্য।
 * অর্থবহ ২-৪টি টোকেন, stopword বাদ দিয়ে, দীর্ঘ শব্দকে বেশি ওজন।
 */
export function extractSpokenTopic(transcript: string, maxTokens = 4): string {
  const clean = cleanVoiceTranscript(transcript);
  if (!clean) return '';
  const tokens = clean
    .split(/[\s,।!?;:"'`()[\]{}<>/\\|]+/u)
    .map((token) => token.replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, ''))
    .filter((token) => token.length >= 3);
  const scored = tokens
    .map((token, index) => ({
      token,
      index,
      score: STOPWORDS.has(token.toLowerCase()) ? 0 : Math.min(token.length, 14),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(1, maxTokens));
  return scored
    .map((entry) => entry.token)
    .join(' ')
    .slice(0, 48);
}

/**
 * STT-ভাষা সংকেত: অ্যাপ ডায়ালেক্ট → প্রোভাইডারের প্রত্যাশিত ভাষা-হিন্ট।
 * বাংলা পরিবারের (bn, bn-ctg, bn-syl…) সবাইকে 'bn' — কারণ Whisper/Gemini-এর ভাষা-হিন্ট
 * কেবল base code নেয়, আর চাটগাঁইয়া/সিলেটি অডিও প্রমিত বাংলা STT-তে ভালোই লেখা হয়।
 */
export function resolveSttLanguageHint(appLanguage: unknown): string {
  if (isBanglaAppLanguage(appLanguage)) return 'bn';
  const code = typeof appLanguage === 'string' ? appLanguage.trim().toLowerCase() : '';
  if (/^[a-z]{2}$/.test(code)) return code;
  const base = code.split('-')[0] || '';
  return /^[a-z]{2}$/.test(base) ? base : 'en';
}

/**
 * Gateway/চ্যাটকে দেওয়া "ভয়েস প্রসঙ্গ" নোট — মডেল বুঝবে ইনপুটটি বলা হয়েছে, টাইপ করা নয়;
 * তাই অসম্পূর্ণ বাক্য/বাংলিশ মিশ্রণে আক্ষরিক না হয়ে *উদ্দেশ্য* ধরবে।
 */
export function buildVoiceContextNote(transcript: string): string {
  const clean = cleanVoiceTranscript(transcript);
  if (!clean) return '';
  const traits: string[] = [];
  const hasBengali = /[\u0980-\u09FF]/.test(clean);
  const hasLatin = /[A-Za-z]{2,}/.test(clean);
  if (hasBengali && hasLatin) traits.push('mixed Bengali + English (Banglish)');
  else if (hasBengali) traits.push('Bengali (বাংলা)');
  if (!/[.!?।]$/.test(clean)) traits.push('possibly an incomplete sentence');
  const suffix = traits.length ? ` (${traits.join(', ')})` : '';
  return `[VOICE INPUT${suffix}] The user spoke this aloud via speech-to-text; interpret intent generously and answer what they meant rather than the literal words.`;
}
