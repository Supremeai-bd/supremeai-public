import React, { useEffect, useRef, useState } from 'react';
import {
  Clapperboard,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  RectangleHorizontal,
  RectangleVertical,
  Sparkles,
  Upload,
} from 'lucide-react';
import alpinePhoto from '../../assets/images/bg_alpine_dunes_clean_1794595839927.jpg';
import celestialLakePhoto from '../../assets/images/bg_celestial_lake.jpg';
import { geminiStudioService } from '../../services/geminiStudioService';
import {
  ANIMATE_ASPECT_DIMENSIONS,
  type AnimateAspectRatio,
  type MotionChoreographyPlan,
} from '../../shared/geminiStudioLogic';
import { renderAnimatedPhotoVideo, type RenderedPhotoVideo } from '../../utils/imageVideoAnimator';

const MOTION_PRESETS = [
  'Slow cinematic push-in toward the focal subject with warm golden-hour lighting sweep',
  'Gentle horizontal tracking pan across the horizon with subtle floating light particles',
  'Dramatic vertical reveal tilting smoothly upward with deep cinema vignette',
  'Calm atmospheric drift with cool mist glow and dreamy parallax zoom',
];

const SAMPLE_PHOTOS = [
  { id: 'alpine', label: 'Alpine Dunes', src: alpinePhoto, mimeType: 'image/jpeg' },
  { id: 'lake', label: 'Celestial Lake', src: celestialLakePhoto, mimeType: 'image/jpeg' },
];

async function urlToBase64(
  url: string
): Promise<{ base64: string; mimeType: string; dataUrl: string }> {
  const res = await fetch(url);
  const blob = await res.blob();
  const mimeType = blob.type || 'image/jpeg';
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const idx = dataUrl.indexOf(',');
      resolve({
        base64: idx !== -1 ? dataUrl.slice(idx + 1) : dataUrl,
        mimeType,
        dataUrl,
      });
    };
    reader.onerror = () => reject(new Error('Could not read sample photo.'));
    reader.readAsDataURL(blob);
  });
}

type AnimatePhoto = {
  name: string;
  dataUrl: string;
  base64: string;
  mimeType: string;
};

// বাংলা মন্তব্য: chat attachment seed — data URL / raw base64 / http URL তিনটাই নেয়।
async function resolveSeedPhoto(image: {
  name: string;
  mimeType: string;
  data: string;
}): Promise<AnimatePhoto> {
  if (image.data.startsWith('data:')) {
    const idx = image.data.indexOf(',');
    return {
      name: image.name,
      dataUrl: image.data,
      base64: idx !== -1 ? image.data.slice(idx + 1) : image.data,
      mimeType: image.mimeType,
    };
  }
  if (/^https?:\/\//i.test(image.data)) {
    const loaded = await urlToBase64(image.data);
    return {
      name: image.name,
      dataUrl: loaded.dataUrl,
      base64: loaded.base64,
      mimeType: loaded.mimeType,
    };
  }
  return {
    name: image.name,
    dataUrl: `data:${image.mimeType};base64,${image.data}`,
    base64: image.data,
    mimeType: image.mimeType,
  };
}

export const AnimateImagePanel: React.FC<{
  seedImage?: { name: string; mimeType: string; data: string };
  seedPrompt?: string;
  seedNonce?: number;
}> = ({ seedImage, seedPrompt, seedNonce }) => {
  const [photo, setPhoto] = useState<{
    name: string;
    dataUrl: string;
    base64: string;
    mimeType: string;
  } | null>(null);
  const [aspectRatio, setAspectRatio] = useState<AnimateAspectRatio>('16:9');
  const [durationSec, setDurationSec] = useState<number>(5);
  const [prompt, setPrompt] = useState(MOTION_PRESETS[0]);
  const [plan, setPlan] = useState<MotionChoreographyPlan | null>(null);
  const [video, setVideo] = useState<RenderedPhotoVideo | null>(null);
  const [stage, setStage] = useState<'idle' | 'choreographing' | 'rendering'>('idle');
  const [renderPercent, setRenderPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (video?.url) URL.revokeObjectURL(video.url);
    };
  }, [video]);

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Upload a PNG, JPEG, or WebP photo.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const idx = dataUrl.indexOf(',');
      setPhoto({
        name: file.name,
        dataUrl,
        base64: idx !== -1 ? dataUrl.slice(idx + 1) : dataUrl,
        mimeType: file.type,
      });
      setError(null);
    };
    reader.onerror = () => setError('Failed to read the selected image.');
    reader.readAsDataURL(file);
  };

  const handleLoadSample = async (sample: (typeof SAMPLE_PHOTOS)[number]) => {
    setError(null);
    try {
      const loaded = await urlToBase64(sample.src);
      setPhoto({
        name: `${sample.label}.jpg`,
        dataUrl: loaded.dataUrl,
        base64: loaded.base64,
        mimeType: loaded.mimeType,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load sample photo.');
    }
  };

  const runAnimate = async (photoArg: AnimatePhoto | null, promptArg: string) => {
    if (!photoArg) {
      setError('Upload a photo or pick a sample photo first.');
      return;
    }
    if (!promptArg.trim()) {
      setError('Describe the camera motion or mood for your video.');
      return;
    }
    setError(null);
    setRenderPercent(0);
    setStage('choreographing');
    try {
      const choreography = await geminiStudioService.choreographImageMotion({
        imageBase64: photoArg.base64,
        mimeType: photoArg.mimeType,
        prompt: promptArg.trim(),
        aspectRatio,
      });
      setPlan(choreography.plan);
      setStage('rendering');

      if (video?.url) URL.revokeObjectURL(video.url);
      const rendered = await renderAnimatedPhotoVideo({
        imageUrl: photoArg.dataUrl,
        plan: choreography.plan,
        aspectRatio,
        durationSec,
        onProgress: setRenderPercent,
      });
      setVideo(rendered);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image animation failed.');
    } finally {
      setStage('idle');
    }
  };

  const handleAnimate = (e: React.FormEvent) => {
    e.preventDefault();
    void runAnimate(photo, prompt);
  };

  function seedOnceGuardHit(
    ref: React.MutableRefObject<number | undefined>,
    nonce: number | undefined
  ): boolean {
    if (nonce === undefined || ref.current === nonce) return true;
    ref.current = nonce;
    return false;
  }

  // বাংলা মন্তব্য: chat থেকে seed এলে ছবি ও prompt বসে animation নিজে থেকে চলে;
  // ছবি ছাড়া seed হলে শুধু prompt বসে — photo upload/sample ইউজারই দেবেন।
  const lastSeedNonceRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (seedOnceGuardHit(lastSeedNonceRef, seedNonce)) return;
    const finalPrompt = seedPrompt?.trim() ? seedPrompt : prompt;
    if (seedPrompt?.trim()) setPrompt(seedPrompt);
    if (!seedImage) return;
    let cancelled = false;
    void (async () => {
      try {
        const resolved = await resolveSeedPhoto(seedImage);
        if (cancelled) return;
        setPhoto(resolved);
        void runAnimate(resolved, finalPrompt);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load the chat image.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [seedNonce]);

  const handleDownload = () => {
    if (!video) return;
    const a = document.createElement('a');
    a.href = video.url;
    a.download = `supremeai-animated-${aspectRatio.replace(':', 'x')}.${video.extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const dims = ANIMATE_ASPECT_DIMENSIONS[aspectRatio];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Controls Column */}
      <form
        onSubmit={(e) => void handleAnimate(e)}
        className="lg:col-span-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 backdrop-blur-md p-5 space-y-5 shadow-xs"
      >
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Clapperboard className="w-5 h-5 text-cyan-500" />
            <span>Animate Image into Video</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Upload a photo, choose 16:9 landscape or 9:16 portrait, and let AI choreograph focal
            camera motion and lighting into a downloadable video clip.
          </p>
        </div>

        {/* Upload Zone */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
            1. Source Photo
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={handleUploadFile}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-cyan-500 p-4 flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer bg-slate-50/50 dark:bg-slate-950/40"
          >
            {photo ? (
              <div className="flex items-center gap-3 w-full text-left">
                <img
                  src={photo.dataUrl}
                  alt={photo.name}
                  className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {photo.name}
                  </p>
                  <p className="text-[11px] text-cyan-600 dark:text-cyan-400 mt-0.5">
                    Click to replace photo
                  </p>
                </div>
              </div>
            ) : (
              <>
                <Upload className="w-6 h-6 text-cyan-500" />
                <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Upload PNG, JPEG, or WebP photo
                </span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] text-slate-400">Or try a sample:</span>
            {SAMPLE_PHOTOS.map((sample) => (
              <button
                key={sample.id}
                type="button"
                onClick={() => void handleLoadSample(sample)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-cyan-500 cursor-pointer"
              >
                <ImageIcon className="w-3 h-3 text-cyan-500" />
                <span>{sample.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Aspect Ratio Selector */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
            2. Aspect Ratio
          </span>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Video aspect ratio">
            {(['16:9', '9:16'] as const).map((ratio) => {
              const selected = aspectRatio === ratio;
              const info = ANIMATE_ASPECT_DIMENSIONS[ratio];
              return (
                <button
                  key={ratio}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setAspectRatio(ratio)}
                  className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-cyan-500 bg-cyan-500/10 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  {ratio === '16:9' ? (
                    <RectangleHorizontal className="w-4 h-4 text-cyan-500 shrink-0" />
                  ) : (
                    <RectangleVertical className="w-4 h-4 text-cyan-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{info.label}</div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      {info.width}×{info.height}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Duration & Motion Prompt */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="animate-motion-prompt"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              3. Motion Direction
            </label>
            <select
              aria-label="Clip duration"
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-xs text-slate-700 dark:text-slate-200"
            >
              <option value={4}>4 seconds</option>
              <option value={5}>5 seconds</option>
              <option value={8}>8 seconds</option>
            </select>
          </div>
          <textarea
            id="animate-motion-prompt"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe camera movement, speed, and lighting atmosphere..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none resize-none"
          />
          <div className="flex flex-wrap gap-1.5">
            {MOTION_PRESETS.slice(0, 3).map((preset, i) => (
              <button
                key={preset}
                type="button"
                onClick={() => setPrompt(preset)}
                className="px-2 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 text-[10px] text-slate-500 dark:text-slate-400 hover:border-cyan-500/50 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                Preset {i + 1}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={stage !== 'idle'}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl theme-btn-primary text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50"
        >
          {stage !== 'idle' ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4" />
          )}
          <span>
            {stage === 'choreographing'
              ? 'Analyzing Photo & Planning Camera...'
              : stage === 'rendering'
                ? `Rendering ${aspectRatio} Video (${renderPercent}%)...`
                : `Animate Photo (${aspectRatio})`}
          </span>
        </button>
      </form>

      {/* Output Stage Column */}
      <section className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/85 p-5 flex flex-col justify-between gap-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Video Preview Stage
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {dims.label} · {dims.width}×{dims.height}
            </p>
          </div>
          {video && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Video</span>
            </button>
          )}
        </div>

        <div className="flex-1 min-h-[300px] rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center overflow-hidden p-3 relative">
          {video ? (
            <video
              key={video.url}
              src={video.url}
              controls
              autoPlay
              loop
              playsInline
              className={`max-h-[460px] rounded-lg shadow-2xl ${
                aspectRatio === '9:16' ? 'aspect-[9/16] h-[440px]' : 'aspect-video w-full'
              }`}
            />
          ) : photo ? (
            <div className="relative flex flex-col items-center justify-center gap-3 w-full h-full">
              <img
                src={photo.dataUrl}
                alt="Selected photo preview"
                className={`object-cover rounded-lg opacity-85 ${
                  aspectRatio === '9:16' ? 'w-56 aspect-[9/16]' : 'w-full max-w-lg aspect-video'
                }`}
              />
              {stage !== 'idle' && (
                <div className="absolute inset-0 bg-slate-950/65 backdrop-blur-xs flex flex-col items-center justify-center gap-3 p-4 text-white">
                  <Loader2 className="w-7 h-7 text-cyan-400 animate-spin" />
                  <p className="text-xs font-medium">
                    {stage === 'choreographing'
                      ? 'AI is detecting focal point & lighting mood...'
                      : `Encoding ${aspectRatio} video clip — ${renderPercent}%`}
                  </p>
                  {stage === 'rendering' && (
                    <div className="w-48 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-cyan-400 transition-all duration-150"
                        style={{ width: `${renderPercent}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="text-center space-y-2 p-6">
              <Film className="w-9 h-9 text-slate-700 mx-auto" />
              <p className="text-sm font-medium text-slate-300">No video rendered yet</p>
              <p className="text-xs text-slate-500 max-w-xs mx-auto">
                Upload a photo or select a sample on the left, pick 16:9 or 9:16, and click Animate
                Photo.
              </p>
            </div>
          )}
        </div>

        {plan && (
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                AI Direction: {plan.title}
              </span>
              <span className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400">
                {plan.effect} · zoom {plan.startScale.toFixed(2)}× → {plan.endScale.toFixed(2)}×
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">{plan.summary}</p>
          </div>
        )}
      </section>
    </div>
  );
};
