import { isBanglaAppLanguage } from '../../utils/appLanguage';
import type {
  DashboardActionType,
  IntentOrchestrationResult,
} from '../../services/intentOrchestrator';
import {
  type SpokenCommandClassification,
  type SpokenCommandKind,
} from '../../utils/jarvisVoiceRouter';

/**
 * বাংলা মন্তব্য: লাইভ ভয়েস (JARVIS) টার্ন-কমিট হ্যান্ডলারের একক, পরীক্ষাযোগ্য সিদ্ধান্ত-স্তর।
 *
 * আগে পুরো classification → action → voice-confirmation চেইনটা `App.tsx`-এর ভেতরে
 * ইনলাইন ছিল — App.tsx-এর লাইন-বাজেট (ratchet) ছিল না বলে প্রতিটি ছোট ফিচারই মনোলিথ
 * বাড়াত। এখন শুধু *কী হবে* তা এখানে pure function-এ নির্ধারিত হয়; `App.tsx` কেবল
 * effect-executor হিসেবে থাকে (`LiveVoiceTurnPlan` → callbacks)। ফলে:
 *   - নতুন ভয়েস-ইনটেন্ট (যেমন pace-control: "একটু আস্তে বলো") যোগ করতে App.tsx ছুঁতে হয় না,
 *   - প্রতিটি শাখা (dashboard action / spoken-control / autonomous task / plain chat)
 *     ইউনিট-টেস্টে যাচাই করা যায় — ব্রাউজার ছাড়াই।
 */

/** হ্যান্ডলারের সম্ভাব্য ফলাফল-ধরন — App.tsx-এর জন্য ছোট, নিরাপদ union। */
export type LiveVoiceTurnPlan =
  | { kind: 'ignore' }
  | { kind: 'append'; user: string; assistant: string }
  | { kind: 'disable_jarvis' }
  | {
      kind: 'dashboard_action';
      action: DashboardActionType;
      payload?: string;
      language: SpokenCommandClassification['language'];
      cleanedTranscript: string;
    }
  | {
      kind: 'speech_control';
      control: NonNullable<SpokenCommandClassification['spokenControl']>;
      cleanedTranscript: string;
    }
  | {
      kind: 'autonomous_task';
      cleanedTranscript: string;
      language: SpokenCommandClassification['language'];
      /** Analyzer intent (when present) — App.tsx reuses it, no second analyzer call. */
      intent?: IntentOrchestrationResult;
    };

/** ড্যাশবোর্ড অ্যাকশনের পর ব্যবহারকারীকে শোনানো নিশ্চয়তা-বাক্য (ভাষা-সচেতন)। */
export function buildDashboardActionConfirmation(params: {
  action: DashboardActionType;
  handled: boolean;
  language: string;
}): string {
  const bn = isBanglaAppLanguage(params.language);
  if (!params.handled && params.action === 'run_last_code') {
    return bn
      ? 'চালানোর মতো কোনো কোড এখনো পাইনি। কী বানাতে চান, বলুন।'
      : "I couldn't find any code to run yet. Tell me what to build.";
  }
  return bn ? 'ঠিক আছে, পরিবর্তনটি সম্পন্ন করা হয়েছে।' : 'Done — updated your workspace right away.';
}

/**
 * একক সিদ্ধান্ত: লাইভ ভয়েস থেকে আসা টেক্সট-টার্ন কী কাজ করবে?
 * - teardown/খালি টার্ন → শুধু append (কোনো action নয়),
 * - ড্যাশবোর্ড অ্যাকশন → সরাসরি অ্যাকশন (jarvis বন্ধ হলে disable),
 * - pace-control → speech_control (চ্যাট টার্ন পাঠানো হবে না),
 * - autonomous task → প্রধান চ্যাট পাইপলাইনে পাঠানো,
 * - বাকি সব → সাধারণ কথোপকথন append।
 */
export function planLiveVoiceTurn(params: {
  userText: string;
  assistantText: string;
  fromTeardown?: boolean;
  classification: SpokenCommandClassification;
}): LiveVoiceTurnPlan {
  const { assistantText, fromTeardown, classification } = params;
  const userText = (params.userText || '').trim();

  if (fromTeardown || !userText) {
    return { kind: 'append', user: params.userText, assistant: assistantText };
  }

  if (classification.kind === 'dashboard_action') {
    const action = classification.dashboardMatch.action;
    if (action === 'disable_jarvis') return { kind: 'disable_jarvis' };
    return {
      kind: 'dashboard_action',
      action,
      payload: classification.dashboardMatch.payload,
      language: classification.language,
      cleanedTranscript: classification.cleanedTranscript,
    };
  }

  if (classification.spokenControl) {
    return {
      kind: 'speech_control',
      control: classification.spokenControl,
      cleanedTranscript: classification.cleanedTranscript,
    };
  }

  if (classification.kind === 'autonomous_task') {
    return {
      kind: 'autonomous_task',
      cleanedTranscript: classification.cleanedTranscript,
      language: classification.language,
      intent: classification.intent,
    };
  }

  return { kind: 'append', user: userText, assistant: assistantText };
}

/** টাইপ-নিরাপত্তা: executor-এ kind চেক সহজ করতে ছোট helper। */
export function isSpokenTaskKind(kind: SpokenCommandKind): boolean {
  return kind === 'autonomous_task';
}
