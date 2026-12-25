import { create } from 'zustand';

/**
 * AI Lab seed store — chat থেকে AI Lab feature চালানোর হাততোলা পথ।
 *
 * বাংলা মন্তব্য: ইউজার chat-এ বললে (যেমন "animate this image", "AI Lab-এ
 * deep research করো ocean") intent orchestrator `open_ai_lab` dashboard
 * action পাঠায়; executor এই store-এ seed রাখে ও Lab tab খোলে। AiLabView
 * nonce বদলানো দেখে section বদলায় ও panel-কে seed দেয় — panel নিজে
 * auto-run করে। Tab বদলালে পুরনো seed আবার চালু হয় না (nonce একবারই)।
 */
export type AiLabSectionId =
  'deep-research' | 'smart-search' | 'animate-image' | 'web-search' | 'code-to-image';

export const AI_LAB_SECTION_IDS: readonly AiLabSectionId[] = [
  'deep-research',
  'smart-search',
  'animate-image',
  'web-search',
  'code-to-image',
];

export interface AiLabSeedImage {
  name: string;
  mimeType: string;
  /** data URL, raw base64, অথবা http(s) URL — panel তিনটাই সামলায়। */
  data: string;
}

export interface AiLabSeed {
  section: AiLabSectionId;
  /** chat থেকে নেওয়া topic/query/prompt — trigger phrase ছাঁটা। */
  query: string;
  /** একই seed বারবার এলে nonce দিয়ে নতুন run চেনা যায়। */
  nonce: number;
  image?: AiLabSeedImage;
}

interface AiLabSeedStore {
  seed: AiLabSeed | null;
  setSeed: (seed: Omit<AiLabSeed, 'nonce'>) => void;
  clearSeed: () => void;
}

export const useAiLabSeedStore = create<AiLabSeedStore>((set) => ({
  seed: null,
  setSeed: (seed) => set((state) => ({ seed: { ...seed, nonce: (state.seed?.nonce ?? 0) + 1 } })),
  clearSeed: () => set({ seed: null }),
}));

export function isAiLabSectionId(value: unknown): value is AiLabSectionId {
  return typeof value === 'string' && (AI_LAB_SECTION_IDS as readonly string[]).includes(value);
}
