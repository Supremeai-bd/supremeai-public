import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useWorkspaceStore } from '../../../stores/useWorkspaceStore';
import { useI18n } from '../../../utils/i18n';
import {
  resolveSandboxLanguage as normalizeSandboxLang,
  SANDBOX_RUNTIME_LABELS,
} from '../../../utils/sandboxLanguage';
import { buildPyodideSandboxHtml, isPythonRuntimeLang } from '../../../utils/pyodideRunner';
import type { SandboxRuntime } from '../../../utils/sandboxLanguage';
import {
  buildEphemeralSandboxHtml,
  loadSavedSandboxSnippets,
  saveSandboxSnippet,
  SANDBOX_TIMEOUT_MS,
  type OutputViewMode,
  type SandboxLogEntry,
  type SavedSandboxSnippet,
} from './sandboxRuntime';

export function useSandboxRunner() {
  const {
    sandboxCode,
    sandboxLang,
    sandboxRevision,
    previewDarkMode,
    sandboxAutoRunNonce,
    updateSandboxCode,
    clearSandboxCode,
  } = useWorkspaceStore();

  const { t } = useI18n();

  const [codeDraft, setCodeDraft] = useState(sandboxCode);
  const [selectedLang, setSelectedLang] = useState<string>(sandboxLang || 'javascript');
  const [viewMode, setViewMode] = useState<OutputViewMode>('split');
  const [logs, setLogs] = useState<SandboxLogEntry[]>([
    {
      id: 'sbx-init',
      level: 'system',
      text: 'Ephemeral VM ready · Strict sandbox="allow-scripts" (no cookies/DOM/storage access).',
      timestamp: new Date().toLocaleTimeString(),
    },
  ]);
  const [isRunning, setIsRunning] = useState(false);
  const [lastDurationMs, setLastDurationMs] = useState<number | null>(null);
  const [vmRevision, setVmRevision] = useState(0);
  const [activeSrcDoc, setActiveSrcDoc] = useState('');
  const [copied, setCopied] = useState(false);
  const [savedSnippets, setSavedSnippets] = useState<SavedSandboxSnippet[]>(() =>
    loadSavedSandboxSnippets()
  );
  const [isSavingSnippet, setIsSavingSnippet] = useState(false);
  const [snippetName, setSnippetName] = useState('');

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const activeRunIdRef = useRef<string>('');
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastHandledAutoRunRef = useRef<number>(0);

  // Sync draft only when external load ("Run in Sandbox") or clear increments sandboxRevision
  useEffect(() => {
    setCodeDraft(sandboxCode);
    setSelectedLang(sandboxLang || 'javascript');
  }, [sandboxRevision, sandboxCode, sandboxLang]);

  const appendLog = useCallback((level: SandboxLogEntry['level'], text: string) => {
    setLogs((prev) => [
      ...prev.slice(-150),
      {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        level,
        text,
        timestamp: new Date().toLocaleTimeString(),
      },
    ]);
  }, []);

  const stopExecution = useCallback(
    (reason?: string) => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      activeRunIdRef.current = '';
      setActiveSrcDoc('');
      setIsRunning(false);
      if (reason) {
        appendLog('warn', reason);
      }
    },
    [appendLog]
  );

  // Listen for sandboxed iframe messages strictly matched by iframe source & runId
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.channel !== 'supremeai-sandbox') return;
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      if (data.runId !== activeRunIdRef.current) return;

      if (data.type === 'console' && data.payload) {
        appendLog(data.payload.level || 'log', String(data.payload.text ?? ''));
      } else if (data.type === 'done') {
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }
        setIsRunning(false);
        if (typeof data.durationMs === 'number') {
          setLastDurationMs(data.durationMs);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [appendLog]);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const runCode = useCallback(
    (sourceCode: string, langTag: string) => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }

      const trimmed = sourceCode.trim();
      if (!trimmed) {
        appendLog('warn', 'Sandbox buffer is empty. Enter code or pick a template above.');
        return;
      }

      const { runtime, originalLang } = normalizeSandboxLang(langTag, sourceCode);

      // বাংলা মন্তব্য: ব্রাউজারের ভেতরেই শূন্য খরচে Pyodide WASM দিয়ে আসল Python 3.12 রান করা হচ্ছে
      if (runtime === 'unsupported' && isPythonRuntimeLang(originalLang || langTag, sourceCode)) {
        const pyRunId = `py_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        activeRunIdRef.current = pyRunId;
        setLastDurationMs(null);
        setIsRunning(true);
        if (/\bmatplotlib\b/.test(sourceCode)) {
          setViewMode((prev) => (prev === 'console' ? 'split' : prev));
        }
        setLogs([
          {
            id: `start-${pyRunId}`,
            level: 'system',
            text: `Spawned isolated Python 3.12 WebAssembly VM (Pyodide) · ${pyRunId.slice(0, 14)}`,
            timestamp: new Date().toLocaleTimeString(),
          },
        ]);
        const pyDoc = buildPyodideSandboxHtml({
          code: sourceCode,
          runId: pyRunId,
          darkMode: previewDarkMode,
          mode: 'sandbox',
        });
        setVmRevision((r) => r + 1);
        setActiveSrcDoc(pyDoc);
        const pyTimeoutMs = 25000;
        timeoutRef.current = setTimeout(() => {
          if (activeRunIdRef.current === pyRunId) {
            stopExecution(`Python WASM execution timed out after ${pyTimeoutMs}ms.`);
          }
        }, pyTimeoutMs);
        return;
      }

      if (runtime === 'unsupported') {
        setLogs([
          {
            id: `unsup-${Date.now()}`,
            level: 'warn',
            text: `Language "${originalLang}" requires a server runtime and cannot run inside the browser client-side sandbox. Supported client-side runtimes: JS, TS, TSX/React, Python (WASM), HTML/SVG, JSON.`,
            timestamp: new Date().toLocaleTimeString(),
          },
        ]);
        setIsRunning(false);
        setActiveSrcDoc('');
        return;
      }

      if (runtime === 'json') {
        const t0 = performance.now();
        try {
          const parsed = JSON.parse(trimmed);
          const keys = Array.isArray(parsed)
            ? `${parsed.length} array items`
            : parsed && typeof parsed === 'object'
              ? `${Object.keys(parsed).length} top-level keys`
              : typeof parsed;
          const dur = Math.round((performance.now() - t0) * 100) / 100;
          setLastDurationMs(dur);
          setLogs([
            {
              id: `json-ok-${Date.now()}`,
              level: 'info',
              text: `Valid JSON (${keys}, ${trimmed.length} bytes)`,
              timestamp: new Date().toLocaleTimeString(),
            },
            {
              id: `json-fmt-${Date.now()}`,
              level: 'result',
              text: JSON.stringify(parsed, null, 2),
              timestamp: new Date().toLocaleTimeString(),
            },
          ]);
        } catch (err) {
          setLogs([
            {
              id: `json-err-${Date.now()}`,
              level: 'error',
              text: err instanceof Error ? err.message : 'Invalid JSON syntax',
              timestamp: new Date().toLocaleTimeString(),
            },
          ]);
        }
        setActiveSrcDoc('');
        setIsRunning(false);
        return;
      }

      // Auto-select helpful output view for UI vs pure script snippets
      if (runtime === 'tsx' || runtime === 'html') {
        setViewMode((prev) => (prev === 'console' ? 'split' : prev));
      }

      const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      activeRunIdRef.current = runId;
      setLastDurationMs(null);
      setIsRunning(true);
      setLogs([
        {
          id: `start-${runId}`,
          level: 'system',
          text: `Spawned fresh ephemeral VM (${runtime.toUpperCase()}) · ${runId.slice(0, 14)}`,
          timestamp: new Date().toLocaleTimeString(),
        },
      ]);

      const doc = buildEphemeralSandboxHtml(sourceCode, runtime, runId, previewDarkMode);
      setVmRevision((r) => r + 1);
      setActiveSrcDoc(doc);

      timeoutRef.current = setTimeout(() => {
        if (activeRunIdRef.current === runId) {
          stopExecution(
            `Execution timed out after ${SANDBOX_TIMEOUT_MS}ms — ephemeral VM terminated.`
          );
        }
      }, SANDBOX_TIMEOUT_MS);
    },
    [appendLog, previewDarkMode, stopExecution]
  );

  // Auto-run when triggered from a chat code block ("Run in Sandbox")
  useEffect(() => {
    if (sandboxAutoRunNonce > 0 && sandboxAutoRunNonce !== lastHandledAutoRunRef.current) {
      lastHandledAutoRunRef.current = sandboxAutoRunNonce;
      runCode(sandboxCode, sandboxLang || 'javascript');
    }
  }, [sandboxAutoRunNonce, sandboxCode, sandboxLang, runCode]);

  const handleResetVm = () => {
    stopExecution();
    setLastDurationMs(null);
    setLogs([
      {
        id: `reset-${Date.now()}`,
        level: 'system',
        text: 'Ephemeral VM destroyed & memory reset. Ready for next execution.',
        timestamp: new Date().toLocaleTimeString(),
      },
    ]);
  };

  const handleNewClear = () => {
    stopExecution();
    setLastDurationMs(null);
    setCodeDraft('');
    clearSandboxCode();
    setLogs([
      {
        id: `clear-${Date.now()}`,
        level: 'system',
        text: 'Sandbox cleared. Enter code or choose a starter template.',
        timestamp: new Date().toLocaleTimeString(),
      },
    ]);
  };

  const handleSaveSnippetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeDraft.trim()) return;
    const { runtime } = normalizeSandboxLang(selectedLang, codeDraft);
    const safeRuntime: SandboxRuntime = runtime === 'unsupported' ? 'javascript' : runtime;
    const next = saveSandboxSnippet(savedSnippets, snippetName, safeRuntime, codeDraft);
    setSavedSnippets(next);
    setSnippetName('');
    setIsSavingSnippet(false);
  };

  const detectedRuntime = normalizeSandboxLang(selectedLang, codeDraft);
  const detectedRuntimeLabel =
    detectedRuntime.runtime === 'unsupported'
      ? (detectedRuntime.originalLang || 'code').toUpperCase()
      : SANDBOX_RUNTIME_LABELS[detectedRuntime.runtime];

  const handleCopy = () => {
    void navigator.clipboard.writeText(codeDraft).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return {
    sandboxCode,
    sandboxLang,
    sandboxRevision,
    previewDarkMode,
    sandboxAutoRunNonce,
    updateSandboxCode,
    clearSandboxCode,
    t,
    codeDraft,
    setCodeDraft,
    selectedLang,
    setSelectedLang,
    viewMode,
    setViewMode,
    logs,
    setLogs,
    isRunning,
    setIsRunning,
    lastDurationMs,
    setLastDurationMs,
    vmRevision,
    setVmRevision,
    activeSrcDoc,
    setActiveSrcDoc,
    copied,
    setCopied,
    savedSnippets,
    setSavedSnippets,
    isSavingSnippet,
    setIsSavingSnippet,
    snippetName,
    setSnippetName,
    iframeRef,
    activeRunIdRef,
    timeoutRef,
    lastHandledAutoRunRef,
    appendLog,
    stopExecution,
    runCode,
    handleResetVm,
    handleNewClear,
    handleSaveSnippetSubmit,
    detectedRuntime,
    detectedRuntimeLabel,
    handleCopy,
  };
}
