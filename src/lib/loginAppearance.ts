import defaultShowroomBg from '../assets/images/login_default_showroom_bg_1797439470186.jpg';
import defaultFacadeSplit from '../assets/images/login_default_facade_split_1797439470564.jpg';
import defaultEmblemBadge from '../assets/images/login_default_emblem_badge_1797439472436.jpg';
import { isSafeStoredMediaPath } from './imageUtils.ts';
import type { UiLoginDesign, UiLoginWelcomeAnimation, UiPreferences } from '../types/erp.ts';

export const LOGIN_APPEARANCE_CACHE_KEY = 'erp_login_appearance_cache_v1';
export const LOGIN_APPEARANCE_UPDATED_EVENT = 'erp-login-appearance-updated';
export const REMEMBERED_LOGIN_USERS_CACHE_KEY = 'erp_remembered_login_users_v1';
export const LOGIN_TERMINAL_META_CACHE_KEY = 'erp_login_terminal_meta_v1';
export const MAX_LOGIN_IMAGE_URL_LENGTH = 85000;
export const DEFAULT_LOGIN_WELCOME_TEXT = 'Hola, es un gusto verte de nuevo';
export const MAX_LOGIN_WELCOME_TEXT_LENGTH = 120;
export const DEFAULT_LOGIN_SUPPORT_TEXT = 'Soporte técnico: Administración General';
export const MAX_LOGIN_SUPPORT_TEXT_LENGTH = 120;

export interface RememberedLoginUser {
  identifier: string;
  fullName: string;
  roleName: string;
  lastUsedAtMs: number;
}

export interface LoginTerminalMeta {
  branchCode: string;
  branchName: string;
  companyName: string;
  updatedAtMs: number;
}

export interface LoginAppearanceSettings {
  loginDesign: UiLoginDesign;
  loginImageGlassUrl: string;
  loginImageSplitUrl: string;
  loginImageDarkUrl: string;
  loginWelcomeEnabled: boolean;
  loginWelcomeText: string;
  loginWelcomeDynamicGreeting: boolean;
  loginWelcomeAnimation: UiLoginWelcomeAnimation;
  loginSupportText: string;
}

export const DEFAULT_LOGIN_APPEARANCE: LoginAppearanceSettings = {
  loginDesign: 'glass_blur',
  loginImageGlassUrl: '',
  loginImageSplitUrl: '',
  loginImageDarkUrl: '',
  loginWelcomeEnabled: true,
  loginWelcomeText: DEFAULT_LOGIN_WELCOME_TEXT,
  loginWelcomeDynamicGreeting: true,
  loginWelcomeAnimation: 'typing',
  loginSupportText: DEFAULT_LOGIN_SUPPORT_TEXT,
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

export function sanitizeLoginSupportText(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_LOGIN_SUPPORT_TEXT;
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_LOGIN_SUPPORT_TEXT_LENGTH);
}

export function getTimeOfDayGreeting(now: Date = new Date()): string {
  let hour = now.getHours();
  try {
    const formattedHour = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'America/Lima',
    }).format(now);
    const parsed = Number(formattedHour);
    if (Number.isFinite(parsed)) {
      hour = parsed % 24;
    }
  } catch {
    // Usar hora local si Intl no soporta timeZone
  }
  if (hour >= 5 && hour < 12) return 'Buenos días';
  if (hour >= 12 && hour < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

export function formatLoginWelcomeMessage(
  baseText: unknown,
  dynamicGreetingEnabled: boolean,
  now: Date = new Date()
): string {
  const safeBase = sanitizeLoginWelcomeText(baseText);
  if (!dynamicGreetingEnabled) return safeBase;

  const greeting = getTimeOfDayGreeting(now);
  if (/^(buenos\s+d[ií]as|buenas\s+tardes|buenas\s+noches)\b/i.test(safeBase)) {
    return safeBase;
  }
  if (/^hola[\s,!.:·-]*/i.test(safeBase)) {
    const remainder = safeBase.replace(/^hola[\s,!.:·-]*/i, '').trim();
    if (!remainder) return greeting;
    const sep = safeBase.match(/^hola([,!.:·-]*)/i)?.[1] || ',';
    return `${greeting}${sep} ${remainder}`.slice(0, MAX_LOGIN_WELCOME_TEXT_LENGTH + 16);
  }
  return `${greeting} · ${safeBase}`.slice(0, MAX_LOGIN_WELCOME_TEXT_LENGTH + 18);
}

export function sanitizeLoginImageUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_LOGIN_IMAGE_URL_LENGTH) return '';
  if (isSafeStoredMediaPath(trimmed)) return trimmed;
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
      | 'loginWelcomeDynamicGreeting'
      | 'loginWelcomeAnimation'
      | 'loginSupportText'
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
    loginWelcomeDynamicGreeting: prefs?.loginWelcomeDynamicGreeting !== false,
    loginWelcomeAnimation: normalizeLoginWelcomeAnimation(prefs?.loginWelcomeAnimation),
    loginSupportText:
      typeof prefs?.loginSupportText === 'string'
        ? sanitizeLoginSupportText(prefs.loginSupportText)
        : DEFAULT_LOGIN_SUPPORT_TEXT,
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
      | 'loginWelcomeDynamicGreeting'
      | 'loginWelcomeAnimation'
      | 'loginSupportText'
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

export function readRememberedLoginUsers(): RememberedLoginUser[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(REMEMBERED_LOGIN_USERS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RememberedLoginUser =>
          Boolean(item) &&
          typeof item.identifier === 'string' &&
          item.identifier.trim().length > 0
      )
      .slice(0, 4);
  } catch {
    return [];
  }
}

export function rememberLoginUser(entry: {
  identifier: string;
  fullName?: string;
  roleName?: string;
}): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const cleanId = entry.identifier.trim().toLowerCase();
  if (!cleanId) return;
  try {
    const existing = readRememberedLoginUsers().filter(
      (u) => u.identifier.toLowerCase() !== cleanId
    );
    const next: RememberedLoginUser[] = [
      {
        identifier: cleanId,
        fullName: (entry.fullName || '').trim().slice(0, 80),
        roleName: (entry.roleName || '').trim().slice(0, 50),
        lastUsedAtMs: Date.now(),
      },
      ...existing,
    ].slice(0, 4);
    window.localStorage.setItem(REMEMBERED_LOGIN_USERS_CACHE_KEY, JSON.stringify(next));
  } catch {
    // Ignorar errores de cuota
  }
}

export function forgetRememberedLoginUser(identifier: string): RememberedLoginUser[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  const cleanId = identifier.trim().toLowerCase();
  try {
    const next = readRememberedLoginUsers().filter(
      (u) => u.identifier.toLowerCase() !== cleanId
    );
    window.localStorage.setItem(REMEMBERED_LOGIN_USERS_CACHE_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

export function readLoginTerminalMeta(): LoginTerminalMeta | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(LOGIN_TERMINAL_META_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LoginTerminalMeta>;
    if (!parsed || typeof parsed.branchCode !== 'string' || !parsed.branchCode) return null;
    return {
      branchCode: parsed.branchCode,
      branchName: typeof parsed.branchName === 'string' ? parsed.branchName : '',
      companyName: typeof parsed.companyName === 'string' ? parsed.companyName : '',
      updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : 0,
    };
  } catch {
    return null;
  }
}

export function writeLoginTerminalMeta(meta: {
  branchCode: string;
  branchName: string;
  companyName?: string;
}): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const cleanCode = (meta.branchCode || '').trim();
  if (!cleanCode) return;
  try {
    const payload: LoginTerminalMeta = {
      branchCode: cleanCode.slice(0, 32),
      branchName: (meta.branchName || '').trim().slice(0, 90),
      companyName: (meta.companyName || '').trim().slice(0, 120),
      updatedAtMs: Date.now(),
    };
    const serialized = JSON.stringify(payload);
    if (window.localStorage.getItem(LOGIN_TERMINAL_META_CACHE_KEY) === serialized) return;
    window.localStorage.setItem(LOGIN_TERMINAL_META_CACHE_KEY, serialized);
  } catch {
    // Ignorar errores de cuota
  }
}
