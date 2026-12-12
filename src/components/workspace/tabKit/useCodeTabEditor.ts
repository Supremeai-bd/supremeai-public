import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useWorkspaceStore } from '../../../stores/useWorkspaceStore';
import { browserService } from '../../../services/browserService';
import { toast } from '../../../stores/useToastStore';
import { useI18n } from '../../../utils/i18n';
import type { WorkspaceSourceEditorHandle } from '../WorkspaceSourceEditor';
import { computeLineDiff, summarizeDiff } from '../../../utils/lineDiff';
import { classifyCodeLanguage } from '../../../utils/artifactStreamParser';
import { downloadProjectZip } from '../../../utils/projectZipExport';
import {
  LANG_EXTENSION_MAP,
  createLocalScratchpadFile,
  deleteLocalScratchpadFile,
  loadActiveScratchpadId,
  loadLocalScratchpadFiles,
  renameLocalScratchpadFile,
  saveActiveScratchpadId,
  saveLocalScratchpadFile,
  updateLocalScratchpadContent,
  type LocalScratchpadFile,
} from './codeScratchpad';

export function useCodeTabEditor() {
  const {
    previewCode,
    previousPreviewCode,
    previewLang,
    projectTitle,
    projectFiles,
    previousProjectFiles,
    activeProjectFilePath,
    selectProjectFile,
    updateProjectFileContent,
    createProjectFile,
    deleteProjectFile,
    updatePreviewCode,
    acceptPreviewDiff,
    revertPreviewDiff,
    setActiveDockTab,
  } = useWorkspaceStore();

  const { t } = useI18n();
  const [localFiles, setLocalFiles] = useState<LocalScratchpadFile[]>(() =>
    loadLocalScratchpadFiles()
  );
  const [selectedSourceValue, setSelectedSourceValue] = useState<string>(() => {
    if (projectFiles.length > 0 && activeProjectFilePath) {
      return `vproj::${activeProjectFilePath}`;
    }
    const savedId = loadActiveScratchpadId();
    const initialFiles = loadLocalScratchpadFiles();
    if (savedId && initialFiles.some((f) => f.id === savedId)) {
      return `local::${savedId}`;
    }
    return '';
  });

  const initialVprojFile =
    projectFiles.length > 0
      ? projectFiles.find((f) => f.path === activeProjectFilePath) || projectFiles[0]
      : null;

  const initialActiveLocal = selectedSourceValue.startsWith('local::')
    ? localFiles.find((f) => `local::${f.id}` === selectedSourceValue) || null
    : null;

  const [draft, setDraft] = useState<string>(() =>
    initialVprojFile
      ? initialVprojFile.content
      : initialActiveLocal
        ? initialActiveLocal.content
        : previewCode
  );
  const [activeLang, setActiveLang] = useState<string>(() =>
    initialVprojFile
      ? initialVprojFile.lang
      : initialActiveLocal
        ? initialActiveLocal.lang
        : previewLang || 'html'
  );
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [showExplorer, setShowExplorer] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 640
  );
  const [explorerQuery, setExplorerQuery] = useState('');

  const [promptMode, setPromptMode] = useState<'none' | 'create' | 'rename' | 'saveAs'>('none');
  const [fileNameInput, setFileNameInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<'code' | 'diff'>('code');
  const [isGitModalOpen, setIsGitModalOpen] = useState(false);

  const editorRef = useRef<WorkspaceSourceEditorHandle>(null);
  const prevPreviewRef = useRef({ code: previewCode, lang: previewLang });
  const prevVprojRef = useRef({
    path: activeProjectFilePath,
    content: initialVprojFile?.content || '',
  });
  const autoPreviewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeVprojFile = selectedSourceValue.startsWith('vproj::')
    ? projectFiles.find((f) => `vproj::${f.path}` === selectedSourceValue) || null
    : null;

  const activeLocalFile = selectedSourceValue.startsWith('local::')
    ? localFiles.find((f) => `local::${f.id}` === selectedSourceValue) || null
    : null;

  const diffBaselineContent = activeVprojFile
    ? previousProjectFiles.find((f) => f.path === activeVprojFile.path)?.content || ''
    : !selectedSourceValue
      ? previousPreviewCode
      : '';
  const hasDiffBaseline = Boolean(diffBaselineContent) && diffBaselineContent !== draft;
  const diffLines = useMemo(
    () => (hasDiffBaseline ? computeLineDiff(diffBaselineContent, draft) : []),
    [hasDiffBaseline, diffBaselineContent, draft]
  );
  const diffSummary = useMemo(() => summarizeDiff(diffLines), [diffLines]);

  const filteredGeneratedFiles = useMemo(() => {
    const q = explorerQuery.trim().toLowerCase();
    if (!q) return projectFiles;
    return projectFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [projectFiles, explorerQuery]);

  const filteredLocalFiles = useMemo(() => {
    const q = explorerQuery.trim().toLowerCase();
    if (!q) return localFiles;
    return localFiles.filter((f) => f.name.toLowerCase().includes(q));
  }, [localFiles, explorerQuery]);

  const filteredProjectFiles = useMemo(() => {
    const q = explorerQuery.trim().toLowerCase();
    if (!q) return workspaceFiles;
    return workspaceFiles.filter((fp) => fp.toLowerCase().includes(q));
  }, [workspaceFiles, explorerQuery]);

  useEffect(() => {
    return () => {
      if (autoPreviewTimerRef.current) clearTimeout(autoPreviewTimerRef.current);
    };
  }, []);

  // Sync generated multi-file project updates / selections
  useEffect(() => {
    if (projectFiles.length === 0) {
      if (selectedSourceValue.startsWith('vproj::')) {
        setSelectedSourceValue('');
        setDraft(previewCode);
        setActiveLang(previewLang || 'html');
      }
      prevVprojRef.current = { path: '', content: '' };
      return;
    }

    const targetFile =
      projectFiles.find((f) => f.path === activeProjectFilePath) || projectFiles[0];
    if (!targetFile) return;

    const pathChanged = prevVprojRef.current.path !== targetFile.path;
    const externalContentChanged = prevVprojRef.current.content !== targetFile.content;

    if (pathChanged || externalContentChanged) {
      prevVprojRef.current = { path: targetFile.path, content: targetFile.content };
      if (!selectedSourceValue.startsWith('local::') || externalContentChanged || pathChanged) {
        setSelectedSourceValue(`vproj::${targetFile.path}`);
        saveActiveScratchpadId('');
        setDraft(targetFile.content);
        setActiveLang(targetFile.lang || 'text');
      }
    }
  }, [projectFiles, activeProjectFilePath, previewCode, previewLang, selectedSourceValue]);

  // Sync single-file previewCode/previewLang changes when no multi-file project is active
  useEffect(() => {
    if (projectFiles.length > 0) return;
    if (
      prevPreviewRef.current.code !== previewCode ||
      prevPreviewRef.current.lang !== previewLang
    ) {
      prevPreviewRef.current = { code: previewCode, lang: previewLang };
      if (!selectedSourceValue.startsWith('local::') || previewCode.trim()) {
        setSelectedSourceValue('');
        saveActiveScratchpadId('');
        setDraft(previewCode);
        setActiveLang(previewLang || 'html');
      }
    }
  }, [previewCode, previewLang, selectedSourceValue, projectFiles.length]);

  useEffect(() => {
    browserService
      .listWorkspaceFiles()
      .then((files) => setWorkspaceFiles(files))
      .catch(() => setWorkspaceFiles([]));
  }, []);

  const selectGeneratedFile = (filePath: string) => {
    const target = projectFiles.find((f) => f.path === filePath);
    if (!target) return;
    prevVprojRef.current = { path: target.path, content: target.content };
    selectProjectFile(target.path);
    setSelectedSourceValue(`vproj::${target.path}`);
    saveActiveScratchpadId('');
    setDraft(target.content);
    setActiveLang(target.lang || 'text');
    setPromptMode('none');
  };

  const selectLocalFile = (file: LocalScratchpadFile) => {
    setSelectedSourceValue(`local::${file.id}`);
    saveActiveScratchpadId(file.id);
    setDraft(file.content);
    setActiveLang(file.lang);
    setPromptMode('none');
  };

  const selectPreviewBuffer = () => {
    setSelectedSourceValue('');
    saveActiveScratchpadId('');
    setDraft(previewCode);
    setActiveLang(previewLang || 'html');
    setPromptMode('none');
  };

  const displayTitle = activeVprojFile
    ? activeVprojFile.path
    : activeLocalFile
      ? activeLocalFile.name
      : selectedSourceValue.startsWith('project::')
        ? selectedSourceValue.slice('project::'.length)
        : `${activeLang} BUFFER`;

  const handleSourceChange = async (value: string) => {
    if (!value) {
      selectPreviewBuffer();
      return;
    }

    if (value.startsWith('vproj::')) {
      selectGeneratedFile(value.slice('vproj::'.length));
      return;
    }

    if (value.startsWith('local::')) {
      const targetId = value.slice('local::'.length);
      const localItem = localFiles.find((f) => f.id === targetId);
      if (localItem) {
        selectLocalFile(localItem);
      }
      return;
    }

    if (value.startsWith('project::')) {
      const selectedPath = value.slice('project::'.length);
      setSelectedSourceValue(value);
      saveActiveScratchpadId('');
      try {
        const fileData = await browserService.readWorkspaceFile(selectedPath);
        setDraft(fileData.content);
        setActiveLang(fileData.lang);
        updatePreviewCode(fileData.content, fileData.lang);
      } catch (err: unknown) {
        toast.error('File Load Error', err instanceof Error ? err.message : 'Unable to read file');
      }
    }
  };

  const scheduleAutoPreviewSync = (nextContent: string, nextLang: string, vprojPath?: string) => {
    if (autoPreviewTimerRef.current) clearTimeout(autoPreviewTimerRef.current);
    autoPreviewTimerRef.current = setTimeout(() => {
      if (vprojPath) {
        prevVprojRef.current = { path: vprojPath, content: nextContent };
        updateProjectFileContent(vprojPath, nextContent);
      } else {
        prevPreviewRef.current = { code: nextContent, lang: nextLang };
        updatePreviewCode(nextContent, nextLang);
      }
    }, 300);
  };

  const handleDraftChange = (nextContent: string) => {
    setDraft(nextContent);
    if (activeVprojFile) {
      scheduleAutoPreviewSync(nextContent, activeLang, activeVprojFile.path);
    } else if (activeLocalFile) {
      setLocalFiles((prev) =>
        updateLocalScratchpadContent(prev, activeLocalFile.id, nextContent, activeLang)
      );
    } else if (!selectedSourceValue) {
      scheduleAutoPreviewSync(nextContent, activeLang);
    }
  };

  const handleLanguageChange = (nextLangRaw: string) => {
    const nextLang = nextLangRaw.toLowerCase().trim() || 'html';
    setActiveLang(nextLang);
    if (activeLocalFile) {
      setLocalFiles((prev) =>
        updateLocalScratchpadContent(prev, activeLocalFile.id, draft, nextLang)
      );
    } else if (!selectedSourceValue && projectFiles.length === 0) {
      prevPreviewRef.current = { code: draft, lang: nextLang };
      updatePreviewCode(draft, nextLang);
    }
  };

  const handleSubmitFilePrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = fileNameInput.trim();

    if (promptMode === 'create') {
      if (projectFiles.length > 0 && cleaned) {
        createProjectFile(cleaned, '');
        setFileNameInput('');
        setPromptMode('none');
        requestAnimationFrame(() => editorRef.current?.focus());
        return;
      }
      const defaultName = `untitled-${localFiles.length + 1}.${LANG_EXTENSION_MAP[activeLang] || 'tsx'}`;
      const { files, created } = createLocalScratchpadFile(
        localFiles,
        cleaned || defaultName,
        activeLang,
        ''
      );
      setLocalFiles(files);
      selectLocalFile(created);
      setFileNameInput('');
      setPromptMode('none');
      requestAnimationFrame(() => editorRef.current?.focus());
      return;
    }

    if (promptMode === 'rename' && activeLocalFile) {
      if (!cleaned) return;
      const { files, renamed } = renameLocalScratchpadFile(localFiles, activeLocalFile.id, cleaned);
      if (renamed) {
        setLocalFiles(files);
        setActiveLang(renamed.lang);
        toast.success('File Renamed', renamed.name);
      }
      setFileNameInput('');
      setPromptMode('none');
      return;
    }

    if (promptMode === 'saveAs') {
      const defaultName =
        activeLocalFile?.name ||
        `scratch-${localFiles.length + 1}.${LANG_EXTENSION_MAP[activeLang] || 'txt'}`;
      const { files, saved } = saveLocalScratchpadFile(
        localFiles,
        cleaned || defaultName,
        activeLang,
        draft
      );
      setLocalFiles(files);
      selectLocalFile(saved);
      setFileNameInput('');
      setPromptMode('none');
      toast.success('Scratchpad Saved', saved.name);
    }
  };

  const handleDeleteLocalFile = (targetId?: string) => {
    const idToDelete = targetId || activeLocalFile?.id;
    if (!idToDelete) return;
    const next = deleteLocalScratchpadFile(localFiles, idToDelete);
    setLocalFiles(next);
    if (activeLocalFile?.id === idToDelete) {
      if (next.length > 0) {
        selectLocalFile(next[0]);
      } else {
        selectPreviewBuffer();
      }
    }
  };

  const handleDownloadFile = () => {
    if (projectFiles.length > 1) {
      downloadProjectZip(projectTitle || 'supremeai-project', projectFiles);
      return;
    }
    const ext = LANG_EXTENSION_MAP[activeLang] || 'txt';
    const fileName =
      activeVprojFile?.path.split('/').pop() ||
      activeLocalFile?.name ||
      `supremeai-code-${Date.now()}.${ext}`;
    const blob = new Blob([draft], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyAndPreview = () => {
    if (autoPreviewTimerRef.current) clearTimeout(autoPreviewTimerRef.current);
    if (activeVprojFile) {
      prevVprojRef.current = { path: activeVprojFile.path, content: draft };
      updateProjectFileContent(activeVprojFile.path, draft);
    } else {
      prevPreviewRef.current = { code: draft, lang: activeLang };
      updatePreviewCode(draft, activeLang);
    }
    setActiveDockTab('preview');
  };

  const handleRevert = () => {
    if (activeVprojFile) {
      setDraft(activeVprojFile.content);
      setActiveLang(activeVprojFile.lang || 'text');
    } else {
      setDraft(previewCode);
      setActiveLang(previewLang || 'html');
    }
  };

  const handleCopy = () => {
    void navigator.clipboard.writeText(draft).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const lineCount = draft.split('\n').length;
  const isDirty = activeVprojFile
    ? draft !== activeVprojFile.content
    : !activeLocalFile && (draft !== previewCode || activeLang !== previewLang);
  const canPreviewLang =
    projectFiles.length > 0 ||
    activeLang === 'php' ||
    activeLang === 'python' ||
    classifyCodeLanguage(activeLang) !== 'non-browser';

  return {
    previewCode,
    previousPreviewCode,
    previewLang,
    projectTitle,
    projectFiles,
    previousProjectFiles,
    activeProjectFilePath,
    selectProjectFile,
    updateProjectFileContent,
    createProjectFile,
    deleteProjectFile,
    updatePreviewCode,
    acceptPreviewDiff,
    revertPreviewDiff,
    setActiveDockTab,
    t,
    localFiles,
    setLocalFiles,
    selectedSourceValue,
    setSelectedSourceValue,
    initialVprojFile,
    initialActiveLocal,
    draft,
    setDraft,
    activeLang,
    setActiveLang,
    workspaceFiles,
    setWorkspaceFiles,
    showExplorer,
    setShowExplorer,
    explorerQuery,
    setExplorerQuery,
    promptMode,
    setPromptMode,
    fileNameInput,
    setFileNameInput,
    copied,
    setCopied,
    viewMode,
    setViewMode,
    isGitModalOpen,
    setIsGitModalOpen,
    editorRef,
    prevPreviewRef,
    prevVprojRef,
    autoPreviewTimerRef,
    activeVprojFile,
    activeLocalFile,
    diffBaselineContent,
    hasDiffBaseline,
    diffLines,
    diffSummary,
    filteredGeneratedFiles,
    filteredLocalFiles,
    filteredProjectFiles,
    selectGeneratedFile,
    selectLocalFile,
    selectPreviewBuffer,
    displayTitle,
    handleSourceChange,
    scheduleAutoPreviewSync,
    handleDraftChange,
    handleLanguageChange,
    handleSubmitFilePrompt,
    handleDeleteLocalFile,
    handleDownloadFile,
    handleApplyAndPreview,
    handleRevert,
    handleCopy,
    lineCount,
    isDirty,
    canPreviewLang,
  };
}
