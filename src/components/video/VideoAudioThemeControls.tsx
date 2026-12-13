import React, { useRef } from 'react';
import {
  Image as ImageIcon,
  Music,
  Palette,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import {
  MUSIC_MOOD_LABELS,
  SUBTITLE_MODE_LABELS,
  VIDEO_THEME_PALETTES,
  VOICE_PRESET_CATALOG,
  resolveVoicePreset,
  type VideoMusicMood,
  type VideoProjectSpec,
  type VideoSubtitleMode,
  type VideoVoicePreset,
} from './videoScriptSchema';

// বাংলা মন্তব্য: ব্র্যান্ড লোগো আপলোড, কালার থিম প্যালেট, বাংলা কণ্ঠ নির্বাচন, ব্যাকগ্রাউন্ড মিউজিক মুড ও কাস্টম অডিও আপলোড কন্ট্রোল প্যানেল।

export interface VideoAudioThemeControlsProps {
  spec: VideoProjectSpec;
  onUpdateProject: (patch: Partial<VideoProjectSpec>) => void;
  onApplyPalette: (accentHex: string, secondaryHex: string) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export const VideoAudioThemeControls: React.FC<VideoAudioThemeControlsProps> = ({
  spec,
  onUpdateProject,
  onApplyPalette,
}) => {
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const activeVoice = resolveVoicePreset(spec.voicePreset);
  const activeMood: VideoMusicMood = spec.musicMood || 'cinematic';
  const activeSubtitle: VideoSubtitleMode = spec.subtitleMode || 'karaoke-bn';

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    onUpdateProject({ brandLogoDataUrl: dataUrl });
  };

  const handleCustomAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    onUpdateProject({
      customAudioDataUrl: dataUrl,
      customAudioName: file.name,
    });
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <Palette className="w-3.5 h-3.5 text-sky-500" />
          <span>Brand, Voice &amp; Music Studio</span>
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={spec.autoFitVoiceDuration !== false}
            onChange={(e) => onUpdateProject({ autoFitVoiceDuration: e.target.checked })}
            className="rounded border-slate-300 text-sky-500 focus:ring-sky-500"
          />
          <Sparkles className="w-3 h-3 text-amber-500" />
          <span>ভয়েস অনুযায়ী সিন অটো-ফিট</span>
        </label>
      </div>

      {/* Brand Identity & Logo */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">ব্র্যান্ড নাম (Brand Name)</label>
          <input
            type="text"
            value={spec.brandName}
            onChange={(e) => onUpdateProject({ brandName: e.target.value })}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white font-semibold"
          />
        </div>

        <div>
          <label className="block text-[11px] text-slate-500 mb-1">ব্র্যান্ড লোগো (Brand Logo)</label>
          <input
            ref={logoInputRef}
            type="file"
            accept="image/*"
            onChange={handleLogoUpload}
            className="hidden"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:border-sky-400 transition-colors"
            >
              <ImageIcon className="w-3.5 h-3.5 text-sky-500" />
              <span className="truncate">
                {spec.brandLogoDataUrl ? 'লোগো পরিবর্তন করুন' : 'লোগো আপলোড'}
              </span>
            </button>
            {spec.brandLogoDataUrl && (
              <button
                type="button"
                onClick={() => onUpdateProject({ brandLogoDataUrl: undefined })}
                title="Remove logo"
                className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900/50 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Slogans */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Primary Slogan</label>
          <input
            type="text"
            value={spec.sloganPrimary}
            onChange={(e) => onUpdateProject({ sloganPrimary: e.target.value })}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Secondary Tagline</label>
          <input
            type="text"
            value={spec.sloganSecondary}
            onChange={(e) => onUpdateProject({ sloganSecondary: e.target.value })}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
          />
        </div>
      </div>

      {/* Quick Theme Color Swatches */}
      <div>
        <span className="block text-[11px] text-slate-500 mb-1.5">
          কালার থিম প্রিসেট (Apply to All Scenes)
        </span>
        <div className="flex flex-wrap gap-1.5">
          {VIDEO_THEME_PALETTES.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onApplyPalette(p.accentHex, p.secondaryHex)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/70 hover:border-slate-400 transition-colors"
            >
              <span
                className="w-3 h-3 rounded-full shrink-0"
                style={{
                  background: `linear-gradient(135deg, ${p.accentHex}, ${p.secondaryHex})`,
                }}
              />
              <span>{p.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Voice & Subtitle Selection */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1 flex items-center gap-1">
            <Volume2 className="w-3 h-3 text-sky-500" />
            <span>ভয়েস আর্টিস্ট (Neural Voice)</span>
          </label>
          <select
            aria-label="Voice Preset"
            value={activeVoice}
            onChange={(e) => onUpdateProject({ voicePreset: e.target.value as VideoVoicePreset })}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
          >
            {(Object.keys(VOICE_PRESET_CATALOG) as VideoVoicePreset[]).map((id) => (
              <option key={id} value={id}>
                {VOICE_PRESET_CATALOG[id].label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] text-slate-500 mb-1">
            সাবটাইটেল স্টাইল (Subtitles)
          </label>
          <select
            aria-label="Subtitle Style"
            value={activeSubtitle}
            onChange={(e) => onUpdateProject({ subtitleMode: e.target.value as VideoSubtitleMode })}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
          >
            {(Object.keys(SUBTITLE_MODE_LABELS) as VideoSubtitleMode[]).map((m) => (
              <option key={m} value={m}>
                {SUBTITLE_MODE_LABELS[m]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Background Music Mood & Custom Audio */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1 flex items-center gap-1">
            <Music className="w-3 h-3 text-indigo-500" />
            <span>ব্যাকগ্রাউন্ড মিউজিক মুড</span>
          </label>
          <select
            aria-label="Background Music Mood"
            value={activeMood}
            onChange={(e) => onUpdateProject({ musicMood: e.target.value as VideoMusicMood })}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
          >
            {(Object.keys(MUSIC_MOOD_LABELS) as VideoMusicMood[]).map((m) => (
              <option key={m} value={m}>
                {MUSIC_MOOD_LABELS[m]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] text-slate-500 mb-1">
            কাস্টম মিউজিক ফাইল (ঐচ্ছিক MP3/WAV)
          </label>
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*"
            onChange={handleCustomAudioUpload}
            className="hidden"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => audioInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:border-indigo-400 transition-colors"
            >
              <Upload className="w-3.5 h-3.5 text-indigo-500" />
              <span className="truncate">{spec.customAudioName || 'অডিও আপলোড করুন'}</span>
            </button>
            {spec.customAudioDataUrl && (
              <button
                type="button"
                onClick={() =>
                  onUpdateProject({ customAudioDataUrl: undefined, customAudioName: undefined })
                }
                title="Remove custom music"
                className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900/50 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
