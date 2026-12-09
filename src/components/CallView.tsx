import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Camera,
  CameraOff,
  Check,
  Copy,
  Ear,
  Eye,
  EyeOff,
  Hand,
  Loader2,
  LogOut,
  MessageCircle,
  Mic,
  MicOff,
  Palette,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  Radio,
  Send,
  Sparkles,
  Square,
  Upload,
  User,
  Users,
  Video,
  Volume2,
} from 'lucide-react';
import { Sign3DManStage } from './Sign3DManStage';
import {
  DEFAULT_3D_MAN_PROFILE,
  HAIR_COLOR_SWATCHES,
  OUTFIT_COLOR_SWATCHES,
  PRESET_3D_WOMAN_PROFILE,
  PRESET_OWN_MAKE_PROFILE,
  SKIN_TONE_SWATCHES,
  loadSavedAvatarProfile,
  loadSavedCallAccount,
  normalizePhoneKey,
  saveAvatarProfile,
  saveCallAccount,
} from '../lib/avatarProfiles';
import { getLanguageByCode } from '../lib/languages';
import { getCachedSignTranslation, setCachedSignTranslation } from '../lib/modelCache';
import { translateSentenceToSignOffline } from '../lib/signTranslator';
import { buildWhatsAppUrl, speakText, triggerHapticPulse } from '../lib/speechEngine';
import type {
  AppSettings,
  Avatar3DProfile,
  CallAccount,
  CallCameraMode,
  CallOnlineUser,
  CallUserRole,
  SignSystem,
  SignTranslationResult,
  WhatsAppContact,
} from '../types';

interface CallViewProps {
  isOnline: boolean;
  onlineAiAvailable: boolean;
  settings: AppSettings;
  contacts: WhatsAppContact[];
  initialDialPhone?: string;
}

interface ActivePeerInfo {
  phoneKey: string;
  phoneDisplay: string;
  name: string;
  role: CallUserRole;
  languageCode: string;
  signSystem: SignSystem;
  cameraMode: CallCameraMode;
  show3DInterpreter: boolean;
  avatarProfile?: Avatar3DProfile;
}

interface IncomingCallOffer {
  callId: string;
  caller: ActivePeerInfo;
}

interface CallTranscriptEntry {
  id: string;
  sender: 'me' | 'peer';
  senderName: string;
  text: string;
  translated?: string;
  timestamp: number;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onresult: ((ev: {
    resultIndex: number;
    results: { length: number; [index: number]: { isFinal: boolean; [idx: number]: { transcript: string } } };
  }) => void) | null;
  start: () => void;
  stop: () => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function playSoftRingTone() {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, ctx.currentTime);
    osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.46);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Audio playback blocked before interaction
  }
}

export const CallView: React.FC<CallViewProps> = ({
  isOnline,
  onlineAiAvailable,
  settings,
  contacts,
  initialDialPhone = '',
}) => {
  // 1) Phone-Number Login State
  const [account, setAccount] = useState<CallAccount | null>(() => loadSavedCallAccount());
  const [loginName, setLoginName] = useState(() => loadSavedCallAccount()?.name || '');
  const [loginPhone, setLoginPhone] = useState(() => loadSavedCallAccount()?.phone || '');
  const [loginRole, setLoginRole] = useState<CallUserRole>(() => loadSavedCallAccount()?.role || 'sign');
  const [loginError, setLoginError] = useState('');

  // 2) Live WebSocket Presence & Call Lifecycle State
  const [wsConnected, setWsConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<CallOnlineUser[]>([]);
  const [dialPhone, setDialPhone] = useState(initialDialPhone);
  const [callState, setCallState] = useState<'idle' | 'ringing-out' | 'in-call'>('idle');
  const [activeCallId, setActiveCallId] = useState<string>('');
  const [peerInfo, setPeerInfo] = useState<ActivePeerInfo | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallOffer | null>(null);
  const [callNotice, setCallNotice] = useState('');
  const [callError, setCallError] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  // 3) Dual Camera Mode & 3D AI Sign Interpreter Options
  // Option 1: '3d-avatar' (AI 3D Sign Man / Own Make 3D Avatar) | Option 2: 'live-camera' (Live Person Camera)
  const [myCameraMode, setMyCameraMode] = useState<CallCameraMode>('live-camera');
  // Sign person can choose ON or OFF for the 3D AI Sign Interpreter
  const [show3DInterpreter, setShow3DInterpreter] = useState<boolean>(true);
  const [signSystem, setSignSystem] = useState<SignSystem>(() =>
    settings.languageCode.endsWith('-IN') ? 'ISL' : 'ASL'
  );
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [hasRemoteStream, setHasRemoteStream] = useState(false);

  // 4) 3D Avatar Customizer ("AI 3D Sign Man", "3D Woman", or "Own Make")
  const [avatarProfile, setAvatarProfile] = useState<Avatar3DProfile>(() => loadSavedAvatarProfile());
  const [showAvatarStudio, setShowAvatarStudio] = useState(false);

  // 5) Real-Time Voice -> 3D Sign Translation & Sign -> Voice Reply Loop
  const [activeSignTranslation, setActiveSignTranslation] = useState<SignTranslationResult | null>(null);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [isSpeakingLive, setIsSpeakingLive] = useState(false);
  const [isRecording208Voice, setIsRecording208Voice] = useState(false);
  const [isTranscribing208Voice, setIsTranscribing208Voice] = useState(false);
  const [talkTextInput, setTalkTextInput] = useState('');
  const [replyInput, setReplyInput] = useState('');
  const [transcriptLog, setTranscriptLog] = useState<CallTranscriptEntry[]>([]);

  // Refs for WebSocket, WebRTC, MediaStreams, SpeechRecognition, and MediaRecorder
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const shouldKeepSpeechRef = useRef(false);
  const recorder208Ref = useRef<MediaRecorder | null>(null);
  const recorder208StreamRef = useRef<MediaStream | null>(null);
  const recorder208ChunksRef = useRef<Blob[]>([]);
  const activeCallIdRef = useRef('');
  const accountRef = useRef<CallAccount | null>(account);
  const myCameraModeRef = useRef<CallCameraMode>(myCameraMode);
  const show3DRef = useRef<boolean>(show3DInterpreter);
  const avatarProfileRef = useRef<Avatar3DProfile>(avatarProfile);
  const signSystemRef = useRef<SignSystem>(signSystem);

  accountRef.current = account;
  activeCallIdRef.current = activeCallId;
  myCameraModeRef.current = myCameraMode;
  show3DRef.current = show3DInterpreter;
  avatarProfileRef.current = avatarProfile;
  signSystemRef.current = signSystem;

  const myLang = useMemo(() => getLanguageByCode(settings.languageCode), [settings.languageCode]);
  const myPhoneKey = useMemo(() => (account ? normalizePhoneKey(account.phone) : ''), [account]);

  useEffect(() => {
    if (initialDialPhone) {
      setDialPhone(initialDialPhone);
    }
  }, [initialDialPhone]);

  // Persist avatar customization & broadcast live if in a call
  const updateAvatarProfile = (patch: Partial<Avatar3DProfile>) => {
    setAvatarProfile((prev) => {
      const next = { ...prev, ...patch };
      saveAvatarProfile(next);
      sendSignal({
        type: 'call:avatar',
        callId: activeCallIdRef.current || undefined,
        avatarProfile: next,
      });
      return next;
    });
  };

  const applyAvatarPreset = (preset: 'man' | 'woman' | 'custom') => {
    const base =
      preset === 'man'
        ? { ...DEFAULT_3D_MAN_PROFILE }
        : preset === 'woman'
        ? { ...PRESET_3D_WOMAN_PROFILE }
        : { ...PRESET_OWN_MAKE_PROFILE };
    saveAvatarProfile(base);
    setAvatarProfile(base);
    sendSignal({
      type: 'call:avatar',
      callId: activeCallIdRef.current || undefined,
      avatarProfile: base,
    });
  };

  const handleUploadCustomAvatarPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setCallError('Please select a photo smaller than 2 MB for your custom 3D avatar.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      updateAvatarProfile({
        preset: 'custom',
        customPhotoDataUrl: String(reader.result || ''),
      });
    };
    reader.readAsDataURL(file);
  };

  const sendSignal = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore send race
    }
  }, []);

  const appendTranscript = useCallback(
    (sender: 'me' | 'peer', senderName: string, text: string, translated?: string) => {
      const clean = text.trim();
      if (!clean) return;
      setTranscriptLog((prev) =>
        [
          ...prev,
          {
            id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            sender,
            senderName,
            text: clean,
            translated,
            timestamp: Date.now(),
          },
        ].slice(-30)
      );
    },
    []
  );

  // Local Camera & Audio Stream Helpers
  const stopLocalMedia = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    setIsCameraOn(false);
  }, []);

  const ensureLocalMedia = useCallback(
    async (withVideo = true): Promise<MediaStream | null> => {
      if (localStreamRef.current) {
        if (localVideoRef.current && localVideoRef.current.srcObject !== localStreamRef.current) {
          localVideoRef.current.srcObject = localStreamRef.current;
        }
        return localStreamRef.current;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setCallError('Camera/microphone access requires a modern HTTPS browser.');
        return null;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: withVideo ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } : false,
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        localStreamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
        setIsCameraOn(stream.getVideoTracks().some((t) => t.enabled));
        setIsMicMuted(false);
        return stream;
      } catch {
        // Fallback to audio-only if camera is unavailable
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
          localStreamRef.current = audioOnly;
          setIsCameraOn(false);
          setIsMicMuted(false);
          return audioOnly;
        } catch {
          setCallError('Camera and microphone permission denied. You can still use 3D Sign Avatar & live text.');
          return null;
        }
      }
    },
    []
  );

  // Re-attach video elements whenever camera mode or call state swaps DOM nodes
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
  }, [myCameraMode, callState, isCameraOn]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
  }, [hasRemoteStream, callState, show3DInterpreter, peerInfo?.cameraMode]);

  const closePeerConnection = useCallback(() => {
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }
    remoteStreamRef.current = null;
    pendingIceRef.current = [];
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    setHasRemoteStream(false);
  }, []);

  const createPeerConnection = useCallback(
    async (callId: string) => {
      closePeerConnection();
      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;

      const remoteStream = new MediaStream();
      remoteStreamRef.current = remoteStream;

      pc.ontrack = (ev) => {
        if (ev.streams && ev.streams[0]) {
          remoteStreamRef.current = ev.streams[0];
        } else {
          remoteStream.addTrack(ev.track);
        }
        if (remoteVideoRef.current && remoteStreamRef.current) {
          remoteVideoRef.current.srcObject = remoteStreamRef.current;
        }
        setHasRemoteStream(true);
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendSignal({
            type: 'rtc:ice',
            callId,
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      const local = await ensureLocalMedia(true);
      if (local) {
        local.getTracks().forEach((track) => {
          pc.addTrack(track, local);
        });
      }

      return pc;
    },
    [closePeerConnection, ensureLocalMedia, sendSignal]
  );

  // Stop speech recognition helper
  const stopLiveSpeechToSign = useCallback(() => {
    shouldKeepSpeechRef.current = false;
    if (speechRecRef.current) {
      try {
        speechRecRef.current.onend = null;
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
    setIsSpeakingLive(false);
  }, []);

  // Translate spoken or typed sentence -> HandSpeak 3D Sign Language & broadcast to call partner!
  const translateAndBroadcastSpeechToSign = useCallback(
    async (sentence: string) => {
      const clean = sentence.trim();
      if (!clean) return;

      const targetSys = signSystemRef.current;
      const myName = accountRef.current?.name || 'Speaker';
      const peerLangName = peerInfo ? getLanguageByCode(peerInfo.languageCode).name : myLang.name;

      // 1) Instant (<1ms) offline or cached 3D Sign translation so there is ZERO wait
      let translation: SignTranslationResult =
        getCachedSignTranslation(clean, targetSys) ??
        translateSentenceToSignOffline({
          sentence: clean,
          sourceLanguageName: myLang.name,
          signSystem: targetSys,
          replyLanguageCode: peerInfo?.languageCode || myLang.code,
        });

      setActiveSignTranslation(translation);
      setActiveStepIndex(0);
      appendTranscript('me', myName, clean);

      if (activeCallIdRef.current) {
        sendSignal({
          type: 'call:speech-sign',
          callId: activeCallIdRef.current,
          sentence: clean,
          sourceLanguageName: myLang.name,
          translation,
        });
      }

      // 2) Refine online via Gemini HandSpeak 208-language engine & broadcast refined 3D steps
      const canUseOnline =
        isOnline &&
        !settings.strictOfflineMode &&
        settings.preferredProvider !== 'offline-cache' &&
        onlineAiAvailable;

      if (!canUseOnline) return;

      try {
        const res = await fetch('/api/speech-to-sign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sentence: clean,
            sourceLanguageName: myLang.name,
            targetUserLanguageName: peerLangName,
            replyLanguageName: peerLangName,
            signSystem: targetSys,
            provider: settings.preferredProvider,
          }),
        });
        if (!res.ok) return;
        const refined = (await res.json()) as SignTranslationResult;
        if (Array.isArray(refined.steps) && refined.steps.length > 0) {
          setCachedSignTranslation(refined);
          setActiveSignTranslation(refined);
          setActiveStepIndex(0);
          if (activeCallIdRef.current) {
            sendSignal({
              type: 'call:speech-sign',
              callId: activeCallIdRef.current,
              sentence: clean,
              sourceLanguageName: refined.detectedLanguage || myLang.name,
              translation: refined,
            });
          }
        }
      } catch {
        // Keep instant offline translation active
      }
    },
    [
      appendTranscript,
      isOnline,
      myLang.code,
      myLang.name,
      onlineAiAvailable,
      peerInfo,
      sendSignal,
      settings.preferredProvider,
      settings.strictOfflineMode,
    ]
  );

  // Live Browser Speech-to-Sign Mic (for Non-Sign Person talking continuously)
  const startLiveSpeechToSign = () => {
    setCallError('');
    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;

    if (!SpeechRecCtor) {
      setCallError('Live speech recognition is unavailable in this browser — use "208-Lang Voice Mic" or type below.');
      return;
    }

    try {
      const rec = new SpeechRecCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = myLang.ttsFallback || myLang.code;
      shouldKeepSpeechRef.current = true;
      speechRecRef.current = rec;

      rec.onstart = () => setIsSpeakingLive(true);
      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setCallError('Microphone permission was blocked. Please allow microphone access.');
          stopLiveSpeechToSign();
        }
      };
      rec.onend = () => {
        if (shouldKeepSpeechRef.current) {
          try {
            rec.start();
          } catch {
            setIsSpeakingLive(false);
          }
        } else {
          setIsSpeakingLive(false);
        }
      };
      rec.onresult = (ev) => {
        let finalChunk = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          if (ev.results[i].isFinal) {
            finalChunk += ev.results[i][0]?.transcript || '';
          }
        }
        if (finalChunk.trim()) {
          void translateAndBroadcastSpeechToSign(finalChunk.trim());
        }
      };

      rec.start();
    } catch {
      setCallError('Unable to start live voice-to-sign microphone.');
      setIsSpeakingLive(false);
    }
  };

  // Universal 208-Language AI Voice Recorder -> 3D Sign (for regional/tribal languages)
  const stop208VoiceRecord = () => {
    const rec = recorder208Ref.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    setIsRecording208Voice(false);
  };

  const start208VoiceRecord = async () => {
    setCallError('');
    if (isSpeakingLive) stopLiveSpeechToSign();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setCallError('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recorder208StreamRef.current = stream;
      recorder208ChunksRef.current = [];
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) =>
        MediaRecorder.isTypeSupported(m)
      );
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recorder208Ref.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recorder208ChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        if (recorder208StreamRef.current) {
          recorder208StreamRef.current.getTracks().forEach((t) => t.stop());
          recorder208StreamRef.current = null;
        }
        const chunks = recorder208ChunksRef.current;
        recorder208ChunksRef.current = [];
        setIsRecording208Voice(false);
        if (chunks.length === 0) return;
        const blob = new Blob(chunks, { type: (mime || 'audio/webm').split(';')[0] });
        if (blob.size < 400) return;

        setIsTranscribing208Voice(true);
        try {
          const audioDataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Audio read error'));
            reader.readAsDataURL(blob);
          });
          const peerLangName = peerInfo ? getLanguageByCode(peerInfo.languageCode).name : myLang.name;
          const res = await fetch('/api/transcribe-audio-to-sign', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioDataUrl,
              sourceLanguageName: myLang.name,
              targetUserLanguageName: peerLangName,
              replyLanguageName: peerLangName,
              signSystem: signSystemRef.current,
            }),
          });
          if (!res.ok) {
            const errBody = (await res.json().catch(() => ({}))) as { error?: string };
            throw new Error(errBody.error || 'Voice transcription failed');
          }
          const data = (await res.json()) as SignTranslationResult;
          if (data.originalSentence?.trim()) {
            setActiveSignTranslation(data);
            setActiveStepIndex(0);
            appendTranscript(
              'me',
              accountRef.current?.name || 'Speaker',
              data.originalSentence,
              data.userLanguageTranslation
            );
            if (activeCallIdRef.current) {
              sendSignal({
                type: 'call:speech-sign',
                callId: activeCallIdRef.current,
                sentence: data.originalSentence,
                sourceLanguageName: data.detectedLanguage || myLang.name,
                translation: data,
              });
            }
          }
        } catch (err) {
          setCallError(err instanceof Error ? err.message : 'Unable to transcribe 208-language voice.');
        } finally {
          setIsTranscribing208Voice(false);
        }
      };

      recorder.start();
      setIsRecording208Voice(true);
    } catch {
      setCallError('Microphone permission denied.');
    }
  };

  // Sign Person sends answer back -> spoken aloud to Non-Sign Person!
  const handleSendSignPersonReply = (textToSend?: string) => {
    const clean = (textToSend ?? replyInput).trim();
    if (!clean) return;
    setReplyInput('');
    const myName = account?.name || 'You';
    appendTranscript('me', myName, clean);

    if (activeCallId) {
      sendSignal({
        type: 'call:reply-voice',
        callId: activeCallId,
        text: clean,
        languageCode: myLang.code,
        languageName: myLang.name,
      });
    } else {
      // Studio preview: speak aloud immediately so user can test
      speakText({
        text: clean,
        languageCode: myLang.ttsFallback || myLang.code,
        rate: settings.speechRate,
        pitch: settings.speechPitch,
      });
    }
  };

  // Connect & maintain real-time WebSocket signaling (/ws/call) whenever user is logged in
  useEffect(() => {
    if (!account) {
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      setWsConnected(false);
      setOnlineUsers([]);
      return;
    }

    let cancelled = false;

    const connectSocket = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/call`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        setWsConnected(true);
        setCallError('');
        const acc = accountRef.current;
        if (acc) {
          ws.send(
            JSON.stringify({
              type: 'register',
              name: acc.name,
              phone: acc.phone,
              role: acc.role,
              languageCode: settings.languageCode,
              signSystem: signSystemRef.current,
              cameraMode: myCameraModeRef.current,
              show3DInterpreter: show3DRef.current,
              avatarProfile: avatarProfileRef.current,
            })
          );
        }
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = typeof msg.type === 'string' ? msg.type : '';

        if (type === 'registered' || type === 'presence:list') {
          if (Array.isArray(msg.onlineUsers)) {
            setOnlineUsers(msg.onlineUsers as CallOnlineUser[]);
          }
          return;
        }

        if (type === 'error') {
          setCallError(typeof msg.message === 'string' ? msg.message : 'Call server error');
          return;
        }

        if (type === 'call:unavailable') {
          setCallState('idle');
          setActiveCallId('');
          setPeerInfo(null);
          setCallError(typeof msg.reason === 'string' ? msg.reason : 'User is unavailable right now.');
          return;
        }

        if (type === 'call:ringing') {
          const cId = typeof msg.callId === 'string' ? msg.callId : '';
          setActiveCallId(cId);
          setCallState('ringing-out');
          if (msg.peer && typeof msg.peer === 'object') {
            setPeerInfo(msg.peer as ActivePeerInfo);
          }
          setCallNotice('Ringing directly on the other person’s device...');
          return;
        }

        if (type === 'call:incoming') {
          const cId = typeof msg.callId === 'string' ? msg.callId : '';
          if (msg.caller && typeof msg.caller === 'object') {
            setIncomingCall({ callId: cId, caller: msg.caller as ActivePeerInfo });
            playSoftRingTone();
            if (settings.hapticFeedback) {
              triggerHapticPulse([80, 60, 80, 60, 120]);
            }
          }
          return;
        }

        if (type === 'call:declined') {
          closePeerConnection();
          setCallState('idle');
          setActiveCallId('');
          setPeerInfo(null);
          setCallNotice('');
          setCallError(typeof msg.reason === 'string' ? msg.reason : 'Call was declined.');
          return;
        }

        if (type === 'call:ended') {
          closePeerConnection();
          stopLiveSpeechToSign();
          setCallState('idle');
          setActiveCallId('');
          setPeerInfo(null);
          setIncomingCall(null);
          setCallNotice(typeof msg.reason === 'string' ? msg.reason : 'Call ended.');
          setTimeout(() => setCallNotice(''), 3500);
          return;
        }

        if (type === 'call:accepted') {
          const cId = typeof msg.callId === 'string' ? msg.callId : '';
          const isInitiator = Boolean(msg.isInitiator);
          setActiveCallId(cId);
          setIncomingCall(null);
          setCallState('in-call');
          setCallError('');
          setCallNotice('Connected live! Speak or show signs — both sides stay synced in real time.');
          setTimeout(() => setCallNotice(''), 3500);

          if (msg.peer && typeof msg.peer === 'object') {
            setPeerInfo(msg.peer as ActivePeerInfo);
          }

          const pc = await createPeerConnection(cId);
          if (isInitiator) {
            try {
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              sendSignal({ type: 'rtc:offer', callId: cId, sdp: offer });
            } catch {
              // WebRTC optional if camera blocked
            }
          }
          return;
        }

        if (type === 'rtc:offer' && msg.sdp) {
          const cId = typeof msg.callId === 'string' ? msg.callId : activeCallIdRef.current;
          let pc = pcRef.current;
          if (!pc) {
            pc = await createPeerConnection(cId);
          }
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
            for (const ice of pendingIceRef.current) {
              await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
            }
            pendingIceRef.current = [];
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendSignal({ type: 'rtc:answer', callId: cId, sdp: answer });
          } catch {
            // ignore negotiation error
          }
          return;
        }

        if (type === 'rtc:answer' && msg.sdp && pcRef.current) {
          try {
            await pcRef.current.setRemoteDescription(
              new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit)
            );
            for (const ice of pendingIceRef.current) {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
            }
            pendingIceRef.current = [];
          } catch {
            // ignore
          }
          return;
        }

        if (type === 'rtc:ice' && msg.candidate) {
          const cand = msg.candidate as RTCIceCandidateInit;
          if (pcRef.current && pcRef.current.remoteDescription) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else {
            pendingIceRef.current.push(cand);
          }
          return;
        }

        if (type === 'call:mode') {
          setPeerInfo((prev) =>
            prev
              ? {
                  ...prev,
                  cameraMode: msg.cameraMode === '3d-avatar' ? '3d-avatar' : 'live-camera',
                  show3DInterpreter:
                    typeof msg.show3DInterpreter === 'boolean'
                      ? msg.show3DInterpreter
                      : prev.show3DInterpreter,
                }
              : prev
          );
          return;
        }

        if (type === 'call:avatar' && msg.avatarProfile && typeof msg.avatarProfile === 'object') {
          setPeerInfo((prev) =>
            prev ? { ...prev, avatarProfile: msg.avatarProfile as Avatar3DProfile } : prev
          );
          return;
        }

        if (type === 'call:speech-sign' && msg.translation && typeof msg.translation === 'object') {
          const tr = msg.translation as SignTranslationResult;
          const fromName = typeof msg.fromName === 'string' ? msg.fromName : 'Caller';
          setActiveSignTranslation(tr);
          setActiveStepIndex(0);
          appendTranscript('peer', fromName, tr.originalSentence, tr.userLanguageTranslation || tr.englishMeaning);
          if (settings.hapticFeedback) {
            triggerHapticPulse([25, 30, 25]);
          }
          return;
        }

        if (type === 'call:reply-voice' && typeof msg.text === 'string') {
          const replyText = msg.text.trim();
          const fromName = typeof msg.fromName === 'string' ? msg.fromName : 'Sign Person';
          const langCode = typeof msg.languageCode === 'string' ? msg.languageCode : settings.languageCode;
          appendTranscript('peer', fromName, replyText);
          speakText({
            text: replyText,
            languageCode: getLanguageByCode(langCode).ttsFallback || langCode,
            rate: settings.speechRate,
            pitch: settings.speechPitch,
          });
          return;
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setWsConnected(false);
        reconnectTimerRef.current = window.setTimeout(connectSocket, 2200);
      };

      ws.onerror = () => {
        // handled via onclose reconnect
      };
    };

    connectSocket();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [
    account,
    appendTranscript,
    closePeerConnection,
    createPeerConnection,
    sendSignal,
    settings.hapticFeedback,
    settings.languageCode,
    settings.speechPitch,
    settings.speechRate,
    stopLiveSpeechToSign,
  ]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      stopLiveSpeechToSign();
      stop208VoiceRecord();
      closePeerConnection();
      stopLocalMedia();
    };
  }, [closePeerConnection, stopLiveSpeechToSign, stopLocalMedia]);

  // Phone-number login submit
  const handlePhoneLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const cleanName = loginName.trim();
    const cleanPhone = loginPhone.trim();
    const key = normalizePhoneKey(cleanPhone);
    if (!cleanName) {
      setLoginError('Please enter your name.');
      return;
    }
    if (key.length < 5) {
      setLoginError('Please enter a valid phone number (at least 5 digits).');
      return;
    }
    const nextAccount: CallAccount = {
      name: cleanName,
      phone: cleanPhone,
      role: loginRole,
    };
    saveCallAccount(nextAccount);
    setAccount(nextAccount);
  };

  const handleLogoutPhone = () => {
    if (activeCallId) {
      sendSignal({ type: 'call:end', callId: activeCallId });
    }
    closePeerConnection();
    stopLocalMedia();
    stopLiveSpeechToSign();
    setCallState('idle');
    setActiveCallId('');
    setPeerInfo(null);
    setIncomingCall(null);
    saveCallAccount(null);
    setAccount(null);
  };

  const handleDialPhone = (targetPhone: string) => {
    const cleanTarget = targetPhone.trim();
    if (!cleanTarget) {
      setCallError('Enter the other person’s phone number to call.');
      return;
    }
    if (!wsConnected) {
      setCallError('Connecting to Call server — please wait a second and try again.');
      return;
    }
    setCallError('');
    setCallNotice('');
    const newCallId = `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    sendSignal({
      type: 'call:initiate',
      callId: newCallId,
      targetPhone: cleanTarget,
      cameraMode: myCameraMode,
      show3DInterpreter,
      avatarProfile,
    });
  };

  const handleAcceptIncoming = (with3DMan: boolean) => {
    if (!incomingCall) return;
    setShow3DInterpreter(with3DMan);
    sendSignal({
      type: 'call:accept',
      callId: incomingCall.callId,
      cameraMode: myCameraMode,
      show3DInterpreter: with3DMan,
      avatarProfile,
    });
  };

  const handleDeclineIncoming = () => {
    if (!incomingCall) return;
    sendSignal({
      type: 'call:decline',
      callId: incomingCall.callId,
      reason: `${account?.name || 'User'} is busy right now.`,
    });
    setIncomingCall(null);
  };

  const handleEndCall = () => {
    if (activeCallId) {
      sendSignal({ type: 'call:end', callId: activeCallId });
    }
    closePeerConnection();
    stopLiveSpeechToSign();
    setCallState('idle');
    setActiveCallId('');
    setPeerInfo(null);
    setCallNotice('Call ended.');
    setTimeout(() => setCallNotice(''), 2500);
  };

  const handleSwitchMyCameraMode = async (mode: CallCameraMode) => {
    setMyCameraMode(mode);
    if (mode === 'live-camera') {
      await ensureLocalMedia(true);
    }
    if (activeCallId) {
      sendSignal({
        type: 'call:mode',
        callId: activeCallId,
        cameraMode: mode,
        show3DInterpreter,
      });
    }
  };

  const handleToggle3DInterpreter = () => {
    setShow3DInterpreter((prev) => {
      const next = !prev;
      if (activeCallId) {
        sendSignal({
          type: 'call:mode',
          callId: activeCallId,
          cameraMode: myCameraMode,
          show3DInterpreter: next,
        });
      }
      return next;
    });
  };

  const handleToggleMuteMic = () => {
    if (!localStreamRef.current) return;
    const nextMuted = !isMicMuted;
    localStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setIsMicMuted(nextMuted);
  };

  const handleToggleLocalCamera = async () => {
    if (!localStreamRef.current) {
      await ensureLocalMedia(true);
      return;
    }
    const videoTracks = localStreamRef.current.getVideoTracks();
    if (videoTracks.length === 0) {
      stopLocalMedia();
      await ensureLocalMedia(true);
      return;
    }
    const nextOn = !isCameraOn;
    videoTracks.forEach((t) => {
      t.enabled = nextOn;
    });
    setIsCameraOn(nextOn);
  };

  const directCallInviteUrl = useMemo(() => {
    if (!account) return '';
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?call=${encodeURIComponent(account.phone)}`;
  }, [account]);

  const handleCopyCallLink = async () => {
    if (!directCallInviteUrl) return;
    try {
      await navigator.clipboard.writeText(directCallInviteUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2400);
    } catch {
      setCallNotice(`Share this link: ${directCallInviteUrl}`);
    }
  };

  const otherOnlineUsers = useMemo(
    () => onlineUsers.filter((u) => u.phoneKey !== myPhoneKey),
    [onlineUsers, myPhoneKey]
  );

  // =========================================================================
  // VIEW 1: PHONE NUMBER LOGIN SCREEN
  // =========================================================================
  if (!account) {
    return (
      <div className="max-w-2xl mx-auto space-y-6 py-2">
        <div className="pb-5 border-b border-slate-200/80 dark:border-slate-800">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 [text-wrap:balance]">
            Direct Sign &amp; Voice Video Call
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Log in with your name and phone number to call another person directly. In camera mode, choose between the Live Person Camera and the AI 3D Sign Man (or your own custom 3D avatar) so non-sign callers can speak and the 3D AI explains every word in sign language.
          </p>
        </div>

        <form
          onSubmit={handlePhoneLogin}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-6 sm:p-7 space-y-5"
        >
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <PhoneCall className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Phone Number Login
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your name &amp; number let another person ring you directly on SilentVoice Call.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Your Name
              </span>
              <input
                type="text"
                value={loginName}
                onChange={(e) => setLoginName(e.target.value)}
                placeholder="e.g. Rahul Sharma"
                required
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-teal-600"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Your Phone Number
              </span>
              <input
                type="tel"
                value={loginPhone}
                onChange={(e) => setLoginPhone(e.target.value)}
                placeholder="e.g. +91 98765 43210"
                required
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-teal-600"
              />
            </label>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              How do you prefer to communicate on calls?
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setLoginRole('sign')}
                className={`min-h-[64px] p-3.5 rounded-xl border text-left flex items-start gap-3 transition-colors ${
                  loginRole === 'sign'
                    ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40'
                    : 'border-slate-200 dark:border-slate-700 hover:border-teal-500/60'
                }`}
              >
                <Hand className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Sign Language Person
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Choose AI 3D Sign Man ON or OFF to watch what the other person says in signs.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setLoginRole('voice')}
                className={`min-h-[64px] p-3.5 rounded-xl border text-left flex items-start gap-3 transition-colors ${
                  loginRole === 'voice'
                    ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40'
                    : 'border-slate-200 dark:border-slate-700 hover:border-teal-500/60'
                }`}
              >
                <Ear className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Voice / Non-Sign Person
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Talk normally in any of 208 languages — the 3D AI Man explains it in signs to them.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {loginError && (
            <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-xl px-3.5 py-2.5">
              {loginError}
            </p>
          )}

          <button
            type="submit"
            className="w-full min-h-[48px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Phone className="w-4 h-4" />
            <span>Login with Phone Number &amp; Open Call</span>
          </button>
        </form>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: LOGGED-IN CALL DIALER, DUAL CAMERA + 3D AI SIGN STAGE & AVATAR STUDIO
  // =========================================================================
  const displayed3DProfile =
    peerInfo?.cameraMode === '3d-avatar' && peerInfo.avatarProfile
      ? peerInfo.avatarProfile
      : avatarProfile;

  return (
    <div className="space-y-6">
      {/* Incoming Call Ringing Alert Banner */}
      {incomingCall && (
        <div
          role="alertdialog"
          aria-label="Incoming direct call"
          className="rounded-2xl bg-emerald-950 text-white border border-emerald-500/60 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-lg"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-emerald-600/30 border border-emerald-400/50 flex items-center justify-center shrink-0 animate-pulse">
              <PhoneIncoming className="w-6 h-6 text-emerald-300" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                Incoming Direct Call
              </p>
              <h2 className="text-lg sm:text-xl font-bold text-white">
                {incomingCall.caller.name}{' '}
                <span className="text-sm font-mono font-normal text-emerald-200">
                  ({incomingCall.caller.phoneDisplay})
                </span>
              </h2>
              <p className="text-xs text-emerald-200/90 mt-0.5">
                {incomingCall.caller.role === 'voice'
                  ? 'Voice / Non-Sign Caller — choose whether to enable AI 3D Sign Interpreter'
                  : 'Sign Language Caller'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleAcceptIncoming(true)}
              className="min-h-[46px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Box className="w-4 h-4 shrink-0" />
              <span>Answer with 3D AI Sign</span>
            </button>
            <button
              type="button"
              onClick={() => handleAcceptIncoming(false)}
              className="min-h-[46px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Video className="w-4 h-4 shrink-0" />
              <span>Answer Live Person Only</span>
            </button>
            <button
              type="button"
              onClick={handleDeclineIncoming}
              className="min-h-[46px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <PhoneOff className="w-4 h-4 shrink-0" />
              <span>Decline</span>
            </button>
          </div>
        </div>
      )}

      {/* Top Header: Logged-in Name + Phone Number + Role Switch + Custom 3D Avatar Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Call
            </h1>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              · {account.name} ({account.phone})
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Click Call on any phone number to connect directly. Switch anytime between Live Person Camera and AI 3D Sign Man (or your own custom 3D avatar).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Role Switcher */}
          <div
            className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800"
            role="group"
            aria-label="My call role"
          >
            {(
              [
                { id: 'sign', label: 'Sign Person' },
                { id: 'voice', label: 'Voice Person' },
              ] as const
            ).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  const updated: CallAccount = { ...account, role: r.id };
                  saveCallAccount(updated);
                  setAccount(updated);
                }}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  account.role === r.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowAvatarStudio((prev) => !prev)}
            className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
              showAvatarStudio
                ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-600'
            }`}
          >
            <Palette className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <span>3D Man / Own Make</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyCallLink()}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {copiedLink ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            <span>{copiedLink ? 'Call Link Copied' : 'Share Call Link'}</span>
          </button>

          <button
            type="button"
            onClick={handleLogoutPhone}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-rose-500 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-600 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            title="Switch Phone Number"
          >
            <LogOut className="w-4 h-4" />
            <span>Switch Number</span>
          </button>
        </div>
      </div>

      {/* Notices & Errors */}
      {callNotice && (
        <p className="text-xs sm:text-sm font-medium text-teal-900 dark:text-teal-200 bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900/60 rounded-xl px-4 py-2.5">
          {callNotice}
        </p>
      )}
      {callError && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-medium text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-4 py-2.5">
          <span>{callError}</span>
          {directCallInviteUrl && (
            <a
              href={buildWhatsAppUrl(
                `Join my SilentVoice Sign & Voice Call right now! Open this link and log in with your phone number to call ${account.name} (${account.phone}): ${directCallInviteUrl}`,
                dialPhone || undefined
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Send Direct Call Invite on WhatsApp</span>
            </a>
          )}
        </div>
      )}

      {/* Optional Expandable 3D Avatar Studio ("Choose 3D Man, 3D Woman, or Own Make") */}
      {showAvatarStudio && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-teal-200/80 dark:border-teal-900/70 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <span>Choose 3D Signer: AI 3D Man, 3D Woman, or Own Make</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Customize the 3D AI signer live — changes appear immediately on your screen and sync to your call partner.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'man', label: 'AI 3D Sign Man' },
                  { id: 'woman', label: 'AI 3D Sign Woman' },
                  { id: 'custom', label: 'Own Make (Custom)' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyAvatarPreset(p.id)}
                  className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    avatarProfile.preset === p.id
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-600'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
            {/* Avatar Label + Photo Badge */}
            <div className="space-y-2.5">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  3D Avatar Name
                </span>
                <input
                  type="text"
                  value={avatarProfile.label}
                  onChange={(e) => updateAvatarProfile({ label: e.target.value.slice(0, 32) })}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span>{avatarProfile.customPhotoDataUrl ? 'Change Own Photo' : 'Add Own Face Photo'}</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleUploadCustomAvatarPhoto}
                  className="sr-only"
                />
              </label>
            </div>

            {/* Skin Tone & Outfit Swatches */}
            <div className="space-y-2.5">
              <div>
                <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Skin Tone
                </span>
                <div className="flex flex-wrap gap-2">
                  {SKIN_TONE_SWATCHES.map((s) => (
                    <button
                      key={s.hex}
                      type="button"
                      onClick={() => updateAvatarProfile({ skinColor: s.hex })}
                      title={s.name}
                      aria-label={`Skin tone ${s.name}`}
                      className={`w-8 h-8 rounded-full border-2 transition-transform ${
                        avatarProfile.skinColor.toLowerCase() === s.hex.toLowerCase()
                          ? 'border-teal-500 scale-110'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                      style={{ backgroundColor: s.hex }}
                    />
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Outfit Color
                </span>
                <div className="flex flex-wrap gap-2">
                  {OUTFIT_COLOR_SWATCHES.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => updateAvatarProfile({ outfitColor: c.hex })}
                      title={c.name}
                      aria-label={`Outfit color ${c.name}`}
                      className={`w-8 h-8 rounded-full border-2 transition-transform ${
                        avatarProfile.outfitColor.toLowerCase() === c.hex.toLowerCase()
                          ? 'border-teal-500 scale-110'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Hair Style & Hair Color */}
            <div className="space-y-2.5">
              <div>
                <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Hair Style
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(['classic', 'short', 'long', 'none'] as const).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => updateAvatarProfile({ hairStyle: style })}
                      className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold capitalize ${
                        avatarProfile.hairStyle === style
                          ? 'bg-teal-700 border-teal-700 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {style}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Hair Color
                </span>
                <div className="flex flex-wrap gap-2">
                  {HAIR_COLOR_SWATCHES.map((h) => (
                    <button
                      key={h.hex}
                      type="button"
                      onClick={() => updateAvatarProfile({ hairColor: h.hex })}
                      title={h.name}
                      aria-label={`Hair color ${h.name}`}
                      className={`w-7 h-7 rounded-full border-2 ${
                        avatarProfile.hairColor.toLowerCase() === h.hex.toLowerCase()
                          ? 'border-teal-500 scale-110'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                      style={{ backgroundColor: h.hex }}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Beard, Glasses & Sign System */}
            <div className="space-y-2.5">
              <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Features &amp; Sign System
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => updateAvatarProfile({ hasBeard: !avatarProfile.hasBeard })}
                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold ${
                    avatarProfile.hasBeard
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Beard: {avatarProfile.hasBeard ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() => updateAvatarProfile({ hasGlasses: !avatarProfile.hasGlasses })}
                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold ${
                    avatarProfile.hasGlasses
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Glasses: {avatarProfile.hasGlasses ? 'On' : 'Off'}
                </button>
              </div>
              <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                {(['ISL', 'ASL'] as const).map((sys) => (
                  <button
                    key={sys}
                    type="button"
                    onClick={() => setSignSystem(sys)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                      signSystem === sys
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {sys} Signs
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Direct Phone Dialer Bar (when idle or ringing out) */}
      {callState !== 'in-call' && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleDialPhone(dialPhone);
            }}
            className="flex flex-wrap items-center gap-2.5"
          >
            <div className="relative flex-1 min-w-[220px]">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="tel"
                value={dialPhone}
                onChange={(e) => setDialPhone(e.target.value)}
                placeholder="Enter another person’s phone number to call directly..."
                aria-label="Phone number to call"
                className="w-full min-h-[48px] pl-10 pr-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-teal-600"
              />
            </div>

            {callState === 'ringing-out' ? (
              <button
                type="button"
                onClick={handleEndCall}
                className="min-h-[48px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <PhoneOff className="w-4 h-4" />
                <span>Cancel Ringing ({peerInfo?.name || dialPhone})</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!dialPhone.trim()}
                className="min-h-[48px] px-6 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
              >
                <PhoneCall className="w-4 h-4" />
                <span>Call Directly</span>
              </button>
            )}
          </form>

          {/* Live Online Users & Saved Contacts 1-Tap Dial */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span>Online Now on SilentVoice Call ({otherOnlineUsers.length})</span>
              </p>
              {otherOnlineUsers.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No other phone numbers are online yet. Share your Call Link so another person opens Call on their phone or another browser tab and logs in with their number.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {otherOnlineUsers.map((u) => (
                    <button
                      key={u.phoneKey}
                      type="button"
                      disabled={u.busy || callState === 'ringing-out'}
                      onClick={() => {
                        setDialPhone(u.phoneDisplay);
                        handleDialPhone(u.phoneDisplay);
                      }}
                      className="min-h-[44px] px-3.5 rounded-xl border border-emerald-500/50 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-950 dark:text-emerald-200 text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      <PhoneCall className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                      <span>
                        {u.name} ({u.phoneDisplay}) · {u.role === 'sign' ? 'Sign' : 'Voice'}
                        {u.busy ? ' · Busy' : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {contacts.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Saved Contacts (1-Tap Call)
                </p>
                <div className="flex flex-wrap gap-2">
                  {contacts.slice(0, 6).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setDialPhone(c.phone);
                        handleDialPhone(c.phone);
                      }}
                      className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-teal-600 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5"
                    >
                      <Phone className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                      <span>{c.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* =====================================================================
          DUAL CAMERA & 3D AI SIGN CALL STAGE
          - Camera Mode Option 1: AI 3D Sign Man / Own Make 3D Avatar
          - Camera Mode Option 2: Live Person Camera
          - Each Person Can Show Another + Sign Person Chooses 3D Man ON or OFF
         ===================================================================== */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-4 sm:p-6 space-y-5">
        {/* Call Mode Control Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            {/* Explicit Two Camera Mode Options */}
            <div
              className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800"
              role="group"
              aria-label="Choose your camera display mode"
            >
              <button
                type="button"
                onClick={() => void handleSwitchMyCameraMode('3d-avatar')}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  myCameraMode === '3d-avatar'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Box className="w-4 h-4 shrink-0" />
                <span>Option 1: AI 3D Sign Man</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSwitchMyCameraMode('live-camera')}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  myCameraMode === 'live-camera'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>Option 2: Live Person</span>
              </button>
            </div>

            {/* Sign Person Choice: Show or Hide 3D AI Sign Interpreter */}
            <button
              type="button"
              onClick={handleToggle3DInterpreter}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                show3DInterpreter
                  ? 'border-teal-600 bg-teal-50/80 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              {show3DInterpreter ? (
                <>
                  <Eye className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                  <span>3D AI Sign Interpreter: ON</span>
                </>
              ) : (
                <>
                  <EyeOff className="w-4 h-4 shrink-0" />
                  <span>3D AI Sign Interpreter: OFF (Live Person Only)</span>
                </>
              )}
            </button>
          </div>

          {/* Active Call Hardware & Hangup Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleToggleLocalCamera()}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                isCameraOn
                  ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              {isCameraOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
              <span>{isCameraOn ? 'Camera On' : 'Start Camera'}</span>
            </button>

            {callState === 'in-call' && (
              <>
                <button
                  type="button"
                  onClick={handleToggleMuteMic}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    isMicMuted
                      ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {isMicMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  <span>{isMicMuted ? 'Unmute' : 'Mute'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleEndCall}
                  className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>End Call</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Split Dual Video Stage: Left = AI 3D Sign Interpreter / Peer View, Right = Live Person Camera(s) */}
        <div
          className={`grid grid-cols-1 ${
            show3DInterpreter || myCameraMode === '3d-avatar' ? 'lg:grid-cols-12' : 'lg:grid-cols-2'
          } gap-5 items-stretch`}
        >
          {/* Panel A: AI 3D Sign Man / Own Make 3D Avatar (shown whenever Sign Person enables 3D OR myCameraMode is 3d-avatar) */}
          {(show3DInterpreter || myCameraMode === '3d-avatar') && (
            <div className="lg:col-span-7 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Box className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <span>
                    {displayed3DProfile.label} ({signSystem}) — Live Voice-to-Sign Explanation
                  </span>
                </p>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {activeSignTranslation ? activeSignTranslation.glossSentence : 'Ready to sign live speech'}
                </span>
              </div>

              <Sign3DManStage
                translation={activeSignTranslation}
                isPlaying={true}
                speedMs={1550}
                activeStepIndex={activeStepIndex}
                isListening={isSpeakingLive || isRecording208Voice}
                avatarProfile={displayed3DProfile}
                onStepChange={setActiveStepIndex}
              />

              {activeSignTranslation && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs space-y-1">
                  <p className="text-slate-600 dark:text-slate-400">
                    Spoken:{' '}
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {activeSignTranslation.originalSentence}
                    </span>
                  </p>
                  {activeSignTranslation.userLanguageTranslation &&
                    activeSignTranslation.userLanguageTranslation.toLowerCase() !==
                      activeSignTranslation.originalSentence.toLowerCase() && (
                      <p className="text-teal-800 dark:text-teal-300 font-semibold">
                        Translation: {activeSignTranslation.userLanguageTranslation}
                      </p>
                    )}
                </div>
              )}
            </div>
          )}

          {/* Panel B: Live Person Camera Feeds (Other Person + Your Live Camera — Each Can Show Another) */}
          <div
            className={`${
              show3DInterpreter || myCameraMode === '3d-avatar' ? 'lg:col-span-5' : 'lg:col-span-2'
            } grid grid-cols-1 ${
              !show3DInterpreter && myCameraMode === 'live-camera' ? 'md:grid-cols-2' : ''
            } gap-4`}
          >
            {/* Other Person's Live Video Feed */}
            <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 aspect-[4/3] flex items-center justify-center">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className={`w-full h-full object-cover ${hasRemoteStream ? 'block' : 'hidden'}`}
              />
              {!hasRemoteStream && (
                <div className="text-center p-5 space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-slate-800/90 text-teal-400 flex items-center justify-center mx-auto">
                    <User className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-white">
                    {peerInfo
                      ? `${peerInfo.name} (${peerInfo.phoneDisplay})`
                      : 'Other Person’s Live Camera'}
                  </p>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto">
                    {callState === 'in-call'
                      ? peerInfo?.cameraMode === '3d-avatar'
                        ? `${peerInfo.name} chose AI 3D Sign Avatar mode — their live signs appear on the 3D stage.`
                        : 'Connecting live video stream...'
                      : 'Dial any logged-in phone number above to see the other person live here.'}
                  </p>
                </div>
              )}

              <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-slate-950/80 border border-slate-700 text-[11px] font-semibold text-white">
                {peerInfo
                  ? `${peerInfo.name} · ${
                      peerInfo.cameraMode === '3d-avatar' ? 'AI 3D Mode' : 'Live Person'
                    }`
                  : 'Other Person'}
              </div>
            </div>

            {/* Your Own Live Camera Preview (when Live Person option is active or camera is on) */}
            <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 aspect-[4/3] flex items-center justify-center">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${
                  isCameraOn && myCameraMode === 'live-camera' ? 'block' : 'hidden'
                } ${settings.mirrorFrontCamera ? '-scale-x-100' : ''}`}
              />
              {(!isCameraOn || myCameraMode === '3d-avatar') && (
                <div className="text-center p-5 space-y-2.5">
                  <div className="w-11 h-11 rounded-2xl bg-slate-800/90 text-teal-400 flex items-center justify-center mx-auto">
                    {myCameraMode === '3d-avatar' ? (
                      <Box className="w-5 h-5" />
                    ) : (
                      <Camera className="w-5 h-5" />
                    )}
                  </div>
                  <p className="text-sm font-semibold text-white">
                    {myCameraMode === '3d-avatar'
                      ? `Showing ${avatarProfile.label} to Caller`
                      : `Your Live Camera (${account.name})`}
                  </p>
                  {myCameraMode === 'live-camera' && !isCameraOn && (
                    <button
                      type="button"
                      onClick={() => void ensureLocalMedia(true)}
                      className="min-h-[40px] px-4 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>Turn On Live Camera</span>
                    </button>
                  )}
                </div>
              )}

              <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-slate-950/80 border border-slate-700 text-[11px] font-semibold text-white">
                You ({account.name}) · {myCameraMode === '3d-avatar' ? 'AI 3D Avatar' : 'Live Person'}
              </div>
            </div>
          </div>
        </div>

        {/* ===================================================================
            LIVE TWO-WAY VOICE <-> 3D SIGN COMMUNICATION BAR
            - Non-Sign Person Talks (Live Mic / 208-Lang Mic / Type) -> 3D AI Sign Man explains!
            - Sign Person Answers -> Spoken aloud to the Non-Sign Person!
           =================================================================== */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          {/* Non-Sign Person Talks -> 3D AI Man Explains With Signs */}
          <div className="rounded-xl bg-slate-50/90 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Non-Sign Person Talks → 3D AI Explains in Signs
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Speak in {myLang.name} or any of 208 languages — immediately animated on the 3D Sign Avatar for the other person.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={isSpeakingLive ? stopLiveSpeechToSign : startLiveSpeechToSign}
                className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  isSpeakingLive
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white'
                }`}
              >
                {isSpeakingLive ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                <span>{isSpeakingLive ? 'Stop Live Talk' : 'Talk Live → 3D Sign'}</span>
              </button>

              <button
                type="button"
                onClick={isRecording208Voice ? stop208VoiceRecord : () => void start208VoiceRecord()}
                disabled={isTranscribing208Voice}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  isRecording208Voice
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white'
                }`}
              >
                {isTranscribing208Voice ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isRecording208Voice ? (
                  <Square className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Radio className="w-4 h-4" />
                )}
                <span>
                  {isTranscribing208Voice
                    ? 'Signing...'
                    : isRecording208Voice
                    ? 'Stop & Sign'
                    : '208-Lang Voice Mic'}
                </span>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!talkTextInput.trim()) return;
                void translateAndBroadcastSpeechToSign(talkTextInput);
                setTalkTextInput('');
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={talkTextInput}
                onChange={(e) => setTalkTextInput(e.target.value)}
                placeholder="Or type spoken message to sign on 3D Avatar..."
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={!talkTextInput.trim()}
                className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                Sign Live
              </button>
            </form>
          </div>

          {/* Sign Person Replies -> Spoken Aloud to Non-Sign Person */}
          <div className="rounded-xl bg-slate-50/90 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Sign Person Replies → Speaks Aloud to Caller
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tap a quick answer or type your reply — the other person hears it spoken aloud immediately.
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {['Yes, I understand', 'Please speak slowly', 'I am coming now', 'Thank you'].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleSendSignPersonReply(q)}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-600 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1"
                >
                  <Volume2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                  <span>{q}</span>
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendSignPersonReply();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={replyInput}
                onChange={(e) => setReplyInput(e.target.value)}
                placeholder="Type your reply to speak aloud to the other person..."
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={!replyInput.trim()}
                className="min-h-[42px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Speak Reply</span>
              </button>
            </form>
          </div>
        </div>

        {/* Live Call Caption History */}
        {transcriptLog.length > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Live Call Transcript
            </h3>
            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {transcriptLog.map((entry) => (
                <div
                  key={entry.id}
                  className={`rounded-xl px-3 py-2 text-xs ${
                    entry.sender === 'me'
                      ? 'bg-teal-50/70 dark:bg-teal-950/35 text-slate-900 dark:text-slate-100'
                      : 'bg-slate-100 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100'
                  }`}
                >
                  <span className="font-semibold text-teal-800 dark:text-teal-300">
                    {entry.senderName}:
                  </span>{' '}
                  <span>{entry.text}</span>
                  {entry.translated && entry.translated.toLowerCase() !== entry.text.toLowerCase() && (
                    <span className="text-slate-500 dark:text-slate-400"> ({entry.translated})</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
