import React, { useMemo, useState } from 'react';

export interface ProviderKeyNode {
  name: string;
  status: 'healthy' | 'untested' | 'unhealthy';
  latencyMs?: number;
}

export interface LlmProviderGroup {
  id: string;
  label: string;
  color: string;
  keys: ProviderKeyNode[];
}

export const DEFAULT_INFISICAL_LLM_PROVIDERS: LlmProviderGroup[] = [
  {
    id: 'kilo',
    label: 'Kilo Gateway',
    color: '#38bdf8',
    keys: [
      { name: 'KILO_API_KEY', status: 'untested' },
      { name: 'KILO_API_KEY_2', status: 'untested' },
      { name: 'KILO_API_KEY_3', status: 'untested' },
      { name: 'KILO_API_KEY_4', status: 'untested' },
      { name: 'KILO_API_KEYS#1..#8', status: 'untested' },
    ],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    color: '#a78bfa',
    keys: [
      { name: 'OPENROUTER_API_KEY', status: 'healthy', latencyMs: 8 },
      { name: 'OPENROUTER_API_KEY_2', status: 'healthy', latencyMs: 8 },
      { name: 'OPENROUTER_API_KEY_3..10', status: 'untested' },
    ],
  },
  {
    id: 'groq',
    label: 'Groq',
    color: '#34d399',
    keys: [
      { name: 'GROQ_API_KEY', status: 'healthy', latencyMs: 256 },
      { name: 'GROQ_API_KEY_2..11', status: 'healthy', latencyMs: 247 },
      { name: 'GROQ_API_KEYS#1..#9', status: 'healthy', latencyMs: 263 },
    ],
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    color: '#60a5fa',
    keys: [
      { name: 'GEMINI_API_KEY', status: 'healthy', latencyMs: 255 },
      { name: 'GEMINI_API_KEY_2', status: 'healthy', latencyMs: 94 },
      { name: 'GEMINI_API_KEY_3..11', status: 'healthy', latencyMs: 167 },
    ],
  },
  {
    id: 'huggingface',
    label: 'Hugging Face',
    color: '#fbbf24',
    keys: [
      { name: 'HF_API_KEY', status: 'healthy', latencyMs: 255 },
      { name: 'HF_API_KEYS#1..#7', status: 'healthy', latencyMs: 232 },
    ],
  },
  {
    id: 'cohere',
    label: 'Cohere',
    color: '#f472b6',
    keys: [
      { name: 'COHERE_API_KEY_2', status: 'healthy', latencyMs: 247 },
      { name: 'COHERE_API_KEY_3', status: 'healthy', latencyMs: 344 },
    ],
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    color: '#2dd4bf',
    keys: [{ name: 'CEREBRAS_API_KEY', status: 'healthy', latencyMs: 247 }],
  },
];

const STATUS_DOT: Record<ProviderKeyNode['status'], string> = {
  healthy: 'bg-emerald-400',
  untested: 'bg-amber-400',
  unhealthy: 'bg-rose-500',
};

export const ProviderKeyPoolMiniMap: React.FC<{
  providers?: LlmProviderGroup[];
}> = ({ providers = DEFAULT_INFISICAL_LLM_PROVIDERS }) => {
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);

  const visibleKeys = useMemo(() => {
    const list = selectedProvider
      ? providers.filter((p) => p.id === selectedProvider)
      : providers;
    return list.flatMap((p) => p.keys.map((k) => ({ ...k, providerId: p.id, color: p.color })));
  }, [providers, selectedProvider]);

  return (
    <div className="relative rounded-2xl border border-slate-800 bg-[#070b14] p-4 text-slate-200 overflow-hidden">
      <div className="mb-3 flex items-center justify-between text-xs text-slate-400">
        <span className="font-semibold tracking-wider uppercase text-cyan-300">
          SupremeAI Key Pool Topology (3-Level)
        </span>
        {selectedProvider && (
          <button
            type="button"
            onClick={() => setSelectedProvider(null)}
            className="rounded border border-slate-700 px-2 py-0.5 text-[11px] hover:bg-slate-800"
          >
            Show All Providers
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
        {/* Level 1: SupremeAI API Key */}
        <div className="rounded-xl border border-cyan-500/30 bg-slate-900/80 p-3">
          <div className="text-[10px] uppercase tracking-wider text-cyan-400 mb-2">
            Level 1 · Gateway Entry
          </div>
          <div className="rounded-lg border border-cyan-400/40 bg-slate-950 p-3">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              <span className="text-xs font-bold text-white">SUPREMEAI_API_KEY</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              Infisical Vault · {providers.length} LLM Providers
            </div>
          </div>
        </div>

        {/* Level 2: Infisical LLM Providers */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-2">
          <div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-1">
            Level 2 · Infisical LLM Providers ({providers.length})
          </div>
          {providers.map((p) => {
            const active = selectedProvider === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedProvider(active ? null : p.id)}
                className={`w-full text-left rounded-lg border px-3 py-2 text-xs transition ${
                  active
                    ? 'border-cyan-400 bg-slate-800'
                    : 'border-slate-800 bg-slate-950/80 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">{p.label}</span>
                  <span className="text-[10px] text-slate-400">{p.keys.length} groups</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Level 3: Provider API Key Names */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-1.5 max-h-80 overflow-y-auto">
          <div className="text-[10px] uppercase tracking-wider text-amber-400 mb-1">
            Level 3 · API Key Names ({visibleKeys.length})
          </div>
          {visibleKeys.map((k) => (
            <div
              key={`${k.providerId}-${k.name}`}
              className="flex items-center justify-between rounded-md border border-slate-800/80 bg-slate-950 px-2.5 py-1.5 text-[11px]"
            >
              <div className="flex items-center gap-2 truncate">
                <span className={`h-2 w-2 rounded-full ${STATUS_DOT[k.status]}`} />
                <span className="font-mono text-slate-200 truncate">{k.name}</span>
              </div>
              <span className="text-[10px] text-slate-400">
                {k.latencyMs ? `${k.latencyMs}ms` : k.status}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom-Right Mini-Map */}
      <div className="mt-4 ml-auto w-44 rounded-lg border border-slate-700/80 bg-slate-950/90 p-2">
        <div className="text-[9px] uppercase tracking-wider text-slate-500 mb-1">Mini-Map</div>
        <div className="grid grid-cols-3 gap-1.5 items-center">
          <div className="h-2 rounded bg-emerald-400/80" />
          <div className="space-y-1">
            {providers.map((p) => (
              <div
                key={p.id}
                className={`h-1.5 rounded ${
                  !selectedProvider || selectedProvider === p.id ? 'bg-cyan-400/80' : 'bg-slate-700'
                }`}
              />
            ))}
          </div>
          <div className="space-y-0.5">
            {visibleKeys.slice(0, 8).map((k) => (
              <div key={k.name} className={`h-1 rounded ${STATUS_DOT[k.status]}`} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
