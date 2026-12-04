import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  Film,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  DEFAULT_SORA_PROMPT_TEXT,
  SUPREMEAI_CAMPAIGN_SPEC,
  VISUAL_MODE_LABELS,
  exportVideoSpecToSrt,
  getActiveSceneAtTime,
  getVideoDimensions,
  normalizeVideoSpec,
  parseCodeToVideoSpec,
  parseTextPromptToVideoSpec,
  serializeVideoSpecToCode,
  type VideoAspectRatio,
  type VideoProjectSpec,
  type VideoSceneSpec,
  type VideoSceneVisualMode,
} from './videoScriptSchema';
import { SupremeVideoEngine, type SubtitleMode } from './SupremeVideoEngine';
import { CinematicAudioEngine } from './CinematicAudioEngine';
import { toast } from '../../stores/useToastStore';

// বাংলা মন্তব্য: টেক্সট ও কোড থেকে ৩ডি ভিডিও তৈরির পূর্ণাঙ্গ স্টুডিও ভিউ — লাইভ ৯:১৬ প্রিভিউ, বাংলা ভয়েসওভার ও WebM এক্সপোর্ট।

type InspectorTab = 'storyboard' | 'prompt' | 'code';

function formatClock(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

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

function pickSupportedRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export const VideoStudioView: React.FC = () => {
  const [spec, setSpec] = useState<VideoProjectSpec>(() => SUPREMEAI_CAMPAIGN_SPEC);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('storyboard');
  const [promptDraft, setPromptDraft] = useState<string>(DEFAULT_SORA_PROMPT_TEXT);
  const [codeDraft, setCodeDraft] = useState<string>(() =>
    serializeVideoSpecToCode(SUPREMEAI_CAMPAIGN_SPEC)
  );
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [selectedSceneId, setSelectedSceneId] = useState<string>(
    SUPREMEAI_CAMPAIGN_SPEC.scenes[0].id
  );
  const [isMuted, setIsMuted] = useState(false);
  const [subtitleMode, setSubtitleMode] = useState<SubtitleMode>('bengali');

  const [isSynthesizingVoice, setIsSynthesizingVoice] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const [voiceStatusText, setVoiceStatusText] = useState<string>('');

  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [lastExportUrl, setLastExportUrl] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<SupremeVideoEngine | null>(null);
  const audioRef = useRef<CinematicAudioEngine | null>(null);
  const specRef = useRef<VideoProjectSpec>(spec);
  const subtitleModeRef = useRef<SubtitleMode>(subtitleMode);
  const timeRef = useRef<number>(0);
  const playingRef = useRef<boolean>(false);
  const exportingRef = useRef<boolean>(false);
  const rafIdRef = useRef<number>(0);
  const timerIdRef = useRef<number>(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  specRef.current = spec;
  subtitleModeRef.current = subtitleMode;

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
      subtitleMode: subtitleModeRef.current,
      audioEnergy: energy,
    });
  }, []);

  // Initialize Three.js + 2D Compositor Engine once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dims = getVideoDimensions(specRef.current.aspectRatio, 'preview');
    const engine = new SupremeVideoEngine(canvas, dims.width, dims.height);
    const audio = new CinematicAudioEngine();
    engineRef.current = engine;
    audioRef.current = audio;

    // Render opening hero frame cleanly on mount
    engine.renderFrame(timeRef.current, specRef.current, {
      subtitleMode: subtitleModeRef.current,
      audioEnergy: 0.22,
    });

    // Re-render once fonts finish loading so Noto Sans Bengali & Plus Jakarta Sans are crisp
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (engineRef.current) {
          engineRef.current.renderFrame(timeRef.current, specRef.current, {
            subtitleMode: subtitleModeRef.current,
            audioEnergy: 0.22,
          });
        }
      });
    }

    return () => {
      playingRef.current = false;
      exportingRef.current = false;
      cancelAnimationFrame(rafIdRef.current);
      window.clearTimeout(timerIdRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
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

  // Re-render static preview immediately on spec or subtitle edits when paused
  useEffect(() => {
    if (!playingRef.current) {
      renderAtTime(timeRef.current);
    }
    setVoiceReady(Boolean(audioRef.current?.hasVoiceoverForSpec(spec)));
  }, [spec, subtitleMode, renderAtTime]);

  // Cleanup blob download URL on unmount
  useEffect(() => {
    return () => {
      if (lastExportUrl) URL.revokeObjectURL(lastExportUrl);
    };
  }, [lastExportUrl]);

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

      let lastTs = performance.now();
      const isSwGl = engineRef.current?.isSoftwareGl ?? false;

      const step = () => {
        if (!playingRef.current) return;
        const now = performance.now();
        const dt = Math.min(0.12, (now - lastTs) / 1000);
        lastTs = now;

        const nextTime = timeRef.current + dt;
        const duration = specRef.current.totalDurationSec;

        if (nextTime >= duration) {
          timeRef.current = duration;
          setCurrentTime(duration);
          renderAtTime(duration);
          stopPlayback();
          return;
        }

        timeRef.current = nextTime;
        setCurrentTime(nextTime);
        renderAtTime(nextTime);

        if (isSwGl) {
          timerIdRef.current = window.setTimeout(step, 50);
        } else {
          rafIdRef.current = requestAnimationFrame(step);
        }
      };

      if (isSwGl) {
        timerIdRef.current = window.setTimeout(step, 34);
      } else {
        rafIdRef.current = requestAnimationFrame(step);
      }
    },
    [isMuted, renderAtTime, stopPlayback]
  );

  const handleTogglePlay = () => {
    if (isExporting) return;
    if (isPlaying) {
      stopPlayback();
    } else {
      startPlaybackFrom(timeRef.current);
    }
  };

  const handleRestart = () => {
    if (isExporting) return;
    stopPlayback();
    timeRef.current = 0;
    setCurrentTime(0);
    setSelectedSceneId(spec.scenes[0]?.id || 'scene-1');
    renderAtTime(0);
  };

  const handleSeek = (nextSec: number) => {
    if (isExporting) return;
    const clamped = Math.max(0, Math.min(spec.totalDurationSec, nextSec));
    timeRef.current = clamped;
    setCurrentTime(clamped);
    const active = getActiveSceneAtTime(spec, clamped);
    setSelectedSceneId(active.scene.id);
    if (isPlaying) {
      startPlaybackFrom(clamped);
    } else {
      renderAtTime(clamped);
    }
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    audioRef.current?.setMuted(next);
  };

  const handleCycleSubtitles = () => {
    setSubtitleMode((prev) =>
      prev === 'bengali' ? 'bilingual' : prev === 'bilingual' ? 'off' : 'bengali'
    );
  };

  const handleSynthesizeVoiceover = async () => {
    const audio = audioRef.current;
    if (!audio || isSynthesizingVoice) return;
    setIsSynthesizingVoice(true);
    setVoiceStatusText('Preparing Bengali neural voiceover…');
    try {
      const result = await audio.synthesizeAllVoiceovers(spec, (p) => {
        setVoiceStatusText(`Synthesizing ${p.completed}/${p.total} · ${p.currentSceneTitle}`);
      });
      if (result.readyCount > 0) {
        setVoiceReady(true);
        setVoiceStatusText(`${result.readyCount}/${result.total} scenes ready (${result.engine})`);
        toast.success(`Bengali voiceover ready (${result.readyCount}/${result.total} scenes).`);
      } else {
        setVoiceStatusText('Neural TTS unavailable — electronic score active');
        toast.info(
          'Voiceover TTS service unavailable right now; electronic score & subtitles remain active.'
        );
      }
    } finally {
      setIsSynthesizingVoice(false);
    }
  };

  const handleExportVideo = async () => {
    const canvas = canvasRef.current;
    const audio = audioRef.current;
    if (!canvas || !audio || isExporting) return;

    const mimeType = pickSupportedRecorderMime();
    if (!mimeType || typeof canvas.captureStream !== 'function') {
      toast.error('Video export requires a Chromium/Firefox browser with MediaRecorder support.');
      return;
    }

    stopPlayback();
    exportingRef.current = true;
    setIsExporting(true);
    setExportProgress(0);

    try {
      const videoStream = canvas.captureStream(spec.fps || 30);
      const audioStream = audio.getCaptureStream();
      const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
      if (audioStream) {
        for (const t of audioStream.getAudioTracks()) {
          tracks.push(t);
        }
      }
      const combined = new MediaStream(tracks);
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(combined, {
        mimeType,
        videoBitsPerSecond: 4_500_000,
        audioBitsPerSecond: 128_000,
      });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      const recordingDone = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
        };
      });

      audio.setMuted(false);
      timeRef.current = 0;
      setCurrentTime(0);
      renderAtTime(0);

      recorder.start(250);
      audio.start(0, spec);

      const totalSec = spec.totalDurationSec;
      const startWall = performance.now();

      await new Promise<void>((resolve) => {
        const tickExport = () => {
          if (!exportingRef.current) {
            resolve();
            return;
          }
          const elapsed = (performance.now() - startWall) / 1000;
          if (elapsed >= totalSec) {
            timeRef.current = totalSec;
            setCurrentTime(totalSec);
            setExportProgress(100);
            renderAtTime(totalSec);
            resolve();
            return;
          }
          timeRef.current = elapsed;
          setCurrentTime(elapsed);
          setExportProgress(Math.min(99, Math.round((elapsed / totalSec) * 100)));
          renderAtTime(elapsed);
          rafIdRef.current = requestAnimationFrame(tickExport);
        };
        rafIdRef.current = requestAnimationFrame(tickExport);
      });

      audio.stop();
      audio.setMuted(isMuted);

      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
      const videoBlob = await recordingDone;

      if (exportingRef.current && videoBlob.size > 0) {
        const ratioSlug = spec.aspectRatio.replace(':', 'x');
        const filename = `supremeai-campaign-${ratioSlug}.webm`;
        if (lastExportUrl) URL.revokeObjectURL(lastExportUrl);
        const nextUrl = URL.createObjectURL(videoBlob);
        setLastExportUrl(nextUrl);
        triggerFileDownload(videoBlob, filename);
        toast.success(`Exported ${filename} (${(videoBlob.size / (1024 * 1024)).toFixed(1)} MB).`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Video export failed.');
    } finally {
      exportingRef.current = false;
      mediaRecorderRef.current = null;
      setIsExporting(false);
    }
  };

  const handleCancelExport = () => {
    exportingRef.current = false;
    cancelAnimationFrame(rafIdRef.current);
    audioRef.current?.stop();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsExporting(false);
    setExportProgress(0);
    toast.info('Video export cancelled.');
  };

  const handleDownloadSrt = () => {
    const srt = exportVideoSpecToSrt(spec);
    triggerFileDownload(
      new Blob([srt], { type: 'text/plain;charset=utf-8' }),
      'supremeai-subtitles-bn.srt'
    );
    toast.success('Downloaded Bengali subtitle track (.srt).');
  };

  const updateSpecSynced = (nextSpec: VideoProjectSpec) => {
    const normalized = normalizeVideoSpec(nextSpec);
    setSpec(normalized);
    setCodeDraft(serializeVideoSpecToCode(normalized));
    setCodeError(null);
  };

  const handleSceneChange = (sceneId: string, patch: Partial<VideoSceneSpec>) => {
    const updated = spec.scenes.map((s) => (s.id === sceneId ? { ...s, ...patch } : s));
    updateSpecSynced({ ...spec, scenes: updated });
  };

  const handleSceneDurationChange = (sceneId: string, newDurationSec: number) => {
    const clamped = Math.max(3, Math.min(30, newDurationSec));
    const updated = spec.scenes.map((s) =>
      s.id === sceneId ? { ...s, endSec: s.startSec + clamped } : s
    );
    updateSpecSynced({ ...spec, scenes: updated });
  };

  const handleCompilePrompt = () => {
    stopPlayback();
    const compiled = parseTextPromptToVideoSpec(promptDraft, spec);
    updateSpecSynced(compiled);
    timeRef.current = 0;
    setCurrentTime(0);
    setSelectedSceneId(compiled.scenes[0]?.id || 'scene-1');
    toast.success(
      `Compiled ${compiled.scenes.length} scenes (${compiled.totalDurationSec}s) from text prompt.`
    );
  };

  const handleApplyCode = () => {
    const result = parseCodeToVideoSpec(codeDraft);
    if (result.error || !result.spec) {
      setCodeError(result.error || 'Could not parse video code.');
      return;
    }
    stopPlayback();
    setSpec(result.spec);
    setCodeError(null);
    timeRef.current = 0;
    setCurrentTime(0);
    setSelectedSceneId(result.spec.scenes[0]?.id || 'scene-1');
    toast.success(
      `Applied code script (${result.spec.scenes.length} scenes · ${result.spec.totalDurationSec}s).`
    );
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(codeDraft);
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 1800);
    } catch {
      toast.error('Clipboard copy unavailable.');
    }
  };

  const handleResetCampaign = () => {
    stopPlayback();
    setPromptDraft(DEFAULT_SORA_PROMPT_TEXT);
    updateSpecSynced(SUPREMEAI_CAMPAIGN_SPEC);
    timeRef.current = 0;
    setCurrentTime(0);
    setSelectedSceneId(SUPREMEAI_CAMPAIGN_SPEC.scenes[0].id);
    toast.info('Restored default SupremeAI 55s campaign.');
  };

  const selectedScene = spec.scenes.find((s) => s.id === selectedSceneId) || activeSceneInfo.scene;

  const subtitleLabel =
    subtitleMode === 'bengali'
      ? 'Bengali Subtitles'
      : subtitleMode === 'bilingual'
        ? 'Bilingual Subtitles'
        : 'Subtitles Off';

  return (
    <div className="flex-1 min-h-0 min-w-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden bg-slate-50 dark:bg-[#050a18] text-slate-900 dark:text-slate-100">
      {/* Left / Primary Cinema Stage & Unified Transport Dock */}
      <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#030712] text-slate-100 border-b lg:border-b-0 lg:border-r border-slate-800/80">
        {/* Minimal Cinema Header Strip (quiet unboxed metadata) */}
        <div className="shrink-0 px-5 py-3 flex items-center justify-between gap-4 border-b border-slate-800/80 bg-[#050b1a]">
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

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleSynthesizeVoiceover()}
              disabled={isSynthesizingVoice || isExporting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-sky-500 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Mic className="w-3.5 h-3.5 text-sky-400" />
              <span>
                {isSynthesizingVoice
                  ? 'Synthesizing…'
                  : voiceReady
                    ? 'Voiceover Ready'
                    : 'Generate Bengali Voiceover'}
              </span>
            </button>

            {isExporting ? (
              <button
                type="button"
                onClick={handleCancelExport}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
              >
                <span>Cancel Export ({exportProgress}%)</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleExportVideo()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-xs font-semibold text-slate-950 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Video (.webm)</span>
              </button>
            )}
          </div>
        </div>

        {/* Unobstructed 3D Video Preview Viewport */}
        <div className="flex-1 min-h-[380px] relative flex items-center justify-center p-4 sm:p-6 overflow-hidden bg-[#020612]">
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

        {/* Unified Bottom Transport & 5-Scene Timeline Dock */}
        <div className="shrink-0 px-5 py-3.5 border-t border-slate-800/80 bg-[#050b1a] space-y-3">
          {/* Scene Segment Timeline */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-slate-200">
                  {formatClock(currentTime)} / {formatClock(spec.totalDurationSec)}
                </span>
                {voiceStatusText && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate text-sky-300/90">{voiceStatusText}</span>
                  </>
                )}
              </div>
              {lastExportUrl && !isExporting && (
                <a
                  href={lastExportUrl}
                  download={`supremeai-campaign-${spec.aspectRatio.replace(':', 'x')}.webm`}
                  className="text-sky-400 hover:text-sky-300 underline whitespace-nowrap shrink-0"
                >
                  Download last render
                </a>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {spec.scenes.map((scene) => {
                const dur = Math.max(1, scene.endSec - scene.startSec);
                const isCurrent = activeSceneInfo.scene.id === scene.id;
                const fillPct =
                  currentTime <= scene.startSec
                    ? 0
                    : currentTime >= scene.endSec
                      ? 100
                      : ((currentTime - scene.startSec) / dur) * 100;
                return (
                  <button
                    key={scene.id}
                    type="button"
                    disabled={isExporting}
                    onClick={() => handleSeek(scene.startSec + 0.05)}
                    style={{ flexGrow: dur }}
                    title={`${scene.title} (${scene.startSec}s–${scene.endSec}s)`}
                    className={`group relative h-8 rounded-md overflow-hidden border text-left px-2 transition-colors cursor-pointer disabled:opacity-60 ${
                      isCurrent
                        ? 'border-sky-400 bg-slate-900'
                        : 'border-slate-800 bg-slate-900/70 hover:border-slate-600'
                    }`}
                  >
                    <div
                      className="absolute inset-y-0 left-0 bg-sky-500/25 pointer-events-none"
                      style={{ width: `${fillPct}%` }}
                    />
                    <span className="relative block text-[11px] font-medium text-slate-200 truncate">
                      {scene.title}
                    </span>
                  </button>
                );
              })}
            </div>

            <input
              type="range"
              aria-label="Video playback timeline"
              min={0}
              max={spec.totalDurationSec}
              step={0.05}
              value={currentTime}
              disabled={isExporting}
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="w-full accent-sky-400 h-1.5 cursor-pointer"
            />
          </div>

          {/* Primary Playback Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTogglePlay}
                disabled={isExporting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-slate-950 hover:bg-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{isPlaying ? 'Pause' : 'Play Video'}</span>
              </button>

              <button
                type="button"
                onClick={handleRestart}
                disabled={isExporting}
                aria-label="Restart video"
                title="Restart video"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restart</span>
              </button>

              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isMuted ? (
                  <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-sky-400" />
                )}
                <span>{isMuted ? 'Muted' : 'Audio On'}</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCycleSubtitles}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Subtitles className="w-3.5 h-3.5 text-sky-400" />
                <span>{subtitleLabel}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadSrt}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Subtitles (.srt)</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Right Director Inspector: Storyboard / Prompt Text / Declarative Video Code */}
      <aside className="w-full lg:w-[440px] xl:w-[480px] shrink-0 flex flex-col min-h-0 bg-white dark:bg-[#090f20] border-slate-200 dark:border-slate-800">
        {/* Segmented Mode Switcher */}
        <div className="shrink-0 p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-sky-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Text & Code Director
              </h2>
            </div>
            <button
              type="button"
              onClick={handleResetCampaign}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Reset Campaign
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
              <span>Text Prompt</span>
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
              <span>Scene Code</span>
            </button>
          </div>
        </div>

        {/* Inspector Tab Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {inspectorTab === 'storyboard' && (
            <>
              {/* Campaign Format Controls */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Aspect Ratio
                  </span>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    {(['9:16', '16:9', '1:1'] as VideoAspectRatio[]).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => updateSpecSynced({ ...spec, aspectRatio: ratio })}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          spec.aspectRatio === ratio
                            ? 'bg-sky-500 text-slate-950 font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      Campaign Slogan Line 1
                    </span>
                    <input
                      type="text"
                      value={spec.sloganPrimary}
                      onChange={(e) => updateSpecSynced({ ...spec, sloganPrimary: e.target.value })}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      Campaign Slogan Line 2
                    </span>
                    <input
                      type="text"
                      value={spec.sloganSecondary}
                      onChange={(e) =>
                        updateSpecSynced({ ...spec, sloganSecondary: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </label>
                </div>
              </div>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Scenes ({spec.scenes.length})
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    Total {spec.totalDurationSec}s
                  </span>
                </div>

                <div className="space-y-1.5">
                  {spec.scenes.map((scene) => {
                    const active = selectedScene.id === scene.id;
                    const dur = Math.round(scene.endSec - scene.startSec);
                    return (
                      <button
                        key={scene.id}
                        type="button"
                        onClick={() => {
                          setSelectedSceneId(scene.id);
                          handleSeek(scene.startSec + 0.2);
                        }}
                        className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                          active
                            ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/35'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {scene.title}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            {scene.startSec}s–{scene.endSec}s ({dur}s)
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {scene.headline}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected Scene Editor */}
              {selectedScene && (
                <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Editing {selectedScene.title}
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                        3D Visual Scene
                      </span>
                      <select
                        value={selectedScene.visualMode}
                        onChange={(e) =>
                          handleSceneChange(selectedScene.id, {
                            visualMode: e.target.value as VideoSceneVisualMode,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                      >
                        {(Object.keys(VISUAL_MODE_LABELS) as VideoSceneVisualMode[]).map((mode) => (
                          <option key={mode} value={mode}>
                            {VISUAL_MODE_LABELS[mode]}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                        Duration (seconds)
                      </span>
                      <input
                        type="number"
                        min={3}
                        max={30}
                        step={1}
                        value={Math.round(selectedScene.endSec - selectedScene.startSec)}
                        onChange={(e) =>
                          handleSceneDurationChange(selectedScene.id, Number(e.target.value))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      On-Screen English Headline
                    </span>
                    <input
                      type="text"
                      value={selectedScene.headline}
                      onChange={(e) =>
                        handleSceneChange(selectedScene.id, { headline: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </label>

                  {selectedScene.keywords && selectedScene.keywords.length > 0 && (
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                        Rotating On-Screen Keywords (one per line)
                      </span>
                      <textarea
                        rows={4}
                        value={selectedScene.keywords.join('\n')}
                        onChange={(e) =>
                          handleSceneChange(selectedScene.id, {
                            keywords: e.target.value
                              .split('\n')
                              .map((line) => line.trim())
                              .filter(Boolean),
                          })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                      />
                    </label>
                  )}

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      Bengali Voiceover & Subtitles
                    </span>
                    <textarea
                      rows={3}
                      value={selectedScene.voiceoverBn}
                      onChange={(e) =>
                        handleSceneChange(selectedScene.id, { voiceoverBn: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs leading-relaxed text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </label>
                </div>
              )}
            </>
          )}

          {inspectorTab === 'prompt' && (
            <div className="flex flex-col h-full space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Edit or paste a structured video prompt with scenes, timings, English on-screen
                text, and Bengali voiceover lines, then compile directly into the 3D timeline.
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
                  Declarative JSON scene choreography driving the 3D renderer and audio timeline.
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
                      'supremeai-video-script.json'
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
  );
};
