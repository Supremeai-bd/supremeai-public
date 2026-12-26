import React, { useMemo, useState } from 'react';
import {
  Copy,
  Check,
  Paperclip,
  Sparkles,
  User,
  Volume2,
  Globe,
  ExternalLink,
  FolderGit2,
  Eye,
  Download,
  Code2,
  Bot,
  AlertCircle,
  FileText,
  Database,
  Brain,
  Cpu,
  Zap,
  RotateCcw,
  Play,
  GitBranch,
  Pencil,
  X,
  Send,
  MoreHorizontal,
} from 'lucide-react';
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import { normalizeAssistantMarkdownLinks } from '../../utils/chatMarkdownNormalizer';
import { highlightCodeBlockHtml } from '../../utils/codeSyntaxHighlight';
import { renderMathFormulasInMarkdown } from '../../utils/mathFormulaRenderer';
import { ChatMessage, RolePersona, ModelDetail } from '../../types';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore';
import { ResearchReportViewer } from './ResearchReportViewer';
import { useI18n } from '../../utils/i18n';
import { formatChatTimestampWithMs, formatResponseDeltaMs } from '../../utils/chatTimestamp';
import {
  getMessageAttachments,
  isAudioAttachment,
  isImageAttachment,
} from '../../utils/imageAttachmentUtils';
import { extractVirtualProject } from '../../utils/artifactStreamParser';
import { useSpeechHighlightStore } from '../../stores/useSpeechHighlightStore';
import { findActiveParagraph, splitReadingParagraphs } from '../../utils/readingParagraphs';
import { downloadProjectZip } from '../../utils/projectZipExport';
import {
  extractInlineChartsFromMarkdown,
  extractMermaidBlocksFromMarkdown,
} from '../../utils/inlineChartRenderer';

interface ChatMessageItemProps {
  message: ChatMessage;
  previousUserTimestamp?: number;
  activeRole: RolePersona;
  activeModel: ModelDetail;
  searchQuery?: string;
  onSpeakText?: (text: string) => void;
  onRegenerateMessage?: (messageId: string) => void;
  onContinueMessage?: (messageId: string) => void;
  onEditMessage?: (messageId: string, updatedText: string) => void;
  onBranchFromMessage?: (messageId: string) => void;
  isStreaming?: boolean;
}

// Escape HTML utility
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const MARKDOWN_SANITIZE_OPTIONS = {
  ADD_ATTR: ['target', 'rel', 'display', 'loading', 'decoding'],
  ADD_TAGS: ['math', 'mrow', 'mi', 'mn', 'mo', 'mfrac', 'msup', 'msub', 'msqrt', 'mtext'],
};

const MARKDOWN_PROCESSOR_CACHE = new Map<string, Marked>();

function getOrCreateMarkdownProcessor(labels: {
  savedTitle: string;
  openTabLabel: string;
  codeLabel: string;
  copyLabel: string;
}): Marked {
  const cacheKey = `${labels.savedTitle}\u0000${labels.openTabLabel}\u0000${labels.codeLabel}\u0000${labels.copyLabel}`;
  const cached = MARKDOWN_PROCESSOR_CACHE.get(cacheKey);
  if (cached) return cached;

  const processor = new Marked({
    gfm: true,
    breaks: true,
  });

  processor.use({
    renderer: {
      code({ text, lang }: { text: string; lang?: string }) {
        const rawInfo = (lang || 'code').trim();
        const baseLang = rawInfo.split(/\s+/)[0] || 'code';
        const cleanLang = baseLang;
        const fileAttrMatch = rawInfo.match(/file\s*=\s*["']?([^"'\s]+)["']?/i);
        const badgeLabel = fileAttrMatch?.[1] || cleanLang;
        if (cleanLang.toLowerCase() === 'supreme-schedule') {
          try {
            const parsed = JSON.parse(text.trim()) as {
              title?: string;
              url?: string;
              cadence?: string;
              cron?: string;
              instruction?: string;
            };
            const title = escapeHtml(parsed.title || parsed.url || 'Scheduled Web Task');
            const targetUrl = escapeHtml(parsed.url || '');
            const cron = escapeHtml(parsed.cron || parsed.cadence || 'daily');
            const instruction = escapeHtml(parsed.instruction || '');
            return `<div class="my-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 space-y-1.5">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="w-2 h-2 rounded-full bg-emerald-400 shrink-0"></span>
                  <span class="text-xs font-semibold text-emerald-700 dark:text-emerald-300">${escapeHtml(labels.savedTitle)}</span>
                  <span class="text-xs font-mono text-slate-500 dark:text-slate-300 truncate">${title}</span>
                </div>
                <button type="button" class="open-schedule-tab-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0">
                  <span>${escapeHtml(labels.openTabLabel)}</span>
                </button>
              </div>
              <div class="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">${targetUrl} · ${cron}</div>
              ${instruction ? `<div class="text-xs text-slate-700 dark:text-slate-200">${instruction}</div>` : ''}
            </div>`;
          } catch {
            // Fall through to standard code block
          }
        }
        const highlightedHtml = highlightCodeBlockHtml(text, cleanLang);
        const encodedCode = encodeURIComponent(text);
        // বাংলা মন্তব্য: কোড-ব্লকে আর Run / Preview / Terminal বাটন নেই — AI উত্তর দিলেই
        // কোড নিজে থেকে ওয়ার্কস্পেসে চলে; আবার চালাতে চাইলে শুধু বলুন "চালাও / run it"।
        // শুধু "Code" (এডিটরে খোলা) আর Copy রাখা হয়েছে।
        const dockActions = `<button type="button" class="edit-code-btn flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-800 text-slate-300 hover:text-cyan-300 transition-colors text-[11px] cursor-pointer whitespace-nowrap shrink-0" data-code="${encodedCode}" data-lang="${escapeHtml(cleanLang)}">
              <span>${escapeHtml(labels.codeLabel)}</span>
            </button>`;

        return `<div class="code-block-wrapper my-3 rounded-xl overflow-hidden border border-slate-700/60 bg-slate-950 shadow-md">
          <div class="code-block-header flex items-center justify-between px-3.5 py-1.5 bg-slate-900 border-b border-slate-800 text-xs font-mono select-none">
            <span class="flex items-center gap-1.5 font-medium text-slate-300 truncate">
              <span class="w-2 h-2 rounded-full bg-cyan-400 shrink-0"></span>
              <span class="tracking-wider text-[11px] ${fileAttrMatch ? '' : 'uppercase'}">${escapeHtml(badgeLabel)}</span>
            </span>
            <div class="flex items-center gap-1.5">
              ${dockActions}
              <button type="button" class="copy-code-btn flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition-colors text-[11px] cursor-pointer" data-code="${encodedCode}">
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                <span>Copy</span>
              </button>
            </div>
          </div>
          <pre class="p-3.5 overflow-x-auto text-xs leading-relaxed font-mono text-slate-100 bg-slate-950"><code class="language-${escapeHtml(cleanLang)}">${highlightedHtml}</code></pre>
        </div>`;
      },
    },
    hooks: {
      postprocess(html: string) {
        return (
          html
            .replace(/<table>/g, '<div class="markdown-table-wrapper"><table>')
            .replace(/<\/table>/g, '</table></div>')
            // OA-005: hosted screenshot/markdown image — lazy preview card হিসেবে স্টাইল
            // (class-বিহীন <img> ছাড়া অন্য সব render অক্ষত; class আগে থাকলে বাদ)।
            .replace(
              /<img(?![^>]*\bclass=)([^>]*?)>/gi,
              '<img class="my-2 max-h-[28rem] max-w-full rounded-lg border border-slate-200 object-contain dark:border-slate-700" loading="lazy" decoding="async"$1>'
            )
            .replace(
              /<a href="(https?:\/\/[^"]+)"(?![^>]*\btarget=)/gi,
              '<a href="$1" target="_blank" rel="noopener noreferrer"'
            )
        );
      },
    },
  });

  if (MARKDOWN_PROCESSOR_CACHE.size >= 8) {
    const oldestKey = MARKDOWN_PROCESSOR_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      MARKDOWN_PROCESSOR_CACHE.delete(oldestKey);
    }
  }
  MARKDOWN_PROCESSOR_CACHE.set(cacheKey, processor);
  return processor;
}

// বাংলা মন্তব্য: Branch ও Execution Trace প্রতি message-এর সারিতে না রেখে overflow মেনুতে —
// সারিতে শুধু ঘন ঘন ব্যবহৃত Copy/Regenerate/Read aloud (এক কাজের এক প্রধান জায়গা)।
function MessageOverflowMenu({
  onBranch,
  onToggleTrace,
  align = 'left',
}: {
  onBranch?: () => void;
  onToggleTrace?: () => void;
  align?: 'left' | 'right';
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!onBranch && !onToggleTrace) return null;
  const itemClass =
    'w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer';
  return (
    <div className="relative">
      <button
        type="button"
        data-testid="message-overflow-btn"
        onClick={() => setOpen((v) => !v)}
        aria-label={t.messageMoreActions}
        aria-expanded={open}
        title={t.messageMoreActions}
        className="chat-action-btn p-1.5 rounded-lg cursor-pointer inline-flex items-center justify-center opacity-85 hover:opacity-100 transition-all"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div
            className={`absolute bottom-full ${align === 'right' ? 'right-0' : 'left-0'} mb-1 z-40 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xl p-1 text-xs`}
          >
            {onBranch && (
              <button
                type="button"
                data-testid="branch-message-btn"
                onClick={() => {
                  onBranch();
                  setOpen(false);
                }}
                className={itemClass}
              >
                <GitBranch className="w-3.5 h-3.5 shrink-0" />
                <span>Branch conversation from here</span>
              </button>
            )}
            {onToggleTrace && (
              <button
                type="button"
                data-testid="trace-message-btn"
                onClick={() => {
                  onToggleTrace();
                  setOpen(false);
                }}
                className={itemClass}
              >
                <Bot className="w-3.5 h-3.5 shrink-0" />
                <span>{t.wbAgentStepsHeader}</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const ChatMessageItemInner: React.FC<ChatMessageItemProps> = ({
  message,
  previousUserTimestamp,
  activeRole,
  onSpeakText,
  onRegenerateMessage,
  onContinueMessage,
  onEditMessage,
  onBranchFromMessage,
  isStreaming = false,
}) => {
  const { t } = useI18n();
  const isUser = message.role === 'user';
  const [copied, setCopied] = useState(false);
  const [showAgentSteps, setShowAgentSteps] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.content);

  const formattedTimestamp = React.useMemo(
    () => formatChatTimestampWithMs(message.timestamp),
    [message.timestamp]
  );

  const responseDelta = React.useMemo(
    () => (isUser ? null : formatResponseDeltaMs(message.timestamp, previousUserTimestamp)),
    [isUser, message.timestamp, previousUserTimestamp]
  );

  // বাংলা মন্তব্য: রিড-অ্যালাউড/ভয়েস চলাকালে এই মেসেজ পড়া হলে সক্রিয় অনুচ্ছেদ highlight।
  // selector: অন্য মেসেজ পড়া হলেও এই কম্পোনেন্ট re-render হয় না (null স্থির থাকে)।
  const readingSegment = useSpeechHighlightStore((s) =>
    !isUser && s.fullText === message.content ? (s.segment ?? '') : null
  );
  const isBeingRead = readingSegment !== null;
  const readingParagraphs = useMemo(
    () => (isBeingRead ? splitReadingParagraphs(message.content) : []),
    [isBeingRead, message.content]
  );
  const activeParagraph = useMemo(
    () => (isBeingRead ? findActiveParagraph(readingParagraphs, readingSegment) : -1),
    [isBeingRead, readingParagraphs, readingSegment]
  );
  const activeParagraphRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    if (isBeingRead && activeParagraph >= 0) {
      activeParagraphRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }
  }, [isBeingRead, activeParagraph]);

  const handleCopyMessage = () => {
    void navigator.clipboard.writeText(message.content).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const extractedProject = useMemo(() => {
    if (isUser) return null;
    const project = extractVirtualProject(message.content);
    return project && project.files.length > 0 ? project : null;
  }, [isUser, message.content]);

  const inlineCharts = useMemo(
    () => (isUser ? [] : extractInlineChartsFromMarkdown(message.content)),
    [isUser, message.content]
  );

  const mermaidBlocks = useMemo(
    () => (isUser ? [] : extractMermaidBlocksFromMarkdown(message.content)),
    [isUser, message.content]
  );

  // Convert markdown to HTML for assistant responses
  const renderAssistantHtml = React.useCallback(
    (src: string): string => {
      try {
        const processor = getOrCreateMarkdownProcessor({
          savedTitle: t.wsScheduleChatCardTitle,
          openTabLabel: t.wsScheduleViewInTab,
          codeLabel: t.dockCode,
          copyLabel: t.copyBtn,
        });
        const prepared = renderMathFormulasInMarkdown(normalizeAssistantMarkdownLinks(src));
        const parsed = processor.parse(prepared);
        return typeof parsed === 'string' ? parsed : '';
      } catch {
        return src;
      }
    },
    [t.wsScheduleChatCardTitle, t.wsScheduleViewInTab, t.dockCode, t.copyBtn]
  );

  const renderedContent = React.useMemo(
    () => (isUser ? message.content : renderAssistantHtml(message.content)),
    [isUser, message.content, renderAssistantHtml]
  );

  return (
    <div
      style={{ contentVisibility: 'auto', containIntrinsicSize: '0 120px' }}
      className={`group flex items-start gap-3.5 py-3.5 px-4 rounded-2xl transition-all ${
        isUser ? 'chat-msg-surface-user ml-auto max-w-[85%]' : 'chat-msg-surface-ai max-w-[92%]'
      }`}
    >
      {/* Avatar Icon */}
      <div
        className={`w-8 h-8 rounded-xl shrink-0 flex items-center justify-center text-xs font-semibold ${
          isUser ? 'theme-btn-primary border border-transparent' : 'theme-accent-active border'
        }`}
      >
        {isUser ? <User className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
      </div>

      {/* Message Body */}
      <div className="flex-1 min-w-0">
        {/* Sender meta */}
        <div className="flex items-center justify-between gap-2 mb-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold chat-theme-text font-sans">
              {isUser ? t.youLabel : message.roleName || activeRole.name}
            </span>
            {!isUser && message.agentSteps?.some((s) => s.tool === 'vision_inspect') && (
              <span
                data-testid="message-vision-mode-tag"
                className="inline-flex items-center gap-1 text-[10px] font-medium text-cyan-600 dark:text-cyan-400"
              >
                <Eye className="w-3 h-3 shrink-0" />
                <span>{t.visionModeLabel}</span>
              </span>
            )}
            {!isUser &&
              message.routeMeta &&
              (message.routeMeta.thinkingLevel === 'HIGH' ||
                message.routeMeta.thinkingLevel === 'XHIGH') && (
                <span
                  data-testid="message-high-thinking-tag"
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-purple-600 dark:text-purple-400"
                >
                  <Brain className="w-3 h-3 shrink-0" />
                  <span>{t.smartHighThinkingTitle}</span>
                </span>
              )}
            {isUser && (
              <span className="text-[10px] chat-theme-text-muted font-mono tabular-nums">
                {formattedTimestamp}
              </span>
            )}
            {responseDelta && (
              <span
                className="text-[10px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400/90"
                title={`${responseDelta.diffMs.toLocaleString('en-US')} ms`}
              >
                {responseDelta.label}
              </span>
            )}
          </div>

          {isUser && (
            <div className="flex items-center gap-1">
              {onEditMessage && !isStreaming && (
                <button
                  type="button"
                  data-testid="edit-user-message-btn"
                  onClick={() => {
                    setEditDraft(message.content);
                    setIsEditing((v) => !v);
                  }}
                  className="chat-action-btn p-1.5 rounded-lg cursor-pointer inline-flex items-center justify-center opacity-85 hover:opacity-100 transition-all"
                  title="Edit & Resend"
                  aria-label="Edit & Resend"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}
              <MessageOverflowMenu
                align="right"
                onBranch={onBranchFromMessage ? () => onBranchFromMessage(message.id) : undefined}
              />
              <button
                type="button"
                onClick={handleCopyMessage}
                className={`chat-action-btn p-1.5 rounded-lg cursor-pointer inline-flex items-center justify-center opacity-85 hover:opacity-100 transition-all ${
                  copied ? '!text-emerald-500 dark:!text-emerald-400 !border-emerald-500/40' : ''
                }`}
                title={copied ? t.copiedBtn : t.copyBtn}
                aria-label={copied ? t.copiedBtn : t.copyBtn}
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          )}
        </div>

        {/* Multimodal Attachment Preview(s) if present */}
        {(() => {
          const msgAttachments = getMessageAttachments(message);
          if (msgAttachments.length === 0) return null;
          return (
            <div className="mb-2 flex flex-wrap gap-2">
              {msgAttachments.map((att, attIdx) => {
                const isImg = isImageAttachment(att);
                const isAud = isAudioAttachment(att);
                return (
                  <div
                    key={`${att.name}-${attIdx}`}
                    className="p-2 rounded-xl chat-msg-surface-user space-y-2 text-xs max-w-full"
                  >
                    {isImg && att.data && (
                      <img
                        src={att.data}
                        alt={att.name}
                        className="max-h-52 rounded-lg border border-slate-200 dark:border-slate-700 object-contain"
                      />
                    )}
                    {isAud && att.data && (
                      <audio
                        controls
                        preload="metadata"
                        src={att.data}
                        data-testid="voice-message-audio"
                        className="h-9 w-64 max-w-full rounded-lg"
                      />
                    )}
                    <div className="flex items-center gap-2">
                      <Paperclip className="w-3.5 h-3.5 theme-accent-text shrink-0" />
                      <span className="font-medium chat-theme-text truncate max-w-xs">
                        {att.name}
                      </span>
                      <span className="text-[10px] font-mono chat-theme-text-muted uppercase">
                        {att.mimeType}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}

        {/* Content */}
        {isUser ? (
          isEditing ? (
            <div className="space-y-2 mt-1">
              <textarea
                rows={3}
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                className="w-full rounded-xl border border-cyan-500/40 bg-white dark:bg-slate-900 p-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-cyan-500 resize-y"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Cancel</span>
                </button>
                <button
                  type="button"
                  data-testid="confirm-edit-resend-btn"
                  disabled={!editDraft.trim()}
                  onClick={() => {
                    const trimmed = editDraft.trim();
                    if (!trimmed || !onEditMessage) return;
                    setIsEditing(false);
                    onEditMessage(message.id, trimmed);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  <span>Save & Resend</span>
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs leading-relaxed chat-theme-text whitespace-pre-wrap font-sans">
              {message.content}
            </p>
          )
        ) : (
          <>
            {message.researchReport && <ResearchReportViewer report={message.researchReport} />}
            {isBeingRead && readingParagraphs.length > 1 ? (
              <div className="markdown-body chat-theme-text font-sans" data-testid="reading-block">
                {readingParagraphs.map((para, pIdx) => {
                  const isActive = pIdx === activeParagraph;
                  return (
                    <div
                      key={pIdx}
                      ref={isActive ? activeParagraphRef : null}
                      data-testid={`reading-paragraph-${pIdx}`}
                      data-active={isActive ? 'true' : 'false'}
                      className={`transition-colors rounded-md ${
                        isActive
                          ? 'bg-cyan-500/10 ring-1 ring-cyan-500/30 -mx-1.5 px-1.5 py-0.5'
                          : ''
                      }`}
                      dangerouslySetInnerHTML={{
                        __html: DOMPurify.sanitize(
                          renderAssistantHtml(para),
                          MARKDOWN_SANITIZE_OPTIONS
                        ),
                      }}
                    />
                  );
                })}
              </div>
            ) : (
              <div
                className={`markdown-body chat-theme-text font-sans${
                  isBeingRead ? ' bg-cyan-500/[0.07] ring-1 ring-cyan-500/25 rounded-lg' : ''
                }`}
                data-active={isBeingRead ? 'true' : 'false'}
                dangerouslySetInnerHTML={{
                  __html: DOMPurify.sanitize(renderedContent, MARKDOWN_SANITIZE_OPTIONS),
                }}
              />
            )}
            {inlineCharts.map((chart, cIdx) => {
              const maxVal = Math.max(1, ...chart.points.map((p) => Math.abs(p.value)));
              return (
                <div
                  key={`chart-${cIdx}`}
                  data-testid="chat-inline-chart"
                  className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {chart.title}
                    </span>
                    <span className="text-[10px] font-mono uppercase text-cyan-500">
                      {chart.type} chart{chart.unit ? ` (${chart.unit})` : ''}
                    </span>
                  </div>
                  {chart.type === 'line' ? (
                    <svg
                      viewBox="0 0 420 140"
                      className="w-full h-36 overflow-visible"
                      role="img"
                      aria-label={chart.title}
                    >
                      <polyline
                        fill="none"
                        stroke="#06b6d4"
                        strokeWidth="2.5"
                        points={chart.points
                          .map((pt, idx) => {
                            const x =
                              chart.points.length === 1
                                ? 210
                                : 24 + (idx * 372) / (chart.points.length - 1);
                            const y = 116 - (Math.max(0, pt.value) / maxVal) * 92;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                      {chart.points.map((pt, idx) => {
                        const x =
                          chart.points.length === 1
                            ? 210
                            : 24 + (idx * 372) / (chart.points.length - 1);
                        const y = 116 - (Math.max(0, pt.value) / maxVal) * 92;
                        return (
                          <g key={`${pt.label}-${idx}`}>
                            <circle cx={x} cy={y} r="4" fill={pt.color || '#06b6d4'} />
                            <text
                              x={x}
                              y="134"
                              textAnchor="middle"
                              className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
                            >
                              {pt.label.slice(0, 10)}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  ) : chart.type === 'pie' ? (
                    (() => {
                      const total = Math.max(
                        1e-9,
                        chart.points.reduce((sum, pt) => sum + Math.max(0, pt.value), 0)
                      );
                      const radius = 44;
                      const circumference = 2 * Math.PI * radius;
                      let cumulativeRatio = 0;
                      return (
                        <div
                          data-testid="chat-inline-pie-chart"
                          className="flex flex-col sm:flex-row items-center gap-4 pt-1"
                        >
                          <svg
                            viewBox="0 0 120 120"
                            className="w-28 h-28 shrink-0 -rotate-90"
                            role="img"
                            aria-label={chart.title}
                          >
                            <circle
                              cx="60"
                              cy="60"
                              r={radius}
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="18"
                              className="text-slate-200/70 dark:text-slate-800"
                            />
                            {chart.points.map((pt, idx) => {
                              const ratio = Math.max(0, pt.value) / total;
                              const dash = ratio * circumference;
                              const offset = -cumulativeRatio * circumference;
                              cumulativeRatio += ratio;
                              return (
                                <circle
                                  key={`${pt.label}-${idx}`}
                                  cx="60"
                                  cy="60"
                                  r={radius}
                                  fill="none"
                                  stroke={pt.color || '#06b6d4'}
                                  strokeWidth="18"
                                  strokeDasharray={`${dash.toFixed(2)} ${circumference.toFixed(2)}`}
                                  strokeDashoffset={offset.toFixed(2)}
                                />
                              );
                            })}
                          </svg>
                          <div className="flex-1 w-full space-y-1.5 text-[11px] font-mono">
                            {chart.points.map((pt, idx) => {
                              const sharePct = Math.round((Math.max(0, pt.value) / total) * 100);
                              return (
                                <div
                                  key={`${pt.label}-${idx}`}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <span className="inline-flex items-center gap-1.5 min-w-0 truncate text-slate-700 dark:text-slate-300">
                                    <span
                                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                                      style={{ backgroundColor: pt.color || '#06b6d4' }}
                                    />
                                    <span className="truncate">{pt.label}</span>
                                  </span>
                                  <span className="tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                    {pt.value.toLocaleString('en-US')}
                                    {chart.unit ? ` ${chart.unit}` : ''} ({sharePct}%)
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <div className="space-y-1.5">
                      {chart.points.map((pt, idx) => {
                        const pct = Math.max(4, Math.round((Math.abs(pt.value) / maxVal) * 100));
                        return (
                          <div key={`${pt.label}-${idx}`} className="space-y-0.5">
                            <div className="flex items-center justify-between text-[11px] font-mono">
                              <span className="truncate text-slate-700 dark:text-slate-300">
                                {pt.label}
                              </span>
                              <span className="tabular-nums text-slate-500 dark:text-slate-400">
                                {pt.value.toLocaleString('en-US')}
                                {chart.unit ? ` ${chart.unit}` : ''}
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor: pt.color || '#06b6d4',
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {mermaidBlocks.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {mermaidBlocks.map((mmdSource, mIdx) => (
                  <button
                    key={`mmd-${mIdx}`}
                    type="button"
                    data-testid="open-mermaid-diagram-btn"
                    onClick={() => {
                      const ws = useWorkspaceStore.getState();
                      ws.updatePreviewCode(mmdSource, 'mermaid');
                      ws.setActiveDockTab('preview');
                      ws.setDockOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-600 dark:text-cyan-300 text-[11px] font-medium cursor-pointer transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Open Interactive Diagram{mermaidBlocks.length > 1 ? ` #${mIdx + 1}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {extractedProject && (
              <div
                data-testid="chat-generated-project-card"
                className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 min-w-0">
                    <FolderGit2 className="w-4 h-4 text-cyan-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {extractedProject.title || t.wsProjectCardReady}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                        {t.wsProjectCardReady} ·{' '}
                        {String(extractedProject.runtime || 'app').toUpperCase()} ·{' '}
                        {extractedProject.files.length} files
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    <button
                      type="button"
                      data-testid="project-card-zip-btn"
                      onClick={() =>
                        downloadProjectZip(extractedProject.title, extractedProject.files)
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 hover:text-cyan-500 text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.wsDownloadProjectZip}</span>
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {extractedProject.files.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => {
                        const ws = useWorkspaceStore.getState();
                        ws.syncVirtualProject(extractedProject, {
                          isFinal: true,
                          autoOpenDock: false,
                        });
                        ws.selectProjectFile(file.path);
                        ws.setActiveDockTab('code');
                        ws.setDockOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/80 hover:border-cyan-500/50 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:text-cyan-400 cursor-pointer transition-colors"
                    >
                      <Code2 className="w-3 h-3 text-cyan-500 shrink-0" />
                      <span className="truncate max-w-[180px]">{file.path}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {message.browserNavigation && (
              <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3 space-y-2">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2 min-w-0">
                    <Globe className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {message.browserNavigation.title || message.browserNavigation.hostname}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                        {message.browserNavigation.isAuthWalled
                          ? t.wsBrowserChatAuthWallLabel
                          : t.wsBrowserChatOpenedLabel}
                        {' · '}
                        {message.browserNavigation.hostname}
                        {message.browserNavigation.statusCode
                          ? ` · HTTP ${message.browserNavigation.statusCode}`
                          : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const ws = useWorkspaceStore.getState();
                        ws.setActiveDockTab('browser');
                        ws.setDockOpen(true);
                        if (ws.browserUrl !== message.browserNavigation!.url) {
                          void ws.navigateBrowser(message.browserNavigation!.url);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-cyan-500 text-white dark:text-slate-950 hover:opacity-90 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-opacity"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>{t.wsBrowserFocusBtn}</span>
                    </button>
                    <a
                      href={message.browserNavigation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{t.wsBrowserOpenExternalBtn}</span>
                    </a>
                  </div>
                </div>
                {(message.browserNavigation.isAuthWalled ||
                  message.browserNavigation.proxyStatus === 'blocked' ||
                  message.browserNavigation.proxyStatus === 'error') && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                    {t.wsBrowserStatusBlockedHint}
                  </p>
                )}
              </div>
            )}

            {/* Agent Execution Trace — overflow মেনু থেকে খোলে, প্রতি message-এ আলাদা বাটন নয় */}
            {message.agentSteps && message.agentSteps.length > 0 && showAgentSteps && (
              <div className="mt-2.5 border-t border-slate-200/70 dark:border-slate-800/80 pt-2">
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <Bot className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>
                    {t.wbAgentStepsHeader} ({message.agentSteps.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAgentSteps(false)}
                    aria-label="Close"
                    className="ml-1 inline-flex items-center justify-center rounded p-0.5 hover:text-cyan-600 dark:hover:text-cyan-400 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                {showAgentSteps && (
                  <div className="mt-1.5 space-y-1 pl-1">
                    {message.agentSteps.map((step) => (
                      <div
                        key={step.id}
                        className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300"
                      >
                        {step.status === 'error' ? (
                          <AlertCircle className="w-3 h-3 text-rose-500 shrink-0" />
                        ) : (
                          <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                        )}
                        {step.tool === 'vision_inspect' ? (
                          <Eye className="w-3 h-3 text-cyan-500 shrink-0" />
                        ) : step.tool === 'file_inspect' ? (
                          <FileText className="w-3 h-3 text-cyan-500 shrink-0" />
                        ) : step.tool === 'google_search' ? (
                          <Globe className="w-3 h-3 text-cyan-500 shrink-0" />
                        ) : step.tool === 'knowledge_rag' ? (
                          <Database className="w-3 h-3 text-purple-500 shrink-0" />
                        ) : step.tool === 'high_thinking' ? (
                          <Brain className="w-3 h-3 text-purple-500 shrink-0" />
                        ) : step.tool === 'model_intelligence' ? (
                          <Cpu className="w-3 h-3 text-cyan-500 shrink-0" />
                        ) : step.tool === 'low_latency' ? (
                          <Zap className="w-3 h-3 text-amber-500 shrink-0" />
                        ) : null}
                        <span className="truncate">{step.label}</span>
                        {step.detail && (
                          <span className="text-slate-400 truncate">· {step.detail}</span>
                        )}
                        {typeof step.durationMs === 'number' && (
                          <span className="text-slate-400 shrink-0">· {step.durationMs}ms</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Google Search Grounded Sources */}
            {message.groundingSources && message.groundingSources.length > 0 && (
              <div
                data-testid="message-grounding-sources"
                className="mt-2.5 border-t border-slate-200/70 dark:border-slate-800/80 pt-2 space-y-1"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <Globe className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                  <span>{t.wbSourcesHeader}</span>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {message.groundingSources.map((src) => (
                    <a
                      key={src.uri}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline max-w-[260px] truncate"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{src.title}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {(message.completionStatus === 'truncated' ||
              message.completionStatus === 'stopped' ||
              message.completionStatus === 'interrupted') && (
              <div
                data-testid="message-completion-banner"
                className={`mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11px] ${
                  message.completionStatus === 'interrupted'
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate" title={message.interruptedReason}>
                    {message.completionStatus === 'truncated'
                      ? t.statusTruncatedBadge
                      : message.completionStatus === 'stopped'
                        ? t.statusStoppedBadge
                        : t.statusInterruptedBadge}
                  </span>
                </span>
                {onContinueMessage && !isStreaming && (
                  <button
                    type="button"
                    data-testid="continue-message-btn"
                    onClick={() => onContinueMessage(message.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900/90 dark:bg-white/90 text-white dark:text-slate-900 px-2.5 py-1 text-[11px] font-medium hover:opacity-90 cursor-pointer shrink-0 transition-opacity"
                  >
                    <Play className="w-3 h-3" />
                    <span>{t.continueGeneratingBtn}</span>
                  </button>
                )}
              </div>
            )}

            <div className="mt-2.5 flex items-center gap-2">
              {onSpeakText && message.content.trim() && (
                <button
                  type="button"
                  onClick={() => onSpeakText(message.content)}
                  className="chat-action-btn p-1.5 rounded-lg cursor-pointer inline-flex items-center justify-center opacity-90 hover:opacity-100 transition-all"
                  title={t.readAloud}
                  aria-label={t.readAloud}
                >
                  <Volume2 className="w-4 h-4" />
                </button>
              )}
              {onRegenerateMessage && !isStreaming && (
                <button
                  type="button"
                  data-testid="regenerate-message-btn"
                  onClick={() => onRegenerateMessage(message.id)}
                  className="chat-action-btn p-1.5 rounded-lg cursor-pointer inline-flex items-center justify-center opacity-90 hover:opacity-100 transition-all"
                  title="Regenerate response"
                  aria-label="Regenerate response"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
              <MessageOverflowMenu
                onBranch={onBranchFromMessage ? () => onBranchFromMessage(message.id) : undefined}
                onToggleTrace={
                  message.agentSteps && message.agentSteps.length > 0
                    ? () => setShowAgentSteps((v) => !v)
                    : undefined
                }
              />
              <button
                type="button"
                onClick={handleCopyMessage}
                className={`chat-action-btn p-1.5 rounded-lg cursor-pointer inline-flex items-center justify-center opacity-90 hover:opacity-100 transition-all ${
                  copied ? '!text-emerald-500 dark:!text-emerald-400 !border-emerald-500/40' : ''
                }`}
                title={copied ? t.copiedBtn : t.copyBtn}
                aria-label={copied ? t.copiedBtn : t.copyBtn}
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export const ChatMessageItem = React.memo(ChatMessageItemInner);
