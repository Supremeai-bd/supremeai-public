import { useMemo, useState, useRef, useEffect } from 'react';
import { useWorkspaceStore } from '../../../stores/useWorkspaceStore';
import { useChatStore } from '../../../stores/useChatStore';
import { toast } from '../../../stores/useToastStore';
import { useI18n } from '../../../utils/i18n';
import { classifyCodeLanguage, isShellCommandLanguage } from '../../../utils/artifactStreamParser';
import { publishPreviewArtifact } from '../../../utils/previewShare';
import { resolveProjectRenderPlan } from '../../../utils/projectBundler';
import { buildSandboxSrcDoc } from './previewDocument';

export function usePreviewRenderer() {
  const {
    previewCode,
    previewLang,
    previewTitle,
    viewportDevice,
    mobileOrientation,
    previewDarkMode,
    previewRefreshKey,
    isArtifactStreaming,
    projectTitle,
    projectRuntime,
    projectEntryFile,
    projectFiles,
    projectServerRunResult,
    isRunningServerProject,
    setViewportDevice,
    toggleMobileOrientation,
    togglePreviewDarkMode,
    reloadPreview,
    clearPreviewCode,
    runCurrentServerProject,
    setActiveDockTab,
    setDockOpen,
  } = useWorkspaceStore();

  const isStreamingChat = useChatStore((s) => s.isStreaming);
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [isVerified, setIsVerified] = useState(false);
  const [inspectorActive, setInspectorActive] = useState(false);
  const [shareUrlBanner, setShareUrlBanner] = useState<string | null>(null);
  const [shareUrlCopied, setShareUrlCopied] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isGitModalOpen, setIsGitModalOpen] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isAutoHealing, setIsAutoHealing] = useState(false);
  const [autoHealExhausted, setAutoHealExhausted] = useState(false);
  const [phpRoute, setPhpRoute] = useState('/');
  const [phpMethod, setPhpMethod] = useState<'GET' | 'POST'>('GET');
  const [phpFormData, setPhpFormData] = useState<Record<string, string> | undefined>(undefined);
  const [phpRouteHistory, setPhpRouteHistory] = useState<string[]>(['/']);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const autoHealAttemptsRef = useRef<Record<string, number>>({});
  const autoHealPendingSigRef = useRef<string | null>(null);

  const hasProject = projectFiles.length > 0;
  const hasContent = hasProject || previewCode.trim().length > 0;
  const codeCategory = classifyCodeLanguage(previewLang);
  const isNonBrowserCode = !hasProject && codeCategory === 'non-browser';
  const isInteractiveProject =
    hasProject &&
    (projectRuntime === 'php' ||
      projectRuntime === 'web' ||
      projectRuntime === 'react' ||
      projectRuntime === 'python' ||
      projectRuntime === 'node');
  const showViewportControls = !isNonBrowserCode || isInteractiveProject;
  const isShellCode = isShellCommandLanguage(previewLang);
  const artifactSignature = hasProject
    ? `${projectRuntime}:${projectEntryFile}:${projectFiles.map((f) => `${f.path}:${f.content.length}`).join('|')}`
    : `${previewLang}:${previewCode.length}:${previewCode.slice(0, 80)}`;

  useEffect(() => {
    setPhpRoute('/');
    setPhpMethod('GET');
    setPhpFormData(undefined);
    setPhpRouteHistory(['/']);
  }, [projectEntryFile, projectRuntime]);

  useEffect(() => {
    setRuntimeError(null);
    setIsVerified(false);
    setAutoHealExhausted(false);
    autoHealPendingSigRef.current = null;
  }, [previewCode, previewLang, previewRefreshKey, previewDarkMode, projectFiles, phpRoute]);

  useEffect(() => {
    if (!isMoreOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(ev.target as Node)) {
        setIsMoreOpen(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setIsMoreOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isMoreOpen]);

  useEffect(() => {
    if (!hasContent) {
      setInspectorActive(false);
      setShareUrlBanner(null);
      setIsMoreOpen(false);
      setIsAutoHealing(false);
      setAutoHealExhausted(false);
    }
  }, [hasContent]);

  // Sync inspector toggle state cleanly into the sandboxed iframe
  useEffect(() => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { channel: 'supremeai-preview-host', type: 'set-inspector', enabled: inspectorActive },
        '*'
      );
    } catch {
      // Ignore cross-frame initialization race
    }
  }, [inspectorActive, previewRefreshKey]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      const payload = event.data as {
        channel?: string;
        type?: string;
        message?: string;
        tag?: string;
        id?: string;
        className?: string;
        text?: string;
        route?: string;
        method?: string;
        formData?: Record<string, string>;
      } | null;
      if (!payload || payload.channel !== 'supremeai-preview') return;

      if (payload.type === 'error') {
        setIsVerified(false);
        setRuntimeError(payload.message || 'Runtime execution error');
      } else if (payload.type === 'verified') {
        setRuntimeError(null);
        setIsVerified(true);
        setIsAutoHealing(false);
        setAutoHealExhausted(false);
        autoHealPendingSigRef.current = null;
      } else if (payload.type === 'php-navigate') {
        const nextRoute = payload.route || '/';
        setPhpRoute(nextRoute);
        setPhpMethod(payload.method === 'POST' ? 'POST' : 'GET');
        setPhpFormData(payload.formData);
        setPhpRouteHistory((prev) =>
          prev[prev.length - 1] === nextRoute ? prev : [...prev.slice(-14), nextRoute]
        );
      } else if (payload.type === 'element-selected') {
        setInspectorActive(false);
        const selector = `<${payload.tag || 'div'}${payload.id || ''}${payload.className || ''}>`;
        const textHint = payload.text ? ` ("${payload.text}")` : '';
        const promptSnippet = `Update ${selector}${textHint}: `;
        if (typeof window !== 'undefined' && window.innerWidth < 768) {
          setDockOpen(false);
        }
        window.dispatchEvent(
          new CustomEvent('supremeai-insert-chat-prompt', {
            detail: { text: promptSnippet, focus: true },
          })
        );
        toast.info(t.wsInspectElement, t.wsElementSelectedToast);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [setDockOpen, t.wsElementSelectedToast, t.wsInspectElement]);

  const renderPlan = useMemo(() => {
    if (!hasProject) return null;
    return resolveProjectRenderPlan({
      files: projectFiles,
      entryPath: projectEntryFile,
      runtime: projectRuntime,
      activeRoute: phpRoute,
      phpMethod,
      phpFormData,
      serverRunResult: projectServerRunResult,
      isRunning: isRunningServerProject,
      darkMode: previewDarkMode,
    });
  }, [
    hasProject,
    projectFiles,
    projectEntryFile,
    projectRuntime,
    phpRoute,
    phpMethod,
    phpFormData,
    projectServerRunResult,
    isRunningServerProject,
    previewDarkMode,
  ]);

  const srcDoc = useMemo(() => {
    if (!hasContent) return '';
    if (renderPlan?.srcDoc) return renderPlan.srcDoc;
    if (renderPlan?.bundledCode) {
      let built = buildSandboxSrcDoc(
        renderPlan.bundledCode,
        renderPlan.bundledLang || 'tsx',
        previewDarkMode
      );
      if (renderPlan.extraCss) {
        const safeCss = renderPlan.extraCss.replace(/<\/style>/gi, '<\\/style>');
        built = built.replace(/<\/head>/i, `<style>${safeCss}</style>\n</head>`);
      }
      return built;
    }
    return buildSandboxSrcDoc(previewCode, previewLang, previewDarkMode);
  }, [hasContent, renderPlan, previewCode, previewLang, previewDarkMode]);

  const handleCopy = () => {
    if (!hasContent) return;
    const textToCopy =
      previewCode || projectFiles.map((f) => `// === ${f.path} ===\n${f.content}`).join('\n\n');
    void navigator.clipboard.writeText(textToCopy).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadHtml = () => {
    if (!hasContent) return;
    const blob = new Blob([srcDoc], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `supremeai-preview-${Date.now()}.html`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handlePopoutNewTab = () => {
    if (!hasContent) return;
    const blob = new Blob([srcDoc], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const handlePublishShare = async () => {
    if (!hasContent || isPublishing) return;
    setIsPublishing(true);
    try {
      const result = await publishPreviewArtifact({
        code: previewCode,
        lang: previewLang,
        title: previewTitle,
      });
      setShareUrlBanner(result.url);
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(result.url).catch(() => {});
      }
      toast.success(t.wsPublishShareTitle, t.wsPublishCopied);
    } finally {
      setIsPublishing(false);
    }
  };

  const handleAutoFixError = () => {
    if (!runtimeError || isStreamingChat) return;
    const fixPrompt = `The live ${previewLang.toUpperCase()} preview threw this runtime error:\n\`\`\`\n${runtimeError}\n\`\`\`\nPlease fix this bug cleanly and return the complete corrected code.`;
    void useChatStore.getState().sendMessage(fixPrompt);
  };

  // Automatic Background Self-Healing (up to 2 automatic retries on post-stream runtime errors)
  useEffect(() => {
    if (
      !runtimeError ||
      !hasContent ||
      isArtifactStreaming ||
      isStreamingChat ||
      isNonBrowserCode
    ) {
      return;
    }
    const attempts = autoHealAttemptsRef.current[artifactSignature] || 0;
    if (attempts >= 2) {
      setIsAutoHealing(false);
      setAutoHealExhausted(true);
      return;
    }
    if (autoHealPendingSigRef.current === artifactSignature) return;

    autoHealPendingSigRef.current = artifactSignature;
    setIsAutoHealing(true);
    setAutoHealExhausted(false);

    const timer = setTimeout(() => {
      autoHealAttemptsRef.current[artifactSignature] = attempts + 1;
      const fixPrompt = `The live ${previewLang.toUpperCase()} preview threw this runtime error:\n\`\`\`\n${runtimeError}\n\`\`\`\nPlease fix this bug cleanly and return the complete corrected code.`;
      void useChatStore
        .getState()
        .sendMessage(fixPrompt)
        .finally(() => {
          setIsAutoHealing(false);
        });
    }, 350);

    return () => {
      clearTimeout(timer);
    };
  }, [
    runtimeError,
    hasContent,
    isArtifactStreaming,
    isStreamingChat,
    isNonBrowserCode,
    artifactSignature,
    previewLang,
  ]);

  const handleFocusChat = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setDockOpen(false);
    }
    requestAnimationFrame(() => {
      const chatInput = document.getElementById(
        'supremeai-chat-input'
      ) as HTMLTextAreaElement | null;
      if (chatInput) {
        chatInput.focus();
        chatInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  };

  const handlePreviewFrameLoad = () => {
    iframeRef.current?.contentWindow?.postMessage(
      {
        channel: 'supremeai-preview-host',
        type: 'set-inspector',
        enabled: inspectorActive,
      },
      '*'
    );
  };

  return {
    handlePreviewFrameLoad,
    previewCode,
    previewLang,
    previewTitle,
    viewportDevice,
    mobileOrientation,
    previewDarkMode,
    previewRefreshKey,
    isArtifactStreaming,
    projectTitle,
    projectRuntime,
    projectEntryFile,
    projectFiles,
    projectServerRunResult,
    isRunningServerProject,
    setViewportDevice,
    toggleMobileOrientation,
    togglePreviewDarkMode,
    reloadPreview,
    clearPreviewCode,
    runCurrentServerProject,
    setActiveDockTab,
    setDockOpen,
    t,
    isStreamingChat,
    copied,
    setCopied,
    runtimeError,
    setRuntimeError,
    isVerified,
    setIsVerified,
    inspectorActive,
    setInspectorActive,
    shareUrlBanner,
    setShareUrlBanner,
    shareUrlCopied,
    setShareUrlCopied,
    isPublishing,
    setIsPublishing,
    isGitModalOpen,
    setIsGitModalOpen,
    isMoreOpen,
    setIsMoreOpen,
    isAutoHealing,
    setIsAutoHealing,
    autoHealExhausted,
    setAutoHealExhausted,
    phpRoute,
    setPhpRoute,
    phpMethod,
    setPhpMethod,
    phpFormData,
    setPhpFormData,
    phpRouteHistory,
    setPhpRouteHistory,
    iframeRef,
    moreMenuRef,
    autoHealAttemptsRef,
    autoHealPendingSigRef,
    hasProject,
    hasContent,
    codeCategory,
    isNonBrowserCode,
    isInteractiveProject,
    showViewportControls,
    isShellCode,
    artifactSignature,
    renderPlan,
    srcDoc,
    handleCopy,
    handleDownloadHtml,
    handlePopoutNewTab,
    handlePublishShare,
    handleAutoFixError,
    handleFocusChat,
  };
}
