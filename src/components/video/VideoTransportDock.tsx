import React from 'react';
import { Download, Pause, Play, RotateCcw, Subtitles, Volume2, VolumeX } from 'lucide-react';
import {
  SUBTITLE_MODE_LABELS,
  type VideoProjectSpec,
  type VideoSubtitleMode,
} from './videoScriptSchema';

// বাংলা মন্তব্য: ভিডিও টাইমলাইন সেগমেন্ট বার, সিক স্লাইডার ও প্লেব্যাক ট্রান্সপোর্ট ডক কম্পোনেন্ট।

function formatClock(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export interface VideoTransportDockProps {
  spec: VideoProjectSpec;
  currentTime: number;
  activeSceneId: string;
  isPlaying: boolean;
  isMuted: boolean;
  isExporting: boolean;
  voiceStatusText: string;
  lastExport: { url: string; ext: string } | null;
  onSeek: (sec: number) => void;
  onSelectSceneId: (id: string) => void;
  onTogglePlay: () => void;
  onRestart: () => void;
  onToggleMute: () => void;
  onCycleSubtitles: () => void;
  onDownloadSrt: () => void;
}

export const VideoTransportDock: React.FC<VideoTransportDockProps> = ({
  spec,
  currentTime,
  activeSceneId,
  isPlaying,
  isMuted,
  isExporting,
  voiceStatusText,
  lastExport,
  onSeek,
  onSelectSceneId,
  onTogglePlay,
  onRestart,
  onToggleMute,
  onCycleSubtitles,
  onDownloadSrt,
}) => {
  const activeSubtitleMode: VideoSubtitleMode = spec.subtitleMode || 'karaoke-bn';

  return (
    <div className="shrink-0 px-5 py-3 border-t border-slate-800/80 bg-[#050b1a] space-y-2.5">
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
          {lastExport && !isExporting && (
            <a
              href={lastExport.url}
              download={`video-export-${spec.aspectRatio.replace(':', 'x')}.${lastExport.ext}`}
              className="text-sky-400 hover:text-sky-300 underline whitespace-nowrap shrink-0"
            >
              Download last .{lastExport.ext}
            </a>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {spec.scenes.map((scene) => {
            const dur = Math.max(1, scene.endSec - scene.startSec);
            const isCurrent = activeSceneId === scene.id;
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
                onClick={() => {
                  onSelectSceneId(scene.id);
                  onSeek(scene.startSec + 0.05);
                }}
                style={{ flexGrow: dur, minWidth: '72px' }}
                title={`${scene.title} (${scene.startSec}s–${scene.endSec}s)`}
                className={`group relative h-7 rounded-md overflow-hidden border text-left px-2 transition-colors cursor-pointer disabled:opacity-60 ${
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
          onChange={(e) => onSeek(Number(e.target.value))}
          className="w-full accent-sky-400 h-1.5 cursor-pointer"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-white text-slate-950 hover:bg-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? 'Pause' : 'Play Video'}</span>
          </button>

          <button
            type="button"
            onClick={onRestart}
            disabled={isExporting}
            aria-label="Restart video"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restart</span>
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors cursor-pointer whitespace-nowrap"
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
            onClick={onCycleSubtitles}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Subtitles className="w-3.5 h-3.5 text-sky-400" />
            <span>{SUBTITLE_MODE_LABELS[activeSubtitleMode]}</span>
          </button>

          <button
            type="button"
            onClick={onDownloadSrt}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:border-slate-500 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>.SRT</span>
          </button>
        </div>
      </div>
    </div>
  );
};
