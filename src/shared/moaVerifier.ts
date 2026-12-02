/**
 * বাংলা মন্তব্য: Mixture-of-Agents (MoA) ক্রিটিক ভেরিফায়ার ($0 কমিউনিটি পুল ব্যবহার করে)।
 * `supreme-deep` বা `run_config.moa_verify === true` হলে প্রথম মডেলের ড্রাফট উত্তরকে দ্বিতীয় মডেল দিয়ে
 * লজিক বাগ, কোড সিনট্যাক্স ও হ্যালুসিনেশন চেক করিয়ে চূড়ান্ত যাচাইকৃত উত্তর নিশ্চিত করে।
 */

import { isBanglaAppLanguage } from '../utils/appLanguage';

export function shouldRunMoaVerification(
  model: string,
  runConfig?: Record<string, unknown>
): boolean {
  if (runConfig?.moa_verify === true) return true;
  if (runConfig?.moa_verify === false) return false;
  return model === 'supreme-deep';
}

export function selectMoaCriticModel(primaryModel: string): string {
  if (primaryModel === 'supreme-reason') return 'supreme-core';
  return 'supreme-reason';
}

export function buildMoaCriticMessages(params: {
  userQuestion: string;
  draftAnswer: string;
  language?: string;
}): Array<{ role: string; content: string }> {
  const { userQuestion, draftAnswer, language = 'en' } = params;
  // বাংলা মন্তব্য: আঞ্চলিক বাংলা ডায়ালেক্ট কোডগুলোতেও বাংলা ক্রিটিক ভেরিফিকেশন প্রম্পট ব্যবহার (Issue #307)।
  const isBn = isBanglaAppLanguage(language);

  const systemPrompt = isBn
    ? 'আপনি SupremeAI-এর স্বাধীন Critic & Verifier এজেন্ট। প্রদত্ত খসড়া উত্তরে কোনো কোড বাগ, গাণিতিক ভুল, অসম্পূর্ণ এজ-কেস বা তথ্যগত ত্রুটি আছে কি না যাচাই করুন। যদি খসড়া উত্তরটি সম্পূর্ণ সঠিক হয়, তবে শুধুমাত্র "VERIFIED_OK" লিখুন। যদি কোনো ত্রুটি বা উন্নতির সুযোগ থাকে, তবে কোনো ভূমিকা ছাড়াই সরাসরি সংশোধিত ও সম্পূর্ণ চূড়ান্ত উত্তরটি প্রদান করুন।'
    : 'You are SupremeAI Independent Critic & Verifier. Audit the draft response for logic errors, code bugs, missing edge cases, or unsupported claims. If the draft is already accurate and complete, output ONLY the exact token "VERIFIED_OK". Otherwise, output ONLY the corrected, improved final response with no meta-commentary.';

  return [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: `Original User Request:\n${userQuestion.slice(0, 3000)}\n\nDraft Model Response:\n${draftAnswer.slice(0, 9000)}`,
    },
  ];
}

export function resolveMoaFinalOutput(draftAnswer: string, criticOutput: string): {
  finalText: string;
  refinedByCritic: boolean;
} {
  const trimmedCritic = String(criticOutput || '').trim();
  if (!trimmedCritic || /^VERIFIED_OK[.!\s]*$/i.test(trimmedCritic)) {
    return { finalText: draftAnswer, refinedByCritic: false };
  }
  return { finalText: trimmedCritic, refinedByCritic: true };
}
