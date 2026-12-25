import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Code2, Copy, Download, FileText, Film, Mic, Sliders } from 'lucide-react';
import {
  DEFAULT_SORA_PROMPT_TEXT,
  SUPREMEAI_CAMPAIGN_SPEC,
  addSceneToSpec,
  applyThemePaletteToSpec,
  clearVideoSpecDraft,
  duplicateSceneInSpec,
  exportVideoSpecToSrt,
  fitSceneDurationsToAudio,
  getActiveSceneAtTime,
  getVideoDimensions,
  loadVideoSpecDraft,
  moveSceneInSpec,
  normalizeVideoSpec,
  parseCodeToVideoSpec,
  parseTextPromptToVideoSpec,
  removeSceneFromSpec,
  saveVideoSpecDraft,
  serializeVideoSpecToCode,
  type VideoAspectRatio,
  type VideoExportFormat,
  type VideoExportQuality,
  type VideoProjectSpec,
  type VideoSceneSpec,
  type VideoSubtitleMode,
} from './videoScriptSchema';
import { SupremeVideoEngine } from './SupremeVideoEngine';
import { CinematicAudioEngine } from './CinematicAudioEngine';
import { generateStoryboardFromIdea } from './aiStoryboardGenerator';
import { exportProjectVideo } from './videoExporter';
import { VideoIdeaGeneratorBar } from './VideoIdeaGeneratorBar';
import { VideoAudioThemeControls } from './VideoAudioThemeControls';
import { VideoStoryboardPanel } from './VideoStoryboardPanel';
import { VideoTransportDock } from './VideoTransportDock';
import { toast } from '../../stores/useToastStore';
import { useVideoStudioSeedStore } from '../../stores/useVideoStudioSeedStore';

// বাংলা মন্তব্য: আপগ্রেডেড AI ও হাইব্রিড ৩ডি/মিডিয়া ভিডিও স্টুডিও — এক লাইনের আইডিয়া থেকে স্টোরিবোর্ড, কাস্টম ছবি/লোগো, কারাওকে সাবটাইটেল, অটো-ফিট বাংলা ভয়েস ও Full HD MP4/WebM এক্সপোর্ট।

type InspectorTab = 'storyboard' | 'prompt' | 'code';

function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export const VideoStudioView: React.FC = () => {
  const [spec, setSpec] = useState<VideoProjectSpec>(
    () => loadVideoSpecDraft() || SUPREMEAI_CAMPAIGN_SPEC
  );
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('storyboard');
  const [promptDraft, setPromptDraft] = useState<string>(DEFAULT_SORA_PROMPT_TEXT);
  const [codeDraft, setCodeDraft] = useState<string>(() =>
    serializeVideoSpecToCode(loadVideoSpecDraft() || SUPREMEAI_CAMPAIGN_SPEC)
  );
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);

  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [selectedSceneId, setSelectedSceneId] = useState<string>(
    () => (loadVideoSpecDraft() || SUPREMEAI_CAMPAIGN_SPEC).scenes[0]?.id || 'scene-1'
  );
  const [isMuted, setIsMuted] = useState(false);

  const [exportQuality, setExportQuality] = useState<VideoExportQuality>('1080p');
  const [exportFormat, setExportFormat] = useState<VideoExportFormat>('mp4');

  const [isSynthesizingVoice, setIsSynthesizingVoice] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const [voiceStatusText, setVoiceStatusText] = useState<string>('');

  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [lastExport, setLastExport] = useState<{ url: string; ext: string } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<SupremeVideoEngine | null>(null);
  const audioRef = useRef<CinematicAudioEngine | null>(null);
  const specRef = useRef<VideoProjectSpec>(spec);
  const timeRef = useRef<number>(0);
  const playingRef = useRef<boolean>(false);
  const cancelExportRef = useRef<boolean>(false);
  const rafIdRef = useRef<number>(0);
  const timerIdRef = useRef<number>(0);

  specRef.current = spec;

  const dimensions = useMemo(
    () => getVideoDimensions(spec.aspectRatio, 'preview'),
    [spec.aspectRatio]
  );

  const activeSceneInfo = useMemo(
    () => getActiveSceneAtTime(spec, currentTime),
    [spec, currentTime]
  );

  const renderAtTime = useCallback((t: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    const energy = audioRef.current?.getEnergy() ?? 0.2;
    engine.renderFrame(t, specRef.current, {
      subtitleMode: specRef.current.subtitleMode || 'karaoke-bn',
      audioEnergy: energy,
    });
  }, []);

  // Initialize Three.js + Hybrid 2D Compositor Engine once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dims = getVideoDimensions(specRef.current.aspectRatio, 'preview');
    const engine = new SupremeVideoEngine(canvas, dims.width, dims.height);
    const audio = new CinematicAudioEngine();
    engineRef.current = engine;
    audioRef.current = audio;

    engine.renderFrame(timeRef.current, specRef.current, {
      subtitleMode: specRef.current.subtitleMode || 'karaoke-bn',
      audioEnergy: 0.22,
    });

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (engineRef.current) {
          engineRef.current.renderFrame(timeRef.current, specRef.current, {
            subtitleMode: specRef.current.subtitleMode || 'karaoke-bn',
            audioEnergy: 0.22,
          });
        }
      });
    }

    return () => {
      playingRef.current = false;
      cancelExportRef.current = true;
      cancelAnimationFrame(rafIdRef.current);
      window.clearTimeout(timerIdRef.current);
      audio.dispose();
      engine.dispose();
      audioRef.current = null;
      engineRef.current = null;
    };
  }, []);

  // Keep canvas resolution synced when aspect ratio changes
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.resize(dimensions.width, dimensions.height);
    renderAtTime(timeRef.current);
  }, [dimensions.width, dimensions.height, renderAtTime]);

  // Auto-save draft to localStorage & refresh static preview when paused
  useEffect(() => {
    saveVideoSpecDraft(spec);
    if (!playingRef.current && !isExporting) {
      renderAtTime(timeRef.current);
    }
    setVoiceReady(Boolean(audioRef.current?.hasVoiceoverForSpec(spec)));
  }, [spec, isExporting, renderAtTime]);

  // Cleanup blob URL on unmount
  useEffect(() => {
    return () => {
      if (lastExport?.url) URL.revokeObjectURL(lastExport.url);
    };
  }, [lastExport]);

  const stopPlayback = useCallback(() => {
    playingRef.current = false;
    setIsPlaying(false);
    cancelAnimationFrame(rafIdRef.current);
    window.clearTimeout(timerIdRef.current);
    audioRef.current?.stop();
  }, []);

  const startPlaybackFrom = useCallback(
    (startSec: number) => {
      const total = specRef.current.totalDurationSec;
      const clampedStart = startSec >= total - 0.1 ? 0 : Math.max(0, startSec);
      timeRef.current = clampedStart;
      setCurrentTime(clampedStart);
      playingRef.current = true;
      setIsPlaying(true);

      audioRef.current?.setMuted(isMuted);
      audioRef.current?.start(clampedStart, specRef.current);

      let lastWallMs = performance.now();
      const step = () => {
        if (!playingRef.current) return;
        const now = performance.now();
        const dt = Math.min(0.1, Math.max(0, (now - lastWallMs) / 1000));
        lastWallMs = now;
        const nextT = timeRef.current + dt;

        if (nextT >= specRef.current.totalDurationSec) {
          timeRef.current = specRef.current.totalDurationSec;
          setCurrentTime(specRef.current.totalDurationSec);
          renderAtTime(specRef.current.totalDurationSec);
          stopPlayback();
          return;
        }

        timeRef.current = nextT;
        setCurrentTime(nextT);
        renderAtTime(nextT);
        rafIdRef.current = requestAnimationFrame(step);
      };

      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = requestAnimationFrame(step);
    },
    [isMuted, renderAtTime, stopPlayback]
  );

  const updateSpecSynced = useCallback((nextRaw: VideoProjectSpec) => {
    const normalized = normalizeVideoSpec(nextRaw);
    specRef.current = normalized;
    setSpec(normalized);
    setCodeDraft(serializeVideoSpecToCode(normalized));
    setCodeError(null);
  }, []);

  const handleTogglePlay = useCallback(() => {
    if (isExporting) return;
    if (playingRef.current) {
      stopPlayback();
    } else {
      startPlaybackFrom(timeRef.current);
    }
  }, [isExporting, startPlaybackFrom, stopPlayback]);

  const handleSeek = useCallback(
    (sec: number) => {
      if (isExporting) return;
      const clamped = Math.max(0, Math.min(specRef.current.totalDurationSec, sec));
      const wasPlaying = playingRef.current;
      if (wasPlaying) stopPlayback();
      timeRef.current = clamped;
      setCurrentTime(clamped);
      renderAtTime(clamped);
      if (wasPlaying) startPlaybackFrom(clamped);
    },
    [isExporting, renderAtTime, startPlaybackFrom, stopPlayback]
  );

  const handleRestart = useCallback(() => {
    stopPlayback();
    timeRef.current = 0;
    setCurrentTime(0);
    renderAtTime(0);
    startPlaybackFrom(0);
  }, [renderAtTime, startPlaybackFrom, stopPlayback]);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      audioRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleCycleSubtitles = useCallback(() => {
    const order: VideoSubtitleMode[] = ['karaoke-bn', 'bn', 'bilingual', 'off'];
    const current = specRef.current.subtitleMode || 'karaoke-bn';
    const next = order[(order.indexOf(current) + 1) % order.length];
    updateSpecSynced({ ...specRef.current, subtitleMode: next });
  }, [updateSpecSynced]);

  const handleGenerateFromIdea = useCallback(
    async (idea: string, aspectOverride?: VideoAspectRatio) => {
      stopPlayback();
      setIsGeneratingAi(true);
      try {
        const result = await generateStoryboardFromIdea({
          idea,
          aspectRatio: aspectOverride ?? specRef.current.aspectRatio,
          baseSpec: aspectOverride
            ? { ...specRef.current, aspectRatio: aspectOverride }
            : specRef.current,
        });
        updateSpecSynced(result.spec);
        if (result.spec.scenes[0]) {
          setSelectedSceneId(result.spec.scenes[0].id);
        }
        timeRef.current = 0;
        setCurrentTime(0);
        renderAtTime(0);
        setInspectorTab('storyboard');
        toast.success(
          result.source === 'ai'
            ? `AI স্টোরিবোর্ড তৈরি হয়েছে (${result.spec.scenes.length}টি দৃশ্য)`
            : 'স্মার্ট বাংলা স্টোরিবোর্ড তৈরি হয়েছে!'
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'স্টোরিবোর্ড তৈরি ব্যর্থ হয়েছে');
      } finally {
        setIsGeneratingAi(false);
      }
    },
    [renderAtTime, stopPlayback, updateSpecSynced]
  );

  // বাংলা মন্তব্য: chat থেকে seed এলে idea (ও aspect hint থাকলে সেটা) দিয়ে
  // storyboard নিজে থেকে তৈরি হয় — ইউজারকে studio-র idea bar খুঁজতে হয় না।
  // nonce guard একই seed বারবার generate হতে দেয় না; খালি idea হলে শুধু খোলে।
  const videoSeed = useVideoStudioSeedStore((state) => state.seed);
  const lastVideoSeedNonceRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!videoSeed || lastVideoSeedNonceRef.current === videoSeed.nonce) return;
    lastVideoSeedNonceRef.current = videoSeed.nonce;
    if (videoSeed.idea.trim()) {
      void handleGenerateFromIdea(videoSeed.idea, videoSeed.aspectRatio);
    }
  }, [videoSeed, handleGenerateFromIdea]);

  const handleSynthesizeVoiceover = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || isSynthesizingVoice) return;
    stopPlayback();
    setIsSynthesizingVoice(true);
    setVoiceStatusText('বাংলা নিউরাল ভয়েসওভার তৈরি হচ্ছে…');

    try {
      const res = await audio.synthesizeAllVoiceovers(specRef.current, (p) => {
        setVoiceStatusText(`ভয়েস সিন্থেসিস (${p.completed}/${p.total}): ${p.currentSceneTitle}`);
      });

      if (res.readyCount > 0) {
        setVoiceReady(true);
        // Auto-Fit: ভয়েসের আসল দৈর্ঘ্য অনুযায়ী সিন ডিউরেশন স্বয়ংক্রিয়ভাবে মিলিয়ে দেওয়া
        if (
          specRef.current.autoFitVoiceDuration !== false &&
          Object.keys(res.durationsBySceneId).length > 0
        ) {
          const fitted = fitSceneDurationsToAudio(specRef.current, res.durationsBySceneId);
          updateSpecSynced(fitted);
          setVoiceStatusText(
            `${res.readyCount}/${res.total} বাংলা ভয়েস প্রস্তুত ও সিন টাইমিং অটো-ফিট হয়েছে (${res.engine})`
          );
        } else {
          setVoiceStatusText(`${res.readyCount}/${res.total} বাংলা ভয়েস প্রস্তুত (${res.engine})`);
        }
        toast.success('বাংলা ভয়েসওভার প্রস্তুত! এখন Play বা Export করতে পারেন।');
      } else {
        setVoiceStatusText('ভয়েসওভার সার্ভার পাওয়া যায়নি — ব্যাকগ্রাউন্ড মিউজিকসহ চলবে');
        toast.warning('TTS সার্ভার সংযোগ পাওয়া যায়নি; মিউজিক ও সাবটাইটেলসহ ভিডিও চলবে।');
      }
    } finally {
      setIsSynthesizingVoice(false);
    }
  }, [isSynthesizingVoice, stopPlayback, updateSpecSynced]);

  const handleExportVideo = useCallback(async () => {
    const engine = engineRef.current;
    const canvas = canvasRef.current;
    const audio = audioRef.current;
    if (!engine || !canvas || !audio || isExporting) return;

    stopPlayback();
    cancelExportRef.current = false;
    setIsExporting(true);
    setExportProgress(1);

    try {
      // ভয়েসওভার তৈরি না থাকলে এক্সপোর্টের আগে স্বয়ংক্রিয়ভাবে চেষ্টা করা হয়
      if (!audio.hasVoiceoverForSpec(specRef.current)) {
        setVoiceStatusText('এক্সপোর্টের জন্য বাংলা ভয়েসওভার প্রস্তুত করা হচ্ছে…');
        const vRes = await audio.synthesizeAllVoiceovers(specRef.current);
        if (
          vRes.readyCount > 0 &&
          specRef.current.autoFitVoiceDuration !== false &&
          Object.keys(vRes.durationsBySceneId).length > 0
        ) {
          updateSpecSynced(fitSceneDurationsToAudio(specRef.current, vRes.durationsBySceneId));
        }
      }

      const outcome = await exportProjectVideo({
        spec: specRef.current,
        engine,
        canvas,
        audioEngine: audio,
        renderOptions: {
          subtitleMode: specRef.current.subtitleMode || 'karaoke-bn',
        },
        quality: exportQuality,
        preferredFormat: exportFormat,
        onProgress: (pct, sec) => {
          setExportProgress(pct);
          setCurrentTime(sec);
          timeRef.current = sec;
        },
        shouldCancel: () => cancelExportRef.current,
      });

      if (!cancelExportRef.current) {
        if (lastExport?.url) URL.revokeObjectURL(lastExport.url);
        const url = URL.createObjectURL(outcome.blob);
        setLastExport({ url, ext: outcome.extension });
        const safeBrand =
          specRef.current.brandName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'supremeai';
        const filename = `${safeBrand}-${specRef.current.aspectRatio.replace(':', 'x')}-${outcome.width}x${outcome.height}.${outcome.extension}`;
        triggerFileDownload(outcome.blob, filename);
        toast.success(
          `ভিডিও এক্সপোর্ট সম্পন্ন (${outcome.width}×${outcome.height} .${outcome.extension.toUpperCase()})!`
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ভিডিও এক্সপোর্ট ব্যর্থ হয়েছে');
    } finally {
      setIsExporting(false);
      setExportProgress(0);
      renderAtTime(timeRef.current);
    }
  }, [
    exportFormat,
    exportQuality,
    isExporting,
    lastExport,
    renderAtTime,
    stopPlayback,
    updateSpecSynced,
  ]);

  const handleCancelExport = useCallback(() => {
    cancelExportRef.current = true;
    audioRef.current?.stop();
    setIsExporting(false);
    setExportProgress(0);
  }, []);

  const handleUpdateProject = useCallback(
    (patch: Partial<VideoProjectSpec>) => {
      updateSpecSynced({ ...specRef.current, ...patch });
    },
    [updateSpecSynced]
  );

  const handleApplyPalette = useCallback(
    (accentHex: string, secondaryHex: string) => {
      updateSpecSynced(applyThemePaletteToSpec(specRef.current, accentHex, secondaryHex));
      toast.info('সব দৃশ্যে নতুন কালার থিম প্রয়োগ হয়েছে');
    },
    [updateSpecSynced]
  );

  const handleSceneChange = useCallback(
    (sceneId: string, patch: Partial<VideoSceneSpec>) => {
      const nextScenes = specRef.current.scenes.map((s) =>
        s.id === sceneId ? { ...s, ...patch } : s
      );
      updateSpecSynced({ ...specRef.current, scenes: nextScenes });
    },
    [updateSpecSynced]
  );

  const handleAddScene = useCallback(
    (afterSceneId?: string) => {
      const next = addSceneToSpec(specRef.current, afterSceneId);
      updateSpecSynced(next);
      const added = next.scenes.find((s) => !specRef.current.scenes.some((old) => old.id === s.id));
      if (added) {
        setSelectedSceneId(added.id);
        handleSeek(added.startSec + 0.1);
      }
    },
    [handleSeek, updateSpecSynced]
  );

  const handleDuplicateScene = useCallback(
    (sceneId: string) => {
      const next = duplicateSceneInSpec(specRef.current, sceneId);
      updateSpecSynced(next);
    },
    [updateSpecSynced]
  );

  const handleDeleteScene = useCallback(
    (sceneId: string) => {
      if (specRef.current.scenes.length <= 1) {
        toast.warning('ভিডিওতে অন্তত ১টি দৃশ্য থাকতে হবে');
        return;
      }
      const next = removeSceneFromSpec(specRef.current, sceneId);
      updateSpecSynced(next);
      if (selectedSceneId === sceneId && next.scenes[0]) {
        setSelectedSceneId(next.scenes[0].id);
      }
    },
    [selectedSceneId, updateSpecSynced]
  );

  const handleMoveScene = useCallback(
    (sceneId: string, dir: 'up' | 'down') => {
      const next = moveSceneInSpec(specRef.current, sceneId, dir);
      updateSpecSynced(next);
    },
    [updateSpecSynced]
  );

  const handleCompilePrompt = useCallback(() => {
    stopPlayback();
    const compiled = parseTextPromptToVideoSpec(promptDraft, specRef.current);
    updateSpecSynced(compiled);
    if (compiled.scenes[0]) setSelectedSceneId(compiled.scenes[0].id);
    timeRef.current = 0;
    setCurrentTime(0);
    renderAtTime(0);
    toast.success(`প্রম্পট থেকে ${compiled.scenes.length}টি দৃশ্য তৈরি হয়েছে`);
  }, [promptDraft, renderAtTime, stopPlayback, updateSpecSynced]);

  const handleApplyCode = useCallback(() => {
    stopPlayback();
    const result = parseCodeToVideoSpec(codeDraft);
    if (result.error || !result.spec) {
      setCodeError(result.error || 'Invalid video specification.');
      return;
    }
    updateSpecSynced(result.spec);
    if (result.spec.scenes[0]) setSelectedSceneId(result.spec.scenes[0].id);
    timeRef.current = 0;
    setCurrentTime(0);
    renderAtTime(0);
    toast.success('JSON সিন কোড ভিডিওতে প্রয়োগ হয়েছে');
  }, [codeDraft, renderAtTime, stopPlayback, updateSpecSynced]);

  const handleCopyCode = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(codeDraft);
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 1800);
    } catch {
      toast.error('ক্লিপবোর্ডে কপি করা যায়নি');
    }
  }, [codeDraft]);

  const handleDownloadSrt = useCallback(() => {
    const srt = exportVideoSpecToSrt(specRef.current);
    triggerFileDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), 'subtitles-bn.srt');
  }, []);

  const handleResetCampaign = useCallback(() => {
    stopPlayback();
    clearVideoSpecDraft();
    setPromptDraft(DEFAULT_SORA_PROMPT_TEXT);
    updateSpecSynced(SUPREMEAI_CAMPAIGN_SPEC);
    setSelectedSceneId(SUPREMEAI_CAMPAIGN_SPEC.scenes[0].id);
    timeRef.current = 0;
    setCurrentTime(0);
    renderAtTime(0);
    toast.info('ডিফল্ট ক্যাম্পেইন রিসেট করা হয়েছে');
  }, [renderAtTime, stopPlayback, updateSpecSynced]);

  return (
    <div className="flex-1 min-h-0 min-w-0 flex flex-col bg-slate-50 dark:bg-[#050a18] text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Top One-Line AI Idea -> Storyboard Generator Bar */}
      <VideoIdeaGeneratorBar isGenerating={isGeneratingAi} onGenerate={handleGenerateFromIdea} />

      <div className="flex-1 min-h-0 min-w-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
        {/* Left / Primary Cinema Stage & Unified Transport Dock */}
        <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#030712] text-slate-100 border-b lg:border-b-0 lg:border-r border-slate-800/80">
          {/* Cinema Header Strip + Voice & Export Controls */}
          <div className="shrink-0 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-[#050b1a]">
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-white truncate">{spec.campaignTitle}</h1>
              <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums mt-0.5">
                <span>{spec.aspectRatio}</span>
                <span aria-hidden="true">·</span>
                <span>{spec.totalDurationSec}s</span>
                <span aria-hidden="true">·</span>
                <span>{spec.scenes.length} Scenes</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{activeSceneInfo.scene.title}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleSynthesizeVoiceover()}
                disabled={isSynthesizingVoice || isExporting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-sky-500 hover:text-white transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Mic className="w-3.5 h-3.5 text-sky-400" />
                <span>
                  {isSynthesizingVoice
                    ? 'ভয়েস তৈরি হচ্ছে…'
                    : voiceReady
                      ? 'Voiceover Ready ✓'
                      : 'বাংলা ভয়েস তৈরি করুন'}
                </span>
              </button>

              {/* Export Resolution & Format Selectors */}
              <select
                aria-label="Export Quality"
                value={exportQuality}
                disabled={isExporting}
                onChange={(e) => setExportQuality(e.target.value as VideoExportQuality)}
                className="px-2 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200"
              >
                <option value="1080p">Full HD 1080p</option>
                <option value="720p">HD 720p</option>
              </select>

              <select
                aria-label="Export Format"
                value={exportFormat}
                disabled={isExporting}
                onChange={(e) => setExportFormat(e.target.value as VideoExportFormat)}
                className="px-2 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200"
              >
                <option value="mp4">.MP4 (Social Ready)</option>
                <option value="webm">.WebM</option>
              </select>

              {isExporting ? (
                <button
                  type="button"
                  onClick={handleCancelExport}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap tabular-nums"
                >
                  <span>Cancel ({exportProgress}%)</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleExportVideo()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-xs font-semibold text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Export {exportQuality} .{exportFormat}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* 3D + Hybrid 2D Video Preview Viewport */}
          <div className="flex-1 min-h-[340px] relative flex items-center justify-center p-4 sm:p-5 overflow-hidden bg-[#020612]">
            <div
              className="relative flex items-center justify-center h-full max-h-full rounded-xl overflow-hidden border border-slate-800 shadow-2xl bg-[#030712]"
              style={{
                aspectRatio:
                  spec.aspectRatio === '9:16'
                    ? '9 / 16'
                    : spec.aspectRatio === '16:9'
                      ? '16 / 9'
                      : '1 / 1',
                maxWidth: '100%',
              }}
            >
              <canvas
                ref={canvasRef}
                onClick={handleTogglePlay}
                className="w-full h-full object-contain block cursor-pointer"
                aria-label="SupremeAI cinematic 3D video preview canvas"
              />
            </div>
          </div>

          {/* Unified Bottom Transport & Dynamic Multi-Scene Timeline Dock */}
          <VideoTransportDock
            spec={spec}
            currentTime={currentTime}
            activeSceneId={activeSceneInfo.scene.id}
            isPlaying={isPlaying}
            isMuted={isMuted}
            isExporting={isExporting}
            voiceStatusText={voiceStatusText}
            lastExport={lastExport}
            onSeek={handleSeek}
            onSelectSceneId={setSelectedSceneId}
            onTogglePlay={handleTogglePlay}
            onRestart={handleRestart}
            onToggleMute={handleToggleMute}
            onCycleSubtitles={handleCycleSubtitles}
            onDownloadSrt={handleDownloadSrt}
          />
        </section>

        {/* Right Director Inspector */}
        <aside className="w-full lg:w-[460px] xl:w-[500px] shrink-0 flex flex-col min-h-0 bg-white dark:bg-[#090f20] border-slate-200 dark:border-slate-800">
          <div className="shrink-0 p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Film className="w-4 h-4 text-sky-500" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Storyboard, Media &amp; Audio Director
                </h2>
              </div>
              <button
                type="button"
                onClick={handleResetCampaign}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer whitespace-nowrap"
              >
                Reset Default
              </button>
            </div>

            <div
              role="tablist"
              aria-label="Video editor modes"
              className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800"
            >
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'storyboard'}
                onClick={() => setInspectorTab('storyboard')}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  inspectorTab === 'storyboard'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Storyboard</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'prompt'}
                onClick={() => setInspectorTab('prompt')}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  inspectorTab === 'prompt'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Script Prompt</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'code'}
                onClick={() => {
                  setCodeDraft(serializeVideoSpecToCode(spec));
                  setCodeError(null);
                  setInspectorTab('code');
                }}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  inspectorTab === 'code'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Scene JSON</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
            {inspectorTab === 'storyboard' && (
              <>
                {/* Aspect Ratio Selector */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    ভিডিও ফরম্যাট (Aspect Ratio)
                  </span>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    {(['9:16', '16:9', '1:1'] as VideoAspectRatio[]).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => handleUpdateProject({ aspectRatio: ratio })}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          spec.aspectRatio === ratio
                            ? 'bg-sky-500 text-slate-950 font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {ratio === '9:16'
                          ? '9:16 Reels'
                          : ratio === '16:9'
                            ? '16:9 YouTube'
                            : '1:1 Square'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Brand, Logo, Voice & Music Controls */}
                <VideoAudioThemeControls
                  spec={spec}
                  onUpdateProject={handleUpdateProject}
                  onApplyPalette={handleApplyPalette}
                />

                {/* Full Scene CRUD & Custom Scene Media Inspector */}
                <VideoStoryboardPanel
                  spec={spec}
                  selectedSceneId={selectedSceneId}
                  activePlayingSceneId={activeSceneInfo.scene.id}
                  onSelectScene={(scene) => {
                    setSelectedSceneId(scene.id);
                    handleSeek(scene.startSec + 0.15);
                  }}
                  onAddScene={handleAddScene}
                  onDuplicateScene={handleDuplicateScene}
                  onDeleteScene={handleDeleteScene}
                  onMoveScene={handleMoveScene}
                  onUpdateScene={handleSceneChange}
                />
              </>
            )}

            {inspectorTab === 'prompt' && (
              <div className="flex flex-col h-full space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  যেকোনো স্ট্রাকচার্ড ভিডিও স্ক্রিপ্ট বা সাধারণ বাংলা/ইংরেজি বর্ণনা লিখুন এবং সরাসরি
                  টাইমলাইনে কম্পাইল করুন।
                </p>
                <textarea
                  aria-label="Video generation text prompt"
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  rows={18}
                  className="flex-1 min-h-[340px] w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs leading-relaxed text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 resize-y"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleCompilePrompt}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-xs font-semibold text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>Compile Prompt to Video</span>
                  </button>
                </div>
              </div>
            )}

            {inspectorTab === 'code' && (
              <div className="flex flex-col h-full space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    সম্পূর্ণ ভিডিও প্রজেক্ট JSON কনফিগারেশন (এডিট, কপি বা ডাউনলোড করুন)।
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {codeCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{codeCopied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                {codeError && (
                  <div
                    role="alert"
                    className="px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-300"
                  >
                    {codeError}
                  </div>
                )}

                <textarea
                  aria-label="Declarative video scene code"
                  spellCheck={false}
                  value={codeDraft}
                  onChange={(e) => {
                    setCodeDraft(e.target.value);
                    if (codeError) setCodeError(null);
                  }}
                  rows={20}
                  className="flex-1 min-h-[360px] w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-950 text-sky-100 font-mono text-[11px] leading-relaxed focus:outline-none focus:border-sky-500 resize-y"
                />

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      triggerFileDownload(
                        new Blob([codeDraft], { type: 'application/json;charset=utf-8' }),
                        'supremeai-video-project.json'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download JSON</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleApplyCode}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-xs font-semibold text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>Apply Code to Video</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
