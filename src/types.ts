export type NavTab = 'communicate' | 'listen' | 'call' | 'train' | 'vault';

export type EngineMode = 'offline' | 'hybrid';

export interface LanguageOption {
  code: string; // BCP-47 locale e.g. 'en-IN', 'hi-IN', 'bho-IN'
  name: string;
  nativeName: string;
  region: 'indian' | 'indian-regional' | 'world';
  stateOrArea?: string;
  dir?: 'ltr' | 'rtl';
  /** Fallback BCP-47 voice code if device lacks a dedicated local TTS voice */
  ttsFallback?: string;
  /** Offline phrasebook base key (e.g. 'hi', 'ta', 'bn', 'or', 'en') */
  offlineDictKey?: string;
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
  faceExpressionGuide?: string;
  signLanguageGuide?: string;
  lipMovementGuide: string[];
  gestureTip: string;
  suggestedReplies: string[];
  mode: 'online-jarvis' | 'offline-jarvis';
  providerUsed?: string;
  fromCache?: boolean;
}

export type SignSystem = 'ISL' | 'ASL';

export type SignPoseKey =
  | 'namaste'
  | 'hello_salute'
  | 'wave'
  | 'nod_yes'
  | 'shake_no'
  | 'drink_water'
  | 'eat_food'
  | 'help_lift'
  | 'thank_you'
  | 'please_chest'
  | 'sorry'
  | 'pain'
  | 'doctor'
  | 'hospital_cross'
  | 'call_phone'
  | 'wait_palm'
  | 'come_here'
  | 'go_away'
  | 'home'
  | 'family'
  | 'mother_chin'
  | 'father_forehead'
  | 'friend_hook'
  | 'name_tap'
  | 'work_tap'
  | 'school_clap'
  | 'want_pull'
  | 'need_bend'
  | 'like_pull'
  | 'more_tap'
  | 'finish_flip'
  | 'understand'
  | 'speak_slowly'
  | 'question'
  | 'where_wag'
  | 'what_palms'
  | 'who_chin'
  | 'when_circle'
  | 'why_forehead'
  | 'how_roll'
  | 'point_self'
  | 'point_you'
  | 'love_heart'
  | 'good_thumb'
  | 'money'
  | 'restroom'
  | 'sleep'
  | 'time_watch'
  | 'fingerspell'
  | 'open_explain';

export interface SignStep {
  gloss: string;
  spokenWord: string;
  pose: SignPoseKey;
  handMotion: string;
  facialCue: string;
  fingerspellLetters?: string[];
  /** HandSpeak 5-Parameter Phonology metadata */
  handshapeLabel?: string;
  locationLabel?: string;
  palmOrientation?: string;
  questionType?: 'wh' | 'yes-no' | 'statement';
}

export interface SignTranslationResult {
  originalSentence: string;
  englishMeaning: string;
  userLanguageTranslation?: string;
  detectedLanguage?: string;
  sourceLanguageName: string;
  signSystem: SignSystem;
  glossSentence: string;
  facialGrammarSummary: string;
  steps: SignStep[];
  suggestedReplies?: string[];
  mode: 'online-ai' | 'offline-instant';
  providerUsed?: string;
  fromCache?: boolean;
}

export interface SignVideoAnalysisResult {
  transcript: string;
  englishMeaning: string;
  completeExplanation: string;
  faceExpression: string;
  lipMovements: string;
  signBreakdown: Array<{ sign: string; meaning: string }>;
  confidence: number;
  suggestedReplies: string[];
  languageCode: string;
  languageName: string;
  mode: 'online-ai' | 'offline-instant';
  providerUsed?: string;
}

export interface LipFrameFeatures {
  mouthAperture: number; // 0..1
  lipWidthNorm: number; // 0..1
  lipRednessRatio: number; // 0..1
  verticalMotion: number; // -1..1
  horizontalMotion: number; // -1..1
  frameDiffEnergy: number; // 0..1
  peripheralMotion: number; // 0..1 (hands / sign language zone)
  upperFaceMotion: number; // 0..1 (eyebrows / forehead / full face expression)
  smileRatio: number; // 0..1
  mouthBox: { x: number; y: number; w: number; h: number };
}

export interface KinematicsSummary {
  avgAperture: number;
  peakAperture: number;
  syllableBursts: number;
  motionDirection: 'steady' | 'nod' | 'shake' | 'wave' | 'sign';
  detectedGesture: string;
  faceExpression: string;
  signLanguageCue: string;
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
  writtenAnswer?: string;
  suggestedReplies?: string[];
  visemeSequence: string;
  faceExpression?: string;
  signLanguage?: string;
  fastExplanation?: string;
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

export interface Avatar3DProfile {
  preset: 'man' | 'woman' | 'custom';
  label: string;
  skinColor: string;
  hairColor: string;
  hairStyle: 'classic' | 'short' | 'long' | 'none';
  outfitColor: string;
  accentColor: string;
  hasBeard: boolean;
  hasGlasses: boolean;
  customPhotoDataUrl?: string;
}

export type CallCameraMode = '3d-avatar' | 'live-camera';

export type CallUserRole = 'sign' | 'voice';

export interface CallAccount {
  name: string;
  phone: string;
  role: CallUserRole;
}

export interface CallOnlineUser {
  phoneKey: string;
  phoneDisplay: string;
  name: string;
  role: CallUserRole;
  languageCode: string;
  signSystem: SignSystem;
  busy: boolean;
  avatarProfile?: Avatar3DProfile;
}

