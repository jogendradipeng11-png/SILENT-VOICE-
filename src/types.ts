export type NavTab = 'communicate' | 'listen' | 'train' | 'vault';

export type EngineMode = 'offline' | 'hybrid';

export interface LanguageOption {
  code: string; // BCP-47 locale e.g. 'en-IN', 'hi-IN', 'ta-IN', 'or-IN'
  name: string;
  nativeName: string;
  region: 'indian' | 'world';
  dir?: 'ltr' | 'rtl';
  /** Fallback BCP-47 voice code if device lacks a dedicated local TTS voice */
  ttsFallback?: string;
}

export type AIProviderChoice = 'auto' | 'gemini' | 'grok' | 'local' | 'offline-cache';

export interface ProviderAvailability {
  gemini: boolean;
  grok: boolean;
  local: boolean;
  onDeviceCache: boolean;
}

export interface JarvisExplanation {
  phrase: string;
  languageName: string;
  languageCode: string;
  plainMeaning: string;
  pronunciationGuide: string;
  lipMovementGuide: string[];
  gestureTip: string;
  suggestedReplies: string[];
  mode: 'online-jarvis' | 'offline-jarvis';
  providerUsed?: string;
  fromCache?: boolean;
}

export interface LipFrameFeatures {
  mouthAperture: number; // 0..1
  lipWidthNorm: number; // 0..1
  lipRednessRatio: number; // 0..1
  verticalMotion: number; // -1..1
  horizontalMotion: number; // -1..1
  frameDiffEnergy: number; // 0..1
  peripheralMotion: number; // 0..1
  mouthBox: { x: number; y: number; w: number; h: number };
}

export interface KinematicsSummary {
  avgAperture: number;
  peakAperture: number;
  syllableBursts: number;
  motionDirection: 'steady' | 'nod' | 'shake' | 'wave';
  detectedGesture: string;
  visemeSignature: string;
}

export interface LearnedProfile {
  id: string;
  phrase: string;
  languageCode: string;
  gestureHint?: string;
  category: 'daily' | 'medical' | 'emergency' | 'social' | 'custom';
  /** Multiple recorded 24-frame kinematic sequences (each frame = 7 numbers) */
  samples: number[][][];
  confirmations: number;
  corrections: number;
  lastUsedAt: number;
  createdAt: number;
}

export interface SavedMessage {
  id: string;
  text: string;
  englishMeaning?: string;
  languageCode: string;
  languageName: string;
  source: 'lip-offline' | 'lip-online' | 'gesture' | 'voice-heard' | 'quick-phrase';
  createdAt: number;
  pinned?: boolean;
}

export interface WhatsAppContact {
  id: string;
  name: string;
  phone: string; // digits with country code, e.g. 15551234567
  relation: string;
}

export interface ConversationTurn {
  id: string;
  speaker: 'me' | 'partner';
  text: string;
  translatedText?: string;
  languageCode: string;
  timestamp: number;
}

export interface RecognitionResult {
  transcript: string;
  englishMeaning?: string;
  visemeSequence: string;
  gesture: string;
  confidence: number;
  alternatives: string[];
  engineUsed: 'offline-local' | 'online-gemini' | 'online-grok' | 'local-server';
  matchedProfileId?: string;
  capturedSequence?: number[][];
  timestamp: number;
}

export interface AppSettings {
  languageCode: string;
  partnerLanguageCode: string;
  preferredProvider: AIProviderChoice;
  strictOfflineMode: boolean;
  autoSpeak: boolean;
  speechRate: number;
  speechPitch: number;
  largeTextMode: boolean;
  hapticFeedback: boolean;
  darkMode: boolean;
  mirrorFrontCamera: boolean;
}

export interface VaultData {
  version: number;
  messages: SavedMessage[];
  contacts: WhatsAppContact[];
  learnedProfiles: LearnedProfile[];
  conversation: ConversationTurn[];
  settings: AppSettings;
  stats: {
    totalRecognitions: number;
    totalConfirmations: number;
    totalCorrections: number;
  };
}

export interface EncryptedEnvelope {
  v: 1;
  alg: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  hasCustomPasscode: boolean;
  salt: string; // base64
  iv: string; // base64
  ciphertext: string; // base64
  updatedAt: number;
}
