import { create } from 'zustand';

// বাংলা মন্তব্য: chat থেকে Video Studio-তে seed পাঠানোর store — ইউজার chat-এ
// "ভিডিও বানাও…" বললে orchestrator এই seed লেখে, VideoStudioView nonce দেখে
// idea দিয়ে storyboard নিজে থেকে তৈরি করে। nonce পুরনো seed পুনরায় চালায় না।
export type VideoSeedAspectRatio = '9:16' | '16:9' | '1:1';

export interface VideoStudioSeed {
  idea: string;
  aspectRatio?: VideoSeedAspectRatio;
  nonce: number;
}

interface VideoStudioSeedState {
  seed: VideoStudioSeed | null;
  setSeed: (input: { idea: string; aspectRatio?: VideoSeedAspectRatio }) => void;
  clearSeed: () => void;
}

export const useVideoStudioSeedStore = create<VideoStudioSeedState>((set) => ({
  seed: null,
  setSeed: ({ idea, aspectRatio }) =>
    set((state) => ({
      seed: { idea, aspectRatio, nonce: (state.seed?.nonce ?? 0) + 1 },
    })),
  clearSeed: () => set({ seed: null }),
}));

export function isVideoSeedAspectRatio(value: unknown): value is VideoSeedAspectRatio {
  return value === '9:16' || value === '16:9' || value === '1:1';
}
