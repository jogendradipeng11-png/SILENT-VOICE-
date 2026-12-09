import {
  OfflineLipVisionEngine,
  featureToVector,
  normalizeSequence,
  summarizeKinematics,
} from './lipVisionEngine';
import type { KinematicsSummary } from '../types';

export interface ExtractedVideoData {
  frames: string[]; // Up to 12 chronological JPEG data URLs
  sequence: number[][]; // 24-frame normalized kinematic sequence for offline fallback
  summary: KinematicsSummary;
  durationSec: number;
}

function waitForEvent(target: EventTarget, eventName: string, timeoutMs = 6000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      target.removeEventListener(eventName, onOk);
      target.removeEventListener('error', onErr);
      reject(new Error(`Timed out waiting for video ${eventName}.`));
    }, timeoutMs);

    const onOk = () => {
      window.clearTimeout(timer);
      target.removeEventListener('error', onErr);
      resolve();
    };
    const onErr = () => {
      window.clearTimeout(timer);
      target.removeEventListener(eventName, onOk);
      reject(new Error('Could not decode this video format in the browser.'));
    };

    target.addEventListener(eventName, onOk, { once: true });
    target.addEventListener('error', onErr, { once: true });
  });
}

/**
 * Extracts up to 12 evenly spaced chronological frames + on-device face/lip/sign kinematics
 * from any local video Blob or File (e.g., an incoming WhatsApp sign video or freshly recorded video).
 * Runs 100% in RAM inside the browser.
 */
export async function extractSignVideoFrames(
  videoBlob: Blob,
  maxFrames = 10
): Promise<ExtractedVideoData> {
  const objectUrl = URL.createObjectURL(videoBlob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  try {
    await waitForEvent(video, 'loadedmetadata', 8000);
    if (video.readyState < 2) {
      await waitForEvent(video, 'loadeddata', 5000).catch(() => {});
    }

    // Handle MediaRecorder WebM blobs whose duration initially reports Infinity
    let duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      video.currentTime = 1e6;
      await waitForEvent(video, 'seeked', 4000).catch(() => {});
      duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
      video.currentTime = 0;
      await waitForEvent(video, 'seeked', 3000).catch(() => {});
    }

    const cappedDuration = Math.min(Math.max(0.5, duration), 45);
    const frameCount = Math.max(4, Math.min(12, maxFrames, Math.ceil(cappedDuration * 2.5)));

    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = 384;
    snapCanvas.height = 288;
    const snapCtx = snapCanvas.getContext('2d');

    const workCanvas = document.createElement('canvas');
    workCanvas.width = 120;
    workCanvas.height = 90;
    const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

    const engine = new OfflineLipVisionEngine();
    const frames: string[] = [];
    const rawSeq: number[][] = [];

    for (let i = 0; i < frameCount; i++) {
      const ratio = frameCount === 1 ? 0.5 : i / (frameCount - 1);
      const t = Math.min(Math.max(0.05, ratio * Math.max(0.2, cappedDuration - 0.1)), Math.max(0.1, cappedDuration - 0.05));
      video.currentTime = t;
      await waitForEvent(video, 'seeked', 3500).catch(() => {});

      if (snapCtx) {
        snapCtx.drawImage(video, 0, 0, snapCanvas.width, snapCanvas.height);
        frames.push(snapCanvas.toDataURL('image/jpeg', 0.72));
      }
      if (workCtx) {
        workCtx.drawImage(video, 0, 0, workCanvas.width, workCanvas.height);
        const imgData = workCtx.getImageData(0, 0, workCanvas.width, workCanvas.height);
        const feat = engine.analyzeFrame(imgData);
        rawSeq.push(featureToVector(feat));
      }
    }

    const normalized = normalizeSequence(rawSeq, 24);
    const summary = summarizeKinematics(normalized);

    return {
      frames,
      sequence: normalized,
      summary,
      durationSec: duration,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}
