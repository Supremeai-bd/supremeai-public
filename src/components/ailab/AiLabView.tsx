import React, { useEffect, useState } from 'react';
import { Clapperboard, Code2, Globe, Network, Sparkles } from 'lucide-react';
import { DeepResearchPanel } from './DeepResearchPanel';
import { SmartSearchPanel } from './SmartSearchPanel';
import { AnimateImagePanel } from './AnimateImagePanel';
import { WebSearchPanel } from './WebSearchPanel';
import { CodeToImagePanel } from './CodeToImagePanel';
import { useAiLabSeedStore } from '../../stores/useAiLabSeedStore';

export type AiLabSectionId =
  'deep-research' | 'smart-search' | 'animate-image' | 'web-search' | 'code-to-image';

interface AiLabTabDef {
  id: AiLabSectionId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const LAB_TABS: readonly AiLabTabDef[] = [
  {
    id: 'deep-research',
    label: 'Deep Research',
    description: 'Multi-pass web investigation & cited reports',
    icon: Sparkles,
  },
  {
    id: 'smart-search',
    label: 'Smart Search & Match',
    description: 'Multimodal embedding similarity ranking',
    icon: Network,
  },
  {
    id: 'animate-image',
    label: 'Animate Image',
    description: '16:9 & 9:16 photo-to-video motion studio',
    icon: Clapperboard,
  },
  {
    id: 'web-search',
    label: 'Google Search',
    description: 'Real-time search grounding & citations',
    icon: Globe,
  },
  {
    id: 'code-to-image',
    label: 'Code-to-Image',
    description: 'SVG & Canvas vector-to-PNG studio',
    icon: Code2,
  },
];

export const AiLabView: React.FC = () => {
  const [activeSection, setActiveSection] = useState<AiLabSectionId>('deep-research');
  // বাংলা মন্তব্য: chat থেকে seed এলে (open_ai_lab) সেই section-এ auto-switch —
  // panel নিজে seed query নিয়ে auto-run করে। nonce পুরনো seed পুনরায় চালায় না।
  const labSeed = useAiLabSeedStore((state) => state.seed);
  useEffect(() => {
    if (labSeed) setActiveSection(labSeed.section);
  }, [labSeed]);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Studio Header */}
        <header className="space-y-4">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              AI Research & Media Lab
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              Deep web research, multimodal semantic matching, image-to-video animation, and live
              Google Search grounding in one workspace.
            </p>
          </div>

          {/* 5-Feature Tab Switcher */}
          <div
            role="tablist"
            aria-label="AI Lab capabilities"
            className="grid grid-cols-2 lg:grid-cols-5 gap-2.5"
          >
            {LAB_TABS.map((tab) => {
              const Icon = tab.icon;
              const isSelected = activeSection === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`ailab-tab-${tab.id}`}
                  onClick={() => setActiveSection(tab.id)}
                  className={`flex items-start gap-3 p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'border-cyan-500 bg-cyan-500/10 shadow-xs'
                      : 'border-slate-200/80 dark:border-slate-800 bg-white/75 dark:bg-slate-900/60 hover:border-cyan-500/40'
                  }`}
                >
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isSelected
                        ? 'bg-cyan-500 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-cyan-600 dark:text-cyan-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {tab.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                      {tab.description}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </header>

        {/* Active Panel */}
        <div role="tabpanel">
          {activeSection === 'deep-research' && (
            <DeepResearchPanel
              seedQuery={labSeed?.section === 'deep-research' ? labSeed.query : undefined}
              seedNonce={labSeed?.section === 'deep-research' ? labSeed.nonce : undefined}
            />
          )}
          {activeSection === 'smart-search' && (
            <SmartSearchPanel
              seedQuery={labSeed?.section === 'smart-search' ? labSeed.query : undefined}
              seedNonce={labSeed?.section === 'smart-search' ? labSeed.nonce : undefined}
            />
          )}
          {activeSection === 'animate-image' && (
            <AnimateImagePanel
              seedImage={labSeed?.section === 'animate-image' ? labSeed.image : undefined}
              seedPrompt={labSeed?.section === 'animate-image' ? labSeed.query : undefined}
              seedNonce={labSeed?.section === 'animate-image' ? labSeed.nonce : undefined}
            />
          )}
          {activeSection === 'web-search' && (
            <WebSearchPanel
              seedQuery={labSeed?.section === 'web-search' ? labSeed.query : undefined}
              seedNonce={labSeed?.section === 'web-search' ? labSeed.nonce : undefined}
            />
          )}
          {activeSection === 'code-to-image' && (
            <CodeToImagePanel
              seedPrompt={labSeed?.section === 'code-to-image' ? labSeed.query : undefined}
              seedNonce={labSeed?.section === 'code-to-image' ? labSeed.nonce : undefined}
            />
          )}
        </div>
      </div>
    </div>
  );
};
