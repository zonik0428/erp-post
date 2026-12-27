import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_COMPANY_SETTINGS,
  DEFAULT_UI_PREFERENCES,
  type CompanySettings,
  type UiAccentColor,
  type UiBorderRadius,
  type UiDensity,
  type UiPreferences,
  type UiSidebarTheme,
} from '../types/erp.ts';
import { sanitizePosDeviceDesign } from '../lib/posLocalPrefs.ts';

interface AccentThemeTokens {
  primaryBtn: string;
  primaryText: string;
  navActive: string;
  badgeSoft: string;
  ringFocus: string;
}

const PRESET_ACCENT_HEX: Record<Exclude<UiAccentColor, 'custom'>, string> = {
  slate: '#334155',
  emerald: '#047857',
  blue: '#1d4ed8',
  indigo: '#4338ca',
  rose: '#be123c',
  amber: '#d97706',
};

export function normalizeHexColor(value: string | undefined, fallback: string): string {
  const clean = (value || '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(clean)) return clean;
  return fallback;
}

export function getContrastTextHex(hex: string): '#0f172a' | '#ffffff' {
  const clean = normalizeHexColor(hex, '#1e293b').slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.42 ? '#0f172a' : '#ffffff';
}

const ACCENT_TOKENS: Record<UiAccentColor, AccentThemeTokens> = {
  slate: {
    primaryBtn: 'bg-slate-900 text-white hover:bg-slate-800',
    primaryText: 'text-slate-900',
    navActive: 'bg-slate-900 text-white',
    badgeSoft: 'bg-slate-100 text-slate-800 border-slate-300',
    ringFocus: 'focus:border-slate-900',
  },
  emerald: {
    primaryBtn: 'bg-emerald-700 text-white hover:bg-emerald-600',
    primaryText: 'text-emerald-700',
    navActive: 'bg-emerald-700 text-white',
    badgeSoft: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    ringFocus: 'focus:border-emerald-600',
  },
  blue: {
    primaryBtn: 'bg-blue-700 text-white hover:bg-blue-600',
    primaryText: 'text-blue-700',
    navActive: 'bg-blue-700 text-white',
    badgeSoft: 'bg-blue-50 text-blue-800 border-blue-200',
    ringFocus: 'focus:border-blue-600',
  },
  indigo: {
    primaryBtn: 'bg-indigo-700 text-white hover:bg-indigo-600',
    primaryText: 'text-indigo-700',
    navActive: 'bg-indigo-700 text-white',
    badgeSoft: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    ringFocus: 'focus:border-indigo-600',
  },
  rose: {
    primaryBtn: 'bg-rose-700 text-white hover:bg-rose-600',
    primaryText: 'text-rose-700',
    navActive: 'bg-rose-700 text-white',
    badgeSoft: 'bg-rose-50 text-rose-800 border-rose-200',
    ringFocus: 'focus:border-rose-600',
  },
  amber: {
    primaryBtn: 'bg-amber-600 text-white hover:bg-amber-500',
    primaryText: 'text-amber-700',
    navActive: 'bg-amber-600 text-white',
    badgeSoft: 'bg-amber-50 text-amber-800 border-amber-200',
    ringFocus: 'focus:border-amber-600',
  },
  custom: {
    primaryBtn: 'erp-custom-btn',
    primaryText: 'erp-custom-text',
    navActive: 'erp-custom-nav',
    badgeSoft: 'erp-custom-badge',
    ringFocus: 'erp-custom-ring',
  },
};

export function clampSidebarBlurPx(value: number | undefined): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 16;
  return Math.max(0, Math.min(32, num));
}

export function clampSidebarTransparency(value: number | undefined): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 35;
  return Math.max(10, Math.min(85, num));
}

const SIDEBAR_CLASSES: Record<
  UiSidebarTheme,
  { aside: string; border: string; itemIdle: string; subtext: string; footerBg: string; titleText: string }
> = {
  white: {
    aside: 'bg-white text-slate-900',
    border: 'border-slate-200',
    itemIdle: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
    subtext: 'text-slate-500',
    footerBg: 'bg-slate-50 border-slate-200',
    titleText: 'text-slate-900',
  },
  soft_gray: {
    aside: 'bg-slate-100 text-slate-900',
    border: 'border-slate-200',
    itemIdle: 'text-slate-700 hover:bg-white hover:text-slate-900',
    subtext: 'text-slate-500',
    footerBg: 'bg-white border-slate-200',
    titleText: 'text-slate-900',
  },
  dark_slate: {
    aside: 'bg-slate-900 text-slate-100',
    border: 'border-slate-800',
    itemIdle: 'text-slate-300 hover:bg-slate-800 hover:text-white',
    subtext: 'text-slate-400',
    footerBg: 'bg-slate-950/60 border-slate-800',
    titleText: 'text-white',
  },
  glass_blur: {
    aside: 'erp-sidebar-glass text-slate-900 dark:text-slate-100',
    border: 'border-white/45 dark:border-slate-700/60',
    itemIdle: 'text-slate-700 dark:text-slate-200',
    subtext: 'text-slate-600 dark:text-slate-400',
    footerBg: 'erp-sidebar-glass-footer border-white/45 dark:border-slate-700/60',
    titleText: 'text-slate-900 dark:text-white',
  },
};

const RADIUS_CLASS: Record<UiBorderRadius, string> = {
  sharp: 'rounded-md',
  standard: 'rounded-xl',
  rounded: 'rounded-2xl',
};

const DENSITY_CLASSES: Record<UiDensity, { mainPad: string; navPy: string; cardPad: string }> = {
  compact: { mainPad: 'p-3 sm:p-4 lg:p-6', navPy: 'py-2', cardPad: 'p-3.5 sm:p-4' },
  standard: { mainPad: 'p-3.5 sm:p-5 lg:p-8', navPy: 'py-2.5', cardPad: 'p-4 sm:p-5' },
  comfortable: { mainPad: 'p-4 sm:p-6 lg:p-10', navPy: 'py-3', cardPad: 'p-4 sm:p-6' },
};

interface UiSettingsContextValue {
  companySettings: CompanySettings;
  uiPreferences: UiPreferences;
  accent: AccentThemeTokens;
  accentHex: string;
  sidebarTokens: (typeof SIDEBAR_CLASSES)[UiSidebarTheme];
  radiusClass: string;
  densityTokens: (typeof DENSITY_CLASSES)[UiDensity];
  fontScaleClass: string;
  isDarkTheme: boolean;
}

const UiSettingsContext = createContext<UiSettingsContextValue>({
  companySettings: { ...DEFAULT_COMPANY_SETTINGS, updatedByUid: '' },
  uiPreferences: { ...DEFAULT_UI_PREFERENCES, updatedByUid: '' },
  accent: ACCENT_TOKENS.slate,
  accentHex: '#334155',
  sidebarTokens: SIDEBAR_CLASSES.white,
  radiusClass: RADIUS_CLASS.standard,
  densityTokens: DENSITY_CLASSES.standard,
  fontScaleClass: 'text-sm',
  isDarkTheme: false,
});

export const UiSettingsProvider: React.FC<{
  companySettings: CompanySettings;
  uiPreferences: UiPreferences;
  children: React.ReactNode;
}> = ({ companySettings, uiPreferences, children }) => {
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const themeMode = uiPreferences.themeMode || DEFAULT_UI_PREFERENCES.themeMode || 'light';
  const isDarkTheme = themeMode === 'dark' || (themeMode === 'auto' && systemPrefersDark);
  const cardStyle = uiPreferences.cardStyle || DEFAULT_UI_PREFERENCES.cardStyle || 'pure_white';
  const interactiveHoverEffects = uiPreferences.interactiveHoverEffects !== false;
  const accentKey = uiPreferences.accentColor || DEFAULT_UI_PREFERENCES.accentColor;
  const customAccentHex = normalizeHexColor(
    uiPreferences.customAccentHex,
    DEFAULT_UI_PREFERENCES.customAccentHex || '#2563eb'
  );
  const darkSidebarHoverHex = normalizeHexColor(
    uiPreferences.darkSidebarHoverHex,
    DEFAULT_UI_PREFERENCES.darkSidebarHoverHex || '#1e293b'
  );
  const sidebarBlurPx = clampSidebarBlurPx(uiPreferences.sidebarBlurPx);
  const sidebarTransparency = clampSidebarTransparency(uiPreferences.sidebarTransparency);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const resolvedAccentHex =
      accentKey === 'custom'
        ? customAccentHex
        : PRESET_ACCENT_HEX[accentKey as Exclude<UiAccentColor, 'custom'>] || '#334155';
    const resolvedAccentFg = getContrastTextHex(resolvedAccentHex);
    const resolvedHoverFg = getContrastTextHex(darkSidebarHoverHex);

    const bgAlpha = Math.max(0.15, Math.min(0.9, (100 - sidebarTransparency) / 100));
    const cardAlpha = Math.max(0.18, Math.min(0.76, bgAlpha * 0.72));
    const footerAlpha = Math.max(0.16, Math.min(0.84, bgAlpha * 0.84));
    const glassBg = isDarkTheme
      ? `rgba(15, 23, 42, ${bgAlpha.toFixed(2)})`
      : `rgba(255, 255, 255, ${bgAlpha.toFixed(2)})`;
    const glassCardBg = isDarkTheme
      ? `rgba(30, 41, 59, ${cardAlpha.toFixed(2)})`
      : `rgba(255, 255, 255, ${cardAlpha.toFixed(2)})`;
    const glassFooterBg = isDarkTheme
      ? `rgba(9, 14, 26, ${footerAlpha.toFixed(2)})`
      : `rgba(248, 250, 252, ${footerAlpha.toFixed(2)})`;
    const glassBorder = isDarkTheme
      ? 'rgba(148, 163, 184, 0.18)'
      : 'rgba(255, 255, 255, 0.55)';

    root.classList.toggle('dark', isDarkTheme);
    root.dataset.erpTheme = isDarkTheme ? 'dark' : 'light';
    root.dataset.erpCardStyle = cardStyle;
    root.dataset.erpAccent = accentKey;
    root.dataset.erpHover = interactiveHoverEffects ? 'on' : 'off';
    root.dataset.erpSidebar = uiPreferences.sidebarTheme || 'white';
    root.style.colorScheme = isDarkTheme ? 'dark' : 'light';
    root.style.setProperty('--erp-accent-hex', resolvedAccentHex);
    root.style.setProperty('--erp-accent-fg', resolvedAccentFg);
    root.style.setProperty('--erp-dark-sidebar-hover-hex', darkSidebarHoverHex);
    root.style.setProperty('--erp-dark-sidebar-hover-fg', resolvedHoverFg);
    root.style.setProperty('--erp-sidebar-hover-hex', darkSidebarHoverHex);
    root.style.setProperty('--erp-sidebar-hover-fg', resolvedHoverFg);
    root.style.setProperty('--erp-sidebar-blur', `${sidebarBlurPx}px`);
    root.style.setProperty('--erp-sidebar-glass-bg', glassBg);
    root.style.setProperty('--erp-sidebar-glass-card-bg', glassCardBg);
    root.style.setProperty('--erp-sidebar-glass-footer-bg', glassFooterBg);
    root.style.setProperty('--erp-sidebar-glass-border', glassBorder);
  }, [
    isDarkTheme,
    cardStyle,
    accentKey,
    interactiveHoverEffects,
    customAccentHex,
    darkSidebarHoverHex,
    sidebarBlurPx,
    sidebarTransparency,
    uiPreferences.sidebarTheme,
  ]);

  const value = useMemo<UiSettingsContextValue>(() => {
    const mergedPrefs: UiPreferences = {
      ...DEFAULT_UI_PREFERENCES,
      ...uiPreferences,
      customAccentHex,
      darkSidebarHoverHex,
      sidebarBlurPx,
      sidebarTransparency,
      themeMode,
      cardStyle,
      interactiveHoverEffects,
      posGridColumns: uiPreferences.posGridColumns || DEFAULT_UI_PREFERENCES.posGridColumns,
      posCardSize: uiPreferences.posCardSize || DEFAULT_UI_PREFERENCES.posCardSize,
      posTotalAnimation:
        uiPreferences.posTotalAnimation || DEFAULT_UI_PREFERENCES.posTotalAnimation || 'combo',
      posTotalAnimationTarget:
        uiPreferences.posTotalAnimationTarget ||
        DEFAULT_UI_PREFERENCES.posTotalAnimationTarget ||
        'total',
      posDesignConfig: uiPreferences.posDesignConfig
        ? sanitizePosDeviceDesign(uiPreferences.posDesignConfig)
        : undefined,
      sleepPosEnabled: uiPreferences.sleepPosEnabled !== false,
      sleepPosMinutes:
        typeof uiPreferences.sleepPosMinutes === 'number' && Number.isFinite(uiPreferences.sleepPosMinutes)
          ? Math.max(1, Math.min(240, Math.round(uiPreferences.sleepPosMinutes)))
          : (DEFAULT_UI_PREFERENCES.sleepPosMinutes ?? 15),
      sleepAdminEnabled: uiPreferences.sleepAdminEnabled !== false,
      sleepAdminMinutes:
        typeof uiPreferences.sleepAdminMinutes === 'number' && Number.isFinite(uiPreferences.sleepAdminMinutes)
          ? Math.max(1, Math.min(240, Math.round(uiPreferences.sleepAdminMinutes)))
          : (DEFAULT_UI_PREFERENCES.sleepAdminMinutes ?? 15),
    };
    const mergedCompany: CompanySettings = {
      ...DEFAULT_COMPANY_SETTINGS,
      ...companySettings,
    };
    const accent = ACCENT_TOKENS[mergedPrefs.accentColor] || ACCENT_TOKENS.slate;
    const accentHex =
      mergedPrefs.accentColor === 'custom'
        ? customAccentHex
        : PRESET_ACCENT_HEX[mergedPrefs.accentColor as Exclude<UiAccentColor, 'custom'>] || '#334155';
    const effectiveSidebarKey: UiSidebarTheme =
      mergedPrefs.sidebarTheme === 'glass_blur'
        ? 'glass_blur'
        : isDarkTheme
          ? 'dark_slate'
          : mergedPrefs.sidebarTheme;
    const sidebarTokens = SIDEBAR_CLASSES[effectiveSidebarKey] || SIDEBAR_CLASSES.white;
    const radiusClass = RADIUS_CLASS[mergedPrefs.borderRadius] || RADIUS_CLASS.standard;
    const densityTokens = DENSITY_CLASSES[mergedPrefs.density] || DENSITY_CLASSES.standard;
    const fontScaleClass = mergedPrefs.fontScale === 'large' ? 'text-[15px]' : 'text-sm';

    return {
      companySettings: mergedCompany,
      uiPreferences: mergedPrefs,
      accent,
      accentHex,
      sidebarTokens,
      radiusClass,
      densityTokens,
      fontScaleClass,
      isDarkTheme,
    };
  }, [
    companySettings,
    uiPreferences,
    customAccentHex,
    darkSidebarHoverHex,
    sidebarBlurPx,
    sidebarTransparency,
    themeMode,
    cardStyle,
    interactiveHoverEffects,
    isDarkTheme,
  ]);

  return <UiSettingsContext.Provider value={value}>{children}</UiSettingsContext.Provider>;
};

export function useUiSettings(): UiSettingsContextValue {
  return useContext(UiSettingsContext);
}
