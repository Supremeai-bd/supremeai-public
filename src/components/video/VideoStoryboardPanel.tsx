import React, { useRef } from 'react';
import { ArrowDown, ArrowUp, CopyPlus, Image as ImageIcon, Plus, Trash2, X } from 'lucide-react';
import {
  VISUAL_MODE_LABELS,
  type KenBurnsDirection,
  type VideoProjectSpec,
  type VideoSceneSpec,
  type VideoSceneVisualMode,
} from './videoScriptSchema';

// বাংলা মন্তব্য: স্টোরিবোর্ড সিন লিস্ট (Add, Duplicate, Delete, Move Up/Down) এবং সিলেক্টেড সিনের ফুল এডিটর (কাস্টম ছবি আপলোড, Ken Burns, ব্যাজ, প্রাইস, CTA ও বাংলা ভয়েসওভার)।

export interface VideoStoryboardPanelProps {
  spec: VideoProjectSpec;
  selectedSceneId: string;
  activePlayingSceneId: string;
  onSelectScene: (scene: VideoSceneSpec) => void;
  onAddScene: (afterSceneId?: string) => void;
  onDuplicateScene: (sceneId: string) => void;
  onDeleteScene: (sceneId: string) => void;
  onMoveScene: (sceneId: string, dir: 'up' | 'down') => void;
  onUpdateScene: (sceneId: string, patch: Partial<VideoSceneSpec>) => void;
}

function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Image load failed'));
    reader.readAsDataURL(file);
  });
}

export const VideoStoryboardPanel: React.FC<VideoStoryboardPanelProps> = ({
  spec,
  selectedSceneId,
  activePlayingSceneId,
  onSelectScene,
  onAddScene,
  onDuplicateScene,
  onDeleteScene,
  onMoveScene,
  onUpdateScene,
}) => {
  const sceneImageInputRef = useRef<HTMLInputElement | null>(null);
  const selectedScene = spec.scenes.find((s) => s.id === selectedSceneId) || spec.scenes[0];

  const handleSceneImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedScene) return;
    const dataUrl = await readImageAsDataUrl(file);
    onUpdateScene(selectedScene.id, { mediaDataUrl: dataUrl });
  };

  return (
    <div className="space-y-4">
      {/* Scene List Header + Add Scene */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            দৃশ্য তালিকা · Scenes ({spec.scenes.length})
          </div>
          <button
            type="button"
            onClick={() => onAddScene(selectedScene?.id)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/25 hover:bg-sky-500/20 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>নতুন দৃশ্য যোগ করুন</span>
          </button>
        </div>

        <div className="space-y-1.5">
          {spec.scenes.map((scene, idx) => {
            const isSelected = scene.id === selectedScene?.id;
            const isLive = scene.id === activePlayingSceneId;
            return (
              <div
                key={scene.id}
                className={`rounded-xl border transition-all ${
                  isSelected
                    ? 'border-sky-500 bg-sky-500/[0.08] dark:bg-sky-500/[0.12]'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between px-3 py-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectScene(scene)}
                    className="flex-1 text-left min-w-0"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: scene.accentHex }}
                      />
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {scene.title}
                      </span>
                      {scene.mediaDataUrl && (
                        <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 shrink-0">
                          IMG
                        </span>
                      )}
                      {isLive && (
                        <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                          LIVE
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                      {scene.headline} — {scene.voiceoverBn}
                    </p>
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <span className="text-[10px] font-mono text-slate-400 mr-1">
                      {scene.startSec.toFixed(0)}s–{scene.endSec.toFixed(0)}s
                    </span>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => onMoveScene(scene.id, 'up')}
                      title="Move scene up"
                      aria-label={`Move ${scene.title} up`}
                      className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === spec.scenes.length - 1}
                      onClick={() => onMoveScene(scene.id, 'down')}
                      title="Move scene down"
                      aria-label={`Move ${scene.title} down`}
                      className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicateScene(scene.id)}
                      title="Duplicate scene"
                      aria-label={`Duplicate ${scene.title}`}
                      className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500"
                    >
                      <CopyPlus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={spec.scenes.length <= 1}
                      onClick={() => onDeleteScene(scene.id)}
                      title="Delete scene"
                      aria-label={`Delete ${scene.title}`}
                      className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-950/40 text-rose-500 disabled:opacity-30"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Scene Detailed Inspector */}
      {selectedScene && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <input
              type="text"
              value={selectedScene.title}
              aria-label="Scene Title"
              onChange={(e) => onUpdateScene(selectedScene.id, { title: e.target.value })}
              className="text-xs font-bold bg-transparent border-b border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-sky-500 focus:outline-none text-slate-800 dark:text-slate-100"
            />
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <span>দৈর্ঘ্য (Sec):</span>
              <input
                type="number"
                min={2}
                max={45}
                step={0.5}
                value={Number((selectedScene.endSec - selectedScene.startSec).toFixed(1))}
                onChange={(e) => {
                  const dur = Math.max(2, Math.min(45, Number(e.target.value) || 6));
                  onUpdateScene(selectedScene.id, {
                    endSec: selectedScene.startSec + dur,
                  });
                }}
                className="w-16 px-2 py-0.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-right"
              />
            </div>
          </div>

          {/* Visual Template Mode + Custom Colors */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-500 mb-1">
                ভিজ্যুয়াল স্টাইল / টেমপ্লেট (Visual Mode)
              </label>
              <select
                aria-label="Scene Visual Mode"
                value={selectedScene.visualMode}
                onChange={(e) =>
                  onUpdateScene(selectedScene.id, {
                    visualMode: e.target.value as VideoSceneVisualMode,
                  })
                }
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
              >
                {(Object.keys(VISUAL_MODE_LABELS) as VideoSceneVisualMode[]).map((mode) => (
                  <option key={mode} value={mode}>
                    {VISUAL_MODE_LABELS[mode]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Scene Colors</label>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  aria-label="Primary Accent Color"
                  value={selectedScene.accentHex}
                  onChange={(e) => onUpdateScene(selectedScene.id, { accentHex: e.target.value })}
                  className="h-7 w-full rounded cursor-pointer border border-slate-200 dark:border-slate-700 bg-transparent"
                />
                <input
                  type="color"
                  aria-label="Secondary Accent Color"
                  value={selectedScene.secondaryHex}
                  onChange={(e) =>
                    onUpdateScene(selectedScene.id, { secondaryHex: e.target.value })
                  }
                  className="h-7 w-full rounded cursor-pointer border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
            </div>
          </div>

          {/* Custom Scene Image / Product Photo Upload + Ken Burns */}
          <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700/80 p-2.5 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
            <input
              ref={sceneImageInputRef}
              type="file"
              accept="image/*"
              onChange={handleSceneImageChange}
              className="hidden"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => sceneImageInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-sky-400 transition-colors"
              >
                <ImageIcon className="w-3.5 h-3.5 text-sky-500" />
                <span>
                  {selectedScene.mediaDataUrl
                    ? 'দৃশ্যের ছবি পরিবর্তন করুন'
                    : 'প্রোডাক্ট বা দৃশ্যের ছবি যোগ করুন'}
                </span>
              </button>

              {selectedScene.mediaDataUrl && (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Ken Burns Motion"
                    value={selectedScene.kenBurns || 'zoom-in'}
                    onChange={(e) =>
                      onUpdateScene(selectedScene.id, {
                        kenBurns: e.target.value as KenBurnsDirection,
                      })
                    }
                    className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="zoom-in">Zoom In</option>
                    <option value="zoom-out">Zoom Out</option>
                    <option value="pan-left">Pan Left</option>
                    <option value="pan-right">Pan Right</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => onUpdateScene(selectedScene.id, { mediaDataUrl: undefined })}
                    title="Remove scene image"
                    className="p-1 rounded text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-950/40"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Headline & Sub-headline */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">মূল হেডলাইন (Headline)</label>
              <input
                type="text"
                value={selectedScene.headline}
                onChange={(e) => onUpdateScene(selectedScene.id, { headline: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white font-semibold"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                সাব-হেডলাইন (Sub-headline)
              </label>
              <input
                type="text"
                value={selectedScene.subHeadline || ''}
                placeholder="ঐচ্ছিক সাব-হেডলাইন"
                onChange={(e) =>
                  onUpdateScene(selectedScene.id, {
                    subHeadline: e.target.value || undefined,
                  })
                }
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Badge, Price/Offer & CTA */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">টপ ব্যাজ (Badge)</label>
              <input
                type="text"
                value={selectedScene.badgeText || ''}
                placeholder="NEW / LIMITED"
                onChange={(e) =>
                  onUpdateScene(selectedScene.id, {
                    badgeText: e.target.value || undefined,
                  })
                }
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                দাম / ছাড় (Price / Offer)
              </label>
              <input
                type="text"
                value={selectedScene.priceBadge || ''}
                placeholder="৳৯৯০ / ৩০% ছাড়"
                onChange={(e) =>
                  onUpdateScene(selectedScene.id, {
                    priceBadge: e.target.value || undefined,
                  })
                }
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">CTA বাটন টেক্সট</label>
              <input
                type="text"
                value={selectedScene.ctaPrimary || ''}
                placeholder="ORDER NOW"
                onChange={(e) =>
                  onUpdateScene(selectedScene.id, {
                    ctaPrimary: e.target.value || undefined,
                  })
                }
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Bullet Points / Keywords (available on ANY scene!) */}
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              বুলেট পয়েন্ট / ফিচার সমূহ (প্রতি লাইনে একটি — ঐচ্ছিক)
            </label>
            <textarea
              rows={3}
              value={(selectedScene.keywords || []).join('\n')}
              placeholder={'100% AUTHENTIC PRODUCT\nFAST HOME DELIVERY\nEASY RETURN'}
              onChange={(e) => {
                const list = e.target.value
                  .split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean);
                onUpdateScene(selectedScene.id, {
                  keywords: list.length > 0 ? list : undefined,
                });
              }}
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
            />
          </div>

          {/* Bengali Voiceover */}
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              বাংলা ভয়েসওভার ও সাবটাইটেল (Bengali Voiceover)
            </label>
            <textarea
              rows={3}
              value={selectedScene.voiceoverBn}
              onChange={(e) => onUpdateScene(selectedScene.id, { voiceoverBn: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs leading-relaxed rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white"
            />
          </div>
        </div>
      )}
    </div>
  );
};
