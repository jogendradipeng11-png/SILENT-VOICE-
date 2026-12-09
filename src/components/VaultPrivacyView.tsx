import React, { useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Database,
  Download,
  KeyRound,
  Lock,
  MessageCircle,
  Moon,
  Pin,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import { INDIAN_OFFICIAL_LANGUAGES, getLanguageByCode } from '../lib/languages';
import {
  clearLocalModelCache,
  getLocalCacheStats,
  prewarmLanguageOfflineCache,
} from '../lib/modelCache';
import { buildWhatsAppUrl, speakText } from '../lib/speechEngine';
import type {
  AIProviderChoice,
  AppSettings,
  EncryptedEnvelope,
  ProviderAvailability,
  SavedMessage,
  WhatsAppContact,
} from '../types';

interface VaultPrivacyViewProps {
  messages: SavedMessage[];
  contacts: WhatsAppContact[];
  settings: AppSettings;
  providers: ProviderAvailability;
  learnedCount: number;
  envelopeMeta: EncryptedEnvelope | null;
  hasCustomPasscode: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onDeleteMessage: (id: string) => void;
  onTogglePinMessage: (id: string) => void;
  onAddContact: (contact: Omit<WhatsAppContact, 'id'>) => void;
  onDeleteContact: (id: string) => void;
  onSetPasscode: (newPasscode: string | null) => Promise<void>;
  onLockNow: () => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string, passcode: string | null) => Promise<void>;
  onWipeAllData: () => void;
}

export const VaultPrivacyView: React.FC<VaultPrivacyViewProps> = ({
  messages,
  contacts,
  settings,
  providers,
  learnedCount,
  envelopeMeta,
  hasCustomPasscode,
  onUpdateSettings,
  onDeleteMessage,
  onTogglePinMessage,
  onAddContact,
  onDeleteContact,
  onSetPasscode,
  onLockNow,
  onExportBackup,
  onImportBackup,
  onWipeAllData,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactRelation, setContactRelation] = useState('Family');

  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeConfirm, setPasscodeConfirm] = useState('');
  const [securityNotice, setSecurityNotice] = useState('');
  const [securityError, setSecurityError] = useState('');
  const [confirmWipeArmed, setConfirmWipeArmed] = useState(false);

  const [importPasscode, setImportPasscode] = useState('');
  const [cacheStats, setCacheStats] = useState(() => getLocalCacheStats());
  const [cacheNotice, setCacheNotice] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeLang = getLanguageByCode(settings.languageCode);

  const handlePrewarmCurrentLanguage = () => {
    const added = prewarmLanguageOfflineCache(settings.languageCode);
    setCacheStats(getLocalCacheStats());
    setCacheNotice(
      added > 0
        ? `Cached ${added} offline Jarvis & translation entries for ${activeLang.name}.`
        : `${activeLang.name} is already cached offline on this device.`
    );
  };

  const handlePrewarmAllIndianLanguages = () => {
    let totalAdded = 0;
    for (const lang of INDIAN_OFFICIAL_LANGUAGES) {
      totalAdded += prewarmLanguageOfflineCache(lang.code);
    }
    setCacheStats(getLocalCacheStats());
    setCacheNotice(
      totalAdded > 0
        ? `Pre-cached all 22 official Indian languages (${totalAdded} offline Jarvis & phrase entries ready). Use "Cache ${activeLang.name}" for any regional language.`
        : 'All 22 official Indian languages are already cached offline.'
    );
  };

  const handleClearCache = () => {
    clearLocalModelCache();
    setCacheStats(getLocalCacheStats());
    setCacheNotice('Cleared local response cache (your encrypted saved messages and trained lip profiles remain intact).');
  };

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? messages.filter(
          (m) =>
            m.text.toLowerCase().includes(q) ||
            m.languageName.toLowerCase().includes(q) ||
            (m.englishMeaning ?? '').toLowerCase().includes(q)
        )
      : messages;
    return [...list].sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      return b.createdAt - a.createdAt;
    });
  }, [messages, searchQuery]);

  const handleAddContactSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = contactPhone.replace(/[^\d]/g, '');
    if (!contactName.trim() || cleanPhone.length < 7) {
      setSecurityError('Enter a contact name and valid phone number with country code (e.g. 15551234567).');
      return;
    }
    setSecurityError('');
    onAddContact({
      name: contactName.trim(),
      phone: cleanPhone,
      relation: contactRelation.trim() || 'Contact',
    });
    setContactName('');
    setContactPhone('');
    setSecurityNotice('WhatsApp contact encrypted and added to Vault.');
  };

  const handleSavePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityError('');
    setSecurityNotice('');

    if (passcodeInput.length < 4) {
      setSecurityError('Choose a passcode of at least 4 characters or digits.');
      return;
    }
    if (passcodeInput !== passcodeConfirm) {
      setSecurityError('Passcodes do not match.');
      return;
    }
    try {
      await onSetPasscode(passcodeInput);
      setPasscodeInput('');
      setPasscodeConfirm('');
      setSecurityNotice('Vault re-encrypted with your personal AES-256-GCM passcode.');
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : 'Unable to set passcode.');
    }
  };

  const handleRemovePasscode = async () => {
    setSecurityError('');
    try {
      await onSetPasscode(null);
      setSecurityNotice('Switched back to automatic device-bound AES-256-GCM encryption.');
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : 'Unable to update encryption.');
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSecurityError('');
    setSecurityNotice('');
    try {
      const text = await file.text();
      await onImportBackup(text, importPasscode || null);
      setImportPasscode('');
      setSecurityNotice('Encrypted backup decrypted and restored locally.');
    } catch (err) {
      setSecurityError(
        err instanceof Error
          ? err.message
          : 'Could not decrypt backup. Verify the backup file and passcode.'
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50 [text-wrap:balance]">
            Encrypted Vault & Accessibility Settings
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            All saved phrases, contacts, and personal lip patterns are encrypted on-device using Web Crypto AES-256-GCM.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <PWAInstallButton />
          {hasCustomPasscode && (
            <button
              type="button"
              onClick={onLockNow}
              className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold inline-flex items-center gap-2 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
            >
              <Lock className="w-4 h-4" />
              <span>Lock Vault</span>
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 cols: Saved Encrypted Messages + WhatsApp Contacts */}
        <div className="lg:col-span-7 space-y-6">
          {/* Saved Messages */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Saved Encrypted Messages
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {messages.length} saved · Tap to speak aloud or forward on WhatsApp
                </p>
              </div>

              <label className="relative flex items-center sm:w-56">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                <span className="sr-only">Search saved messages</span>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search saved text..."
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100"
                />
              </label>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredMessages.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  {messages.length === 0
                    ? 'No messages saved yet. Tap "Save Encrypted" in the Communicate or Listen tab.'
                    : 'No saved messages match your search.'}
                </p>
              ) : (
                filteredMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-semibold text-slate-900 dark:text-slate-100 break-words">
                        {msg.text}
                      </p>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span>{msg.languageName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{new Date(msg.createdAt).toLocaleString()}</span>
                        {msg.pinned && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-teal-700 dark:text-teal-400 font-medium">Pinned</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          speakText({
                            text: msg.text,
                            languageCode: msg.languageCode,
                            rate: settings.speechRate,
                            pitch: settings.speechPitch,
                          })
                        }
                        className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-600 inline-flex items-center justify-center"
                        title="Speak message"
                        aria-label={`Speak ${msg.text}`}
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>

                      <a
                        href={buildWhatsAppUrl(msg.text)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[42px] min-w-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white inline-flex items-center justify-center"
                        title="Send via WhatsApp"
                        aria-label={`Send ${msg.text} on WhatsApp`}
                      >
                        <MessageCircle className="w-4 h-4" />
                      </a>

                      <button
                        type="button"
                        onClick={() => onTogglePinMessage(msg.id)}
                        className={`min-h-[42px] min-w-[42px] rounded-xl border inline-flex items-center justify-center ${
                          msg.pinned
                            ? 'border-teal-600 text-teal-700 dark:text-teal-400 bg-teal-50/50 dark:bg-teal-950/40'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                        title={msg.pinned ? 'Unpin message' : 'Pin message'}
                        aria-label={msg.pinned ? 'Unpin message' : 'Pin message'}
                      >
                        <Pin className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteMessage(msg.id)}
                        className="min-h-[42px] min-w-[42px] rounded-xl text-slate-400 hover:text-rose-600 inline-flex items-center justify-center"
                        title="Delete message"
                        aria-label="Delete message"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Encrypted WhatsApp Quick Contacts */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                WhatsApp Emergency & Family Contacts
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Stored encrypted locally so you can message family, caregivers, or doctors in one tap.
              </p>
            </div>

            <form onSubmit={handleAddContactSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Name (e.g., Mom, Dr. Patel)"
                aria-label="Contact name"
                className="sm:col-span-4 min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100"
              />
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="Country + Number (e.g. 919876543210)"
                aria-label="WhatsApp phone number with country code"
                className="sm:col-span-5 min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 font-mono"
              />
              <button
                type="submit"
                className="sm:col-span-3 min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                <span>Add</span>
              </button>
            </form>

            {contacts.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {contacts.map((c) => (
                  <div key={c.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {c.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        +{c.phone} · {c.relation}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <a
                        href={buildWhatsAppUrl('Hello, I am messaging from SilentVoice.', c.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[40px] px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Message</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => onDeleteContact(c.id)}
                        className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-rose-600 inline-flex items-center justify-center"
                        aria-label={`Remove ${c.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right 5 cols: AES-256-GCM Encryption & Accessibility Preferences */}
        <div className="lg:col-span-5 space-y-6">
          {/* Encryption & Security Controls */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>Encryption & Privacy</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                  {envelopeMeta
                    ? `${envelopeMeta.alg} · ${envelopeMeta.kdf} (${envelopeMeta.iterations.toLocaleString()} iter)`
                    : 'AES-GCM-256 · PBKDF2-SHA256'}
                </p>
              </div>
            </div>

            {securityError && (
              <p className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3.5 py-2.5">
                {securityError}
              </p>
            )}
            {securityNotice && (
              <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-xl px-3.5 py-2.5">
                {securityNotice}
              </p>
            )}

            {/* Vault Passcode Form */}
            <form onSubmit={(e) => void handleSavePasscode(e)} className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" />
                <span>{hasCustomPasscode ? 'Change Vault Passcode' : 'Protect Vault with Personal Passcode'}</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="New passcode (4+ chars)"
                  aria-label="New vault passcode"
                  className="min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  value={passcodeConfirm}
                  onChange={(e) => setPasscodeConfirm(e.target.value)}
                  placeholder="Confirm passcode"
                  aria-label="Confirm vault passcode"
                  className="min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap"
                >
                  {hasCustomPasscode ? 'Update Passcode' : 'Enable Passcode Lock'}
                </button>
                {hasCustomPasscode && (
                  <button
                    type="button"
                    onClick={() => void handleRemovePasscode()}
                    className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Remove Passcode
                  </button>
                )}
              </div>
            </form>

            {/* Encrypted Backup Export / Import */}
            <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Encrypted Backup & Local Wipe
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onExportBackup}
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Encrypted File</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Restore Backup</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => void handleFileImport(e)}
                  className="hidden"
                />
              </div>
              <input
                type="password"
                value={importPasscode}
                onChange={(e) => setImportPasscode(e.target.value)}
                placeholder="Backup passcode (if restoring a locked file)"
                aria-label="Passcode for backup restoration"
                className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100"
              />

              <div className="pt-2">
                {!confirmWipeArmed ? (
                  <button
                    type="button"
                    onClick={() => setConfirmWipeArmed(true)}
                    className="text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline"
                  >
                    Erase all local encrypted data...
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900">
                    <span className="text-xs font-medium text-rose-800 dark:text-rose-200">
                      Permanently delete saved messages, contacts, and trained lip profiles?
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onWipeAllData();
                        setConfirmWipeArmed(false);
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800"
                    >
                      Confirm Erase
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmWipeArmed(false)}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* AI Model Providers & Local Offline App Cache */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
                <Cpu className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>AI Models & Local App Cache</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Model API keys are kept strictly on the server environment (Render / Secrets). Responses are cached locally on this device for instant offline reuse.
              </p>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800 dark:text-slate-200">Google Gemini</span>
                <span className={providers.gemini ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-slate-500 dark:text-slate-400'}>
                  {providers.gemini ? 'Connected on server' : 'Set GEMINI_API_KEY on server'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800 dark:text-slate-200">Grok (xAI)</span>
                <span className={providers.grok ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-slate-500 dark:text-slate-400'}>
                  {providers.grok ? 'Connected on server' : 'Set GROK_API_KEY on server'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800 dark:text-slate-200">Local LLM Server (Ollama / LM Studio)</span>
                <span className={providers.local ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-slate-500 dark:text-slate-400'}>
                  {providers.local ? 'Connected on server' : 'Set LOCAL_MODEL_URL on server'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800 dark:text-slate-200">On-Device Offline Cache & DTW Model</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Always ready offline</span>
              </div>
            </div>

            <label className="block pt-1">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Preferred Model Engine
              </span>
              <select
                value={settings.strictOfflineMode ? 'offline-cache' : settings.preferredProvider}
                onChange={(e) => {
                  const choice = e.target.value as AIProviderChoice;
                  onUpdateSettings({
                    preferredProvider: choice,
                    strictOfflineMode: choice === 'offline-cache',
                  });
                }}
                className="w-full min-h-[44px] px-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-slate-100"
              >
                <option value="auto">Auto (Local Cache first, then Gemini / Grok / Local Server)</option>
                <option value="gemini">Google Gemini</option>
                <option value="grok">Grok (xAI)</option>
                <option value="local">Local LLM Server</option>
                <option value="offline-cache">On-Device Offline Cache Only</option>
              </select>
            </label>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-sans font-semibold text-slate-700 dark:text-slate-200">
                  <Database className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  <span>Local Cache Memory</span>
                </span>
                <span>
                  {cacheStats.translationCount} translations · {cacheStats.jarvisCount} Jarvis · {learnedCount} lip models · {cacheStats.cacheHits} hits
                </span>
              </div>

              {cacheNotice && (
                <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-xl px-3.5 py-2.5">
                  {cacheNotice}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handlePrewarmAllIndianLanguages}
                  className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  Pre-Cache All 22 Indian Languages
                </button>
                <button
                  type="button"
                  onClick={handlePrewarmCurrentLanguage}
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Cache {activeLang.name}
                </button>
                <button
                  type="button"
                  onClick={handleClearCache}
                  className="min-h-[42px] px-3 rounded-xl text-xs font-medium text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 whitespace-nowrap"
                >
                  Clear Cache
                </button>
              </div>
            </div>
          </section>

          {/* Accessibility & Voice Preferences */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Accessibility & Voice Output
            </h2>

            <div className="space-y-3.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium text-slate-900 dark:text-slate-100">Theme</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    High-contrast light or low-glare dark mode
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ darkMode: !settings.darkMode })}
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  {settings.darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  <span>{settings.darkMode ? 'Light Mode' : 'Dark Mode'}</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium text-slate-900 dark:text-slate-100">Large Display Text</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Extra-large live captions and output text
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ largeTextMode: !settings.largeTextMode })}
                  className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    settings.largeTextMode
                      ? 'bg-teal-700 text-white'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {settings.largeTextMode ? 'Enabled' : 'Standard'}
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <label className="block">
                  <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300 mb-1 tabular-nums">
                    <span>Voice Speed</span>
                    <span>{settings.speechRate.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min="0.6"
                    max="1.4"
                    step="0.05"
                    value={settings.speechRate}
                    onChange={(e) => onUpdateSettings({ speechRate: Number(e.target.value) })}
                    className="w-full accent-teal-700"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300 mb-1 tabular-nums">
                    <span>Voice Pitch</span>
                    <span>{settings.speechPitch.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min="0.7"
                    max="1.3"
                    step="0.05"
                    value={settings.speechPitch}
                    onChange={(e) => onUpdateSettings({ speechPitch: Number(e.target.value) })}
                    className="w-full accent-teal-700"
                  />
                </label>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
