import { create } from 'zustand';

/**
 * বাংলা মন্তব্য: রিড-অ্যালাউড / ভয়েস-আউটপুট যখন একটা মেসেজ পড়ে, তখন কোন
 * অনুচ্ছেদটা চলছে সেটা UI-তে highlight করার জন্য ছোট্ট store।
 *
 * - `fullText` = যে মূল টেক্সট পড়া হচ্ছে (সরাসরি `message.content` — ChatMessageItem
 *   এটা নিজের content-এর সাথে match করে বুঝে নেয় কোন মেসেজ পড়া হচ্ছে)।
 * - `segment` = TTS চলা প্রস্তুত chunk/utterance-এর টেক্সট; null মানে মেসেজ-স্তরে
 *   "পড়া হচ্ছে" (লাইন-নির্দিষ্ট mapping নেই) বা পড়া শেষ।
 *
 * ttsPlayback প্রতিটি সেগমেন্ট শুরু হলে লেখে, প্রাকৃতিকভাবে শেষ হলে বা
 * stopAllPlayback ডাকলে clear করে।
 */
export interface SpeechHighlightState {
  fullText: string | null;
  segment: string | null;
  beginReading: (fullText: string) => void;
  setSegment: (segment: string | null) => void;
  clear: () => void;
}

export const useSpeechHighlightStore = create<SpeechHighlightState>((set) => ({
  fullText: null,
  segment: null,
  beginReading: (fullText) => set({ fullText, segment: null }),
  setSegment: (segment) => set({ segment }),
  clear: () => set({ fullText: null, segment: null }),
}));
