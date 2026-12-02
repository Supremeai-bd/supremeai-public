/**
 * Dialect / Regional-language profile registry — THE single source of truth.
 *
 * বাংলা মন্তব্য (root-fix): আগে ডায়ালেক্ট সেটিং ছিল শুধু এক লাইনের ইংরেজি নাম — ফলে
 *   (১) LLM অঞ্চলের নাম কনটেন্টে ঢুকিয়ে দিত ("রাজশাহী শহরের গল্প"), অথচ ভাষা থাকত প্রমিত;
 *   (২) 3D avatar-এর ভয়েসে ডায়ালেক্টের কিছুই পৌঁছাত না;
 *   (৩) নতুন ডায়ালেক্ট/ভাষা যোগ করতে একাধিক জায়গায় কোড ঘাঁটতে হতো।
 * এখন প্রতিটি ডায়ালেক্টের পুরো প্রোফাইল এক জায়গায়:
 *   - `styleGuide`   → টেক্সট-লেভেল ডায়ালেক্ট (আসল শব্দ/ক্রিয়া-রূপ + উদাহরণ) — TTS নিজে
 *                      ডায়ালেক্ট ভয়েস না পাওয়ায় ফ্রি-টিয়ারে অ্যাকসেন্টের মূল বাহন এটাই:
 *                      মডেল যখন ডায়ালেক্টের শব্দে লেখে, ভয়েস পড়লেই আঞ্চলিক টান আসে।
 *   - `voiceDelivery` → ভয়েস ডেলিভারি/ছন্দের নির্দেশ (Gemini Live সিস্টেম-ইনস্ট্রাকশনে যায়)।
 *
 * নতুন ডায়ালেক্ট/ভাষা যোগ করার নিয়ম (dynamic, কোনো লজিক-পরিবর্তন লাগে না):
 *   ১) এখানে ১টি এন্ট্রি যোগ করো (id = SUPPORTED_APP_LANGUAGE_CODES-এর সাথে মিলবে;
 *      আন্তর্জাতিক ভাষা হলে `src/shared/ttsLanguages.ts`-এ ভয়েস + i18n option)।
 *   ২) প্রম্পট, অ্যান্টি-লিক নিয়ম, ভয়েস ডেলিভারি, টেস্ট — সব এই রেজিস্ট্রি থেকে স্বয়ংক্রিয়।
 */

export interface DialectProfile {
  /** AppLanguage code — উদাহরণ 'bn-raj'। ভবিষ্যতে 'hi-awadhi' জাতীয়ও এখানে আসবে। */
  id: string;
  nativeLabel: string;
  englishLabel: string;
  /** টেক্সট-লেভেল ডায়ালেক্ট গাইড (বাংলায়) — LLM-কে দেওয়া আসল শব্দভান্ডার + উদাহরণ বাক্য। */
  styleGuide: string;
  /** ভয়েস ডেলিভারি হিন্ট (English) — লাইভ ভয়েস ইঞ্জিন যে ছন্দ/গতি অনুসরণ করবে। */
  voiceDelivery: string;
}

export const DIALECT_PROFILES: Readonly<Record<string, DialectProfile>> = {
  'bn-raj': {
    id: 'bn-raj',
    nativeLabel: 'রাজশাহী (বরেন্দ্রী)',
    englishLabel: 'Rajshahi (Varendri)',
    styleGuide:
      'স্বরসংক্ষেপ এড়িয়ে খাঁটি উচ্চারণ — "হামার/তোমার", "কইল" (বলল), "খাইবি/করবি/যাইবি", ' +
      '"অ্যাইখন/ত্যাইখন" (এখানে/ওখানে), "ইতা/ওতা", "ভালা", "কী করছোস"। ' +
      'উদাহরণ সংলাপ: "হামারঘের গাঁয়ে এক ছোট্ট পাখি থাসে, সে কইল — অ্যাইখন কী করবি?"',
    voiceDelivery:
      'warm northern Bangladeshi (Rajshahi–Varendra) cadence: slightly slower pace, drawn-out vowels, ' +
      'relaxed friendly tone, gentle emphasis on dialect words — pronounce dialect words exactly as written, never flatten them into standard forms',
  },
  'bn-ctg': {
    id: 'bn-ctg',
    nativeLabel: 'চাটগাঁইয়া',
    englishLabel: 'Chittagonian',
    styleGuide:
      '"কিতা করস" (কী করছ), "তুঁয়ে/তাঁয়ে" (তুমি/তারা), "আমির/তাঁর", "-ইর/-ইঁ" ক্রিয়া-রূপ ' +
      '(করির, খাইর, যাইর), "গুইয়া/থুইয়া", "হুঁজি"। ' +
      'উদাহরণ সংলাপ: "কিতা করস তুঁয়ে? আমির গুইয়া আইর।"',
    voiceDelivery:
      'fast lively Chittagonian coastal rhythm: crisp clipped verbs, rising playful intonation, ' +
      'strong coastal flavor kept on dialect words, quick conversational tempo',
  },
  'bn-syl': {
    id: 'bn-syl',
    nativeLabel: 'সিলেটি',
    englishLabel: 'Sylheti',
    styleGuide:
      '"কিতা করিস", "গুসসো" (খুব), "ফুরতি" (তাড়াতাড়ি), "আমরে/তমরে", "খাইল/গেসে", "বেয়া" (খারাপ)। ' +
      'উদাহরণ সংলাপ: "কিতা করিস তমরে? গুসসো বেয়া লাগছে।"',
    voiceDelivery:
      'soft melodic Sylheti rhythm: rounded vowels, gentle sing-song lilt, unhurried warm delivery, ' +
      'dialect words pronounced distinctly with their natural stress',
  },
  'bn-nkh': {
    id: 'bn-nkh',
    nativeLabel: 'নোয়াখাইল্যা',
    englishLabel: 'Noakhali',
    styleGuide:
      '"কী খাইসু", "-সু/-ইবু" ক্রিয়া-রূপ (খাইসু, যাইবু, হইসু), "সবাইরে", "ভালা", "আইছু"। ' +
      'উদাহরণ সংলাপ: "কী খাইসু ভাই? সবাই কি ভালা আইছু?"',
    voiceDelivery:
      'distinctive Noakhali flat-rising tone: clear fully-pronounced -su/-ibu verb endings, ' +
      'steady rural cadence, friendly teasing melody',
  },
};

/** Profile lookup by AppLanguage code; returns null for non-dialect languages (bn/en/hi/…). */
export function dialectProfileFor(raw: unknown): DialectProfile | null {
  const code = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!code) return null;
  return DIALECT_PROFILES[code] ?? null;
}
