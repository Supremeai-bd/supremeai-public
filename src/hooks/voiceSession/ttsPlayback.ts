import { useCallback } from 'react';
import { resolveApiUrl } from '../../config/env';
import { nativeOrBrowserFetch } from '../../bridge/platform';
import { ttsService } from '../../services/ttsService';
import {
  type BanglaAccentId,
  buildClientDirectTtsUrl,
  chunkSpeechSegment,
  clampVoicePitch,
  computeScaledRms,
  detectBengaliOrBanglish,
  pickNativeSpeechVoice,
  resolveSpeechUtteranceTarget,
  sanitizeSpeechText,
  splitByScriptSegments,
  type TtsAudioChunk,
} from '../../utils/speechUtils';
import { logger } from '../../utils/logger';
import { useSpeechHighlightStore } from '../../stores/useSpeechHighlightStore';
import {
  TTS_INTL_VOICES,
  isIntlTtsLanguage,
  normalizeTtsLanguage,
} from '../../shared/ttsLanguages';
import type { AppLanguage } from '../../types';
import { waitForBrowserVoices, type LiveSessionStatus, type LiveVoiceName } from './audioGraph';

/**
 * Server TTS responses carry audio only — reconstruct the same client-side split
 * to map each audio chunk back to its source text (read-aloud highlighting).
 * Returns null entries when the split cannot be trusted (chunk-count mismatch).
 */
function mapServerChunkSegments(clean: string, chunkCount: number): Array<string | null> {
  if (chunkCount <= 1) return [clean];
  const pieces = splitByScriptSegments(clean).flatMap((seg) => chunkSpeechSegment(seg.text, 175));
  if (pieces.length === chunkCount) return pieces;
  return Array.from({ length: chunkCount }, () => null);
}

export interface TtsPlaybackDeps {
  wsRef: React.MutableRefObject<WebSocket | null>;
  isMutedRef: React.MutableRefObject<boolean>;
  voiceRef: React.MutableRefObject<LiveVoiceName>;
  voicePitchRef: React.MutableRefObject<number>;
  banglaAccentRef: React.MutableRefObject<BanglaAccentId>;
  languageRef: React.MutableRefObject<AppLanguage>;
  ttsPulseTimerRef: React.MutableRefObject<ReturnType<typeof setInterval> | null>;
  ttsAnalyserRafRef: React.MutableRefObject<number | null>;
  ttsGenerationRef: React.MutableRefObject<number>;
  ttsAbortRef: React.MutableRefObject<AbortController | null>;
  activeUtteranceRef: React.MutableRefObject<SpeechSynthesisUtterance | null>;
  activeHtmlAudioRef: React.MutableRefObject<HTMLAudioElement | null>;
  activeBlobUrlsRef: React.MutableRefObject<Set<string>>;
  activeSourcesRef: React.MutableRefObject<Set<AudioBufferSourceNode>>;
  levelsRef: React.MutableRefObject<{ input: number; output: number }>;
  setStatus: React.Dispatch<React.SetStateAction<LiveSessionStatus>>;
  stopAllPlayback: () => void;
  ensureUnlockedOutputContext: () => AudioContext | null;
}

export function useTtsFallbackPlayback({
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
}: TtsPlaybackDeps) {
  const restoreVoiceStatusAfterTts = useCallback(
    (genId: number) => {
      if (genId !== ttsGenerationRef.current) return;
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        setStatus(isMutedRef.current ? 'muted' : 'listening');
      } else {
        setStatus('idle');
      }
    },
    [isMutedRef, setStatus, ttsGenerationRef, wsRef]
  );

  const attachHtmlAudioPulse = useCallback(
    (
      audio: HTMLAudioElement,
      base: number,
      amp1: number,
      amp2: number,
      onExtraCleanup?: () => void
    ) => {
      const t0 = performance.now();
      if (ttsPulseTimerRef.current) clearInterval(ttsPulseTimerRef.current);
      ttsPulseTimerRef.current = setInterval(() => {
        const s = (performance.now() - t0) / 1000;
        levelsRef.current.output = base + amp1 * Math.sin(s * 12) + amp2 * Math.cos(s * 19);
      }, 55);
      return () => {
        if (ttsPulseTimerRef.current) {
          clearInterval(ttsPulseTimerRef.current);
          ttsPulseTimerRef.current = null;
        }
        levelsRef.current.output = 0;
        if (activeHtmlAudioRef.current === audio) {
          activeHtmlAudioRef.current = null;
        }
        onExtraCleanup?.();
      };
    },
    [activeHtmlAudioRef, levelsRef, ttsPulseTimerRef]
  );
  // Tier 1 (Default / $0 Cost / 0ms Latency): Browser Native Web Speech API
  const speakTier1Native = useCallback(
    (
      clean: string,
      genId: number,
      voices: SpeechSynthesisVoice[],
      onSilentOrError?: () => void
    ): boolean => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
      if (genId !== ttsGenerationRef.current) return false;

      const scriptSegments = splitByScriptSegments(clean.slice(0, 2000));
      if (scriptSegments.length === 0) return false;

      const utteranceQueue = scriptSegments.flatMap((seg) =>
        chunkSpeechSegment(seg.text, 220).map((chunkText) => ({
          text: chunkText,
          lang: seg.lang,
        }))
      );
      if (utteranceQueue.length === 0) return false;

      const startPulse = () => {
        setStatus('speaking');
        const t0 = performance.now();
        if (ttsPulseTimerRef.current) clearInterval(ttsPulseTimerRef.current);
        ttsPulseTimerRef.current = setInterval(() => {
          const s = (performance.now() - t0) / 1000;
          levelsRef.current.output = 0.42 + 0.28 * Math.sin(s * 12) + 0.16 * Math.cos(s * 19);
        }, 65);
      };

      const finishPulse = () => {
        activeUtteranceRef.current = null;
        if (ttsPulseTimerRef.current) {
          clearInterval(ttsPulseTimerRef.current);
          ttsPulseTimerRef.current = null;
        }
        levelsRef.current.output = 0;
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          setStatus(isMutedRef.current ? 'muted' : 'listening');
        } else {
          setStatus('idle');
        }
      };

      let idx = 0;
      let fallbackTriggered = false;
      const triggerFailover = () => {
        if (fallbackTriggered || genId !== ttsGenerationRef.current || !onSilentOrError)
          return false;
        fallbackTriggered = true;
        finishPulse();
        try {
          window.speechSynthesis.cancel();
        } catch (error) {
          logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
        }
        onSilentOrError();
        return true;
      };

      const speakNext = () => {
        if (genId !== ttsGenerationRef.current || idx >= utteranceQueue.length) {
          // প্রাকৃতিক সমাপ্তি (genId অপরিবর্তিত) — নতুন speak/stop নিজে clear করেছে।
          if (genId === ttsGenerationRef.current) {
            useSpeechHighlightStore.getState().clear();
          }
          finishPulse();
          return;
        }
        const seg = utteranceQueue[idx++];
        useSpeechHighlightStore.getState().setSegment(seg.text);
        // Re-read browser voices dynamically on every chunk in case voices loaded asynchronously
        const liveVoices = window.speechSynthesis.getVoices?.();
        const availableVoices = liveVoices && liveVoices.length > 0 ? liveVoices : voices;

        const activeCfg = ttsService.getConfig();
        const activeLanguage = activeCfg.language || languageRef.current;
        const target = resolveSpeechUtteranceTarget(
          seg.text,
          seg.lang,
          activeLanguage,
          availableVoices,
          activeCfg.voicePersona || voiceRef.current,
          activeCfg.banglaAccent || banglaAccentRef.current
        );

        const utterance = new SpeechSynthesisUtterance(seg.text);
        activeUtteranceRef.current = utterance;
        utterance.lang = target.lang;
        if (target.voice) {
          utterance.voice = target.voice;
        }
        utterance.rate = target.targetScriptLang === 'bn-BD' ? 0.98 : activeCfg.rate;
        utterance.pitch = clampVoicePitch(activeCfg.pitch ?? voicePitchRef.current);
        const startedAt = performance.now();
        utterance.onend = () => {
          if (genId !== ttsGenerationRef.current) {
            finishPulse();
            return;
          }
          // Detect silent-skip bug when OS claims Bengali support but finishes in < 75ms without audio
          const elapsed = performance.now() - startedAt;
          if (
            target.targetScriptLang === 'bn-BD' &&
            seg.text.length > 5 &&
            elapsed < 75 &&
            triggerFailover()
          ) {
            return;
          }
          speakNext();
        };
        utterance.onerror = () => {
          if (genId !== ttsGenerationRef.current) {
            finishPulse();
            return;
          }
          if (triggerFailover()) return;
          speakNext();
        };
        window.speechSynthesis.speak(utterance);
      };

      startPulse();
      speakNext();
      return true;
    },
    []
  );

  // Play an ordered list of encoded TTS audio chunks cleanly (supports Web Audio Analyser + HTMLAudio fail-safe)
  const playEncodedTtsChunks = useCallback(
    async (
      chunks: TtsAudioChunk[],
      genId: number,
      pitchAppliedServerSide: boolean = false,
      segments: Array<string | null> | null = null
    ): Promise<boolean> => {
      if (!chunks || chunks.length === 0 || genId !== ttsGenerationRef.current) return false;

      const ctx = ensureUnlockedOutputContext();
      if (ctx && ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const playSingleViaHtmlAudio = (bytes: Uint8Array, mimeType: string): Promise<boolean> =>
        new Promise((resolve) => {
          if (genId !== ttsGenerationRef.current) {
            resolve(false);
            return;
          }
          const arrayBuf = new Uint8Array(bytes).buffer;
          const blob = new Blob([arrayBuf], { type: mimeType || 'audio/mpeg' });
          const blobUrl = URL.createObjectURL(blob);
          activeBlobUrlsRef.current.add(blobUrl);

          const audio = new Audio(blobUrl);
          activeHtmlAudioRef.current = audio;

          setStatus('speaking');
          const cleanupChunk = attachHtmlAudioPulse(audio, 0.4, 0.28, 0.16, () => {
            activeBlobUrlsRef.current.delete(blobUrl);
            try {
              URL.revokeObjectURL(blobUrl);
            } catch (error) {
              logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
            }
          });

          audio.onended = () => {
            cleanupChunk();
            resolve(true);
          };
          audio.onerror = () => {
            cleanupChunk();
            resolve(false);
          };

          audio.play().catch(() => {
            cleanupChunk();
            resolve(false);
          });
        });

      const playSingleViaWebAudio = async (bytes: Uint8Array): Promise<boolean> => {
        if (!ctx || ctx.state !== 'running' || genId !== ttsGenerationRef.current) return false;
        const audioBuffer = await ctx.decodeAudioData(new Uint8Array(bytes).buffer);
        if (genId !== ttsGenerationRef.current) return false;

        return new Promise<boolean>((resolve) => {
          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          if (!pitchAppliedServerSide) {
            const safePitch = clampVoicePitch(voicePitchRef.current);
            if (Math.abs(safePitch - 1.0) > 0.02 && 'detune' in source) {
              source.detune.value = Math.max(
                -500,
                Math.min(500, Math.round(1200 * Math.log2(safePitch)))
              );
            }
          }
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          const sampleBuf = new Float32Array(analyser.fftSize);

          source.connect(analyser);
          analyser.connect(ctx.destination);

          activeSourcesRef.current.add(source);
          setStatus('speaking');

          const tickLevel = () => {
            if (genId !== ttsGenerationRef.current || activeSourcesRef.current.size === 0) {
              levelsRef.current.output = 0;
              ttsAnalyserRafRef.current = null;
              return;
            }
            analyser.getFloatTimeDomainData(sampleBuf);
            levelsRef.current.output = computeScaledRms(sampleBuf, 1.0);
            ttsAnalyserRafRef.current = requestAnimationFrame(tickLevel);
          };

          source.onended = () => {
            activeSourcesRef.current.delete(source);
            if (ttsAnalyserRafRef.current !== null) {
              cancelAnimationFrame(ttsAnalyserRafRef.current);
              ttsAnalyserRafRef.current = null;
            }
            levelsRef.current.output = 0;
            resolve(true);
          };

          source.start(0);
          ttsAnalyserRafRef.current = requestAnimationFrame(tickLevel);
        });
      };

      let playedAny = false;
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (genId !== ttsGenerationRef.current) break;
        if (!chunk?.audioBase64) continue;
        useSpeechHighlightStore.getState().setSegment(segments?.[i] ?? null);

        const binary = atob(chunk.audioBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }

        let ok: boolean;
        try {
          ok = await playSingleViaWebAudio(bytes);
        } catch {
          ok = false;
        }
        if (!ok && genId === ttsGenerationRef.current) {
          ok = await playSingleViaHtmlAudio(bytes, chunk.mimeType || 'audio/mpeg');
        }
        if (ok) playedAny = true;
      }

      if (genId === ttsGenerationRef.current) {
        useSpeechHighlightStore.getState().clear();
      }
      restoreVoiceStatusAfterTts(genId);
      return playedAny;
    },
    [ensureUnlockedOutputContext, restoreVoiceStatusAfterTts]
  );

  // Client-side direct <audio> fail-safe when both OS voice AND edge endpoint are unavailable
  const playDirectAudioTtsFallback = useCallback(
    async (clean: string, genId: number): Promise<boolean> => {
      if (typeof Audio === 'undefined' || genId !== ttsGenerationRef.current) return false;
      const segments = splitByScriptSegments(clean.slice(0, 1400));
      // বাংলা মন্তব্য: hi/es/… সিলেক্ট থাকলে বাংলা-বহির্ভূত অংশ সেই ভাষার locale-এ (আগে en-US)।
      const activeLang = ttsService.getConfig().language;
      const intlLocale = isIntlTtsLanguage(activeLang)
        ? TTS_INTL_VOICES[normalizeTtsLanguage(activeLang)]?.lang
        : undefined;
      const items: Array<{ text: string; lang: string }> = [];
      for (const seg of segments) {
        const lang = seg.lang === 'en-US' && intlLocale ? intlLocale : seg.lang;
        for (const piece of chunkSpeechSegment(seg.text, 175)) {
          items.push({ text: piece, lang });
        }
      }
      if (items.length === 0) return false;

      let playedAny = false;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (genId !== ttsGenerationRef.current) break;
        useSpeechHighlightStore.getState().setSegment(item.text);
        const ok = await new Promise<boolean>((resolve) => {
          const audio = new Audio(buildClientDirectTtsUrl(item.text, item.lang));
          try {
            (audio as HTMLAudioElement & { referrerPolicy?: string }).referrerPolicy =
              'no-referrer';
          } catch (error) {
            logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
          }
          activeHtmlAudioRef.current = audio;

          setStatus('speaking');
          const cleanup = attachHtmlAudioPulse(audio, 0.38, 0.26, 0.14);

          audio.onended = () => {
            cleanup();
            resolve(true);
          };
          audio.onerror = () => {
            cleanup();
            resolve(false);
          };
          audio.play().catch(() => {
            cleanup();
            resolve(false);
          });
        });

        if (!ok) {
          if (genId === ttsGenerationRef.current) {
            useSpeechHighlightStore.getState().clear();
          }
          return playedAny;
        }
        playedAny = true;
      }

      if (genId === ttsGenerationRef.current) {
        useSpeechHighlightStore.getState().clear();
      }
      restoreVoiceStatusAfterTts(genId);
      return playedAny;
    },
    [restoreVoiceStatusAfterTts]
  );

  const fetchAndPlayTtsEndpoint = useCallback(
    async (
      endpoint: '/api/tts/edge' | '/api/tts',
      clean: string,
      genId: number,
      signal: AbortSignal
    ): Promise<boolean> => {
      try {
        const targetUrl = resolveApiUrl(endpoint);
        const payload = ttsService.buildSynthesizePayload(clean.slice(0, 1800));
        const res = await nativeOrBrowserFetch(
          targetUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify(payload),
          },
          18_000
        );
        if (genId !== ttsGenerationRef.current || !res.ok) return false;
        const data = await res.json().catch(() => null);
        if (!data || genId !== ttsGenerationRef.current) return false;

        const pitchAppliedServerSide = Boolean(data.pitchAppliedServerSide);

        if (Array.isArray(data.chunks) && data.chunks.length > 0) {
          return await playEncodedTtsChunks(
            data.chunks,
            genId,
            pitchAppliedServerSide,
            mapServerChunkSegments(clean, data.chunks.length)
          );
        }

        const base64Audio = typeof data.audioBase64 === 'string' ? data.audioBase64 : '';
        if (!base64Audio) return false;
        return await playEncodedTtsChunks(
          [
            {
              audioBase64: base64Audio,
              mimeType: typeof data.mimeType === 'string' ? data.mimeType : 'audio/mpeg',
              lang: payload.locale as 'en-US' | 'bn-BD' | 'bn-IN',
            },
          ],
          genId,
          pitchAppliedServerSide,
          mapServerChunkSegments(clean, 1)
        );
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        return false;
      }
    },
    [playEncodedTtsChunks]
  );

  // Automatic smart bilingual speech playback:
  // - Single unified voice per message (no mid-sentence male/female gender switching)
  // - Windows PC Chrome lacking local Bengali voice routes automatically via /api/tts/edge
  //   (Cloudflare Pages Edge Function / Express) -> /api/tts -> client audio fail-safe
  // - Android/macOS with native Bengali voice speaks instantaneously in one unified voice
  const speakFallbackText = useCallback(
    async (text: string) => {
      const clean = sanitizeSpeechText(text);
      if (!clean) return;

      stopAllPlayback();
      // Unlock AudioContext synchronously on user click BEFORE any await
      ensureUnlockedOutputContext();
      useSpeechHighlightStore.getState().beginReading(text);

      const genId = ttsGenerationRef.current;
      const controller = new AbortController();
      ttsAbortRef.current = controller;

      const playRemoteOrDirectFallback = async (): Promise<boolean> => {
        if (genId !== ttsGenerationRef.current) return false;
        const playedEdge = await fetchAndPlayTtsEndpoint(
          '/api/tts/edge',
          clean,
          genId,
          controller.signal
        );
        if (playedEdge || genId !== ttsGenerationRef.current) return true;

        const playedCloud = await fetchAndPlayTtsEndpoint(
          '/api/tts',
          clean,
          genId,
          controller.signal
        );
        if (playedCloud || genId !== ttsGenerationRef.current) return true;

        return await playDirectAudioTtsFallback(clean, genId);
      };

      try {
        const voices = await waitForBrowserVoices(320);
        if (genId !== ttsGenerationRef.current) return;

        const hasBengali = /[\u0980-\u09FF]/.test(clean) || detectBengaliOrBanglish(clean);
        const hasNativeBnVoice = Boolean(
          pickNativeSpeechVoice(voices, 'bn-BD', voiceRef.current, banglaAccentRef.current)
        );

        // On Windows PC Chrome without a native Bengali voice, synthesize via Edge/Cloud/Direct audio
        // so Bengali is never silently skipped.
        if (hasBengali && !hasNativeBnVoice) {
          const playedRemote = await playRemoteOrDirectFallback();
          if (playedRemote || genId !== ttsGenerationRef.current) return;
        }

        // বাংলা মন্তব্য: हिन्दी/Español/… — ব্রাউজারে সেই ভাষার নেটিভ ভয়েস না থাকলে আগে
        // Edge Neural (hi-IN-SwaraNeural ইত্যাদি); নইলে ইংরেজি ভয়েসে পড়ে ফেলত।
        const activeLanguage = ttsService.getConfig().language;
        if (!hasBengali && isIntlTtsLanguage(activeLanguage)) {
          const nativeIntl = resolveSpeechUtteranceTarget(
            clean,
            undefined,
            activeLanguage,
            voices,
            voiceRef.current
          );
          if (!nativeIntl.voice) {
            const playedRemote = await playRemoteOrDirectFallback();
            if (playedRemote || genId !== ttsGenerationRef.current) return;
          }
        }

        if (speakTier1Native(clean, genId, voices, () => void playRemoteOrDirectFallback())) {
          return;
        }

        const played = await playRemoteOrDirectFallback();
        if (!played && genId === ttsGenerationRef.current) {
          useSpeechHighlightStore.getState().clear();
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        const voices = window.speechSynthesis?.getVoices?.() || [];
        const tier1FallbackOk = speakTier1Native(clean, genId, voices);
        if (!tier1FallbackOk && genId === ttsGenerationRef.current) {
          useSpeechHighlightStore.getState().clear();
        }
      }
    },
    [
      ensureUnlockedOutputContext,
      fetchAndPlayTtsEndpoint,
      playDirectAudioTtsFallback,
      speakTier1Native,
      stopAllPlayback,
    ]
  );

  return { speakFallbackText };
}
