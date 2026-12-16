import defaultShowroomBg from '../assets/images/login_default_showroom_bg_1797439470186.jpg';
import defaultFacadeSplit from '../assets/images/login_default_facade_split_1797439470564.jpg';
import defaultEmblemBadge from '../assets/images/login_default_emblem_badge_1797439472436.jpg';
import type { UiLoginDesign, UiPreferences } from '../types/erp.ts';

export const LOGIN_APPEARANCE_CACHE_KEY = 'erp_login_appearance_cache_v1';
export const LOGIN_APPEARANCE_UPDATED_EVENT = 'erp-login-appearance-updated';
export const MAX_LOGIN_IMAGE_URL_LENGTH = 85000;

export interface LoginAppearanceSettings {
  loginDesign: UiLoginDesign;
  loginImageGlassUrl: string;
  loginImageSplitUrl: string;
  loginImageDarkUrl: string;
}

export const DEFAULT_LOGIN_APPEARANCE: LoginAppearanceSettings = {
  loginDesign: 'glass_blur',
  loginImageGlassUrl: '',
  loginImageSplitUrl: '',
  loginImageDarkUrl: '',
};

export interface LoginDesignOptionMeta {
  id: UiLoginDesign;
  optionNumber: string;
  label: string;
  subtitle: string;
  imageField: 'loginImageGlassUrl' | 'loginImageSplitUrl' | 'loginImageDarkUrl';
  imageLabel: string;
  imageHint: string;
  defaultImage: string;
}

export const LOGIN_DESIGN_OPTIONS: LoginDesignOptionMeta[] = [
  {
    id: 'glass_blur',
    optionNumber: 'Opción 1 · Predeterminado',
    label: 'Cristal Esmerilado',
    subtitle: 'Foto empresarial con desenfoque suave de fondo y tarjeta de vidrio translúcido.',
    imageField: 'loginImageGlassUrl',
    imageLabel: 'Foto de fondo (Cristal Esmerilado)',
    imageHint: 'Ideal formato horizontal (16:9). Se muestra suavemente difuminada detrás del card.',
    defaultImage: defaultShowroomBg,
  },
  {
    id: 'split_photo',
    optionNumber: 'Opción 2',
    label: 'Pantalla Dividida Editorial',
    subtitle: 'Fotografía nítida a la izquierda con las dos razones sociales y acceso limpio a la derecha.',
    imageField: 'loginImageSplitUrl',
    imageLabel: 'Foto lateral (Pantalla Dividida)',
    imageHint: 'Ideal foto de fachada, tienda o almacén en alta nitidez.',
    defaultImage: defaultFacadeSplit,
  },
  {
    id: 'dark_aurora',
    optionNumber: 'Opción 3',
    label: 'Aurora Oscura Ejecutiva',
    subtitle: 'Fondo oscuro profundo con brillo ambiental sutil y emblema o foto destacada.',
    imageField: 'loginImageDarkUrl',
    imageLabel: 'Emblema / foto (Aurora Oscura)',
    imageHint: 'Ideal logo cuadrado o foto emblemática de la empresa.',
    defaultImage: defaultEmblemBadge,
  },
];

export function normalizeLoginDesign(value: unknown): UiLoginDesign {
  if (value === 'split_photo' || value === 'dark_aurora' || value === 'glass_blur') {
    return value;
  }
  return 'glass_blur';
}

export function sanitizeLoginImageUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_LOGIN_IMAGE_URL_LENGTH) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return trimmed;
  return '';
}

export function extractLoginAppearance(
  prefs?: Partial<Pick<UiPreferences, 'loginDesign' | 'loginImageGlassUrl' | 'loginImageSplitUrl' | 'loginImageDarkUrl'>> | null
): LoginAppearanceSettings {
  return {
    loginDesign: normalizeLoginDesign(prefs?.loginDesign),
    loginImageGlassUrl: sanitizeLoginImageUrl(prefs?.loginImageGlassUrl),
    loginImageSplitUrl: sanitizeLoginImageUrl(prefs?.loginImageSplitUrl),
    loginImageDarkUrl: sanitizeLoginImageUrl(prefs?.loginImageDarkUrl),
  };
}

export function resolveLoginImage(
  design: UiLoginDesign,
  prefs?: Partial<LoginAppearanceSettings> | null
): { src: string; isCustom: boolean } {
  const safe = extractLoginAppearance(prefs);
  const meta = LOGIN_DESIGN_OPTIONS.find((opt) => opt.id === design) || LOGIN_DESIGN_OPTIONS[0];
  const customUrl = safe[meta.imageField];
  if (customUrl) {
    return { src: customUrl, isCustom: true };
  }
  return { src: meta.defaultImage, isCustom: false };
}

export function readLoginAppearanceCache(): LoginAppearanceSettings {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_LOGIN_APPEARANCE };
  }
  try {
    const raw = window.localStorage.getItem(LOGIN_APPEARANCE_CACHE_KEY);
    if (!raw) return { ...DEFAULT_LOGIN_APPEARANCE };
    const parsed = JSON.parse(raw) as Partial<LoginAppearanceSettings>;
    return extractLoginAppearance(parsed);
  } catch {
    return { ...DEFAULT_LOGIN_APPEARANCE };
  }
}

export function writeLoginAppearanceCache(
  prefs: Partial<Pick<UiPreferences, 'loginDesign' | 'loginImageGlassUrl' | 'loginImageSplitUrl' | 'loginImageDarkUrl'>>
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const clean = extractLoginAppearance(prefs);
    const serialized = JSON.stringify(clean);
    if (window.localStorage.getItem(LOGIN_APPEARANCE_CACHE_KEY) === serialized) {
      return;
    }
    window.localStorage.setItem(LOGIN_APPEARANCE_CACHE_KEY, serialized);
    window.dispatchEvent(new Event(LOGIN_APPEARANCE_UPDATED_EVENT));
  } catch {
    // Ignorar errores de cuota de almacenamiento local
  }
}
