import { useCallback, useRef, useState } from 'react';
import { logger } from '../../utils/logger';
import type { LiveVisionMode } from './audioGraph';

export function useVisionShareController(wsRef: React.MutableRefObject<WebSocket | null>) {
  const [visionMode, setVisionMode] = useState<LiveVisionMode>('off');
  const [latestVisionDataUrl, setLatestVisionDataUrl] = useState<string | null>(null);
  const visionStreamRef = useRef<MediaStream | null>(null);
  const visionTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const visionVideoRef = useRef<HTMLVideoElement | null>(null);

  const stopVisionShare = useCallback(() => {
    if (visionTimerRef.current) {
      clearInterval(visionTimerRef.current);
      visionTimerRef.current = null;
    }
    if (visionStreamRef.current) {
      visionStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore track teardown error
        }
      });
      visionStreamRef.current = null;
    }
    if (visionVideoRef.current) {
      visionVideoRef.current.srcObject = null;
      visionVideoRef.current = null;
    }
    setVisionMode('off');
  }, []);

  const toggleVisionShare = useCallback(
    async (targetMode: 'screen' | 'camera') => {
      if (visionMode === targetMode) {
        stopVisionShare();
        return;
      }
      stopVisionShare();
      if (typeof navigator === 'undefined' || !navigator.mediaDevices) return;

      try {
        const stream =
          targetMode === 'screen'
            ? await navigator.mediaDevices.getDisplayMedia({
                video: { frameRate: { ideal: 2, max: 5 } },
                audio: false,
              })
            : await navigator.mediaDevices.getUserMedia({
                video: { width: { ideal: 768 }, height: { ideal: 576 } },
                audio: false,
              });

        visionStreamRef.current = stream;
        setVisionMode(targetMode);

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onended = () => {
            stopVisionShare();
          };
        }

        const videoEl = document.createElement('video');
        videoEl.muted = true;
        videoEl.playsInline = true;
        videoEl.srcObject = stream;
        visionVideoRef.current = videoEl;
        await videoEl.play().catch(() => {});

        const canvas = document.createElement('canvas');
        const captureFrame = () => {
          if (!visionVideoRef.current || visionVideoRef.current.readyState < 2) return;
          const vw = visionVideoRef.current.videoWidth || 640;
          const vh = visionVideoRef.current.videoHeight || 480;
          const scale = Math.min(1, 768 / Math.max(vw, vh));
          canvas.width = Math.max(1, Math.round(vw * scale));
          canvas.height = Math.max(1, Math.round(vh * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(visionVideoRef.current, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.62);
          setLatestVisionDataUrl(dataUrl);

          if (wsRef.current?.readyState === WebSocket.OPEN) {
            const commaIdx = dataUrl.indexOf(',');
            const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
            try {
              wsRef.current.send(
                JSON.stringify({
                  type: 'vision_frame',
                  mimeType: 'image/jpeg',
                  source: targetMode,
                  data: b64,
                })
              );
            } catch (err) {
              logger.debug('useLiveVoiceSession: vision_frame send skipped', err);
            }
          }
        };

        setTimeout(captureFrame, 350);
        visionTimerRef.current = setInterval(captureFrame, 2500);
      } catch (err) {
        logger.debug('useLiveVoiceSession: vision share cancelled or denied', err);
        stopVisionShare();
      }
    },
    [stopVisionShare, visionMode]
  );

  return {
    visionMode,
    latestVisionDataUrl,
    toggleVisionShare,
    stopVisionShare,
  };
}
