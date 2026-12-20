export type PosCatalogViewMode = 'grid' | 'list';
export type PosCardSizeOverride = 'global' | 'compact' | 'standard' | 'large';
export type PosCartPosition = 'right' | 'left';
export type PosTextScale = 'normal' | 'large' | 'xlarge';
export type PosInitialCategoryTab = 'all' | '__favorites__' | '__offers__' | '__unassigned__' | '__packs__';
export type PosAfterSelectBehavior = 'refocus_select' | 'refocus_clear' | 'stay' | 'focus_qty';
export type PosSearchMode = 'instant' | 'enter_only';
export type PosSortMode =
  | 'default'
  | 'name_asc'
  | 'price_asc'
  | 'price_desc'
  | 'stock_desc'
  | 'favorites_first'
  | 'offers_first';
export type PosPreferredPayment =
  | 'efectivo'
  | 'yape'
  | 'plin'
  | 'tarjeta_debito'
  | 'tarjeta_credito'
  | 'transferencia'
  | 'last';
export type PosAutoPrintOverride = 'global' | 'on' | 'off';
export type PosLocalPrintFormat = 'global' | '80mm' | '58mm' | 'a4';

export interface PosShortcutsConfig {
  focusSearch: string;
  openCheckout: string;
  holdOrder: string;
  clearCart: string;
  lastReceipt: string;
  toggleCalc: string;
  toggleHelp: string;
}

export interface PosLocalPrefs {
  // 1. Vista y comodidad visual
  catalogViewMode: PosCatalogViewMode;
  cardSizeOverride: PosCardSizeOverride;
  showProductImages: boolean;
  showProductSku: boolean;
  showProductStock: boolean;
  cartPosition: PosCartPosition;
  textScale: PosTextScale;
  initialCategoryTab: PosInitialCategoryTab;

  // 2. Rapidez de atención y flujo de venta
  afterSelectBehavior: PosAfterSelectBehavior;
  searchMode: PosSearchMode;
  defaultSort: PosSortMode;
  quickCashAmounts: number[];
  autoFocusAmountReceived: boolean;
  preferredPaymentMethod: PosPreferredPayment;
  lastUsedPaymentMethod: 'efectivo' | 'yape' | 'plin' | 'tarjeta_debito' | 'tarjeta_credito' | 'transferencia';
  confirmClearCart: boolean;

  // 3. Sonidos y alertas (Web Audio API)
  soundEnabled: boolean;
  soundVolume: number; // 0.1 .. 1.0
  soundOnAdd: boolean;
  soundOnError: boolean;
  soundOnSale: boolean;
  lowStockAlertEnabled: boolean;
  lowStockThreshold: number;

  // 4. Impresión y pantalla de caja (local por equipo)
  autoPrintOverride: PosAutoPrintOverride;
  localPrintFormat: PosLocalPrintFormat;
  ticketCopies: 1 | 2;
  showReceiptPreview: boolean;

  // 5. Herramientas rápidas
  shortcuts: PosShortcutsConfig;
  showRecentProducts: boolean;
  maxRecentProducts: number;

  // 6. Seguridad local (bloqueo de pantalla con PIN)
  lockPinEnabled: boolean;
  lockPinHash: string;
}

export const DEFAULT_POS_SHORTCUTS: PosShortcutsConfig = {
  focusSearch: 'F2',
  openCheckout: 'F4',
  holdOrder: 'F8',
  clearCart: 'F9',
  lastReceipt: 'F10',
  toggleCalc: 'F7',
  toggleHelp: 'F1',
};

export const DEFAULT_POS_LOCAL_PREFS: PosLocalPrefs = {
  catalogViewMode: 'grid',
  cardSizeOverride: 'global',
  showProductImages: true,
  showProductSku: true,
  showProductStock: true,
  cartPosition: 'right',
  textScale: 'normal',
  initialCategoryTab: 'all',

  afterSelectBehavior: 'refocus_select',
  searchMode: 'instant',
  defaultSort: 'default',
  quickCashAmounts: [10, 20, 50, 100, 200],
  autoFocusAmountReceived: true,
  preferredPaymentMethod: 'efectivo',
  lastUsedPaymentMethod: 'efectivo',
  confirmClearCart: false,

  soundEnabled: true,
  soundVolume: 0.45,
  soundOnAdd: true,
  soundOnError: true,
  soundOnSale: true,
  lowStockAlertEnabled: true,
  lowStockThreshold: 5,

  autoPrintOverride: 'global',
  localPrintFormat: 'global',
  ticketCopies: 1,
  showReceiptPreview: true,

  shortcuts: { ...DEFAULT_POS_SHORTCUTS },
  showRecentProducts: true,
  maxRecentProducts: 8,

  lockPinEnabled: false,
  lockPinHash: '',
};

const PREFS_KEY_PREFIX = 'erp_pos_local_prefs_v1_';
const RECENT_KEY_PREFIX = 'erp_pos_recent_products_v1_';
const LOCK_KEY_PREFIX = 'erp_pos_screen_locked_v1_';
const VALID_METHODS = new Set([
  'efectivo',
  'yape',
  'plin',
  'tarjeta_debito',
  'tarjeta_credito',
  'transferencia',
]);

function normalizeMethodValue(val: unknown): string {
  const s = String(val ?? '');
  if (s === 'tarjeta') return 'tarjeta_debito';
  return s;
}

function sanitizeShortcutKey(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 20) return fallback;
  return trimmed;
}

export function sanitizePosLocalPrefs(raw: unknown): PosLocalPrefs {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const scSrc =
    src.shortcuts && typeof src.shortcuts === 'object'
      ? (src.shortcuts as Record<string, unknown>)
      : {};

  const rawBills = Array.isArray(src.quickCashAmounts)
    ? src.quickCashAmounts
        .map((n) => Math.round(Number(n) * 100) / 100)
        .filter((n) => Number.isFinite(n) && n > 0 && n <= 10000)
    : DEFAULT_POS_LOCAL_PREFS.quickCashAmounts;
  const uniqueBills = Array.from(new Set(rawBills)).sort((a, b) => a - b).slice(0, 8);

  const vol = Number(src.soundVolume);
  const lowThresh = Math.floor(Number(src.lowStockThreshold));
  const maxRecent = Math.floor(Number(src.maxRecentProducts));

  return {
    catalogViewMode: src.catalogViewMode === 'list' ? 'list' : 'grid',
    cardSizeOverride: ['global', 'compact', 'standard', 'large'].includes(String(src.cardSizeOverride))
      ? (src.cardSizeOverride as PosCardSizeOverride)
      : 'global',
    showProductImages: typeof src.showProductImages === 'boolean' ? src.showProductImages : true,
    showProductSku: typeof src.showProductSku === 'boolean' ? src.showProductSku : true,
    showProductStock: typeof src.showProductStock === 'boolean' ? src.showProductStock : true,
    cartPosition: src.cartPosition === 'left' ? 'left' : 'right',
    textScale: ['normal', 'large', 'xlarge'].includes(String(src.textScale))
      ? (src.textScale as PosTextScale)
      : 'normal',
    initialCategoryTab: ['all', '__favorites__', '__offers__', '__unassigned__', '__packs__'].includes(
      String(src.initialCategoryTab)
    )
      ? (src.initialCategoryTab as PosInitialCategoryTab)
      : 'all',

    afterSelectBehavior: ['refocus_select', 'refocus_clear', 'stay', 'focus_qty'].includes(
      String(src.afterSelectBehavior)
    )
      ? (src.afterSelectBehavior as PosAfterSelectBehavior)
      : 'refocus_select',
    searchMode: src.searchMode === 'enter_only' ? 'enter_only' : 'instant',
    defaultSort: [
      'default',
      'name_asc',
      'price_asc',
      'price_desc',
      'stock_desc',
      'favorites_first',
      'offers_first',
    ].includes(String(src.defaultSort))
      ? (src.defaultSort as PosSortMode)
      : 'default',
    quickCashAmounts: uniqueBills.length > 0 ? uniqueBills : [...DEFAULT_POS_LOCAL_PREFS.quickCashAmounts],
    autoFocusAmountReceived:
      typeof src.autoFocusAmountReceived === 'boolean' ? src.autoFocusAmountReceived : true,
    preferredPaymentMethod: (() => {
      const norm = normalizeMethodValue(src.preferredPaymentMethod);
      return norm === 'last' || VALID_METHODS.has(norm)
        ? (norm as PosPreferredPayment)
        : 'efectivo';
    })(),
    lastUsedPaymentMethod: (() => {
      const norm = normalizeMethodValue(src.lastUsedPaymentMethod);
      return VALID_METHODS.has(norm)
        ? (norm as PosLocalPrefs['lastUsedPaymentMethod'])
        : 'efectivo';
    })(),
    confirmClearCart: typeof src.confirmClearCart === 'boolean' ? src.confirmClearCart : false,

    soundEnabled: typeof src.soundEnabled === 'boolean' ? src.soundEnabled : true,
    soundVolume: Number.isFinite(vol) ? Math.min(1, Math.max(0.05, vol)) : 0.45,
    soundOnAdd: typeof src.soundOnAdd === 'boolean' ? src.soundOnAdd : true,
    soundOnError: typeof src.soundOnError === 'boolean' ? src.soundOnError : true,
    soundOnSale: typeof src.soundOnSale === 'boolean' ? src.soundOnSale : true,
    lowStockAlertEnabled:
      typeof src.lowStockAlertEnabled === 'boolean' ? src.lowStockAlertEnabled : true,
    lowStockThreshold:
      Number.isFinite(lowThresh) && lowThresh >= 0 && lowThresh <= 999 ? lowThresh : 5,

    autoPrintOverride: ['global', 'on', 'off'].includes(String(src.autoPrintOverride))
      ? (src.autoPrintOverride as PosAutoPrintOverride)
      : 'global',
    localPrintFormat: ['global', '80mm', '58mm', 'a4'].includes(String(src.localPrintFormat))
      ? (src.localPrintFormat as PosLocalPrintFormat)
      : 'global',
    ticketCopies: src.ticketCopies === 2 ? 2 : 1,
    showReceiptPreview: typeof src.showReceiptPreview === 'boolean' ? src.showReceiptPreview : true,

    shortcuts: {
      focusSearch: sanitizeShortcutKey(scSrc.focusSearch, DEFAULT_POS_SHORTCUTS.focusSearch),
      openCheckout: sanitizeShortcutKey(scSrc.openCheckout, DEFAULT_POS_SHORTCUTS.openCheckout),
      holdOrder: sanitizeShortcutKey(scSrc.holdOrder, DEFAULT_POS_SHORTCUTS.holdOrder),
      clearCart: sanitizeShortcutKey(scSrc.clearCart, DEFAULT_POS_SHORTCUTS.clearCart),
      lastReceipt: sanitizeShortcutKey(scSrc.lastReceipt, DEFAULT_POS_SHORTCUTS.lastReceipt),
      toggleCalc: sanitizeShortcutKey(scSrc.toggleCalc, DEFAULT_POS_SHORTCUTS.toggleCalc),
      toggleHelp: sanitizeShortcutKey(scSrc.toggleHelp, DEFAULT_POS_SHORTCUTS.toggleHelp),
    },
    showRecentProducts: typeof src.showRecentProducts === 'boolean' ? src.showRecentProducts : true,
    maxRecentProducts:
      Number.isFinite(maxRecent) && maxRecent >= 4 && maxRecent <= 16 ? maxRecent : 8,

    lockPinHash: typeof src.lockPinHash === 'string' && src.lockPinHash.length <= 128 ? src.lockPinHash : '',
    lockPinEnabled:
      typeof src.lockPinEnabled === 'boolean' &&
      typeof src.lockPinHash === 'string' &&
      src.lockPinHash.length > 0
        ? src.lockPinEnabled
        : false,
  };
}

export function loadPosLocalPrefs(uid: string | undefined): PosLocalPrefs {
  if (typeof window === 'undefined' || !uid) return { ...DEFAULT_POS_LOCAL_PREFS, shortcuts: { ...DEFAULT_POS_SHORTCUTS } };
  try {
    const raw = window.localStorage.getItem(`${PREFS_KEY_PREFIX}${uid}`);
    if (!raw) return { ...DEFAULT_POS_LOCAL_PREFS, shortcuts: { ...DEFAULT_POS_SHORTCUTS } };
    return sanitizePosLocalPrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_POS_LOCAL_PREFS, shortcuts: { ...DEFAULT_POS_SHORTCUTS } };
  }
}

export function savePosLocalPrefs(uid: string | undefined, prefs: PosLocalPrefs): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${PREFS_KEY_PREFIX}${uid}`, JSON.stringify(prefs));
  } catch {
    // ignorar si storage está lleno o bloqueado
  }
}

export function resetPosLocalPrefs(uid: string | undefined): PosLocalPrefs {
  const clean: PosLocalPrefs = {
    ...DEFAULT_POS_LOCAL_PREFS,
    quickCashAmounts: [...DEFAULT_POS_LOCAL_PREFS.quickCashAmounts],
    shortcuts: { ...DEFAULT_POS_SHORTCUTS },
  };
  savePosLocalPrefs(uid, clean);
  return clean;
}

export function exportPosLocalPrefsJson(prefs: PosLocalPrefs): string {
  const { lockPinEnabled: _e, lockPinHash: _h, ...safePrefs } = prefs;
  void _e;
  void _h;
  return JSON.stringify({ version: 1, app: 'pos_local_prefs', prefs: safePrefs }, null, 2);
}

export function parsePosLocalPrefsJson(jsonText: string): PosLocalPrefs {
  const parsed = JSON.parse(jsonText) as unknown;
  if (parsed && typeof parsed === 'object' && 'prefs' in parsed) {
    return sanitizePosLocalPrefs((parsed as { prefs: unknown }).prefs);
  }
  return sanitizePosLocalPrefs(parsed);
}

export function loadPosRecentProductIds(uid: string | undefined): string[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = window.localStorage.getItem(`${RECENT_KEY_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function pushPosRecentProductId(
  uid: string | undefined,
  productId: string,
  maxItems: number
): string[] {
  if (typeof window === 'undefined' || !uid || !productId) return [];
  const existing = loadPosRecentProductIds(uid);
  const next = [productId, ...existing.filter((id) => id !== productId)].slice(
    0,
    Math.max(4, Math.min(20, maxItems))
  );
  try {
    window.localStorage.setItem(`${RECENT_KEY_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // ignorar si storage está bloqueado
  }
  return next;
}

export function clearPosRecentProductIds(uid: string | undefined): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${RECENT_KEY_PREFIX}${uid}`);
  } catch {
    // ignorar
  }
}

export function loadPosScreenLocked(uid: string | undefined): boolean {
  if (typeof window === 'undefined' || !uid) return false;
  try {
    return window.localStorage.getItem(`${LOCK_KEY_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function savePosScreenLocked(uid: string | undefined, locked: boolean): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    if (locked) {
      window.localStorage.setItem(`${LOCK_KEY_PREFIX}${uid}`, '1');
    } else {
      window.localStorage.removeItem(`${LOCK_KEY_PREFIX}${uid}`);
    }
  } catch {
    // ignorar
  }
}

function fallbackPinHash(material: string): string {
  let h1 = 0xdeadbeef ^ material.length;
  let h2 = 0x41c6ce57 ^ material.length;
  for (let i = 0; i < material.length; i += 1) {
    const ch = material.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fb1_${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function hashPosLockPin(pin: string, uid?: string): Promise<string> {
  const cleanPin = pin.replace(/\D/g, '');
  const material = `erp-pos-lock-v1:${uid || 'local'}:${cleanPin}`;
  try {
    if (typeof window !== 'undefined' && window.crypto?.subtle) {
      const bytes = new TextEncoder().encode(material);
      const digest = await window.crypto.subtle.digest('SHA-256', bytes);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `sha256_${hex}`;
    }
  } catch {
    // usar fallback determinista si SubtleCrypto no está disponible
  }
  return fallbackPinHash(material);
}

export async function verifyPosLockPin(
  candidatePin: string,
  storedHash: string,
  uid?: string
): Promise<boolean> {
  if (!storedHash) return false;
  const cleanPin = candidatePin.replace(/\D/g, '');
  if (cleanPin.length < 4 || cleanPin.length > 6) return false;
  const expected = await hashPosLockPin(cleanPin, uid);
  return expected === storedHash;
}

export function eventMatchesShortcut(e: KeyboardEvent, binding: string): boolean {
  if (!binding) return false;
  const parts = binding
    .split('+')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return false;

  const needCtrl = parts.includes('ctrl') || parts.includes('control');
  const needAlt = parts.includes('alt');
  const needShift = parts.includes('shift');
  const mainKey = parts.filter((p) => !['ctrl', 'control', 'alt', 'shift'].includes(p))[0];
  if (!mainKey) return false;

  if (e.ctrlKey !== needCtrl) return false;
  if (e.altKey !== needAlt) return false;
  if (e.shiftKey !== needShift && mainKey !== '?') return false;

  const pressed = e.key.toLowerCase();
  if (mainKey === 'space') return pressed === ' ';
  return pressed === mainKey;
}

export function formatShortcutFromEvent(e: KeyboardEvent): string | null {
  const key = e.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return null;
  if (key === 'Escape') return null;

  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey && key !== '?') mods.push('Shift');

  const label = key === ' ' ? 'Space' : key.length === 1 ? key.toUpperCase() : key;
  return mods.length > 0 ? `${mods.join('+')}+${label}` : label;
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playPosSound(
  type: 'add' | 'error' | 'sale',
  prefs: Pick<PosLocalPrefs, 'soundEnabled' | 'soundVolume' | 'soundOnAdd' | 'soundOnError' | 'soundOnSale'>,
  force = false
): void {
  if (!force) {
    if (!prefs.soundEnabled) return;
    if (type === 'add' && !prefs.soundOnAdd) return;
    if (type === 'error' && !prefs.soundOnError) return;
    if (type === 'sale' && !prefs.soundOnSale) return;
  }

  const ctx = getAudioContext();
  if (!ctx) return;

  const vol = Math.min(1, Math.max(0.05, prefs.soundVolume || 0.45));
  const now = ctx.currentTime;

  const playTone = (
    freq: number,
    startOffset: number,
    duration: number,
    wave: OscillatorType,
    peakGain: number
  ) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, now + startOffset);
    gain.gain.setValueAtTime(0.0001, now + startOffset);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain * vol), now + startOffset + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + startOffset);
    osc.stop(now + startOffset + duration + 0.02);
  };

  try {
    if (type === 'add') {
      playTone(880, 0, 0.075, 'sine', 0.22);
    } else if (type === 'error') {
      playTone(230, 0, 0.11, 'sawtooth', 0.16);
      playTone(175, 0.12, 0.15, 'sawtooth', 0.16);
    } else {
      playTone(523.25, 0, 0.09, 'triangle', 0.24);
      playTone(659.25, 0.085, 0.1, 'triangle', 0.24);
      playTone(783.99, 0.17, 0.19, 'triangle', 0.28);
    }
  } catch {
    // ignorar si el navegador bloquea reproducción automática
  }
}
