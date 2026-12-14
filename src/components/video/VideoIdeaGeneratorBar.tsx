import React, { useState } from 'react';
import { Loader2, Sparkles, Wand2 } from 'lucide-react';

// বাংলা মন্তব্য: এক লাইনের বাংলা বা ইংরেজি আইডিয়া থেকে AI ভিডিও স্টোরিবোর্ড জেনারেটর বার + কুইক আইডিয়া চিপস।

export interface VideoIdeaGeneratorBarProps {
  isGenerating: boolean;
  onGenerate: (idea: string) => Promise<void> | void;
}

const QUICK_IDEA_PRESETS: Array<{ label: string; idea: string }> = [
  {
    label: '☕ ক্যাফে প্রমো',
    idea: 'আমাদের নতুন কফি শপ "Aroma Cafe"-র জন্য ২০ সেকেন্ডের রিলস বানাও, সাথে ২০% উদ্বোধনী ছাড়ের অফার।',
  },
  {
    label: '🛍️ ই-কমার্স ডিসকাউন্ট',
    idea: '"Style Mart" অনলাইন ফ্যাশন শপের নতুন কালেকশনের জন্য ৩০% ছাড় ও ক্যাশ অন ডেলিভারি সুবিধাসহ প্রমো ভিডিও।',
  },
  {
    label: '🎓 অনলাইন কোর্স',
    idea: '"Skill Academy"-র ওয়েব ডেভেলপমেন্ট ও AI ক্যারিয়ার কোর্সের জন্য আকর্ষণীয় বাংলা এক্সপ্লেইনার ভিডিও।',
  },
  {
    label: '🚀 AI / অ্যাপ লঞ্চ',
    idea: '"SupremeAI" পার্সোনাল ইন্টেলিজেন্ট ওয়ার্কস্পেসের ফিচার ও বাংলা ভয়েস সক্ষমতা নিয়ে প্রমোশনাল ভিডিও।',
  },
];

export const VideoIdeaGeneratorBar: React.FC<VideoIdeaGeneratorBarProps> = ({
  isGenerating,
  onGenerate,
}) => {
  const [ideaInput, setIdeaInput] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ideaInput.trim() || isGenerating) return;
    void onGenerate(ideaInput.trim());
  };

  return (
    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800/80 bg-gradient-to-r from-sky-500/[0.06] via-indigo-500/[0.05] to-violet-500/[0.06]">
      <form
        onSubmit={handleSubmit}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
      >
        <div className="relative flex-1">
          <Sparkles className="w-4 h-4 text-sky-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={ideaInput}
            onChange={(e) => setIdeaInput(e.target.value)}
            placeholder="যেকোনো আইডিয়া লিখুন — যেমন: নতুন কফি শপের ২০% ছাড়ের রিলস বা অনলাইন কোর্সের বিজ্ঞাপন..."
            aria-label="AI Video Idea Input"
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/90 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
          />
        </div>
        <button
          type="submit"
          disabled={isGenerating || !ideaInput.trim()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-sky-500 to-indigo-600 text-white shadow-sm hover:from-sky-400 hover:to-indigo-500 disabled:opacity-55 transition-all shrink-0"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>স্টোরিবোর্ড তৈরি হচ্ছে...</span>
            </>
          ) : (
            <>
              <Wand2 className="w-3.5 h-3.5" />
              <span>AI দিয়ে ভিডিও সাজান</span>
            </>
          )}
        </button>
      </form>

      <div className="flex items-center gap-1.5 mt-2 overflow-x-auto pb-0.5">
        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
          রেডি আইডিয়া:
        </span>
        {QUICK_IDEA_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            disabled={isGenerating}
            onClick={() => {
              setIdeaInput(preset.idea);
              void onGenerate(preset.idea);
            }}
            className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-white/80 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 text-slate-700 dark:text-slate-300 hover:border-sky-400 dark:hover:border-sky-500/60 transition-colors shrink-0"
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>
  );
};
