import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Network,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  geminiStudioService,
  type SemanticSearchApiResponse,
} from '../../services/geminiStudioService';
import type { MatchTier, SemanticCorpusItem } from '../../shared/geminiStudioLogic';
import { useChatStore } from '../../stores/useChatStore';

const INITIAL_CORPUS: SemanticCorpusItem[] = [
  {
    id: 'sample-arch',
    title: 'Distributed Edge Caching Strategy',
    kind: 'text',
    tag: 'Architecture',
    text: 'Low-latency global edge caching using stale-while-revalidate headers, regional KV mirrors, and automatic failover routing across Cloudflare and Node gateways.',
  },
  {
    id: 'sample-design',
    title: 'Golden Hour Alpine Photography Guide',
    kind: 'text',
    tag: 'Creative',
    text: 'Capturing warm alpine light over mountain ridges with wide-angle lenses, slow shutter motion blur on clouds, and subtle lens flare control.',
  },
  {
    id: 'sample-audio',
    title: 'Voice Pipeline & Acoustic Noise Cancellation',
    kind: 'text',
    tag: 'Audio',
    text: 'Real-time speech transcription with dialect normalization, WebRTC echo cancellation, and low-jitter streaming audio buffers for Bengali and English.',
  },
  {
    id: 'sample-security',
    title: 'Zero-Trust Secret Vault & Rate Limiting',
    kind: 'text',
    tag: 'Security',
    text: 'Server-side secret isolation, sliding-window IP rate limiters, strict CORS origin allowlists, and cryptographic audit trails for API gateways.',
  },
  {
    id: 'sample-product',
    title: 'Q3 Growth & Onboarding Experiment Notes',
    kind: 'text',
    tag: 'Product',
    text: 'Reducing first-session time-to-value by surfacing interactive quick starters, semantic workspace search, and frictionless guest trial sandboxes.',
  },
];

function readFileAsDataUrl(
  file: File
): Promise<{ dataUrl: string; base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      resolve({ dataUrl, base64, mimeType: file.type || 'application/octet-stream' });
    };
    reader.onerror = () => reject(new Error(`Failed to read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function tierBadgeStyle(tier: MatchTier): { label: string; className: string } {
  switch (tier) {
    case 'exact':
      return {
        label: 'Exact Match',
        className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      };
    case 'strong':
      return {
        label: 'Strong Match',
        className: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
      };
    case 'related':
      return {
        label: 'Related',
        className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    default:
      return {
        label: 'Low Similarity',
        className: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20',
      };
  }
}

export const SmartSearchPanel: React.FC<{
  seedQuery?: string;
  seedNonce?: number;
}> = ({ seedQuery, seedNonce }) => {
  const sessions = useChatStore((s) => s.sessions);
  const [corpus, setCorpus] = useState<SemanticCorpusItem[]>(INITIAL_CORPUS);
  const [includeChats, setIncludeChats] = useState(true);
  const [queryText, setQueryText] = useState('');
  const [queryMedia, setQueryMedia] = useState<{
    name: string;
    mimeType: string;
    dataBase64: string;
    previewUrl?: string;
    kind: 'image' | 'audio';
  } | null>(null);

  const [newTitle, setNewTitle] = useState('');
  const [newText, setNewText] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);

  const [result, setResult] = useState<SemanticSearchApiResponse | null>(null);
  const [isMatching, setIsMatching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const queryFileInputRef = useRef<HTMLInputElement | null>(null);
  const corpusFileInputRef = useRef<HTMLInputElement | null>(null);

  const chatCorpusItems = useMemo<SemanticCorpusItem[]>(() => {
    if (!includeChats) return [];
    return sessions
      .filter((s) => (s.messages?.length ?? 0) > 0)
      .slice(0, 6)
      .map((s) => ({
        id: `chat-${s.id}`,
        title: s.title || 'Chat Session',
        kind: 'chat' as const,
        tag: 'Chat History',
        text: s.messages
          .slice(0, 4)
          .map((m) => m.content)
          .join(' ')
          .slice(0, 500),
      }));
  }, [sessions, includeChats]);

  const effectiveCorpus = useMemo(() => [...corpus, ...chatCorpusItems], [corpus, chatCorpusItems]);

  const pickMediaFile = (e: React.ChangeEvent<HTMLInputElement>, invalidMsg: string) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return null;
    const isImg = file.type.startsWith('image/');
    const isAud = file.type.startsWith('audio/');
    if (!isImg && !isAud) {
      setError(invalidMsg);
      return null;
    }
    return { file, isImg };
  };

  const handleQueryFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = pickMediaFile(e, 'Attach a PNG/JPEG/WebP image or MP3/WAV/OGG/WebM audio file.');
    if (!picked) return;
    try {
      const read = await readFileAsDataUrl(picked.file);
      setQueryMedia({
        name: picked.file.name,
        mimeType: read.mimeType,
        dataBase64: read.base64,
        previewUrl: picked.isImg ? read.dataUrl : undefined,
        kind: picked.isImg ? 'image' : 'audio',
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load query attachment.');
    }
  };

  const handleCorpusMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = pickMediaFile(e, 'Corpus media must be an image or audio file.');
    if (!picked) return;
    const { file, isImg } = picked;
    try {
      const read = await readFileAsDataUrl(file);
      const item: SemanticCorpusItem = {
        id: `media-${Date.now()}`,
        title: file.name.replace(/\.[^.]+$/, ''),
        kind: isImg ? 'image' : 'audio',
        tag: isImg ? 'Image' : 'Audio',
        mimeType: read.mimeType,
        dataBase64: read.base64,
        previewUrl: isImg ? read.dataUrl : undefined,
      };
      setCorpus((prev) => [item, ...prev]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add media item.');
    }
  };

  const handleAddTextItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newText.trim()) {
      setError('Enter both a title and content for the new corpus item.');
      return;
    }
    setCorpus((prev) => [
      {
        id: `note-${Date.now()}`,
        title: newTitle.trim(),
        kind: 'text',
        tag: 'Note',
        text: newText.trim(),
      },
      ...prev,
    ]);
    setNewTitle('');
    setNewText('');
    setShowAddForm(false);
    setError(null);
  };

  const handleRunSearch = async (e?: React.FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    const cleanQuery = (overrideText ?? queryText).trim();
    if (!cleanQuery && !queryMedia) {
      setError('Enter a search phrase or attach an image/audio file to match.');
      return;
    }
    if (effectiveCorpus.length === 0) {
      setError('Add at least one item to your workspace corpus first.');
      return;
    }
    setError(null);
    setIsMatching(true);
    try {
      const response = await geminiStudioService.semanticSearch({
        queryText: cleanQuery || undefined,
        queryMedia: queryMedia
          ? { mimeType: queryMedia.mimeType, dataBase64: queryMedia.dataBase64 }
          : undefined,
        items: effectiveCorpus,
      });
      // Preserve local previewUrl for image matches
      const previewById = new Map(effectiveCorpus.map((c) => [c.id, c.previewUrl]));
      setResult({
        ...response,
        matches: response.matches.map((m) => ({
          ...m,
          ...(previewById.get(m.id) ? { previewUrl: previewById.get(m.id) } : {}),
        })),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Semantic matching failed.');
    } finally {
      setIsMatching(false);
    }
  };

  // বাংলা মন্তব্য: chat থেকে seed এলে query বসে matching নিজে থেকে চলে।
  const lastSeedNonceRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (seedNonce === undefined || lastSeedNonceRef.current === seedNonce) return;
    lastSeedNonceRef.current = seedNonce;
    if (seedQuery) {
      setQueryText(seedQuery);
      void handleRunSearch(undefined, seedQuery);
    }
  }, [seedNonce]);

  return (
    <div className="space-y-6">
      {/* Query Panel */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 backdrop-blur-md p-5 sm:p-6 shadow-xs space-y-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Network className="w-5 h-5 text-cyan-500" />
            <span>Smart Search & Match</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Rank notes, chat history, images, and audio clips by semantic meaning using{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">
              gemini-embedding-2
            </span>{' '}
            multimodal vectors and cosine similarity.
          </p>
        </div>

        <form onSubmit={(e) => void handleRunSearch(e)} className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="semantic-query-input" className="sr-only">
                Semantic search query
              </label>
              <input
                id="semantic-query-input"
                type="text"
                value={queryText}
                onChange={(e) => {
                  setQueryText(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Describe a concept, mood, or technical problem (e.g. 'protecting API keys and throttling traffic')..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <input
              ref={queryFileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,audio/mpeg,audio/wav,audio/ogg,audio/webm"
              className="hidden"
              onChange={(e) => void handleQueryFileChange(e)}
            />
            <button
              type="button"
              onClick={() => queryFileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer shrink-0"
            >
              <Upload className="w-4 h-4 text-cyan-500" />
              <span>Attach Image / Audio</span>
            </button>

            <button
              type="submit"
              disabled={isMatching}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl theme-btn-primary text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50 shrink-0"
            >
              {isMatching ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Network className="w-4 h-4" />
              )}
              <span>{isMatching ? 'Matching...' : 'Run Semantic Match'}</span>
            </button>
          </div>

          {queryMedia && (
            <div className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl border border-cyan-500/30 bg-cyan-500/5 text-xs">
              {queryMedia.previewUrl ? (
                <img
                  src={queryMedia.previewUrl}
                  alt={queryMedia.name}
                  className="w-8 h-8 rounded-lg object-cover"
                />
              ) : (
                <AudioLines className="w-4 h-4 text-cyan-500" />
              )}
              <span className="font-medium text-slate-800 dark:text-slate-200">
                Query {queryMedia.kind}: {queryMedia.name}
              </span>
              <button
                type="button"
                aria-label="Remove query media"
                onClick={() => setQueryMedia(null)}
                className="p-0.5 text-slate-400 hover:text-rose-500 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {[
              'keeping backend secrets safe from abuse',
              'mountain photography at sunset',
              'low latency voice transcription in Bengali',
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  setQueryText(sample);
                  setError(null);
                }}
                className="px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] text-slate-600 dark:text-slate-300 hover:border-cyan-500/50 cursor-pointer"
              >
                {sample}
              </button>
            ))}
          </div>
        </form>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Ranked Results */}
        <section className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/85 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Ranked Similarity Matches
            </h3>
            {result && (
              <span className="text-[11px] font-mono text-slate-400">
                {result.embeddingDimension}d vectors · {result.matches.length} items
              </span>
            )}
          </div>

          {!result && !isMatching && (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
              <Network className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Ready to rank {effectiveCorpus.length} workspace items
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Enter any concept or upload a photo/audio clip above to match by meaning—even when
                exact keywords do not overlap.
              </p>
            </div>
          )}

          {isMatching && (
            <div className="p-8 flex items-center justify-center gap-3 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 text-cyan-500 animate-spin" />
              <span>Computing multimodal embeddings & cosine similarity...</span>
            </div>
          )}

          {result && !isMatching && (
            <div className="space-y-3">
              {result.matches.map((match, idx) => {
                const badge = tierBadgeStyle(match.tier);
                return (
                  <div
                    key={match.id}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 bg-slate-50/40 dark:bg-slate-950/40 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        {match.previewUrl ? (
                          <img
                            src={match.previewUrl}
                            alt={match.title}
                            className="w-12 h-12 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-slate-200/70 dark:bg-slate-800 flex items-center justify-center shrink-0 text-slate-500 dark:text-slate-300">
                            {match.kind === 'audio' ? (
                              <AudioLines className="w-4 h-4 text-cyan-500" />
                            ) : match.kind === 'chat' ? (
                              <MessageSquare className="w-4 h-4 text-blue-500" />
                            ) : (
                              <FileText className="w-4 h-4 text-cyan-500" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-mono text-slate-400">#{idx + 1}</span>
                            <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {match.title}
                            </h4>
                            {match.tag && (
                              <span className="text-[10px] px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                {match.tag}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                            {match.snippet}
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                          {match.scorePercent}%
                        </div>
                        <span
                          className={`inline-block text-[10px] font-medium px-2 py-0.5 rounded-md border ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-blue-500 transition-all duration-300"
                        style={{ width: `${Math.max(4, match.scorePercent)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Corpus Manager */}
        <aside className="lg:col-span-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Search Corpus ({effectiveCorpus.length})
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Add text notes, images, or audio clips to match against.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Note</span>
              </button>
              <input
                ref={corpusFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,audio/mpeg,audio/wav,audio/ogg,audio/webm"
                className="hidden"
                onChange={(e) => void handleCorpusMediaUpload(e)}
              />
              <button
                type="button"
                onClick={() => corpusFileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-cyan-500" />
                <span>Add Media</span>
              </button>
            </div>
          </div>

          {showAddForm && (
            <form
              onSubmit={handleAddTextItem}
              className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3 space-y-2"
            >
              <input
                type="text"
                aria-label="New note title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Item title"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
              <textarea
                rows={2}
                aria-label="New note content"
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
                placeholder="Paste text, summary, or description..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none resize-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-2.5 py-1 rounded-lg text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3 py-1 rounded-lg theme-btn-primary text-xs font-semibold cursor-pointer"
                >
                  Save to Corpus
                </button>
              </div>
            </form>
          )}

          {sessions.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeChats}
                onChange={(e) => setIncludeChats(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 accent-cyan-500"
              />
              <span>Include recent chat sessions ({chatCorpusItems.length})</span>
            </label>
          )}

          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {corpus.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800 p-3 bg-slate-50/50 dark:bg-slate-950/40"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {item.previewUrl ? (
                    <img
                      src={item.previewUrl}
                      alt={item.title}
                      className="w-9 h-9 rounded-lg object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-7 h-7 rounded-lg bg-slate-200/70 dark:bg-slate-800 flex items-center justify-center shrink-0">
                      {item.kind === 'audio' ? (
                        <AudioLines className="w-3.5 h-3.5 text-cyan-500" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 text-slate-500" />
                      )}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">
                      {item.text || `${item.kind.toUpperCase()} attachment`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  aria-label={`Remove ${item.title}`}
                  onClick={() => setCorpus((prev) => prev.filter((c) => c.id !== item.id))}
                  className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
};
