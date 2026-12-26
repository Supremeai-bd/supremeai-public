import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Square,
  Plus,
  Paperclip,
  Image as ImageIcon,
  X,
  BookOpen,
  AudioLines,
  Loader2,
  Wand2,
  Search,
  Lightbulb,
  Bot,
  Eye,
  Mic,
  MicOff,
  ShieldCheck,
  Globe,
  ImagePlus,
  Clapperboard,
} from 'lucide-react';
import { ModelDetail, ChatAttachment } from '../types';
import { usePlatformStore } from '../stores/usePlatformStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useChatStore } from '../stores/useChatStore';
import type { LiveSessionStatus } from '../hooks/useLiveVoiceSession';
import { useI18n } from '../utils/i18n';
import { ChatIdleFrostOverlay } from './chat/ChatIdleFrostOverlay';
import {
  isAudioAttachment,
  isImageAttachment,
  MAX_CHAT_ATTACHMENTS,
  processSelectedFiles,
} from '../utils/imageAttachmentUtils';
import { isBanglaAppLanguage } from '../utils/appLanguage';
import {
  type ActiveVoiceCaptureSession,
  buildVoiceMessageAttachment,
  formatVoiceDuration,
  startCrossPlatformVoiceCapture,
  transcribeVoiceClip,
} from '../utils/voiceMessageRecorder';

interface ChatInputProps {
  onSendMessage: (
    text: string,
    attachment?: ChatAttachment,
    attachments?: ChatAttachment[],
    deepResearchOverride?: boolean
  ) => void;
  onStopStreaming: () => void;
  isStreaming: boolean;
  activeModel: ModelDetail;
  onSelectModel: (model: ModelDetail) => void;
  onOpenPromptLibrary?: () => void;
  onOpenLiveVoice?: () => void;
  isLiveVoiceOpen?: boolean;
  voiceStatus?: LiveSessionStatus;
  /** বাংলা মন্তব্য: JARVIS মোড — ভয়েস + অটোনমাস টাস্ক এক্সিকিউশনের সেতু */
  jarvisEnabled?: boolean;
  onToggleJarvis?: () => void;
}

export const ChatInput: React.FC<ChatInputProps> = ({
  onSendMessage,
  onStopStreaming,
  isStreaming,
  activeModel: _activeModel,
  onSelectModel: _onSelectModel,
  onOpenPromptLibrary,
  onOpenLiveVoice,
  isLiveVoiceOpen = false,
  jarvisEnabled = false,
  onToggleJarvis,
}) => {
  const [inputText, setInputText] = useState('');
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  // বাংলা (#1129 D): "+" মেনু থেকে সরাসরি ছবি/ভিডিও তৈরির mini-prompt mode।
  const [mediaPromptMode, setMediaPromptMode] = useState<'image' | 'video' | null>(null);
  const [mediaPromptText, setMediaPromptText] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isProcessingAttachment, setIsProcessingAttachment] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [deepResearchMode, setDeepResearchMode] = useState(false);
  const [isDictating, setIsDictating] = useState(false);
  const [isTranscribingVoice, setIsTranscribingVoice] = useState(false);
  const [voiceElapsedMs, setVoiceElapsedMs] = useState(0);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceInterimText, setVoiceInterimText] = useState('');
  const { t, lang } = useI18n();
  const isBn = isBanglaAppLanguage(lang);

  // বাংলা (#1129 D): + মেনু বন্ধ হলে media mini-prompt পরিষ্কার থাকে না।
  useEffect(() => {
    if (!showAttachMenu) {
      setMediaPromptMode(null);
      setMediaPromptText('');
    }
  }, [showAttachMenu]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const voiceSessionRef = useRef<ActiveVoiceCaptureSession | null>(null);
  const voiceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const config = usePlatformStore((s) => s.config);
  const currentRole = useAuthStore((s) => s.currentRole);
  const runSettings = useChatStore((s) => s.runSettings);
  const updateRunSettings = useChatStore((s) => s.updateRunSettings);
  const isVisionEnabled = config.featureFlags.enable_multimodal_vision !== false;
  const isJarvisOrVoiceActive = Boolean(jarvisEnabled || isLiveVoiceOpen);
  const isMoaActive = Boolean(runSettings.moaVerify);

  const clearVoiceTimer = () => {
    if (voiceTimerRef.current) {
      clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearVoiceTimer();
      voiceSessionRef.current?.cancel();
      voiceSessionRef.current = null;
    };
  }, []);

  // বাংলা মন্তব্য: রেকর্ডিং বাতিল করে মাইক্রোফোন রিলিজ করা
  const cancelVoiceCapture = () => {
    clearVoiceTimer();
    const active = voiceSessionRef.current;
    voiceSessionRef.current = null;
    active?.cancel();
    setIsDictating(false);
    setVoiceElapsedMs(0);
    setVoiceLevel(0);
    setVoiceInterimText('');
  };

  // বাংলা মন্তব্য: রেকর্ড করা অডিও থামিয়ে ট্রান্সক্রিপশন সম্পন্ন করা (ডিক্টেশন অথবা সরাসরি ভয়েস মেসেজ সেন্ড)
  const finishVoiceCapture = async (sendImmediately: boolean) => {
    const active = voiceSessionRef.current;
    if (!active) {
      setIsDictating(false);
      return;
    }
    voiceSessionRef.current = null;
    clearVoiceTimer();
    setIsDictating(false);
    setVoiceLevel(0);
    setIsTranscribingVoice(true);

    try {
      const clip = await active.stop();
      let resolvedText = '';
      const stt = await transcribeVoiceClip(clip, lang);
      if (stt.transcript.trim()) {
        resolvedText = stt.transcript.trim();
      }
      // বাংলা মন্তব্য: আগে /api/transcribe ব্যর্থ হলে startOsVoiceRecognition() কল হতো, যা
      // ইতিমধ্যে রেকর্ড করা ক্লিপটি ট্রান্সক্রাইব করে না — বরং ব্যবহারকারীকে আবার নতুন করে কথা
      // বলার জন্য একটি দ্বিতীয়, অপ্রত্যাশিত নেটিভ ভয়েস ডায়ালগ দেখাত (Issue #1320)। এখন STT
      // ব্যর্থ হলে নিচের বিদ্যমান attachment-only/error ফলব্যাকে পড়ে, কোনো নতুন ডায়ালগ ছাড়াই।

      const voiceAttachment = buildVoiceMessageAttachment(clip, resolvedText);

      if (sendImmediately) {
        const combinedText = [inputText.trim(), resolvedText].filter(Boolean).join(' ').trim();
        const nextAttachments = voiceAttachment
          ? [...attachments.slice(0, MAX_CHAT_ATTACHMENTS - 1), voiceAttachment]
          : attachments;

        if (!combinedText && nextAttachments.length === 0) {
          setAttachmentError(
            isBn
              ? 'ভয়েস মেসেজে কোনো কথা শনাক্ত হয়নি। অনুগ্রহ করে মাইকের কাছে স্পষ্টভাবে বলুন।'
              : 'No speech detected in voice message. Please speak clearly and try again.'
          );
          return;
        }

        const outgoingText = combinedText || (isBn ? '🎤 [ভয়েস মেসেজ]' : '🎤 [Voice Message]');
        onSendMessage(
          outgoingText,
          nextAttachments[0],
          nextAttachments.length > 0 ? nextAttachments : undefined,
          deepResearchMode ? true : undefined
        );
        setInputText('');
        setAttachments([]);
        setAttachmentError(null);
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto';
        }
        return;
      }

      if (resolvedText) {
        setInputText((prev) => (prev.trim() ? `${prev.trim()} ${resolvedText}` : resolvedText));
        setAttachmentError(null);
      } else if (voiceAttachment) {
        setAttachments((prev) => [...prev.slice(0, MAX_CHAT_ATTACHMENTS - 1), voiceAttachment]);
        setAttachmentError(null);
      } else {
        setAttachmentError(
          isBn
            ? stt.error || 'ভয়েস ট্রান্সক্রিপশন সম্পন্ন হয়নি। আবার চেষ্টা করুন।'
            : stt.error || 'Could not transcribe voice input. Please try again.'
        );
      }
    } catch (err: unknown) {
      setAttachmentError(
        err instanceof Error
          ? err.message
          : isBn
            ? 'ভয়েস প্রসেস করতে ত্রুটি হয়েছে।'
            : 'Failed to process voice message.'
      );
    } finally {
      setIsTranscribingVoice(false);
      setVoiceElapsedMs(0);
      setVoiceInterimText('');
    }
  };

  // বাংলা মন্তব্য: ক্রস-প্ল্যাটফর্ম ভয়েস মেসেজ/ডিক্টেশন চালু ও বন্ধ করা (Android APK, Desktop EXE, Web)
  const toggleDictation = async () => {
    if (isTranscribingVoice) return;
    if (isDictating) {
      await finishVoiceCapture(false);
      return;
    }

    setAttachmentError(null);
    setVoiceInterimText('');
    setVoiceElapsedMs(0);

    try {
      const session = await startCrossPlatformVoiceCapture({
        language: lang,
        onLevel: (lvl) => setVoiceLevel(lvl),
        onInterimTranscript: (interim) => setVoiceInterimText(interim),
      });
      voiceSessionRef.current = session;
      setIsDictating(true);
      const started = Date.now();
      clearVoiceTimer();
      voiceTimerRef.current = setInterval(() => {
        setVoiceElapsedMs(Date.now() - started);
      }, 250);

      // Android OS native dialog resolves immediately when closed
      if (session.mode === 'android-os') {
        await finishVoiceCapture(false);
      }
    } catch (err: unknown) {
      setIsDictating(false);
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setAttachmentError(
          isBn
            ? 'মাইক্রোফোন পারমিশন দেওয়া হয়নি। অনুগ্রহ করে অ্যাপ সেটিংস থেকে মাইক্রোফোন চালু করুন।'
            : 'Microphone permission was denied. Please allow microphone access in settings.'
        );
      } else {
        setAttachmentError(
          isBn
            ? 'এই ডিভাইসে মাইক্রোফোন অ্যাক্সেস করা যায়নি। অনুগ্রহ করে মাইক সংযোগ পরীক্ষা করুন।'
            : 'Unable to access microphone on this device. Please check your microphone permissions.'
        );
      }
    }
  };

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      const newHeight = Math.min(textareaRef.current.scrollHeight, 180);
      textareaRef.current.style.height = `${newHeight}px`;
    }
  }, [inputText]);

  // Listen for Click-to-Prompt Element Inspector injections from Preview dock
  useEffect(() => {
    const handleInjectPrompt = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text?: string; focus?: boolean }>).detail;
      const snippet = detail?.text?.trim();
      if (!snippet) return;
      setInputText((prev) => (prev.trim() ? `${prev.trimEnd()}\n${snippet} ` : `${snippet} `));
      if (detail?.focus !== false) {
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            const len = el.value.length;
            el.setSelectionRange(len, len);
          }
        });
      }
    };
    window.addEventListener('supremeai-insert-chat-prompt', handleInjectPrompt);
    return () => window.removeEventListener('supremeai-insert-chat-prompt', handleInjectPrompt);
  }, []);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isDictating) {
      void finishVoiceCapture(true);
      return;
    }
    if (
      (!inputText.trim() && attachments.length === 0) ||
      isStreaming ||
      isProcessingAttachment ||
      isTranscribingVoice
    ) {
      return;
    }
    onSendMessage(
      inputText.trim(),
      attachments[0],
      attachments.length > 0 ? attachments : undefined,
      deepResearchMode ? true : undefined
    );
    setInputText('');
    setAttachments([]);
    setAttachmentError(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const ingestFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const hasRawImages = files.some((f) =>
      String(f.type || '')
        .toLowerCase()
        .startsWith('image/')
    );
    // বাংলা মন্তব্য (root-fix): আগে ভিশন-ফ্ল্যাগ বন্ধ থাকলে ছবি আপলোডই আটকে যেত — ফলাফল
    // ছিল "শুধু OCR" বা কিছুই না। এখন পিক্সেল-বিশ্লেষণ (রঙ/উজ্জ্বলতা/লেআউট/ধরন) পুরোপুরি
    // লোকাল ও কী-মুক্ত, তাই ছবি গ্রহণ করা হয় — শুধু ব্যবহারকারীকে জানানো হয় যে সীমিত।
    // মডেল-ভিশন বন্ধ থাকলে ছবির বিস্তারিত দৃশ্য-বর্ণনা মডেল দেবে না, কিন্তু মাপা তথ্য ও
    // লোকাল বিশ্লেষণ পাওয়া যাবে (unlimited OCR/vision key থাকা লাগবে না)।
    if (hasRawImages && !isVisionEnabled && currentRole !== 'admin') {
      setAttachmentError(t.attachmentVisionLimitedNotice);
    }
    if (attachments.length >= MAX_CHAT_ATTACHMENTS) {
      setAttachmentError(t.attachmentMaxLimitError);
      return;
    }

    setAttachmentError(null);
    setIsProcessingAttachment(true);
    try {
      const { attachments: processed, errors } = await processSelectedFiles(
        files,
        attachments.length
      );
      if (processed.length > 0) {
        setAttachments((prev) => [...prev, ...processed].slice(0, MAX_CHAT_ATTACHMENTS));
      }
      if (errors.length > 0) {
        setAttachmentError(errors[0]);
      }
    } finally {
      setIsProcessingAttachment(false);
    }
  };

  // Handle File / Image Upload
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    setShowAttachMenu(false);
    if (fileList.length > 0) {
      void ingestFiles(fileList);
    }
  };

  // Handle Clipboard Image Paste (Ctrl+V / Cmd+V screenshots)
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) {
          const ext = (f.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
          const named =
            f.name && f.name !== 'image.png'
              ? f
              : new File([f], `pasted-image-${Date.now()}.${ext}`, { type: f.type });
          imageFiles.push(named);
        }
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void ingestFiles(imageFiles);
    }
  };

  // Handle Drag-and-Drop Images / Files
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!isDraggingOver) setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDraggingOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    setIsDraggingOver(false);
    const dropped = Array.from(e.dataTransfer.files);
    void ingestFiles(dropped);
  };

  // বাংলা (#1129 D): "+" মেনুর ছবি/ভিডিও mini-prompt জমা —
  // ছবি: chat image intent-এর বিদ্যমান generate+deliver flow চালু হয় (attachment
  // assistant bubble-এ যায়); ভিডিও: Video Studio-তে seed prefill deep-link
  // (dashboard-action event → executeAppDashboardAction → studio tab)।
  const submitMediaPrompt = () => {
    const prompt = mediaPromptText.trim();
    if (!prompt || !mediaPromptMode) return;
    if (mediaPromptMode === 'image') {
      onSendMessage(isBn ? `একটা ছবি বানাও: ${prompt}` : `Create an image of ${prompt}`);
    } else {
      window.dispatchEvent(
        new CustomEvent('supremeai-dashboard-action', {
          detail: {
            action: 'open_video_studio',
            language: isBn ? 'bn' : 'en',
            payload: JSON.stringify({ idea: prompt }),
          },
        })
      );
    }
    setMediaPromptMode(null);
    setMediaPromptText('');
    setShowAttachMenu(false);
  };

  const insertStarter = (snippet: string) => {
    setInputText((prev) => (prev ? `${prev}\n${snippet}` : snippet));
    setShowAttachMenu(false);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
  };

  return (
    <div
      className="w-full px-2.5 @[480px]/chat:px-4 py-2 @[480px]/chat:py-3 bg-transparent transition-colors"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="@container/input workspace-input-container space-y-2 relative">
        {/* Hidden File Input */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,audio/*,.mp3,.m4a,.wav,.ogg,.webm,.pdf,.csv,.tsv,.docx,.xlsx,.pptx,.zip,.txt,.md,.json,.jsonl,.yaml,.yml,.sql,.ts,.tsx,.js,.jsx,.py,.html,.css,.rs,.go,.sh"
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Active Frontier Mode Pills (Deep research / Dual-model verification) */}
        {(deepResearchMode || isMoaActive) && (
          <div className="flex flex-wrap items-center gap-1.5 px-1">
            {deepResearchMode && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                <Globe className="w-3 h-3" />
                <span>{isBn ? 'ডিপ রিসার্চ চালু' : 'Deep research on'}</span>
                <button
                  type="button"
                  onClick={() => setDeepResearchMode(false)}
                  aria-label="Disable Deep Research"
                  className="ml-0.5 hover:text-amber-500 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {isMoaActive && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="w-3 h-3" />
                <span>{isBn ? 'ডুয়াল-মডেল যাচাই চালু' : 'Dual-model verification on'}</span>
                <button
                  type="button"
                  onClick={() => updateRunSettings({ moaVerify: false })}
                  aria-label="Disable MoA Verification"
                  className="ml-0.5 hover:text-emerald-500 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </div>
        )}

        {/* Idle Frost Overlay — appears after 45s of inactivity when composer is empty */}
        <ChatIdleFrostOverlay
          armed={
            !isStreaming &&
            !isDictating &&
            !isDraggingOver &&
            !inputText.trim() &&
            attachments.length === 0
          }
          onThaw={() => textareaRef.current?.focus()}
        />

        {/* Drag-and-Drop Overlay */}
        {isDraggingOver && (
          <div className="absolute inset-0 z-30 rounded-2xl @[640px]/input:rounded-3xl border-2 border-dashed border-cyan-500 bg-cyan-500/10 backdrop-blur-[2px] flex items-center justify-center pointer-events-none">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900/85 text-cyan-200 text-xs font-medium shadow-md">
              <ImageIcon className="w-3.5 h-3.5 text-cyan-400" />
              <span>{t.attachmentDropHint}</span>
            </div>
          </div>
        )}

        {/* Attachment preview capsules if files/images are loaded */}
        {(attachments.length > 0 || isProcessingAttachment) && (
          <div className="space-y-1.5">
            {attachments.length > 0 &&
              (() => {
                const hasImages = attachments.some((a) => isImageAttachment(a));
                return (
                  <div
                    data-testid="vision-mode-indicator"
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-[11px] text-cyan-700 dark:text-cyan-300"
                    title={hasImages ? t.visionModeInspectingHint : t.fileInspectionHint}
                  >
                    <Eye className="w-3 h-3 text-cyan-500 shrink-0" />
                    <span className="font-semibold">
                      {hasImages ? t.visionModeLabel : t.fileInspectionLabel}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      · {hasImages ? t.visionModeInspectingHint : t.fileInspectionHint}
                    </span>
                  </div>
                );
              })()}
            <div className="flex flex-wrap items-center gap-2">
              {attachments.map((att, idx) => (
                <div
                  key={`${att.name}-${idx}`}
                  className="flex items-center gap-2 p-1.5 px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-300 dark:border-slate-700 max-w-fit shadow-xs animate-in fade-in duration-150"
                >
                  {isImageAttachment(att) && att.data ? (
                    <img
                      src={att.data}
                      alt={att.name}
                      className="w-9 h-9 rounded-md object-cover border border-slate-300 dark:border-slate-600"
                    />
                  ) : isAudioAttachment(att) ? (
                    <AudioLines className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <Paperclip className="w-4 h-4 text-cyan-500" />
                  )}
                  <div className="flex flex-col">
                    <span className="text-xs font-mono font-medium text-slate-800 dark:text-slate-200 truncate max-w-[180px]">
                      {att.name}
                    </span>
                    <span className="text-[10px] text-slate-400">{t.attachedHint}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachments((prev) => prev.filter((_, i) => i !== idx));
                      setAttachmentError(null);
                    }}
                    aria-label={`Remove ${att.name}`}
                    className="p-1 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 hover:text-rose-500 transition-colors ml-0.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {isProcessingAttachment && (
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-500" />
                  <span>{t.attachmentProcessing}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {attachmentError && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300">
            <span className="truncate">{attachmentError}</span>
            <button
              type="button"
              onClick={() => setAttachmentError(null)}
              className="p-0.5 rounded hover:bg-rose-500/20 cursor-pointer shrink-0"
              aria-label="Dismiss attachment error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* বাংলা মন্তব্য: ভয়েস মেসেজ রেকর্ডিং ও ট্রান্সক্রিপশন স্ট্যাটাস বার */}
        {(isDictating || isTranscribingVoice) && (
          <div
            data-testid="voice-recording-banner"
            className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-200 animate-in fade-in duration-150"
          >
            <div className="flex items-center gap-2 min-w-0">
              {isTranscribingVoice ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-500 shrink-0" />
                  <span className="font-medium truncate">
                    {isBn ? 'ভয়েস মেসেজ প্রসেস হচ্ছে…' : 'Transcribing voice message…'}
                  </span>
                </>
              ) : (
                <>
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                  <span className="font-mono font-semibold tabular-nums shrink-0">
                    {formatVoiceDuration(voiceElapsedMs)}
                  </span>
                  <div className="flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                    {[0.35, 0.7, 1, 0.6].map((scale, idx) => (
                      <span
                        key={idx}
                        style={{
                          height: `${Math.max(25, Math.min(100, Math.round((0.22 + voiceLevel * scale) * 100)))}%`,
                        }}
                        className="w-1 rounded-full bg-rose-500 transition-all duration-75"
                      />
                    ))}
                  </div>
                  <span className="truncate text-slate-600 dark:text-slate-300">
                    {voiceInterimText ||
                      (isBn
                        ? 'রেকর্ড হচ্ছে… সরাসরি পাঠাতে Send চাপুন'
                        : 'Recording… Tap Send for voice message or Mic to transcribe')}
                  </span>
                </>
              )}
            </div>
            {isDictating && (
              <button
                type="button"
                data-testid="voice-cancel-btn"
                onClick={cancelVoiceCapture}
                aria-label="Cancel voice recording"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 font-medium cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>{isBn ? 'বাতিল' : 'Cancel'}</span>
              </button>
            )}
          </div>
        )}

        {/* SupremeAI Container-Responsive Input Capsule */}
        <div className="relative rounded-2xl @[640px]/input:rounded-3xl theme-input-surface border shadow-[0_12px_40px_rgba(15,23,42,0.12)] dark:shadow-[0_14px_40px_rgba(0,0,0,0.45)] theme-capsule-focus transition-all p-2 @[520px]/input:p-2.5 flex flex-wrap @[640px]/input:flex-nowrap items-center gap-1.5 @[520px]/input:gap-2">
          {/* Left Controls: + Attach Menu */}
          <div className="order-2 @[640px]/input:order-1 flex items-center shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowAttachMenu(!showAttachMenu)}
                aria-label="Attach files, prompt recipes, and starters"
                title={t.inputOptionsHeader}
                className="relative w-7 h-7 @[520px]/input:w-8 @[520px]/input:h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 hover:bg-slate-200/80 dark:hover:bg-slate-700/80 text-slate-600 dark:text-slate-300"
              >
                <Plus className="w-3.5 h-3.5 @[520px]/input:w-4 @[520px]/input:h-4" />
              </button>

              {/* Streamlined + Menu */}
              {showAttachMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowAttachMenu(false)} />
                  <div className="absolute left-0 bottom-full mb-2 w-64 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-40 p-2 space-y-1 text-xs">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {t.inputOptionsHeader}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        fileInputRef.current?.click();
                        setShowAttachMenu(false);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer font-medium"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                      <span>{t.uploadFileOption}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="menu-create-image"
                      onClick={() =>
                        setMediaPromptMode(mediaPromptMode === 'image' ? null : 'image')
                      }
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer font-medium ${mediaPromptMode === 'image' ? 'bg-cyan-50 dark:bg-cyan-500/10' : ''}`}
                    >
                      <ImagePlus className="w-3.5 h-3.5 text-pink-500 shrink-0" />
                      <span>{t.createImageOption}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="menu-create-video"
                      onClick={() =>
                        setMediaPromptMode(mediaPromptMode === 'video' ? null : 'video')
                      }
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer font-medium ${mediaPromptMode === 'video' ? 'bg-cyan-50 dark:bg-cyan-500/10' : ''}`}
                    >
                      <Clapperboard className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                      <span>{t.createVideoOption}</span>
                    </button>
                    {mediaPromptMode && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          submitMediaPrompt();
                        }}
                        className="flex items-center gap-1.5 px-1 pt-1"
                      >
                        <input
                          autoFocus
                          type="text"
                          value={mediaPromptText}
                          onChange={(e) => setMediaPromptText(e.target.value)}
                          placeholder={
                            mediaPromptMode === 'image'
                              ? t.createImagePromptPlaceholder
                              : t.createVideoPromptPlaceholder
                          }
                          className="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1.5 text-slate-700 dark:text-slate-200 outline-none focus-visible:outline-2 focus-visible:outline-cyan-500"
                        />
                        <button
                          type="submit"
                          disabled={!mediaPromptText.trim()}
                          className="rounded-md bg-cyan-600 px-2.5 py-1.5 font-medium text-white hover:bg-cyan-500 disabled:opacity-40 cursor-pointer shrink-0"
                        >
                          {t.createMediaSubmit}
                        </button>
                      </form>
                    )}
                    <details className="border-t border-slate-100 dark:border-slate-700/60 pt-1">
                      <summary className="px-2.5 py-2 rounded-lg cursor-pointer font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-cyan-500">
                        {t.wsMoreOptions}
                      </summary>
                      <button
                        type="button"
                        data-testid="toggle-deep-research"
                        onClick={() => {
                          setDeepResearchMode((prev) => !prev);
                          setShowAttachMenu(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-between gap-2 cursor-pointer font-medium ${
                          deepResearchMode
                            ? 'text-amber-600 dark:text-amber-300 bg-amber-500/10'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Globe className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span>{isBn ? 'ডিপ রিসার্চ' : 'Deep research'}</span>
                        </span>
                        <span className="text-[10px] font-mono uppercase">
                          {deepResearchMode ? 'ON' : 'OFF'}
                        </span>
                      </button>
                      <button
                        type="button"
                        data-testid="toggle-moa-verify"
                        onClick={() => {
                          updateRunSettings({ moaVerify: !isMoaActive });
                          setShowAttachMenu(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-between gap-2 cursor-pointer font-medium ${
                          isMoaActive
                            ? 'text-emerald-600 dark:text-emerald-300 bg-emerald-500/10'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          <span>{isBn ? 'ডুয়াল-মডেল যাচাই' : 'Dual-model verification'}</span>
                        </span>
                        <span className="text-[10px] font-mono uppercase">
                          {isMoaActive ? 'ON' : 'OFF'}
                        </span>
                      </button>
                      {onOpenPromptLibrary && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenPromptLibrary();
                            setShowAttachMenu(false);
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer font-medium"
                        >
                          <BookOpen className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                          <span>{t.browseRecipesOption}</span>
                        </button>
                      )}

                      <div className="border-t border-slate-100 dark:border-slate-700/60 my-1 pt-1" />
                      <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        {t.quickStartersHeader}
                      </div>
                      <button
                        type="button"
                        onClick={() => insertStarter(t.starterBuildAppPrompt)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer"
                      >
                        <Wand2 className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                        <span>{t.starterBuildAppTitle}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => insertStarter(t.starterResearchPrompt)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer"
                      >
                        <Search className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span>{t.starterResearchTitle}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => insertStarter(t.starterAnalyzePrompt)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer"
                      >
                        <Lightbulb className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>{t.starterAnalyzeTitle}</span>
                      </button>
                    </details>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Text Area — always spans generous width on row 1 when narrow, inline center when wide */}
          <textarea
            id="supremeai-chat-input"
            ref={textareaRef}
            rows={1}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              attachments.length > 0
                ? t.attachmentPlaceholder
                : isLiveVoiceOpen
                  ? t.voicePlaceholder
                  : t.askPlaceholder
            }
            className="order-1 @[640px]/input:order-2 basis-full @[640px]/input:basis-0 @[640px]/input:flex-1 min-w-0 max-h-40 bg-transparent resize-none border-none focus:outline-none text-base @[520px]/input:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 px-2 py-1 leading-relaxed"
          />

          {/* Right Controls: Mic Dictation + Unified JARVIS Voice + Task Action & Send */}
          <div className="order-3 ml-auto @[640px]/input:ml-0 flex items-center gap-1 @[520px]/input:gap-1.5 shrink-0 pr-0.5">
            <button
              type="button"
              onClick={() => void toggleDictation()}
              disabled={isTranscribingVoice}
              aria-label={
                isDictating ? 'Stop and transcribe voice' : 'Record voice message or dictate'
              }
              aria-pressed={isDictating}
              title={
                isDictating
                  ? isBn
                    ? 'রেকর্ড থামিয়ে টেক্সটে রূপান্তর করুন'
                    : 'Stop & transcribe to text'
                  : isBn
                    ? 'ভয়েস মেসেজ / ভয়েস টাইপিং (বাংলা ও ইংরেজি)'
                    : 'Voice Message / Dictation (BN & EN)'
              }
              data-testid="mic-dictation-toggle"
              className={`w-7 h-7 @[520px]/input:w-8 @[520px]/input:h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-40 ${
                isDictating
                  ? 'bg-rose-500/20 text-rose-500 border border-rose-500/40 animate-pulse'
                  : 'hover:bg-slate-200/80 dark:hover:bg-slate-700/80 text-slate-500 dark:text-slate-300'
              }`}
            >
              {isTranscribingVoice ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-500" />
              ) : isDictating ? (
                <MicOff className="w-3.5 h-3.5" />
              ) : (
                <Mic className="w-3.5 h-3.5" />
              )}
            </button>

            {/* বাংলা মন্তব্য: একক JARVIS বাটন — অন করলে ভয়েস ও টাস্ক অটোমেশন দুটোই চালু হয়, অফ করলে দুটোই বন্ধ হয়। */}
            {(onToggleJarvis || onOpenLiveVoice) && (
              <button
                type="button"
                onClick={() => {
                  if (onToggleJarvis) {
                    onToggleJarvis();
                  } else if (onOpenLiveVoice) {
                    onOpenLiveVoice();
                  }
                }}
                aria-label={isJarvisOrVoiceActive ? t.jarvisDisableTooltip : t.jarvisEnableTooltip}
                aria-pressed={isJarvisOrVoiceActive}
                title={isJarvisOrVoiceActive ? t.jarvisDisableTooltip : t.jarvisEnableTooltip}
                data-testid="jarvis-toggle"
                className={`inline-flex items-center gap-1.5 px-3 py-1 @[520px]/input:py-1.5 rounded-full border text-[11px] @[520px]/input:text-xs font-semibold transition-all cursor-pointer shrink-0 ${
                  isJarvisOrVoiceActive
                    ? 'theme-btn-primary border-transparent shadow-xs'
                    : 'theme-accent-active hover:brightness-105'
                }`}
              >
                <Bot
                  className={`w-3.5 h-3.5 shrink-0 ${isJarvisOrVoiceActive ? 'animate-pulse' : ''}`}
                  aria-hidden="true"
                />
                {isJarvisOrVoiceActive && (
                  <AudioLines className="w-3.5 h-3.5 shrink-0 text-cyan-400 animate-pulse" />
                )}
                <span className="whitespace-nowrap">
                  {isJarvisOrVoiceActive ? t.jarvisOnBtn : t.jarvisBtn}
                </span>
              </button>
            )}

            {/* Submit / Stop button */}
            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                aria-label="Stop generating"
                className="w-7 h-7 @[520px]/input:w-8 @[520px]/input:h-8 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center transition-colors cursor-pointer shadow-xs"
              >
                <Square className="w-3.5 h-3.5 fill-white" />
              </button>
            ) : (
              <button
                type="button"
                data-testid="chat-send-btn"
                onClick={() => handleSubmit()}
                disabled={
                  (!isDictating && !inputText.trim() && attachments.length === 0) ||
                  isProcessingAttachment ||
                  isTranscribingVoice
                }
                aria-label={isDictating ? 'Send voice message' : 'Send prompt'}
                title={isDictating ? (isBn ? 'ভয়েস মেসেজ পাঠান' : 'Send voice message') : undefined}
                className={`w-7 h-7 @[520px]/input:w-8 @[520px]/input:h-8 rounded-full disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer transition-colors ${
                  isDictating
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-xs'
                    : 'theme-btn-primary'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
