import type { Avatar3DProfile, CallAccount } from '../types';

const AVATAR_STORAGE_KEY = 'silentvoice_custom_3d_avatar_v1';
const CALL_ACCOUNT_STORAGE_KEY = 'silentvoice_call_phone_account_v1';

export const DEFAULT_3D_MAN_PROFILE: Avatar3DProfile = {
  preset: 'man',
  label: 'AI 3D Sign Man',
  skinColor: '#DCA47D',
  hairColor: '#1A1D24',
  hairStyle: 'classic',
  outfitColor: '#0F5C5C',
  accentColor: '#14B8A6',
  hasBeard: true,
  hasGlasses: false,
};

export const PRESET_3D_WOMAN_PROFILE: Avatar3DProfile = {
  preset: 'woman',
  label: 'AI 3D Sign Woman',
  skinColor: '#D9A07B',
  hairColor: '#1E1614',
  hairStyle: 'long',
  outfitColor: '#3730A3',
  accentColor: '#2DD4BF',
  hasBeard: false,
  hasGlasses: false,
};

export const PRESET_OWN_MAKE_PROFILE: Avatar3DProfile = {
  preset: 'custom',
  label: 'My Own 3D Avatar',
  skinColor: '#C6865A',
  hairColor: '#171717',
  hairStyle: 'short',
  outfitColor: '#1E3A5F',
  accentColor: '#38BDF8',
  hasBeard: false,
  hasGlasses: true,
};

export const SKIN_TONE_SWATCHES = [
  { name: 'Warm Ivory', hex: '#F0C8A8' },
  { name: 'Golden Wheat', hex: '#DCA47D' },
  { name: 'Caramel', hex: '#C6865A' },
  { name: 'Bronze', hex: '#9D623E' },
  { name: 'Deep Espresso', hex: '#6B3E26' },
];

export const OUTFIT_COLOR_SWATCHES = [
  { name: 'Studio Teal', hex: '#0F5C5C' },
  { name: 'Royal Indigo', hex: '#3730A3' },
  { name: 'Navy Slate', hex: '#1E3A5F' },
  { name: 'Forest Emerald', hex: '#065F46' },
  { name: 'Warm Terracotta', hex: '#9A3412' },
  { name: 'Charcoal', hex: '#27272A' },
];

export const HAIR_COLOR_SWATCHES = [
  { name: 'Jet Black', hex: '#1A1D24' },
  { name: 'Dark Brown', hex: '#3B2518' },
  { name: 'Chestnut', hex: '#6B4226' },
  { name: 'Silver Grey', hex: '#94A3B8' },
];

export function loadSavedAvatarProfile(): Avatar3DProfile {
  try {
    const raw = localStorage.getItem(AVATAR_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_3D_MAN_PROFILE };
    const parsed = JSON.parse(raw) as Partial<Avatar3DProfile>;
    return {
      ...DEFAULT_3D_MAN_PROFILE,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_3D_MAN_PROFILE };
  }
}

export function saveAvatarProfile(profile: Avatar3DProfile): void {
  try {
    localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore quota errors
  }
}

export function loadSavedCallAccount(): CallAccount | null {
  try {
    const raw = localStorage.getItem(CALL_ACCOUNT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CallAccount>;
    if (!parsed.name || !parsed.phone) return null;
    return {
      name: parsed.name,
      phone: parsed.phone,
      role: parsed.role === 'voice' ? 'voice' : 'sign',
    };
  } catch {
    return null;
  }
}

export function saveCallAccount(account: CallAccount | null): void {
  try {
    if (!account) {
      localStorage.removeItem(CALL_ACCOUNT_STORAGE_KEY);
    } else {
      localStorage.setItem(CALL_ACCOUNT_STORAGE_KEY, JSON.stringify(account));
    }
  } catch {
    // ignore storage errors
  }
}

export function normalizePhoneKey(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}
