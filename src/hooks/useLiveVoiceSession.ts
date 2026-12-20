import { useState, useRef, useCallback, useEffect } from 'react';
import { ensureAndroidMicrophonePermission } from '../utils/voiceMessageRecorder';
import { useSpeechHighlightStore } from '../stores/useSpeechHighlightStore';
import { ttsService } from '../services/ttsService';
import { isBanglaAppLanguage } from '../utils/appLanguage';
import {
  loadVoicePreference,
  saveVoicePreference,
  VOICE_AVATAR_SYNC_EVENT,
} from '../utils/hologramAvatar';
import {
  type BanglaAccentId,
  clampMicInputGain,
  clampVoicePitch,
  computeScaledRms,
  loadBanglaAccentPreference,
  loadMicInputGainPreference,
  loadVoicePitchPreference,
  normalizeBanglaAccent,
  saveMicInputGainPreference,
} from '../utils/speechUtils';
import { logger } from '../utils/logger';
import type { AppLanguage } from '../types';
import { buildSpeechControlConfirmation, type SpeechControlCommand } from '../shared/voiceIntent';
import { safeStorage } from '../utils/safeStorage';
import { secureRandomToken } from '../utils/secureRandom';
import {
  applyMicGain,
  base64Pcm16ToFloat32,
  float32ToBase64Pcm16,
  LIVE_VOICE_OPTIONS,
  resampleFloat32,
  resolveLiveVoiceWebSocketUrl,
  type LiveServerMessage,
  type LiveSessionStatus,
  type LiveTranscriptItem,
  type LiveVisionMode,
  type LiveVoiceName,
  type UseLiveVoiceSessionOptions,
} from './voiceSession/audioGraph';
import { useTtsFallbackPlayback } from './voiceSession/ttsPlayback';
import { useVisionShareController } from './voiceSession/visionShare';

export {
  LIVE_VOICE_OPTIONS,
  resolveLiveVoiceWebSocketUrl,
  type LiveSessionStatus,
  type LiveTranscriptItem,
  type LiveVisionMode,
  type LiveVoiceName,
  type UseLiveVoiceSessionOptions,
};

export function useLiveVoiceSession({
  systemInstruction,
  language = 'en',
  onTurnCommitted,
}: UseLiveVoiceSessionOptions = {}) {
  const [status, setStatus] = useState<LiveSessionStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const [hasMicrophone, setHasMicrophone] = useState<boolean>(true);
  const [voiceName, setVoiceNameState] = useState<LiveVoiceName>(
    () => ttsService.getConfig().voicePersona
  );
  const [inputGain, setInputGainState] = useState<number>(() => loadMicInputGainPreference());
  const [voicePitch, setVoicePitchState] = useState<number>(() => ttsService.getConfig().pitch);
  const [banglaAccent, setBanglaAccentState] = useState<BanglaAccentId>(
    () => ttsService.getConfig().banglaAccent
  );
  const [isMuted, setIsMuted] = useState(false);

  const setVoiceName = useCallback((next: LiveVoiceName) => {
    setVoiceNameState(next);
    const updated = ttsService.setVoicePersona(next);
    saveVoicePreference(updated.voicePersona);
  }, []);

  const inputGainRef = useRef<number>(inputGain);
  inputGainRef.current = inputGain;

  const voicePitchRef = useRef<number>(voicePitch);
  voicePitchRef.current = voicePitch;

  const banglaAccentRef = useRef<BanglaAccentId>(banglaAccent);
  banglaAccentRef.current = banglaAccent;

  const setInputGain = useCallback((nextGain: number) => {
    const safe = clampMicInputGain(nextGain);
    inputGainRef.current = safe;
    setInputGainState(safe);
    saveMicInputGainPreference(safe);
  }, []);

  const setVoicePitch = useCallback((nextPitch: number) => {
    const safe = clampVoicePitch(nextPitch);
    voicePitchRef.current = safe;
    setVoicePitchState(safe);
    ttsService.setPitch(safe);
  }, []);

  const setBanglaAccent = useCallback((nextAccent: BanglaAccentId) => {
    const safe = normalizeBanglaAccent(nextAccent);
    banglaAccentRef.current = safe;
    setBanglaAccentState(safe);
    ttsService.setBanglaAccent(safe);
  }, []);

  useEffect(() => {
    const applyTtsConfig = () => {
      const cfg = ttsService.getConfig();
      setVoiceNameState((prev) => (prev === cfg.voicePersona ? prev : cfg.voicePersona));
      voicePitchRef.current = cfg.pitch;
      setVoicePitchState((prev) => (prev === cfg.pitch ? prev : cfg.pitch));
      banglaAccentRef.current = cfg.banglaAccent;
      setBanglaAccentState((prev) => (prev === cfg.banglaAccent ? prev : cfg.banglaAccent));
      languageRef.current = cfg.language;
    };
    const unsubscribe = ttsService.subscribe(() => {
      applyTtsConfig();
    });
    const onSync = () => {
      const savedGain = loadMicInputGainPreference();
      setInputGainState((prev) => (prev === savedGain ? prev : savedGain));
      const savedVoice = loadVoicePreference();
      const savedPitch = loadVoicePitchPreference();
      const savedAccent = loadBanglaAccentPreference();
      setVoiceNameState((prev) => (prev === savedVoice ? prev : savedVoice));
      voicePitchRef.current = savedPitch;
      setVoicePitchState((prev) => (prev === savedPitch ? prev : savedPitch));
      banglaAccentRef.current = savedAccent;
      setBanglaAccentState((prev) => (prev === savedAccent ? prev : savedAccent));
    };
    window.addEventListener(VOICE_AVATAR_SYNC_EVENT, onSync);
    return () => {
      unsubscribe();
      window.removeEventListener(VOICE_AVATAR_SYNC_EVENT, onSync);
    };
  }, []);
  const [transcripts, setTranscripts] = useState<LiveTranscriptItem[]>([]);
  const [liveUserText, setLiveUserText] = useState('');
  const [liveModelText, setLiveModelText] = useState('');

  // Mutable refs for real-time audio callbacks (avoids stale closures & 60fps React renders)
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const muteGainRef = useRef<GainNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);

  const isMutedRef = useRef<boolean>(isMuted);
  isMutedRef.current = isMuted;

  const voiceRef = useRef<LiveVoiceName>(voiceName);
  voiceRef.current = voiceName;

  const systemInstructionRef = useRef<string | undefined>(systemInstruction);
  systemInstructionRef.current = systemInstruction;

  const languageRef = useRef<AppLanguage>(language);
  languageRef.current = language;

  const onTurnCommittedRef = useRef(onTurnCommitted);
  onTurnCommittedRef.current = onTurnCommitted;

  const pendingUserTextRef = useRef<string>('');
  const pendingModelTextRef = useRef<string>('');
  const queuedTextPromptsRef = useRef<string[]>([]);
  const isLiveReadyRef = useRef<boolean>(false);
  const ttsPulseTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const ttsAnalyserRafRef = useRef<number | null>(null);
  const ttsGenerationRef = useRef<number>(0);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const activeHtmlAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeBlobUrlsRef = useRef<Set<string>>(new Set());
  const levelsRef = useRef<{ input: number; output: number }>({ input: 0, output: 0 });
  const teardownGuardRef = useRef<boolean>(false);

  const flushPendingTurn = useCallback((meta?: { fromTeardown?: boolean }) => {
    const uText = pendingUserTextRef.current.trim();
    const mText = pendingModelTextRef.current.trim();
    if (!uText && !mText) return;

    const now = Date.now();
    const additions: LiveTranscriptItem[] = [];
    if (uText) {
      additions.push({
        id: `live_u_${now}_${secureRandomToken(4)}`,
        role: 'user',
        text: uText,
        timestamp: now,
      });
    }
    if (mText) {
      additions.push({
        id: `live_m_${now + 1}_${secureRandomToken(4)}`,
        role: 'assistant',
        text: mText,
        timestamp: now + 1,
      });
    }

    pendingUserTextRef.current = '';
    pendingModelTextRef.current = '';
    setLiveUserText('');
    setLiveModelText('');
    setTranscripts((prev) => [...prev, ...additions]);

    if (onTurnCommittedRef.current) {
      onTurnCommittedRef.current(uText, mText, voiceRef.current, meta);
    }
  }, []);

  const stopAllPlayback = useCallback(() => {
    useSpeechHighlightStore.getState().clear();
    ttsGenerationRef.current += 1;
    if (ttsAbortRef.current) {
      try {
        ttsAbortRef.current.abort();
      } catch (error) {
        logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
      }
      ttsAbortRef.current = null;
    }
    if (ttsAnalyserRafRef.current !== null) {
      cancelAnimationFrame(ttsAnalyserRafRef.current);
      ttsAnalyserRafRef.current = null;
    }
    if (ttsPulseTimerRef.current) {
      clearInterval(ttsPulseTimerRef.current);
      ttsPulseTimerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      activeUtteranceRef.current = null;
      try {
        window.speechSynthesis.cancel();
      } catch (error) {
        logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
      }
    }
    if (activeHtmlAudioRef.current) {
      try {
        activeHtmlAudioRef.current.onended = null;
        activeHtmlAudioRef.current.onerror = null;
        activeHtmlAudioRef.current.pause();
        activeHtmlAudioRef.current.src = '';
      } catch (error) {
        logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
      }
      activeHtmlAudioRef.current = null;
    }
    for (const url of activeBlobUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch (error) {
        logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
      }
    }
    activeBlobUrlsRef.current.clear();
    for (const src of activeSourcesRef.current) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore stopped source errors
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    levelsRef.current.output = 0;
  }, []);

  // Synchronously create/resume AudioContext inside user-gesture stack (critical for cross-origin iframes)
  const ensureUnlockedOutputContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!outputCtxRef.current || outputCtxRef.current.state === 'closed') {
      outputCtxRef.current = new AudioCtx();
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }
    const ctx = outputCtxRef.current;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }, []);

  const cleanupMediaAndSocket = useCallback(
    (preserveError: boolean = false) => {
      teardownGuardRef.current = true;
      isLiveReadyRef.current = false;
      queuedTextPromptsRef.current = [];

      flushPendingTurn({ fromTeardown: true });
      stopAllPlayback();

      if (processorRef.current) {
        try {
          processorRef.current.onaudioprocess = null;
          processorRef.current.disconnect();
        } catch (error) {
          logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
        }
        processorRef.current = null;
      }
      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.disconnect();
        } catch (error) {
          logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
        }
        sourceNodeRef.current = null;
      }
      if (muteGainRef.current) {
        try {
          muteGainRef.current.disconnect();
        } catch (error) {
          logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
        }
        muteGainRef.current = null;
      }
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          try {
            track.stop();
          } catch (error) {
            logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
          }
        }
        streamRef.current = null;
      }
      if (inputCtxRef.current) {
        inputCtxRef.current.close().catch(() => {});
        inputCtxRef.current = null;
      }
      if (outputCtxRef.current) {
        outputCtxRef.current.close().catch(() => {});
        outputCtxRef.current = null;
      }
      if (wsRef.current) {
        const ws = wsRef.current;
        wsRef.current = null;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          try {
            ws.close();
          } catch (error) {
            logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
          }
        }
      }

      levelsRef.current = { input: 0, output: 0 };
      if (!preserveError) {
        setStatus('idle');
        setMicNotice(null);
      }
    },
    [flushPendingTurn, stopAllPlayback]
  );

  const playAudioChunk = useCallback((base64Pcm: string) => {
    const outputCtx = outputCtxRef.current;
    if (!outputCtx) return;
    if (outputCtx.state === 'suspended') {
      outputCtx.resume().catch(() => {});
    }

    const float32 = base64Pcm16ToFloat32(base64Pcm);
    if (float32.length === 0) return;

    levelsRef.current.output = computeScaledRms(float32, 1.0);

    const audioBuffer = outputCtx.createBuffer(1, float32.length, 24000);
    audioBuffer.getChannelData(0).set(float32);

    const source = outputCtx.createBufferSource();
    source.buffer = audioBuffer;
    const safePitch = clampVoicePitch(voicePitchRef.current);
    const detuneCents =
      Math.abs(safePitch - 1.0) > 0.02
        ? Math.max(-500, Math.min(500, Math.round(1200 * Math.log2(safePitch))))
        : 0;
    if (detuneCents !== 0 && 'detune' in source) {
      source.detune.value = detuneCents;
    }
    source.connect(outputCtx.destination);

    const effectiveRate = detuneCents !== 0 ? Math.pow(2, detuneCents / 1200) : 1;
    const now = outputCtx.currentTime;
    const startAt = Math.max(now, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + audioBuffer.duration / effectiveRate;

    activeSourcesRef.current.add(source);
    setStatus('speaking');

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        levelsRef.current.output = 0;
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          setStatus(isMutedRef.current ? 'muted' : 'listening');
        }
      }
    };

    source.start(startAt);
  }, []);

  const connect = useCallback(
    async (overrideVoice?: LiveVoiceName) => {
      cleanupMediaAndSocket(false);
      teardownGuardRef.current = false;

      const selectedVoice = overrideVoice || voiceRef.current;
      if (overrideVoice) {
        setVoiceName(overrideVoice);
        voiceRef.current = overrideVoice;
      }

      setError(null);
      setMicNotice(null);
      setStatus('connecting');

      try {
        // Synchronously unlock AudioContext during user gesture before mic/async calls
        const outputCtx = ensureUnlockedOutputContext();
        if (!outputCtx) {
          throw new Error('Web Audio API is unavailable in this browser.');
        }
        if (outputCtx.state === 'suspended') {
          await outputCtx.resume().catch(() => {});
        }
        nextStartTimeRef.current = outputCtx.currentTime;

        // বাংলা মন্তব্য (root-fix): bn-raj/bn-ctg ইত্যাদিও বাংলা — নোটিশ বাংলায় থাকবে।
        const isBnLang = isBanglaAppLanguage(languageRef.current);
        // Probe microphone non-fatally: if no hardware mic exists ("Requested device not found"),
        // keep the Live Voice Avatar session connected in audio-playback + text-input mode!
        let stream: MediaStream | null = null;
        const micPermissionGranted = await ensureAndroidMicrophonePermission();
        if (!micPermissionGranted) {
          setMicNotice(
            isBnLang
              ? 'মাইক্রোফোন অনুমতি বন্ধ আছে — নিচে লিখুন, অবতার বাংলায় উত্তর শোনাবে।'
              : 'Microphone access blocked — type below for avatar voice replies.'
          );
        } else if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            });
          } catch (micErr: unknown) {
            const errName = micErr instanceof DOMException ? micErr.name : '';
            if (errName === 'OverconstrainedError') {
              try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: true });
              } catch (fallbackErr: unknown) {
                stream = null;
                const fbName = fallbackErr instanceof DOMException ? fallbackErr.name : '';
                setMicNotice(
                  isBnLang
                    ? fbName === 'NotAllowedError'
                      ? 'মাইক্রোফোন অনুমতি বন্ধ আছে — নিচে লিখুন, অবতার বাংলায় উত্তর শোনাবে।'
                      : 'মাইক্রোফোন পাওয়া যায়নি — নিচে লিখে ভয়েস উত্তর শুনুন।'
                    : fbName === 'NotAllowedError'
                      ? 'Microphone access blocked — type below for avatar voice replies.'
                      : 'No microphone detected — type below to converse with voice playback.'
                );
              }
            } else {
              stream = null;
              setMicNotice(
                isBnLang
                  ? errName === 'NotAllowedError'
                    ? 'মাইক্রোফোন অনুমতি বন্ধ আছে — নিচে লিখুন, অবতার বাংলায় উত্তর শোনাবে।'
                    : 'মাইক্রোফোন পাওয়া যায়নি — নিচে লিখে ভয়েস উত্তর শুনুন।'
                  : errName === 'NotAllowedError'
                    ? 'Microphone access blocked — type below for avatar voice replies.'
                    : 'No microphone detected — type below to converse with voice playback.'
              );
            }
          }
        } else {
          setMicNotice(
            isBnLang
              ? 'এই ব্রাউজারে মাইক্রোফোন সাপোর্ট নেই — নিচে লিখে ভয়েস উত্তর শুনুন।'
              : 'Microphone unavailable in this browser — type below for avatar voice replies.'
          );
        }

        if (teardownGuardRef.current) {
          if (stream) for (const t of stream.getTracks()) t.stop();
          return;
        }

        const micAvailable = Boolean(stream);
        setHasMicrophone(micAvailable);
        if (!micAvailable) {
          isMutedRef.current = true;
          setIsMuted(true);
        } else {
          isMutedRef.current = false;
          setIsMuted(false);
        }

        const storedToken =
          typeof window !== 'undefined'
            ? (safeStorage.getItem('supremeai_access_token') || '').trim()
            : '';
        const wsUrl = resolveLiveVoiceWebSocketUrl();
        const wsProtocols = storedToken
          ? ['supremeai-v1', `bearer.${storedToken}`]
          : ['supremeai-v1'];
        const ws = new WebSocket(wsUrl, wsProtocols);
        wsRef.current = ws;

        if (stream) {
          streamRef.current = stream;
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const inputCtx = new AudioCtx();
          await inputCtx.resume().catch(() => {});
          inputCtxRef.current = inputCtx;

          const source = inputCtx.createMediaStreamSource(stream);
          const processor = inputCtx.createScriptProcessor(2048, 1, 1);
          const silentGain = inputCtx.createGain();
          silentGain.gain.value = 0;

          source.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(inputCtx.destination);

          sourceNodeRef.current = source;
          processorRef.current = processor;
          muteGainRef.current = silentGain;

          processor.onaudioprocess = (event) => {
            const activeWs = wsRef.current;
            if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return;

            if (isMutedRef.current) {
              levelsRef.current.input = 0;
              return;
            }

            const rawInput = event.inputBuffer.getChannelData(0);
            const activeGain = clampMicInputGain(inputGainRef.current);
            levelsRef.current.input = computeScaledRms(rawInput, activeGain);

            const pcm16k = resampleFloat32(rawInput, inputCtx.sampleRate, 16000);
            const gainedPcm = applyMicGain(pcm16k, activeGain);
            const base64Audio = float32ToBase64Pcm16(gainedPcm);
            activeWs.send(JSON.stringify({ type: 'audio', data: base64Audio }));
          };
        }

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'init',
              voiceName: selectedVoice,
              systemInstruction: systemInstructionRef.current || '',
              language: languageRef.current || 'en',
              pitch: voicePitchRef.current,
              accent: banglaAccentRef.current,
            })
          );
        };

        ws.onmessage = (event) => {
          let msg: LiveServerMessage;
          try {
            msg = JSON.parse(event.data);
          } catch {
            return;
          }

          if (msg.type === 'connected' || msg.type === 'setup_complete') {
            isLiveReadyRef.current = true;
            setStatus(isMutedRef.current ? 'muted' : 'listening');
            if (queuedTextPromptsRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
              const queued = [...queuedTextPromptsRef.current];
              queuedTextPromptsRef.current = [];
              for (const qText of queued) {
                ws.send(JSON.stringify({ type: 'text', text: qText }));
              }
            }
          } else if (msg.type === 'audio' && typeof msg.data === 'string') {
            playAudioChunk(msg.data);
          } else if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
            pendingUserTextRef.current += msg.text;
            setLiveUserText(pendingUserTextRef.current);
          } else if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
            pendingModelTextRef.current += msg.text;
            setLiveModelText(pendingModelTextRef.current);
          } else if (msg.type === 'interrupted') {
            stopAllPlayback();
            flushPendingTurn();
            setStatus(isMutedRef.current ? 'muted' : 'listening');
          } else if (msg.type === 'turn_complete') {
            flushPendingTurn();
            if (activeSourcesRef.current.size === 0) {
              setStatus(isMutedRef.current ? 'muted' : 'listening');
            }
          } else if (msg.type === 'error') {
            const errMsg = String(msg.message || 'Live API error.');
            setError(errMsg);
            setStatus('error');
            cleanupMediaAndSocket(true);
          } else if (msg.type === 'closed') {
            cleanupMediaAndSocket(false);
          }
        };

        ws.onerror = () => {
          setError('WebSocket connection error while talking to SupremeAI Live service.');
          setStatus('error');
          cleanupMediaAndSocket(true);
        };

        ws.onclose = () => {
          if (!teardownGuardRef.current) {
            cleanupMediaAndSocket(false);
          }
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unable to start voice conversation.';
        setError(message);
        setStatus('error');
        cleanupMediaAndSocket(true);
      }
    },
    [
      cleanupMediaAndSocket,
      ensureUnlockedOutputContext,
      flushPendingTurn,
      playAudioChunk,
      setVoiceName,
      stopAllPlayback,
    ]
  );

  const disconnect = useCallback(() => {
    setError(null);
    cleanupMediaAndSocket(false);
  }, [cleanupMediaAndSocket]);

  const toggleMute = useCallback(() => {
    if (!hasMicrophone) {
      setMicNotice('No microphone detected on this device. Type below or attach a microphone.');
      return;
    }
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      if (next) {
        levelsRef.current.input = 0;
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'audio_end' }));
        }
        if (activeSourcesRef.current.size === 0) {
          setStatus('muted');
        }
      } else if (
        wsRef.current?.readyState === WebSocket.OPEN &&
        activeSourcesRef.current.size === 0
      ) {
        setStatus('listening');
      }
      return next;
    });
  }, [hasMicrophone]);

  const sendTextPrompt = useCallback(
    (text: string, options?: { recordUserTranscript?: boolean }): boolean => {
      const trimmed = text.trim();
      const ws = wsRef.current;
      if (
        !trimmed ||
        !ws ||
        (ws.readyState !== WebSocket.OPEN && ws.readyState !== WebSocket.CONNECTING)
      ) {
        return false;
      }

      stopAllPlayback();
      const now = Date.now();
      if (options?.recordUserTranscript !== false) {
        setTranscripts((prev) => [
          ...prev,
          {
            id: `live_txt_${now}`,
            role: 'user',
            text: trimmed,
            timestamp: now,
          },
        ]);
      }

      if (isLiveReadyRef.current && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'text', text: trimmed }));
      } else {
        queuedTextPromptsRef.current.push(trimmed);
      }
      return true;
    },
    [stopAllPlayback]
  );

  const { speakFallbackText } = useTtsFallbackPlayback({
    wsRef,
    isMutedRef,
    voiceRef,
    voicePitchRef,
    banglaAccentRef,
    languageRef,
    ttsPulseTimerRef,
    ttsAnalyserRafRef,
    ttsGenerationRef,
    ttsAbortRef,
    activeUtteranceRef,
    activeHtmlAudioRef,
    activeBlobUrlsRef,
    activeSourcesRef,
    levelsRef,
    setStatus,
    stopAllPlayback,
    ensureUnlockedOutputContext,
  });

  const interruptPlayback = useCallback(() => {
    stopAllPlayback();
    flushPendingTurn();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      setStatus(isMutedRef.current ? 'muted' : 'listening');
    }
  }, [flushPendingTurn, stopAllPlayback]);

  const clearTranscripts = useCallback(() => {
    pendingUserTextRef.current = '';
    pendingModelTextRef.current = '';
    setLiveUserText('');
    setLiveModelText('');
    setTranscripts([]);
  }, []);

  const { visionMode, latestVisionDataUrl, toggleVisionShare, stopVisionShare } =
    useVisionShareController(wsRef);

  useEffect(() => {
    return () => {
      stopVisionShare();
      cleanupMediaAndSocket(false);
    };
  }, [cleanupMediaAndSocket, stopVisionShare]);

  /**
   * বাংলা মন্তব্য: ভয়েসে "একটু আস্তে বলো" / "আরো জোরে বলো" বললে TTS-এর পিচ-ভিত্তিক
   * ডেলিভারি সূক্ষ্মভাবে বদলায় (0.06 ধাপ, clampVoicePitch-এর সীমার ভেতরে) — নতুন কোনো
   * সমান্তরাল state না রেখে বিদ্যমান voicePitch-ই ব্যবহার করা হয় (DRY)।
   */
  const applySpeechControl = useCallback(
    (control: SpeechControlCommand): string | null => {
      switch (control) {
        case 'slower':
          setVoicePitch(clampVoicePitch(voicePitchRef.current - 0.06));
          break;
        case 'faster':
          setVoicePitch(clampVoicePitch(voicePitchRef.current + 0.06));
          break;
        case 'louder':
          setVoicePitch(clampVoicePitch(voicePitchRef.current + 0.04));
          break;
        case 'quieter':
          setVoicePitch(clampVoicePitch(voicePitchRef.current - 0.04));
          break;
        default:
          break;
      }
      // বাংলা মন্তব্য: কনফার্মেশন-বাক্য shared ভয়েস-লেয়ার থেকে — অ্যাপ-ভাষা অনুসরণ করে।
      return buildSpeechControlConfirmation(control, languageRef.current);
    },
    [setVoicePitch]
  );

  return {
    status,
    error,
    micNotice,
    hasMicrophone,
    voiceName,
    setVoiceName,
    inputGain,
    setInputGain,
    voicePitch,
    setVoicePitch,
    banglaAccent,
    setBanglaAccent,
    isMuted,
    toggleMute,
    visionMode,
    latestVisionDataUrl,
    toggleVisionShare,
    stopVisionShare,
    transcripts,
    liveUserText,
    liveModelText,
    levelsRef,
    connect,
    disconnect,
    sendTextPrompt,
    speakFallbackText,
    interruptPlayback,
    clearTranscripts,
    applySpeechControl,
  };
}
