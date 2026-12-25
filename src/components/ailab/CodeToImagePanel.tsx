import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Download, Image as ImageIcon, Sparkles } from 'lucide-react';
import {
  exportSvgToPngBlob,
  generateLocalPromptSvg,
  sanitizeSvgCode,
  SVG_STARTER_TEMPLATES,
} from '../../utils/codeToImageRenderer';

// বাংলা মন্তব্য: কোড (SVG) থেকে সরাসরি লাইভ প্রিভিউ ও হাই-রেজ PNG/SVG ডাউনলোড স্টুডিও।

export const CodeToImagePanel: React.FC<{
  seedPrompt?: string;
  seedNonce?: number;
}> = ({ seedPrompt, seedNonce }) => {
  const [svgCode, setSvgCode] = useState<string>(SVG_STARTER_TEMPLATES[0].code);
  const [prompt, setPrompt] = useState<string>('');
  const [exporting, setExporting] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const safePreviewSvg = useMemo(() => sanitizeSvgCode(svgCode), [svgCode]);
  const [previewUrl, setPreviewUrl] = useState<string>('');

  useEffect(() => {
    const blob = new Blob([safePreviewSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [safePreviewSvg]);

  const handleGenerateFromPrompt = (overridePrompt?: string) => {
    setError(null);
    const nextSvg = generateLocalPromptSvg(overridePrompt ?? prompt);
    setSvgCode(nextSvg);
    setStatusMsg('SVG vector generated locally — edit the code or export as PNG/SVG.');
  };

  // বাংলা মন্তব্য: chat থেকে seed এলে prompt বসে SVG নিজে থেকে তৈরি হয় (local, সস্তা)।
  const lastSeedNonceRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (seedNonce === undefined || lastSeedNonceRef.current === seedNonce) return;
    lastSeedNonceRef.current = seedNonce;
    if (seedPrompt) {
      setPrompt(seedPrompt);
      handleGenerateFromPrompt(seedPrompt);
    }
  }, [seedNonce]);

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadSvg = () => {
    const blob = new Blob([safePreviewSvg], { type: 'image/svg+xml;charset=utf-8' });
    triggerDownload(blob, `supremeai-vector-${Date.now()}.svg`);
    setStatusMsg('Downloaded clean .svg file.');
  };

  const handleDownloadPng = async () => {
    setExporting(true);
    setError(null);
    try {
      const pngBlob = await exportSvgToPngBlob(safePreviewSvg, 2);
      triggerDownload(pngBlob, `supremeai-image-${Date.now()}.png`);
      setStatusMsg('Exported 2x high-resolution .png via HTML5 Canvas.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export PNG.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Prompt + Templates Bar */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe a badge, diagram, or poster title..."
            className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
          />
          <button
            type="button"
            onClick={() => handleGenerateFromPrompt()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white px-4 py-2 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Generate SVG</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Templates:
          </span>
          {SVG_STARTER_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => {
                setSvgCode(tpl.code);
                setStatusMsg(`Loaded template: ${tpl.label}`);
                setError(null);
              }}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-cyan-500/60 transition-colors cursor-pointer"
            >
              {tpl.label}
            </button>
          ))}
        </div>
      </div>

      {/* Side-by-side Code Editor & Live Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-4 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Code2 className="w-4 h-4 text-cyan-500" />
              <span>SVG Code</span>
            </div>
            <span className="text-[11px] text-slate-400">Live sanitized</span>
          </div>
          <textarea
            value={svgCode}
            onChange={(e) => setSvgCode(e.target.value)}
            spellCheck={false}
            rows={15}
            aria-label="SVG source code"
            className="w-full flex-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-cyan-100 font-mono text-[11px] leading-relaxed p-3 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 resize-y"
          />
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <ImageIcon className="w-4 h-4 text-indigo-500" />
              <span>Live Preview</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadSvg}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/60 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.SVG</span>
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleDownloadPng()}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{exporting ? 'Exporting…' : 'Export 2x .PNG'}</span>
              </button>
            </div>
          </div>

          <div
            data-testid="code-to-image-preview"
            className="flex-1 min-h-[260px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-950/90 flex items-center justify-center p-3 overflow-hidden"
          >
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Live SVG preview"
                className="max-w-full max-h-[340px] object-contain"
              />
            ) : null}
          </div>

          {error && <p className="text-xs text-rose-500">{error}</p>}
          {statusMsg && !error && <p className="text-xs text-emerald-500">{statusMsg}</p>}
        </div>
      </div>
    </div>
  );
};
