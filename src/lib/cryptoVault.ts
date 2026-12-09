import type { EncryptedEnvelope, VaultData } from '../types';

const STORAGE_KEY = 'silentvoice_encrypted_vault_v1';
const DEVICE_SECRET_KEY = 'silentvoice_device_seed_v1';
const PBKDF2_ITERATIONS = 100_000;

export const DEFAULT_VAULT_DATA: VaultData = {
  version: 1,
  messages: [],
  contacts: [],
  learnedProfiles: [],
  conversation: [],
  settings: {
    languageCode: 'en-IN',
    partnerLanguageCode: 'en-IN',
    preferredProvider: 'auto',
    strictOfflineMode: false,
    autoSpeak: true,
    speechRate: 0.95,
    speechPitch: 1.0,
    largeTextMode: false,
    hapticFeedback: true,
    darkMode: false,
    mirrorFrontCamera: true,
  },
  stats: {
    totalRecognitions: 0,
    totalConfirmations: 0,
    totalCorrections: 0,
  },
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getOrCreateDeviceSeed(): string {
  let seed = localStorage.getItem(DEVICE_SECRET_KEY);
  if (!seed) {
    const rand = crypto.getRandomValues(new Uint8Array(32));
    seed = bytesToBase64(rand);
    localStorage.setItem(DEVICE_SECRET_KEY, seed);
  }
  return seed;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function readStoredEnvelope(): EncryptedEnvelope | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EncryptedEnvelope;
    if (parsed && parsed.v === 1 && parsed.alg === 'AES-GCM-256' && parsed.ciphertext) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function encryptVault(
  data: VaultData,
  customPasscode: string | null
): Promise<EncryptedEnvelope> {
  const secret = customPasscode && customPasscode.length > 0 ? customPasscode : getOrCreateDeviceSeed();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(secret, salt);

  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );

  const envelope: EncryptedEnvelope = {
    v: 1,
    alg: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    hasCustomPasscode: Boolean(customPasscode && customPasscode.length > 0),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    updatedAt: Date.now(),
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
  return envelope;
}

export async function decryptVault(
  envelope: EncryptedEnvelope,
  customPasscode: string | null
): Promise<VaultData> {
  const secret = envelope.hasCustomPasscode
    ? customPasscode ?? ''
    : getOrCreateDeviceSeed();

  if (envelope.hasCustomPasscode && !secret) {
    throw new Error('LOCKED_PASSCODE_REQUIRED');
  }

  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(secret, salt);

  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource
  );

  const parsed = JSON.parse(new TextDecoder().decode(plainBuffer)) as Partial<VaultData>;
  return {
    ...DEFAULT_VAULT_DATA,
    ...parsed,
    settings: {
      ...DEFAULT_VAULT_DATA.settings,
      ...(parsed.settings ?? {}),
    },
    stats: {
      ...DEFAULT_VAULT_DATA.stats,
      ...(parsed.stats ?? {}),
    },
  };
}

export function wipeEncryptedVault(): void {
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(DEVICE_SECRET_KEY);
}

export function exportEncryptedEnvelopeJSON(): string | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw;
}

export async function importEncryptedEnvelopeJSON(
  jsonText: string,
  passcode: string | null
): Promise<{ data: VaultData; envelope: EncryptedEnvelope }> {
  const parsed = JSON.parse(jsonText) as EncryptedEnvelope;
  if (!parsed || parsed.v !== 1 || parsed.alg !== 'AES-GCM-256' || !parsed.ciphertext) {
    throw new Error('Invalid SilentVoice encrypted backup format.');
  }
  const data = await decryptVault(parsed, passcode);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
  return { data, envelope: parsed };
}
