import defaultShowroomBg from '../assets/images/login_default_showroom_bg_1797439470186.jpg';
import defaultFacadeSplit from '../assets/images/login_default_facade_split_1797439470564.jpg';
import defaultEmblemBadge from '../assets/images/login_default_emblem_badge_1797439472436.jpg';
import type { UiLoginDesign, UiLoginWelcomeAnimation, UiPreferences } from '../types/erp.ts';

export const LOGIN_APPEARANCE_CACHE_KEY = 'erp_login_appearance_cache_v1';
export const LOGIN_APPEARANCE_UPDATED_EVENT = 'erp-login-appearance-updated';
export const MAX_LOGIN_IMAGE_URL_LENGTH = 85000;
export const DEFAULT_LOGIN_WELCOME_TEXT = 'Hola, es un gusto verte de nuevo';
export const MAX_LOGIN_WELCOME_TEXT_LENGTH = 120;

export interface LoginAppearanceSettings {
  loginDesign: UiLoginDesign;
  loginImageGlassUrl: string;
  loginImageSplitUrl: string;
  loginImageDarkUrl: string;
  loginWelcomeEnabled: boolean;
  loginWelcomeText: string;
  loginWelcomeAnimation: UiLoginWelcomeAnimation;
}

export const DEFAULT_LOGIN_APPEARANCE: LoginAppearanceSettings = {
  loginDesign: 'glass_blur',
  loginImageGlassUrl: '',
  loginImageSplitUrl: '',
  loginImageDarkUrl: '',
  loginWelcomeEnabled: true,
  loginWelcomeText: DEFAULT_LOGIN_WELCOME_TEXT,
  loginWelcomeAnimation: 'typing',
};

export interface LoginWelcomeAnimationMeta {
  id: UiLoginWelcomeAnimation;
  label: string;
  description: string;
}

export const LOGIN_WELCOME_ANIMATION_OPTIONS: LoginWelcomeAnimationMeta[] = [
  {
    id: 'typing',
    label: 'Máquina de escribir',
    description: 'Escribe el saludo carácter por carácter con cursor parpadeante.',
  },
  {
    id: 'fade_up',
    label: 'Aparición suave',
    description: 'Desliza suavemente hacia arriba con nitidez progresiva.',
  },
  {
    id: 'word_reveal',
    label: 'Palabra por palabra',
    description: 'Revela cada palabra de forma escalonada y moderna.',
  },
  {
    id: 'glow_slide',
    label: 'Barrido luminoso',
    description: 'Ingresa con un destello sutil y elegante sobre el saludo.',
  },
];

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

export function normalizeLoginWelcomeAnimation(value: unknown): UiLoginWelcomeAnimation {
  if (
    value === 'typing' ||
    value === 'fade_up' ||
    value === 'word_reveal' ||
    value === 'glow_slide'
  ) {
    return value;
  }
  return 'typing';
}

export function sanitizeLoginWelcomeText(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_LOGIN_WELCOME_TEXT;
  const trimmed = value.replace(/\s+/g, ' ').trim().slice(0, MAX_LOGIN_WELCOME_TEXT_LENGTH);
  return trimmed || DEFAULT_LOGIN_WELCOME_TEXT;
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
  prefs?: Partial<
    Pick<
      UiPreferences,
      | 'loginDesign'
      | 'loginImageGlassUrl'
      | 'loginImageSplitUrl'
      | 'loginImageDarkUrl'
      | 'loginWelcomeEnabled'
      | 'loginWelcomeText'
      | 'loginWelcomeAnimation'
    >
  > | null
): LoginAppearanceSettings {
  return {
    loginDesign: normalizeLoginDesign(prefs?.loginDesign),
    loginImageGlassUrl: sanitizeLoginImageUrl(prefs?.loginImageGlassUrl),
    loginImageSplitUrl: sanitizeLoginImageUrl(prefs?.loginImageSplitUrl),
    loginImageDarkUrl: sanitizeLoginImageUrl(prefs?.loginImageDarkUrl),
    loginWelcomeEnabled: prefs?.loginWelcomeEnabled !== false,
    loginWelcomeText: sanitizeLoginWelcomeText(prefs?.loginWelcomeText),
    loginWelcomeAnimation: normalizeLoginWelcomeAnimation(prefs?.loginWelcomeAnimation),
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
  prefs: Partial<
    Pick<
      UiPreferences,
      | 'loginDesign'
      | 'loginImageGlassUrl'
      | 'loginImageSplitUrl'
      | 'loginImageDarkUrl'
      | 'loginWelcomeEnabled'
      | 'loginWelcomeText'
      | 'loginWelcomeAnimation'
    >
  >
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
