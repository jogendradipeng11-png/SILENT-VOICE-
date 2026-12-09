import type { JarvisExplanation, SignSystem, SignTranslationResult } from '../types';
import { buildOfflineJarvisExplanation } from './jarvisOffline';
import { getLocalizedCorePhrasebook } from './languages';

const CACHE_STORAGE_KEY = 'silentvoice_local_model_cache_v1';
const MAX_TRANSLATIONS = 250;
const MAX_JARVIS = 180;
const MAX_SIGN_TRANSLATIONS = 160;

export interface CachedTranslation {
  translatedText: string;
  transliteration: string;
  providerUsed: string;
  cachedAt: number;
}

interface LocalModelCacheStore {
  translations: Record<string, CachedTranslation>;
  jarvis: Record<string, JarvisExplanation & { cachedAt: number }>;
  signTranslations: Record<string, SignTranslationResult & { cachedAt: number }>;
  hits: number;
  prewarmedLanguages: string[];
}

function emptyStore(): LocalModelCacheStore {
  return {
    translations: {},
    jarvis: {},
    signTranslations: {},
    hits: 0,
    prewarmedLanguages: [],
  };
}

function readStore(): LocalModelCacheStore {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw) as Partial<LocalModelCacheStore>;
    return {
      translations: parsed.translations ?? {},
      jarvis: parsed.jarvis ?? {},
      signTranslations: parsed.signTranslations ?? {},
      hits: typeof parsed.hits === 'number' ? parsed.hits : 0,
      prewarmedLanguages: Array.isArray(parsed.prewarmedLanguages) ? parsed.prewarmedLanguages : [],
    };
  } catch {
    return emptyStore();
  }
}

function writeStore(store: LocalModelCacheStore): void {
  try {
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // If localStorage is full, prune oldest half and retry once
    const trimmed = emptyStore();
    trimmed.hits = store.hits;
    trimmed.prewarmedLanguages = store.prewarmedLanguages.slice(-10);
    try {
      localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore storage failure
    }
  }
}

function makeTranslationKey(text: string, targetLangCode: string): string {
  return `${targetLangCode.toLowerCase()}::${text.trim().toLowerCase()}`;
}

function makeJarvisKey(phrase: string, langCode: string): string {
  return `${langCode.toLowerCase()}::${phrase.trim().toLowerCase()}`;
}

function makeSignKey(sentence: string, signSystem: SignSystem): string {
  return `${signSystem}::${sentence.trim().toLowerCase()}`;
}

export function getCachedTranslation(text: string, targetLangCode: string): CachedTranslation | null {
  const store = readStore();
  const key = makeTranslationKey(text, targetLangCode);
  const found = store.translations[key];
  if (!found) return null;
  store.hits += 1;
  writeStore(store);
  return found;
}

export function setCachedTranslation(
  text: string,
  targetLangCode: string,
  entry: Omit<CachedTranslation, 'cachedAt'>
): void {
  const store = readStore();
  const key = makeTranslationKey(text, targetLangCode);
  store.translations[key] = { ...entry, cachedAt: Date.now() };

  const keys = Object.keys(store.translations);
  if (keys.length > MAX_TRANSLATIONS) {
    keys
      .sort((a, b) => store.translations[a].cachedAt - store.translations[b].cachedAt)
      .slice(0, keys.length - MAX_TRANSLATIONS)
      .forEach((k) => delete store.translations[k]);
  }
  writeStore(store);
}

export function getCachedJarvisExplanation(
  phrase: string,
  langCode: string
): JarvisExplanation | null {
  const store = readStore();
  const key = makeJarvisKey(phrase, langCode);
  const found = store.jarvis[key];
  if (!found) return null;
  store.hits += 1;
  writeStore(store);
  return { ...found, fromCache: true };
}

export function setCachedJarvisExplanation(explanation: JarvisExplanation): void {
  const store = readStore();
  const key = makeJarvisKey(explanation.phrase, explanation.languageCode);
  store.jarvis[key] = { ...explanation, cachedAt: Date.now() };

  const keys = Object.keys(store.jarvis);
  if (keys.length > MAX_JARVIS) {
    keys
      .sort((a, b) => store.jarvis[a].cachedAt - store.jarvis[b].cachedAt)
      .slice(0, keys.length - MAX_JARVIS)
      .forEach((k) => delete store.jarvis[k]);
  }
  writeStore(store);
}

export function getCachedSignTranslation(
  sentence: string,
  signSystem: SignSystem
): SignTranslationResult | null {
  const store = readStore();
  const key = makeSignKey(sentence, signSystem);
  const found = store.signTranslations[key];
  if (!found) return null;
  store.hits += 1;
  writeStore(store);
  return { ...found, fromCache: true };
}

export function setCachedSignTranslation(result: SignTranslationResult): void {
  const store = readStore();
  const key = makeSignKey(result.originalSentence, result.signSystem);
  store.signTranslations[key] = { ...result, cachedAt: Date.now() };

  const keys = Object.keys(store.signTranslations);
  if (keys.length > MAX_SIGN_TRANSLATIONS) {
    keys
      .sort((a, b) => store.signTranslations[a].cachedAt - store.signTranslations[b].cachedAt)
      .slice(0, keys.length - MAX_SIGN_TRANSLATIONS)
      .forEach((k) => delete store.signTranslations[k]);
  }
  writeStore(store);
}

/**
 * Pre-warms the local on-device app cache with offline Jarvis lip-articulation guides
 * and translations for every essential phrase in a chosen Indian or World language.
 */
export function prewarmLanguageOfflineCache(langCode: string): number {
  const store = readStore();
  const phrases = getLocalizedCorePhrasebook(langCode);
  let added = 0;

  for (const item of phrases) {
    const jKey = makeJarvisKey(item.localizedText, langCode);
    if (!store.jarvis[jKey]) {
      const offlineExp = buildOfflineJarvisExplanation({
        phrase: item.localizedText,
        languageCode: langCode,
        visemeSequence: item.visemeCue,
        gesture: item.gestureCue,
      });
      store.jarvis[jKey] = {
        ...offlineExp,
        providerUsed: 'on-device-cache',
        cachedAt: Date.now(),
      };
      added += 1;
    }

    const tKey = makeTranslationKey(item.english, langCode);
    if (!store.translations[tKey]) {
      store.translations[tKey] = {
        translatedText: item.localizedText,
        transliteration: item.english,
        providerUsed: 'on-device-cache',
        cachedAt: Date.now(),
      };
    }
  }

  if (!store.prewarmedLanguages.includes(langCode)) {
    store.prewarmedLanguages.push(langCode);
  }
  writeStore(store);
  return added;
}

export function getLocalCacheStats() {
  const store = readStore();
  return {
    translationCount: Object.keys(store.translations).length,
    jarvisCount: Object.keys(store.jarvis).length,
    signCount: Object.keys(store.signTranslations).length,
    cacheHits: store.hits,
    prewarmedLanguages: store.prewarmedLanguages,
  };
}

export function clearLocalModelCache(): void {
  localStorage.removeItem(CACHE_STORAGE_KEY);
}
