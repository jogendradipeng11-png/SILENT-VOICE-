import { getLanguageByCode } from './languages';

export interface SpeakOptions {
  text: string;
  languageCode: string;
  rate?: number;
  pitch?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: string) => void;
}

// Pre-warm speechSynthesis voices at load so Chrome/Android returns voices immediately on first click
let cachedVoices: SpeechSynthesisVoice[] = [];
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  const refreshVoices = () => {
    try {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) cachedVoices = list;
    } catch {
      // Ignore restricted frame errors
    }
  };
  refreshVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
}

/**
 * Offline-capable Text-to-Speech using the device's built-in SpeechSynthesis engine,
 * with intelligent Indian regional voice fallback when a local voice pack is absent.
 */
export function speakText({
  text,
  languageCode,
  rate = 0.95,
  pitch = 1.0,
  onStart,
  onEnd,
  onError,
}: SpeakOptions): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onError?.('Speech synthesis is not supported on this browser.');
    return false;
  }

  const clean = text.trim();
  if (!clean) return false;

  try {
    window.speechSynthesis.cancel();
    // Chrome/Android sometimes leaves speechSynthesis paused; resume before speaking
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }

    const langMeta = getLanguageByCode(languageCode);
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = langMeta.ttsFallback || languageCode;
    utterance.rate = Math.max(0.5, Math.min(1.6, rate));
    utterance.pitch = Math.max(0.6, Math.min(1.4, pitch));

    const liveVoices = window.speechSynthesis.getVoices();
    const voices = liveVoices.length > 0 ? liveVoices : cachedVoices;
    const baseLang = languageCode.split('-')[0].toLowerCase();
    const fallbackCode = langMeta.ttsFallback?.toLowerCase();
    const fallbackBase = fallbackCode?.split('-')[0];

    const exactVoice = voices.find((v) => v.lang.toLowerCase() === languageCode.toLowerCase());
    const localMatch = voices.find(
      (v) => v.lang.toLowerCase().startsWith(baseLang) && v.localService
    );
    const anyMatch = voices.find((v) => v.lang.toLowerCase().startsWith(baseLang));
    const regionalFallback = fallbackCode
      ? voices.find((v) => v.lang.toLowerCase() === fallbackCode) ??
        voices.find((v) => fallbackBase && v.lang.toLowerCase().startsWith(fallbackBase))
      : undefined;

    const selectedVoice = exactVoice ?? localMatch ?? anyMatch ?? regionalFallback;
    if (selectedVoice) {
      utterance.voice = selectedVoice;
      utterance.lang = selectedVoice.lang;
    }

    utterance.onstart = () => onStart?.();
    utterance.onend = () => onEnd?.();
    utterance.onerror = (event) => {
      if (event.error !== 'interrupted' && event.error !== 'canceled') {
        onError?.(`Speech output error: ${event.error}`);
      }
      onEnd?.();
    };

    window.speechSynthesis.speak(utterance);
    return true;
  } catch (err) {
    onError?.(err instanceof Error ? err.message : 'Unable to speak text.');
    return false;
  }
}

export function stopSpeaking(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export function triggerHapticPulse(pattern: number | number[] = 35): void {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Haptics optional
    }
  }
}

/**
 * Build a WhatsApp deep link that works across mobile and desktop WhatsApp without window.open.
 */
export function buildWhatsAppUrl(text: string, phone?: string): string {
  const encoded = encodeURIComponent(text.trim());
  const cleanPhone = (phone ?? '').replace(/[^\d]/g, '');
  if (cleanPhone.length >= 7) {
    return `https://wa.me/${cleanPhone}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}
