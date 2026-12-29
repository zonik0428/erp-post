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
export type PosDesignPreset = 'classic' | 'aurora_cristal';
export type PosBorderColorMode = 'accent' | 'custom';
export type PosBorderWidthMode = 'thin' | 'highlight';
export type PosMicaBlurStrength = 'subtle' | 'medium' | 'off';
export type PosHoverColorMode = 'border' | 'custom' | 'off';
export type PosCardShadowMode = 'soft' | 'none';
export type PosCobrarIdleAnimation = 'none' | 'pulse' | 'shimmer';

export interface PosDeviceDesignConfig {
  designPreset: PosDesignPreset;
  borderColorMode: PosBorderColorMode;
  customBorderHex: string;
  borderWidthMode: PosBorderWidthMode;
  micaBlurStrength: PosMicaBlurStrength;
  // Color de hover/sombra separado del borde + control de rendimiento
  hoverColorMode: PosHoverColorMode;
  customHoverHex: string;
  cardShadowMode: PosCardShadowMode;
  // Ondas del fondo (mostrar/ocultar + colores)
  showWaves: boolean;
  waveColor1: string;
  waveColor2: string;
  waveColor3: string;
  // Gradiente del botón Cobrar (y barra de scroll del Ticket)
  cobrarGradientStart: string;
  cobrarGradientMid: string;
  cobrarGradientEnd: string;
  // Mejoras configurables (animación Cobrar, transición modales, modo ligero, contraste y micro-feedback)
  cobrarIdleAnimation: PosCobrarIdleAnimation;
  modalEntranceAnim: boolean;
  lightweightMode: boolean;
  contrastPolish: boolean;
  itemAddedFeedback: boolean;
}

export const DEFAULT_POS_DEVICE_DESIGN: PosDeviceDesignConfig = {
  designPreset: 'classic',
  borderColorMode: 'custom',
  customBorderHex: '#6366f1',
  borderWidthMode: 'thin',
  micaBlurStrength: 'subtle',
  hoverColorMode: 'custom',
  customHoverHex: '#38bdf8',
  cardShadowMode: 'soft',
  showWaves: true,
  waveColor1: '#60a5fa',
  waveColor2: '#a78bfa',
  waveColor3: '#38bdf8',
  cobrarGradientStart: '#06b6d4',
  cobrarGradientMid: '#3b82f6',
  cobrarGradientEnd: '#9333ea',
  cobrarIdleAnimation: 'none',
  modalEntranceAnim: true,
  lightweightMode: false,
  contrastPolish: true,
  itemAddedFeedback: true,
};

export interface PosThemePalettePreset {
  id: 'aurora' | 'zafiro' | 'esmeralda' | 'grafito';
  label: string;
  description: string;
  customBorderHex: string;
  customHoverHex: string;
  waveColor1: string;
  waveColor2: string;
  waveColor3: string;
  cobrarGradientStart: string;
  cobrarGradientMid: string;
  cobrarGradientEnd: string;
}

export const POS_THEME_PRESETS: PosThemePalettePreset[] = [
  {
    id: 'aurora',
    label: 'Aurora',
    description: 'Índigo, celeste y violeta',
    customBorderHex: '#6366f1',
    customHoverHex: '#38bdf8',
    waveColor1: '#60a5fa',
    waveColor2: '#a78bfa',
    waveColor3: '#38bdf8',
    cobrarGradientStart: '#06b6d4',
    cobrarGradientMid: '#3b82f6',
    cobrarGradientEnd: '#9333ea',
  },
  {
    id: 'zafiro',
    label: 'Zafiro',
    description: 'Azul eléctrico y cielo',
    customBorderHex: '#2563eb',
    customHoverHex: '#0ea5e9',
    waveColor1: '#38bdf8',
    waveColor2: '#60a5fa',
    waveColor3: '#818cf8',
    cobrarGradientStart: '#0ea5e9',
    cobrarGradientMid: '#2563eb',
    cobrarGradientEnd: '#4f46e5',
  },
  {
    id: 'esmeralda',
    label: 'Esmeralda',
    description: 'Verde fresco y cian',
    customBorderHex: '#10b981',
    customHoverHex: '#06b6d4',
    waveColor1: '#34d399',
    waveColor2: '#38bdf8',
    waveColor3: '#6ee7b7',
    cobrarGradientStart: '#10b981',
    cobrarGradientMid: '#06b6d4',
    cobrarGradientEnd: '#2563eb',
  },
  {
    id: 'grafito',
    label: 'Grafito',
    description: 'Pizarra sobria y acero',
    customBorderHex: '#475569',
    customHoverHex: '#6366f1',
    waveColor1: '#94a3b8',
    waveColor2: '#64748b',
    waveColor3: '#cbd5e1',
    cobrarGradientStart: '#334155',
    cobrarGradientMid: '#475569',
    cobrarGradientEnd: '#0f172a',
  },
];

export const POS_BORDER_COLOR_PRESETS: { hex: string; label: string }[] = [
  { hex: '#10b981', label: 'Esmeralda' },
  { hex: '#2563eb', label: 'Azul' },
  { hex: '#4f46e5', label: 'Índigo' },
  { hex: '#0ea5e9', label: 'Cielo' },
  { hex: '#8b5cf6', label: 'Violeta' },
  { hex: '#e11d48', label: 'Rosa' },
  { hex: '#d97706', label: 'Ámbar' },
  { hex: '#334155', label: 'Grafito' },
];

export const POS_COBRAR_GRADIENT_PRESETS: {
  id: string;
  label: string;
  start: string;
  mid: string;
  end: string;
}[] = [
  { id: 'aurora', label: 'Aurora', start: '#06b6d4', mid: '#3b82f6', end: '#9333ea' },
  { id: 'emerald', label: 'Esmeralda', start: '#10b981', mid: '#06b6d4', end: '#2563eb' },
  { id: 'sunset', label: 'Coral', start: '#f59e0b', mid: '#f97316', end: '#e11d48' },
  { id: 'berry', label: 'Fucsia', start: '#6366f1', mid: '#a855f7', end: '#ec4899' },
  { id: 'electric', label: 'Azul', start: '#0ea5e9', mid: '#2563eb', end: '#4f46e5' },
];

export const POS_WAVE_COLOR_PRESETS: {
  id: string;
  label: string;
  c1: string;
  c2: string;
  c3: string;
}[] = [
  { id: 'aurora', label: 'Aurora', c1: '#60a5fa', c2: '#a78bfa', c3: '#38bdf8' },
  { id: 'mint', label: 'Menta', c1: '#34d399', c2: '#38bdf8', c3: '#818cf8' },
  { id: 'rose', label: 'Rosa', c1: '#f472b6', c2: '#c084fc', c3: '#60a5fa' },
  { id: 'amber', label: 'Cálido', c1: '#fbbf24', c2: '#fb7185', c3: '#a78bfa' },
];

export function normalizePosHexColor(value: unknown, fallback = '#2563eb'): string {
  const clean = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^#[0-9a-f]{6}$/.test(clean) ? clean : fallback;
}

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
  designPreset: PosDesignPreset;
  borderColorMode: PosBorderColorMode;
  customBorderHex: string;
  borderWidthMode: PosBorderWidthMode;
  micaBlurStrength: PosMicaBlurStrength;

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
  designPreset: 'classic',
  borderColorMode: 'accent',
  customBorderHex: '#2563eb',
  borderWidthMode: 'thin',
  micaBlurStrength: 'subtle',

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
    designPreset:
      src.designPreset === 'aurora_cristal' || src.designPreset === 'mica_bento'
        ? 'aurora_cristal'
        : 'classic',
    borderColorMode: src.borderColorMode === 'custom' ? 'custom' : 'accent',
    customBorderHex: normalizePosHexColor(src.customBorderHex, '#6366f1'),
    borderWidthMode: src.borderWidthMode === 'highlight' ? 'highlight' : 'thin',
    micaBlurStrength: ['subtle', 'medium', 'off'].includes(String(src.micaBlurStrength))
      ? (src.micaBlurStrength as PosMicaBlurStrength)
      : 'subtle',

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

const PREFS_UPDATED_EVENT = 'erp:pos-local-prefs-updated';
const DEVICE_DESIGN_KEY = 'erp_pos_device_design_v1';
const DEVICE_DESIGN_UPDATED_EVENT = 'erp:pos-device-design-updated';

export function sanitizePosDeviceDesign(raw: unknown): PosDeviceDesignConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_POS_DEVICE_DESIGN;
  return {
    designPreset:
      src.designPreset === 'aurora_cristal' || src.designPreset === 'mica_bento'
        ? 'aurora_cristal'
        : 'classic',
    borderColorMode: src.borderColorMode === 'accent' ? 'accent' : 'custom',
    customBorderHex: normalizePosHexColor(src.customBorderHex, d.customBorderHex),
    borderWidthMode: src.borderWidthMode === 'highlight' ? 'highlight' : 'thin',
    micaBlurStrength: ['subtle', 'medium', 'off'].includes(String(src.micaBlurStrength))
      ? (src.micaBlurStrength as PosMicaBlurStrength)
      : d.micaBlurStrength,
    hoverColorMode: ['border', 'custom', 'off'].includes(String(src.hoverColorMode))
      ? (src.hoverColorMode as PosHoverColorMode)
      : d.hoverColorMode,
    customHoverHex: normalizePosHexColor(src.customHoverHex, d.customHoverHex),
    cardShadowMode: src.cardShadowMode === 'none' ? 'none' : 'soft',
    showWaves: typeof src.showWaves === 'boolean' ? src.showWaves : d.showWaves,
    waveColor1: normalizePosHexColor(src.waveColor1, d.waveColor1),
    waveColor2: normalizePosHexColor(src.waveColor2, d.waveColor2),
    waveColor3: normalizePosHexColor(src.waveColor3, d.waveColor3),
    cobrarGradientStart: normalizePosHexColor(src.cobrarGradientStart, d.cobrarGradientStart),
    cobrarGradientMid: normalizePosHexColor(src.cobrarGradientMid, d.cobrarGradientMid),
    cobrarGradientEnd: normalizePosHexColor(src.cobrarGradientEnd, d.cobrarGradientEnd),
    cobrarIdleAnimation: ['none', 'pulse', 'shimmer'].includes(String(src.cobrarIdleAnimation))
      ? (src.cobrarIdleAnimation as PosCobrarIdleAnimation)
      : d.cobrarIdleAnimation,
    modalEntranceAnim:
      typeof src.modalEntranceAnim === 'boolean' ? src.modalEntranceAnim : d.modalEntranceAnim,
    lightweightMode:
      typeof src.lightweightMode === 'boolean' ? src.lightweightMode : d.lightweightMode,
    contrastPolish:
      typeof src.contrastPolish === 'boolean' ? src.contrastPolish : d.contrastPolish,
    itemAddedFeedback:
      typeof src.itemAddedFeedback === 'boolean' ? src.itemAddedFeedback : d.itemAddedFeedback,
  };
}

export function loadPosDeviceDesign(): PosDeviceDesignConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_POS_DEVICE_DESIGN };
  try {
    const raw = window.localStorage.getItem(DEVICE_DESIGN_KEY);
    if (!raw) return { ...DEFAULT_POS_DEVICE_DESIGN };
    return sanitizePosDeviceDesign(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_POS_DEVICE_DESIGN };
  }
}

export function savePosDeviceDesign(design: PosDeviceDesignConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEVICE_DESIGN_KEY, JSON.stringify(design));
    window.dispatchEvent(new CustomEvent(DEVICE_DESIGN_UPDATED_EVENT));
  } catch {
    // ignorar si storage está lleno o bloqueado
  }
}

export function subscribePosDeviceDesignChanged(
  onChange: (next: PosDeviceDesignConfig) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => onChange(loadPosDeviceDesign());
  const storageHandler = (event: StorageEvent) => {
    if (event.key === DEVICE_DESIGN_KEY) onChange(loadPosDeviceDesign());
  };
  window.addEventListener(DEVICE_DESIGN_UPDATED_EVENT, handler);
  window.addEventListener('storage', storageHandler);
  return () => {
    window.removeEventListener(DEVICE_DESIGN_UPDATED_EVENT, handler);
    window.removeEventListener('storage', storageHandler);
  };
}

export function resolvePosBorderHex(
  prefs: Pick<PosDeviceDesignConfig, 'borderColorMode' | 'customBorderHex'>,
  globalAccentHex: string
): string {
  if (prefs.borderColorMode === 'custom') {
    return normalizePosHexColor(prefs.customBorderHex, '#6366f1');
  }
  return normalizePosHexColor(globalAccentHex, '#6366f1');
}

function buildAuroraWaveDataUrl(
  color1: string,
  color2: string,
  color3: string,
  isDark: boolean
): string {
  const c1 = normalizePosHexColor(color1, DEFAULT_POS_DEVICE_DESIGN.waveColor1);
  const c2 = normalizePosHexColor(color2, DEFAULT_POS_DEVICE_DESIGN.waveColor2);
  const c3 = normalizePosHexColor(color3, DEFAULT_POS_DEVICE_DESIGN.waveColor3);
  const o1 = isDark ? '0.24' : '0.32';
  const o2 = isDark ? '0.22' : '0.28';
  const o3 = isDark ? '0.20' : '0.26';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 340" preserveAspectRatio="none">` +
    `<defs>` +
    `<linearGradient id="g1" x1="0" y1="0" x2="1" y2="0">` +
    `<stop offset="0%" stop-color="${c1}" stop-opacity="${o1}"/>` +
    `<stop offset="50%" stop-color="${c2}" stop-opacity="${o2}"/>` +
    `<stop offset="100%" stop-color="${c3}" stop-opacity="${o1}"/>` +
    `</linearGradient>` +
    `<linearGradient id="g2" x1="0" y1="0" x2="1" y2="0">` +
    `<stop offset="0%" stop-color="${c3}" stop-opacity="${o2}"/>` +
    `<stop offset="55%" stop-color="${c1}" stop-opacity="${o3}"/>` +
    `<stop offset="100%" stop-color="${c2}" stop-opacity="${o2}"/>` +
    `</linearGradient>` +
    `<linearGradient id="g3" x1="0" y1="0" x2="1" y2="0">` +
    `<stop offset="0%" stop-color="${c2}" stop-opacity="${o3}"/>` +
    `<stop offset="50%" stop-color="${c3}" stop-opacity="${o1}"/>` +
    `<stop offset="100%" stop-color="${c1}" stop-opacity="${o3}"/>` +
    `</linearGradient>` +
    `</defs>` +
    `<path fill="url(#g1)" d="M0,190 C240,120 420,270 720,185 C1020,100 1210,245 1440,165 L1440,340 L0,340 Z"/>` +
    `<path fill="url(#g2)" d="M0,235 C280,170 490,300 790,215 C1080,130 1260,260 1440,210 L1440,340 L0,340 Z"/>` +
    `<path fill="url(#g3)" d="M0,275 C260,230 540,320 840,265 C1120,215 1290,295 1440,260 L1440,340 L0,340 Z"/>` +
    `</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function hexRelativeLuminance(hex: string): number {
  const clean = normalizePosHexColor(hex, '#3b82f6').slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function resolvePosCobrarTextColor(start: string, mid: string, end: string): string {
  const lum =
    hexRelativeLuminance(start) * 0.25 +
    hexRelativeLuminance(mid) * 0.5 +
    hexRelativeLuminance(end) * 0.25;
  return lum > 0.48 ? '#0f172a' : '#ffffff';
}

export function applyPosDesignCssVars(
  target: HTMLElement | null,
  prefs: PosDeviceDesignConfig,
  globalAccentHex: string
): void {
  if (!target) return;
  const d = DEFAULT_POS_DEVICE_DESIGN;
  const borderHex = resolvePosBorderHex(prefs, globalAccentHex);
  const hoverHex =
    prefs.hoverColorMode === 'custom'
      ? normalizePosHexColor(prefs.customHoverHex, d.customHoverHex)
      : borderHex;
  const gStart = normalizePosHexColor(prefs.cobrarGradientStart, d.cobrarGradientStart);
  const gMid = normalizePosHexColor(prefs.cobrarGradientMid, d.cobrarGradientMid);
  const gEnd = normalizePosHexColor(prefs.cobrarGradientEnd, d.cobrarGradientEnd);
  const blurPx =
    prefs.lightweightMode || prefs.micaBlurStrength === 'off'
      ? '0px'
      : prefs.micaBlurStrength === 'medium'
        ? '20px'
        : '12px';
  const cobrarText = prefs.contrastPolish
    ? resolvePosCobrarTextColor(gStart, gMid, gEnd)
    : '#ffffff';
  const cobrarIconBorder =
    cobrarText === '#0f172a' ? 'rgba(15, 23, 42, 0.22)' : 'rgba(255, 255, 255, 0.28)';

  target.dataset.posDesign = prefs.designPreset;
  target.dataset.posBlur = prefs.lightweightMode ? 'off' : prefs.micaBlurStrength;
  target.dataset.posBorderWidth = prefs.borderWidthMode;
  target.dataset.posShadow = prefs.lightweightMode ? 'none' : prefs.cardShadowMode;
  target.dataset.posHover = prefs.hoverColorMode;
  target.dataset.posWaves = prefs.showWaves ? 'on' : 'off';
  target.dataset.posCobrarAnim = prefs.lightweightMode ? 'none' : prefs.cobrarIdleAnimation;
  target.dataset.posModalAnim = prefs.lightweightMode || !prefs.modalEntranceAnim ? 'off' : 'on';
  target.dataset.posLightweight = prefs.lightweightMode ? 'true' : 'false';
  target.dataset.posContrast = prefs.contrastPolish ? 'on' : 'off';
  target.dataset.posItemFeedback = prefs.itemAddedFeedback ? 'on' : 'off';

  target.style.setProperty('--pos-border-hex', borderHex);
  target.style.setProperty('--pos-hover-hex', hoverHex);
  target.style.setProperty('--pos-mica-blur', blurPx);
  target.style.setProperty('--pos-cobrar-text', cobrarText);
  target.style.setProperty('--pos-cobrar-border', cobrarIconBorder);
  target.style.setProperty(
    '--pos-gradient-cobrar',
    `linear-gradient(95deg, ${gStart} 0%, ${gMid} 48%, ${gEnd} 100%)`
  );
  target.style.setProperty(
    '--pos-scrollbar-gradient',
    `linear-gradient(180deg, ${gStart} 0%, ${gMid} 50%, ${gEnd} 100%)`
  );
  target.style.setProperty('--pos-scrollbar-mid', gMid);
  if (prefs.showWaves) {
    target.style.setProperty(
      '--pos-wave-url-light',
      buildAuroraWaveDataUrl(prefs.waveColor1, prefs.waveColor2, prefs.waveColor3, false)
    );
    target.style.setProperty(
      '--pos-wave-url-dark',
      buildAuroraWaveDataUrl(prefs.waveColor1, prefs.waveColor2, prefs.waveColor3, true)
    );
  } else {
    target.style.setProperty('--pos-wave-url-light', 'none');
    target.style.setProperty('--pos-wave-url-dark', 'none');
  }
}

export function savePosLocalPrefs(uid: string | undefined, prefs: PosLocalPrefs): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${PREFS_KEY_PREFIX}${uid}`, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent(PREFS_UPDATED_EVENT, { detail: { uid } }));
  } catch {
    // ignorar si storage está lleno o bloqueado
  }
}

export function subscribePosLocalPrefsChanged(
  uid: string | undefined,
  onChange: (next: PosLocalPrefs) => void
): () => void {
  if (typeof window === 'undefined' || !uid) return () => {};
  const handler = (event: Event) => {
    const custom = event as CustomEvent<{ uid?: string }>;
    if (!custom.detail?.uid || custom.detail.uid === uid) {
      onChange(loadPosLocalPrefs(uid));
    }
  };
  const storageHandler = (event: StorageEvent) => {
    if (event.key === `${PREFS_KEY_PREFIX}${uid}`) {
      onChange(loadPosLocalPrefs(uid));
    }
  };
  window.addEventListener(PREFS_UPDATED_EVENT, handler);
  window.addEventListener('storage', storageHandler);
  return () => {
    window.removeEventListener(PREFS_UPDATED_EVENT, handler);
    window.removeEventListener('storage', storageHandler);
  };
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
