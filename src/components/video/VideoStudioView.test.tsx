import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VideoStudioView } from './VideoStudioView';
import { useVideoStudioSeedStore } from '../../stores/useVideoStudioSeedStore';

// বাংলা মন্তব্য: VideoStudioView কম্পোনেন্ট টেস্ট — AI আইডিয়া জেনারেটর, স্টোরিবোর্ড সিন যোগ/ডিলিট, ভয়েস ও এক্সপোর্ট কন্ট্রোল যাচাই।

vi.mock('./SupremeVideoEngine', () => {
  class MockSupremeVideoEngine {
    public readonly isSoftwareGl = true;
    private width: number;
    private height: number;
    constructor(_canvas: HTMLCanvasElement, w: number, h: number) {
      this.width = w;
      this.height = h;
    }
    public preloadMedia(): void {}
    public getDimensions() {
      return { width: this.width, height: this.height };
    }
    public resize(w: number, h: number): void {
      this.width = w;
      this.height = h;
    }
    public renderFrame(): void {}
    public dispose(): void {}
  }
  return { SupremeVideoEngine: MockSupremeVideoEngine };
});

vi.mock('./CinematicAudioEngine', () => {
  class MockCinematicAudioEngine {
    public setMuted(): void {}
    public hasVoiceoverForSpec(): boolean {
      return false;
    }
    public getSceneVoiceDurations(): Record<string, number> {
      return {};
    }
    public async synthesizeAllVoiceovers() {
      return {
        readyCount: 5,
        total: 5,
        engine: 'Edge Neural (bn-BD-NabanitaNeural)',
        errors: [],
        durationsBySceneId: { 'scene-1': 7.5 },
      };
    }
    public start(): void {}
    public stop(): void {}
    public getEnergy(): number {
      return 0.2;
    }
    public dispose(): void {}
  }
  return { CinematicAudioEngine: MockCinematicAudioEngine };
});

describe('VideoStudioView', () => {
  beforeEach(() => {
    localStorage.clear();
    useVideoStudioSeedStore.getState().clearSeed();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('renders AI idea generator, Full HD MP4 export selectors, voice presets, and scene CRUD controls', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'offline' }), { status: 503 })
    );

    render(<VideoStudioView />);

    // Default 5 scenes loaded
    expect(screen.getByText(/দৃশ্য তালিকা · Scenes \(5\)/)).toBeInTheDocument();
    expect(screen.getByLabelText('Export Quality')).toHaveValue('1080p');
    expect(screen.getByLabelText('Export Format')).toHaveValue('mp4');
    expect(screen.getByLabelText('Voice Preset')).toHaveValue('bn-female-nabanita');

    // Add a new scene
    fireEvent.click(screen.getByRole('button', { name: /নতুন দৃশ্য যোগ করুন/i }));
    expect(screen.getByText(/দৃশ্য তালিকা · Scenes \(6\)/)).toBeInTheDocument();

    // Generate storyboard from a one-line Bangla idea
    const ideaInput = screen.getByLabelText('AI Video Idea Input');
    fireEvent.change(ideaInput, {
      target: { value: 'আমাদের নতুন কফি শপ "Aroma Cafe"-র জন্য ২০% ছাড়ের রিলস বানাও' },
    });
    fireEvent.click(screen.getByRole('button', { name: /AI দিয়ে ভিডিও সাজান/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('AROMA CAFE')).toBeInTheDocument();
      expect(localStorage.getItem('supremeai_video_studio_draft_v2')).toContain('AROMA CAFE');
    });
  });

  it('auto-generates a storyboard when a chat seed arrives', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'offline' }), { status: 503 })
    );

    render(<VideoStudioView />);

    act(() => {
      useVideoStudioSeedStore.getState().setSeed({
        idea: 'আমাদের নতুন কফি শপ "Aroma Cafe"-র জন্য ২০% ছাড়ের রিলস বানাও',
        aspectRatio: '9:16',
      });
    });

    await waitFor(() => {
      expect(screen.getByDisplayValue('AROMA CAFE')).toBeInTheDocument();
    });
  });
});
