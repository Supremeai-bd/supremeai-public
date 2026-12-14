import React, { useEffect, useRef, useState } from 'react';
import { Check, FolderGit2, Loader2, Plus, RefreshCw, Search, X } from 'lucide-react';
import { UserProject } from '../../types';
import { useI18n } from '../../utils/i18n';
import { projectService } from '../../services/projectService';
import { loadGitTokens } from '../../services/gitExportService';
import { parseGitHubRepoSlug } from '../../utils/projectRepoUtils';
import { looksLikeGitHubRepoUrl } from '../../shared/githubRepoMetadata';
import { ProjectCard } from './ProjectCard';

/** বাংলা মন্তব্য: URL থেকে শুধু repo নাম — ফর্মে নাম লেখার দরকার ছাড়াই। */
function parseRepoSlugFromUrl(url: string): string {
  return parseGitHubRepoSlug(url)?.repo || '';
}

interface UserProjectsViewProps {
  projects: UserProject[];
  onAddProject: (
    project: Omit<UserProject, 'id' | 'lastSynced' | 'stars' | 'aiReviewStatus'>
  ) => void;
  onDeleteProject: (id: string) => void;
  onChatWithProject: (project: UserProject) => void;
  onTriggerCodeReview: (project: UserProject) => void;
  onForkProject: (project: UserProject) => Promise<void> | void;
  onRefreshBuildStatus: (id: string) => Promise<void> | void;
}

export const UserProjectsView: React.FC<UserProjectsViewProps> = ({
  projects,
  onAddProject,
  onDeleteProject,
  onChatWithProject,
  onTriggerCodeReview,
  onForkProject,
  onRefreshBuildStatus,
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [forkingId, setForkingId] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const { t } = useI18n();

  /**
   * বাংলা মন্তব্য (root-fix): আগে ৫টি ঘর হাতে ভরতে হতো — নাম, repo URL, branch, **primary
   * language**, description। `language` ডিফল্ট ছিল "TypeScript", তাই Python/Rust রিপোতেও
   * ভুল দেখাত; ব্যবহারকারী বিভ্রান্ত হতো (user-reported)। এখন **শুধু repo URL** দিলেই
   * GitHub থেকে নাম/শাখা/ভাষা/বর্ণনা/স্টার আসে — বাকি সব স্বয়ংক্রিয় ও সম্পাদনাযোগ্য
   * (collapsed details), আর "language" আর হাতে লেখার জিনিস নয়।
   */
  const [repoUrl, setRepoUrl] = useState('');
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaNotice, setMetaNotice] = useState<string | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [detectedLanguage, setDetectedLanguage] = useState('');
  const [detectedBranch, setDetectedBranch] = useState('main');
  const [detectedName, setDetectedName] = useState('');
  const [detectedDescription, setDetectedDescription] = useState('');
  const [languageShares, setLanguageShares] = useState<
    Array<{ language: string; percent: number }>
  >([]);
  // বাংলা মন্তব্য: প্রগতিশীল disclosure — স্বয়ংক্রিয় তথ্য থাকলে অ্যাডভান্সড ঘর লুকানো থাকে।
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [branchOverride, setBranchOverride] = useState('');
  const [nameOverride, setNameOverride] = useState('');
  const [descriptionOverride, setDescriptionOverride] = useState('');
  // বাংলা মন্তব্য: debounce timer — unmount হলে clear, নইলে async metadata কল ঠিকানা ছাড়া চলত।
  const metaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // বাংলা মন্তব্য: কোন URL-এর জন্য metadata এসেছে — ভুল রিপোর ভাষা যেন না লাগে
  const lastMetaUrlRef = useRef<string>('');
  const autoBackfilledIdsRef = useRef<Set<string>>(new Set());
  useEffect(
    () => () => {
      if (metaTimerRef.current) clearTimeout(metaTimerRef.current);
    },
    []
  );

  // বাংলা মন্তব্য: আগে থেকে সেভ করা প্রজেক্টে যদি ভাষা খালি (`—`) বা `buildStatus === 'unknown'` থাকে,
  // ভিউ ওপেন হওয়া মাত্রই একবার স্বয়ংক্রিয়ভাবে মেটাডেটা ও CI বিল্ড স্ট্যাটাস সতেজ করা হয়।
  useEffect(() => {
    for (const proj of projects) {
      const needsRefresh =
        !proj.language?.trim() || !proj.buildStatus || proj.buildStatus === 'unknown';
      if (needsRefresh && !autoBackfilledIdsRef.current.has(proj.id)) {
        autoBackfilledIdsRef.current.add(proj.id);
        void onRefreshBuildStatus(proj.id);
      }
    }
  }, [projects, onRefreshBuildStatus]);

  const resetForm = () => {
    setRepoUrl('');
    setDetectedName('');
    setDetectedBranch('main');
    setDetectedDescription('');
    setDetectedLanguage('');
    setLanguageShares([]);
    setMetaNotice(null);
    setMetaError(null);
    setBranchOverride('');
    setNameOverride('');
    setDescriptionOverride('');
    setShowAdvanced(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = repoUrl.trim();
    if (!trimmedUrl) return;
    // বাংলা মন্তব্য: URL থেকেই সব — ব্যবহারকারীকে আগে নাম লিখতে বাধ্য করা হয় না।
    const slugName = parseRepoSlugFromUrl(trimmedUrl);
    // metadata কল এখনো ফেরেনি? URL থেকে সম্ভাব্য নাম/শাখা (async loading-এ ব্লক করি না)
    const urlKey = trimmedUrl.toLowerCase();
    const metaReady = Boolean(detectedName) && lastMetaUrlRef.current === urlKey;
    onAddProject({
      name: (
        nameOverride.trim() ||
        (metaReady ? detectedName : '') ||
        slugName ||
        'repository'
      ).trim(),
      repoUrl: trimmedUrl,
      branch: (branchOverride.trim() || (metaReady ? detectedBranch : '') || 'main').trim(),
      description: (descriptionOverride.trim() || (metaReady ? detectedDescription : '')).trim(),
      // বাংলা মন্তব্য: শুধু সত্যিই শনাক্ত হলে ভাষা পাঠানো হয় — বানানো ডিফল্ট নয়।
      language: metaReady ? detectedLanguage.trim() : '',
      ...(metaReady && languageShares.length > 0 ? { languageShares } : {}),
    });
    resetForm();
    setIsModalOpen(false);
  };

  /**
   * বাংলা মন্তব্য: URL পেস্ট/টাইপ হলে debounce করে metadata আনে। ভুল/অসম্পূর্ণ URL-এ কিছু
   * করার দরকার নেই; নেটওয়ার্ক ব্যর্থ হলে URL-ভিত্তিক অনুমান দেখানো হয় (কখনো ব্লক নয়)।
   */
  const handleRepoUrlChange = (value: string) => {
    setRepoUrl(value);
    setMetaError(null);
    const trimmed = value.trim();
    // বাংলা মন্তব্য: https/ssh/`.git`/bare — যেকোনো GitHub রিমোট ফর্ম গ্রহণ করি
    if (!looksLikeGitHubRepoUrl(trimmed)) {
      setMetaNotice(null);
      return;
    }
    if (metaTimerRef.current) clearTimeout(metaTimerRef.current);
    metaTimerRef.current = setTimeout(async () => {
      setMetaLoading(true);
      try {
        const {
          metadata,
          languageShares: shares,
          notice,
        } = await projectService.fetchRepoMetadata(trimmed, loadGitTokens().githubToken);
        setDetectedName(metadata.name);
        setDetectedBranch(metadata.defaultBranch || 'main');
        setDetectedDescription(metadata.description);
        setDetectedLanguage(metadata.language);
        setLanguageShares(shares);
        setMetaNotice(notice);
        lastMetaUrlRef.current = trimmed.toLowerCase();
      } catch (err: unknown) {
        setMetaError(err instanceof Error ? err.message : 'Repository lookup failed.');
      } finally {
        setMetaLoading(false);
      }
    }, 450);
  };

  const copyCloneCmd = (url: string, id: string) => {
    const clean = url.replace(/\.git$/i, '');
    void navigator.clipboard.writeText(`git clone ${clean}.git`).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleFork = async (project: UserProject) => {
    setForkingId(project.id);
    try {
      await onForkProject(project);
    } finally {
      setForkingId((curr) => (curr === project.id ? null : curr));
    }
  };

  const handleRefreshStatus = async (id: string) => {
    setRefreshingId(id);
    try {
      await onRefreshBuildStatus(id);
    } finally {
      setRefreshingId((curr) => (curr === id ? null : curr));
    }
  };

  const filteredProjects = projects.filter(
    (p) =>
      p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.repoUrl.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.branch.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 workspace-container space-y-6 text-slate-800 dark:text-slate-200">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t.projectsTitle}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{t.projectsSubtitle}</p>
        </div>

        <button
          type="button"
          onClick={() => setIsModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors cursor-pointer shadow-xs shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{t.addGithubProjectBtn}</span>
        </button>
      </div>

      {/* Search Bar */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder={t.filterProjectsPlaceholder}
          className="w-full pl-9 pr-3 py-1.5 text-xs bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-400 transition-all"
        />
      </div>

      {/* Projects Grid or Empty State */}
      {filteredProjects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 p-10 text-center space-y-3">
          <div className="mx-auto w-10 h-10 rounded-xl bg-blue-50 dark:bg-slate-800 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <FolderGit2 className="w-5 h-5" />
          </div>
          {projects.length === 0 ? (
            <>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t.noProjectsTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                {t.noProjectsDesc}
              </p>
              <button
                type="button"
                onClick={() => setIsModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors cursor-pointer shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t.addGithubProjectBtn}</span>
              </button>
            </>
          ) : (
            <>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.noMatchingProjectsDesc}
              </p>
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                {t.clearFilterBtn}
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredProjects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              isCopied={copiedId === project.id}
              isForking={forkingId === project.id}
              isRefreshingStatus={refreshingId === project.id}
              onCopyClone={copyCloneCmd}
              onDelete={onDeleteProject}
              onChatWithProject={onChatWithProject}
              onTriggerCodeReview={onTriggerCodeReview}
              onForkProject={handleFork}
              onRefreshBuildStatus={handleRefreshStatus}
            />
          ))}
        </div>
      )}

      {/* Add Project Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl max-w-md w-full p-6 text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-bold">{t.modalAddProjectTitle}</h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label={t.cancelBtn}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 pt-4">
              {/* বাংলা মন্তব্য: একমাত্র বাধ্যতামূলক ঘর — repo URL। পেস্ট করলেই বাকি সব
                  GitHub থেকে চলে আসে; ব্যবহারকারী আর কিছু হাতে লেখে না। */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t.repoUrlLabel}
                </label>
                <div className="relative">
                  <input
                    type="url"
                    required
                    autoFocus
                    value={repoUrl}
                    onChange={(e) => handleRepoUrlChange(e.target.value)}
                    placeholder="https://github.com/username/repo"
                    className="w-full px-3 py-2 pr-9 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400 font-mono"
                  />
                  <span className="absolute right-2.5 top-2 text-slate-400">
                    {metaLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : detectedName ? (
                      <Check className="w-4 h-4 text-emerald-500" />
                    ) : null}
                  </span>
                </div>
                <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                  {t.repoUrlHint}
                </p>
              </div>

              {metaError && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">{metaError}</p>
              )}

              {/* স্বয়ংক্রিয়ভাবে পাওয়া তথ্য — সত্য ও সম্পাদনাযোগ্য */}
              {detectedName && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {nameOverride || detectedName}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void handleRepoUrlChange(repoUrl);
                      }}
                      aria-label={t.repoMetadataRefresh}
                      title={t.repoMetadataRefresh}
                      className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                    {detectedLanguage && (
                      <span className="inline-flex items-center gap-1">
                        <span className="font-medium">{detectedLanguage}</span>
                        {languageShares.length > 1 && (
                          <span className="text-slate-400">
                            (
                            {languageShares
                              .slice(1, 3)
                              .map((l) => `${l.language} ${l.percent}%`)
                              .join(', ')}
                            )
                          </span>
                        )}
                      </span>
                    )}
                    <span className="font-mono">{branchOverride || detectedBranch}</span>
                  </div>
                  {detectedDescription && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      {descriptionOverride || detectedDescription}
                    </p>
                  )}
                  {metaNotice && (
                    <p className="text-[10px] text-slate-400 dark:text-slate-500">{metaNotice}</p>
                  )}
                </div>
              )}

              {/* প্রগতিশীল disclosure: সাধারণ ব্যবহারকারীকে বিভ্রান্ত না করে, দরকার হলে এডিট */}
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                {showAdvanced ? '− ' : '+ '}
                {t.repoAdvancedOptions}
              </button>

              {showAdvanced && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t.projectNameLabel}
                    </label>
                    <input
                      type="text"
                      value={nameOverride}
                      onChange={(e) => setNameOverride(e.target.value)}
                      placeholder={detectedName || 'my-awesome-app'}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400"
                    />
                  </div>
                  <div>
                    {/* ux-audit: auto-filled — detectedBranch/placeholder থেকে আসে, শুধু override */}
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t.defaultBranchLabel}
                    </label>
                    <input
                      type="text"
                      value={branchOverride}
                      onChange={(e) => setBranchOverride(e.target.value)}
                      placeholder={detectedBranch || 'main'}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400 font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t.descriptionLabel}
                    </label>
                    <textarea
                      rows={2}
                      value={descriptionOverride}
                      onChange={(e) => setDescriptionOverride(e.target.value)}
                      placeholder={detectedDescription || '...'}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400 leading-relaxed"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2">
                <span className="text-[10px] text-slate-400 dark:text-slate-500">
                  {t.repoAddOneFieldHint}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-3.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 cursor-pointer"
                  >
                    {t.cancelBtn}
                  </button>
                  <button
                    type="submit"
                    disabled={!repoUrl.trim()}
                    className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-white dark:text-slate-900 rounded-full transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    {t.saveProjectBtn}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
