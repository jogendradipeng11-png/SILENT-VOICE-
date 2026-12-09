import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Ear,
  Lock,
  Phone,
  Shield,
  SlidersHorizontal,
  Unlock,
  WifiOff,
} from 'lucide-react';
import { CallView } from './components/CallView';
import { CommunicateView } from './components/CommunicateView';
import { ListenView } from './components/ListenView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { TrainModelView } from './components/TrainModelView';
import { VaultPrivacyView } from './components/VaultPrivacyView';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  DEFAULT_VAULT_DATA,
  decryptVault,
  encryptVault,
  exportEncryptedEnvelopeJSON,
  importEncryptedEnvelopeJSON,
  readStoredEnvelope,
  wipeEncryptedVault,
} from './lib/cryptoVault';
import type {
  AppSettings,
  EncryptedEnvelope,
  LearnedProfile,
  NavTab,
  ProviderAvailability,
  RecognitionResult,
  SavedMessage,
  VaultData,
  WhatsAppContact,
} from './types';

const DEFAULT_PROVIDERS: ProviderAvailability = {
  gemini: false,
  grok: false,
  local: false,
  onDeviceCache: true,
};

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const isOnline = useOnlineStatus();
  const [initialCallPhone] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('call')?.trim() || '';
    } catch {
      return '';
    }
  });
  const [activeTab, setActiveTab] = useState<NavTab>(() => (initialCallPhone ? 'call' : 'communicate'));
  const [onlineAiAvailable, setOnlineAiAvailable] = useState(false);
  const [providers, setProviders] = useState<ProviderAvailability>(DEFAULT_PROVIDERS);

  const [vault, setVault] = useState<VaultData>(DEFAULT_VAULT_DATA);
  const vaultRef = useRef<VaultData>(DEFAULT_VAULT_DATA);
  const encryptQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [envelopeMeta, setEnvelopeMeta] = useState<EncryptedEnvelope | null>(null);
  const [activePasscode, setActivePasscode] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [isVaultReady, setIsVaultReady] = useState(false);

  // Unlock modal inputs
  const [unlockInput, setUnlockInput] = useState('');
  const [unlockError, setUnlockError] = useState('');

  // Load encrypted vault on startup
  useEffect(() => {
    const load = async () => {
      const env = readStoredEnvelope();
      if (!env) {
        try {
          const initialEnv = await encryptVault(DEFAULT_VAULT_DATA, null);
          setEnvelopeMeta(initialEnv);
        } catch {
          // Web Crypto fallback
        }
        vaultRef.current = DEFAULT_VAULT_DATA;
        setVault(DEFAULT_VAULT_DATA);
        setIsVaultReady(true);
        return;
      }

      setEnvelopeMeta(env);
      if (env.hasCustomPasscode) {
        setIsLocked(true);
        setIsVaultReady(true);
        return;
      }

      try {
        const decrypted = await decryptVault(env, null);
        vaultRef.current = decrypted;
        setVault(decrypted);
      } catch {
        vaultRef.current = DEFAULT_VAULT_DATA;
        setVault(DEFAULT_VAULT_DATA);
      } finally {
        setIsVaultReady(true);
      }
    };
    void load();
  }, []);

  // Check server-side AI provider availability (Gemini, Grok, Local Model Server)
  useEffect(() => {
    if (!isOnline || vault.settings.strictOfflineMode) {
      setOnlineAiAvailable(false);
      setProviders(DEFAULT_PROVIDERS);
      return;
    }
    let cancelled = false;
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            onlineAiAvailable?: boolean;
            providers?: ProviderAvailability;
          } | null
        ) => {
          if (!cancelled) {
            setOnlineAiAvailable(Boolean(data?.onlineAiAvailable));
            setProviders(data?.providers ?? DEFAULT_PROVIDERS);
          }
        }
      )
      .catch(() => {
        if (!cancelled) {
          setOnlineAiAvailable(false);
          setProviders(DEFAULT_PROVIDERS);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOnline, vault.settings.strictOfflineMode]);

  // Apply light/dark theme to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (vault.settings.darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [vault.settings.darkMode]);

  // Persist encrypted vault atomically with functional updates so concurrent updates never clobber each other
  const persistVault = useCallback(
    async (next: VaultData, passcodeOverride?: string | null) => {
      vaultRef.current = next;
      setVault(next);
      const codeToUse = passcodeOverride !== undefined ? passcodeOverride : activePasscode;
      encryptQueueRef.current = encryptQueueRef.current
        .then(async () => {
          const env = await encryptVault(vaultRef.current, codeToUse);
          setEnvelopeMeta(env);
        })
        .catch(() => {
          // Ignore storage quota errors cleanly
        });
      await encryptQueueRef.current;
    },
    [activePasscode]
  );

  const updateVault = useCallback(
    (updater: (prev: VaultData) => VaultData, passcodeOverride?: string | null) => {
      const next = updater(vaultRef.current);
      return persistVault(next, passcodeOverride);
    },
    [persistVault]
  );

  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    void updateVault((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  };

  const handleSaveMessage = (msg: Omit<SavedMessage, 'id' | 'createdAt'>) => {
    const item: SavedMessage = {
      ...msg,
      id: uid('msg'),
      createdAt: Date.now(),
    };
    void updateVault((prev) => ({
      ...prev,
      messages: [item, ...prev.messages].slice(0, 200),
    }));
  };

  const handleDeleteMessage = (id: string) => {
    void updateVault((prev) => ({
      ...prev,
      messages: prev.messages.filter((m) => m.id !== id),
    }));
  };

  const handleTogglePinMessage = (id: string) => {
    void updateVault((prev) => ({
      ...prev,
      messages: prev.messages.map((m) => (m.id === id ? { ...m, pinned: !m.pinned } : m)),
    }));
  };

  const handleAddContact = (contact: Omit<WhatsAppContact, 'id'>) => {
    const item: WhatsAppContact = {
      ...contact,
      id: uid('cnt'),
    };
    void updateVault((prev) => ({
      ...prev,
      contacts: [item, ...prev.contacts],
    }));
  };

  const handleDeleteContact = (id: string) => {
    void updateVault((prev) => ({
      ...prev,
      contacts: prev.contacts.filter((c) => c.id !== id),
    }));
  };

  const handleAddConversationTurn = (
    speaker: 'me' | 'partner',
    text: string,
    languageCode: string,
    translatedText?: string
  ) => {
    const turn = {
      id: uid('trn'),
      speaker,
      text,
      translatedText,
      languageCode,
      timestamp: Date.now(),
    };
    void updateVault((prev) => ({
      ...prev,
      conversation: [...prev.conversation, turn].slice(-60),
    }));
  };

  const handleClearConversation = () => {
    void updateVault((prev) => ({
      ...prev,
      conversation: [],
    }));
  };

  const handleRecordRecognition = (_result: RecognitionResult) => {
    void updateVault((prev) => ({
      ...prev,
      stats: {
        ...prev.stats,
        totalRecognitions: prev.stats.totalRecognitions + 1,
      },
    }));
  };

  const handleReinforceModel = (
    phrase: string,
    sequence: number[][] | undefined,
    isCorrection: boolean,
    matchedProfileId?: string
  ) => {
    const clean = phrase.trim();
    if (!clean) return;

    const now = Date.now();
    void updateVault((prev) => {
      const existingIndex = prev.learnedProfiles.findIndex(
        (p) =>
          (matchedProfileId && p.id === matchedProfileId && !isCorrection) ||
          p.phrase.toLowerCase() === clean.toLowerCase()
      );

      let nextProfiles: LearnedProfile[];
      if (existingIndex >= 0) {
        nextProfiles = prev.learnedProfiles.map((p, idx) => {
          if (idx !== existingIndex) return p;
          const nextSamples = sequence ? [...p.samples, sequence].slice(-5) : p.samples;
          return {
            ...p,
            samples: nextSamples,
            confirmations: p.confirmations + (isCorrection ? 0 : 1),
            corrections: p.corrections + (isCorrection ? 1 : 0),
            lastUsedAt: now,
          };
        });
      } else {
        const created: LearnedProfile = {
          id: uid('lip'),
          phrase: clean,
          languageCode: prev.settings.languageCode,
          category: 'custom',
          samples: sequence ? [sequence] : [],
          confirmations: isCorrection ? 0 : 1,
          corrections: isCorrection ? 1 : 0,
          lastUsedAt: now,
          createdAt: now,
        };
        nextProfiles = [created, ...prev.learnedProfiles].slice(0, 80);
      }

      return {
        ...prev,
        learnedProfiles: nextProfiles,
        stats: {
          ...prev.stats,
          totalConfirmations: prev.stats.totalConfirmations + (isCorrection ? 0 : 1),
          totalCorrections: prev.stats.totalCorrections + (isCorrection ? 1 : 0),
        },
      };
    });
  };

  const handleAddTrainingSample = (
    phrase: string,
    sequence: number[][],
    category: LearnedProfile['category'],
    gestureHint?: string
  ) => {
    const clean = phrase.trim();
    if (!clean) return;
    const now = Date.now();
    void updateVault((prev) => {
      const idx = prev.learnedProfiles.findIndex(
        (p) => p.phrase.toLowerCase() === clean.toLowerCase()
      );

      let nextProfiles: LearnedProfile[];
      if (idx >= 0) {
        nextProfiles = prev.learnedProfiles.map((p, i) =>
          i === idx
            ? {
                ...p,
                samples: [...p.samples, sequence].slice(-6),
                gestureHint: gestureHint ?? p.gestureHint,
                category,
                lastUsedAt: now,
              }
            : p
        );
      } else {
        const created: LearnedProfile = {
          id: uid('lip'),
          phrase: clean,
          languageCode: prev.settings.languageCode,
          gestureHint,
          category,
          samples: [sequence],
          confirmations: 1,
          corrections: 0,
          lastUsedAt: now,
          createdAt: now,
        };
        nextProfiles = [created, ...prev.learnedProfiles].slice(0, 80);
      }

      return {
        ...prev,
        learnedProfiles: nextProfiles,
      };
    });
  };

  const handleDeleteProfile = (id: string) => {
    void updateVault((prev) => ({
      ...prev,
      learnedProfiles: prev.learnedProfiles.filter((p) => p.id !== id),
    }));
  };

  const handleSetPasscode = async (newPasscode: string | null) => {
    setActivePasscode(newPasscode);
    await persistVault(vaultRef.current, newPasscode);
  };

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!envelopeMeta) return;
    setUnlockError('');
    try {
      const decrypted = await decryptVault(envelopeMeta, unlockInput);
      vaultRef.current = decrypted;
      setVault(decrypted);
      setActivePasscode(unlockInput);
      setIsLocked(false);
      setUnlockInput('');
    } catch {
      setUnlockError('Incorrect passcode. Please try again.');
    }
  };

  const handleExportBackup = () => {
    const raw = exportEncryptedEnvelopeJSON();
    if (!raw) return;
    const blob = new Blob([raw], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `silentvoice-encrypted-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = async (jsonText: string, passcode: string | null) => {
    const { data, envelope } = await importEncryptedEnvelopeJSON(jsonText, passcode);
    vaultRef.current = data;
    setVault(data);
    setEnvelopeMeta(envelope);
    setActivePasscode(envelope.hasCustomPasscode ? passcode : null);
  };

  const handleWipeAllData = () => {
    wipeEncryptedVault();
    setActivePasscode(null);
    setIsLocked(false);
    void persistVault(DEFAULT_VAULT_DATA, null);
  };

  if (!isVaultReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] dark:bg-[#0B1117] text-slate-600 dark:text-slate-300 text-sm">
        Unlocking encrypted local vault...
      </div>
    );
  }

  if (isLocked) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[#F7F8FA] dark:bg-[#0B1117]">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-5 shadow-xs">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              SilentVoice Vault Locked
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Enter your passcode to decrypt your personal lip model, saved phrases, and WhatsApp contacts locally.
            </p>
          </div>
          <form onSubmit={(e) => void handleUnlockVault(e)} className="space-y-3">
            <input
              type="password"
              value={unlockInput}
              onChange={(e) => setUnlockInput(e.target.value)}
              placeholder="Enter vault passcode"
              autoFocus
              aria-label="Vault passcode"
              className="w-full min-h-[48px] px-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-base text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-teal-600"
            />
            {unlockError && (
              <p className="text-xs font-medium text-rose-700 dark:text-rose-400">{unlockError}</p>
            )}
            <button
              type="submit"
              className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Unlock className="w-4 h-4" />
              <span>Decrypt & Open</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: NavTab; label: string; mobileLabel: string; icon: React.ReactNode }> = [
    { id: 'communicate', label: 'Communicate', mobileLabel: 'Speak', icon: <Camera className="w-5 h-5" /> },
    { id: 'listen', label: 'Live Captions', mobileLabel: 'Listen', icon: <Ear className="w-5 h-5" /> },
    { id: 'call', label: 'Call', mobileLabel: 'Call', icon: <Phone className="w-5 h-5" /> },
    { id: 'train', label: 'Train Model', mobileLabel: 'Train', icon: <SlidersHorizontal className="w-5 h-5" /> },
    { id: 'vault', label: 'Encrypted Vault', mobileLabel: 'Vault', icon: <Shield className="w-5 h-5" /> },
  ];

  const handleHeaderAction = () => {
    if (envelopeMeta?.hasCustomPasscode) {
      setIsLocked(true);
    } else {
      handleUpdateSettings({ strictOfflineMode: !vault.settings.strictOfflineMode });
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] dark:bg-[#0B1117] text-slate-900 dark:text-slate-100">
      {/* Top Bar: Strict 3-Zone Contract (Brand — 4 Single-Line Nav Links — 1 Primary Action) */}
      <header className="sticky top-0 z-30 h-14 sm:h-16 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('communicate')}
            className="text-lg font-bold tracking-tight font-display text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-teal-600 rounded"
          >
            SilentVoice
          </button>

          {/* Zone 2: 4 Clean Single-Line Text Navigation Links (Desktop) */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id
                    ? 'border-teal-700 dark:border-teal-400 text-slate-900 dark:text-white font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Install App & Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={handleHeaderAction}
              className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              {envelopeMeta?.hasCustomPasscode
                ? 'Lock Vault'
                : vault.settings.strictOfflineMode
                ? 'Offline Lock On'
                : 'Go Offline'}
            </button>
          </div>
        </div>
      </header>

      {/* Non-intrusive real offline connectivity banner */}
      {!isOnline && (
        <div
          role="status"
          className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-900/60 px-4 py-2 text-center text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center justify-center gap-2"
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            Offline Mode Active — Local lip recognition, device speech output, and encrypted vault remain fully available.
          </span>
        </div>
      )}

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-6 pb-24 md:pb-12">
        {activeTab === 'communicate' && (
          <CommunicateView
            isOnline={isOnline}
            onlineAiAvailable={onlineAiAvailable}
            providers={providers}
            settings={vault.settings}
            learnedProfiles={vault.learnedProfiles}
            contacts={vault.contacts}
            recentPhrases={vault.conversation
              .filter((t) => t.speaker === 'me')
              .slice(-6)
              .map((t) => t.text)}
            onUpdateSettings={handleUpdateSettings}
            onSaveMessage={handleSaveMessage}
            onRecordRecognition={handleRecordRecognition}
            onReinforceModel={handleReinforceModel}
            onAddConversationTurn={handleAddConversationTurn}
          />
        )}

        {activeTab === 'listen' && (
          <ListenView
            isOnline={isOnline}
            onlineAiAvailable={onlineAiAvailable}
            settings={vault.settings}
            contacts={vault.contacts}
            conversation={vault.conversation}
            onUpdateSettings={handleUpdateSettings}
            onAddConversationTurn={handleAddConversationTurn}
            onClearConversation={handleClearConversation}
            onSaveMessage={handleSaveMessage}
          />
        )}

        {activeTab === 'call' && (
          <CallView
            isOnline={isOnline}
            onlineAiAvailable={onlineAiAvailable}
            settings={vault.settings}
            contacts={vault.contacts}
            initialDialPhone={initialCallPhone}
          />
        )}

        {activeTab === 'train' && (
          <TrainModelView
            settings={vault.settings}
            learnedProfiles={vault.learnedProfiles}
            stats={vault.stats}
            onUpdateSettings={handleUpdateSettings}
            onAddTrainingSample={handleAddTrainingSample}
            onDeleteProfile={handleDeleteProfile}
          />
        )}

        {activeTab === 'vault' && (
          <VaultPrivacyView
            messages={vault.messages}
            contacts={vault.contacts}
            settings={vault.settings}
            providers={providers}
            learnedCount={vault.learnedProfiles.length}
            envelopeMeta={envelopeMeta}
            hasCustomPasscode={Boolean(envelopeMeta?.hasCustomPasscode)}
            onUpdateSettings={handleUpdateSettings}
            onDeleteMessage={handleDeleteMessage}
            onTogglePinMessage={handleTogglePinMessage}
            onAddContact={handleAddContact}
            onDeleteContact={handleDeleteContact}
            onSetPasscode={handleSetPasscode}
            onLockNow={() => setIsLocked(true)}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onWipeAllData={handleWipeAllData}
          />
        )}
      </main>

      {/* Quiet Desktop Footer */}
      <footer className="hidden md:block border-t border-slate-200/80 dark:border-slate-800 py-5 px-6">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span>SilentVoice · Privacy-first offline & online assistive communication</span>
          <span>AES-256-GCM local encryption · Zero camera retention</span>
        </div>
      </footer>

      {/* Mobile Bottom Tab Bar (Thumb-Zone Ergonomics, <= 15% aggregate sticky height) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-5 h-14 items-center">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active
                    ? 'text-teal-700 dark:text-teal-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.icon}
                <span className="text-[11px] leading-none whitespace-nowrap">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
