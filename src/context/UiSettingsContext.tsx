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
};

const RADIUS_CLASS: Record<UiBorderRadius, string> = {
  sharp: 'rounded-md',
  standard: 'rounded-xl',
  rounded: 'rounded-2xl',
};

const DENSITY_CLASSES: Record<UiDensity, { mainPad: string; navPy: string; cardPad: string }> = {
  compact: { mainPad: 'p-4 lg:p-6', navPy: 'py-2', cardPad: 'p-4' },
  standard: { mainPad: 'p-5 lg:p-8', navPy: 'py-2.5', cardPad: 'p-5' },
  comfortable: { mainPad: 'p-6 lg:p-10', navPy: 'py-3', cardPad: 'p-6' },
};

interface UiSettingsContextValue {
  companySettings: CompanySettings;
  uiPreferences: UiPreferences;
  accent: AccentThemeTokens;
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

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const resolvedAccentHex =
      accentKey === 'custom'
        ? customAccentHex
        : PRESET_ACCENT_HEX[accentKey as Exclude<UiAccentColor, 'custom'>] || '#334155';
    const resolvedAccentFg = getContrastTextHex(resolvedAccentHex);
    const resolvedDarkHoverFg = getContrastTextHex(darkSidebarHoverHex);

    root.classList.toggle('dark', isDarkTheme);
    root.dataset.erpTheme = isDarkTheme ? 'dark' : 'light';
    root.dataset.erpCardStyle = cardStyle;
    root.dataset.erpAccent = accentKey;
    root.dataset.erpHover = interactiveHoverEffects ? 'on' : 'off';
    root.style.colorScheme = isDarkTheme ? 'dark' : 'light';
    root.style.setProperty('--erp-accent-hex', resolvedAccentHex);
    root.style.setProperty('--erp-accent-fg', resolvedAccentFg);
    root.style.setProperty('--erp-dark-sidebar-hover-hex', darkSidebarHoverHex);
    root.style.setProperty('--erp-dark-sidebar-hover-fg', resolvedDarkHoverFg);
  }, [
    isDarkTheme,
    cardStyle,
    accentKey,
    interactiveHoverEffects,
    customAccentHex,
    darkSidebarHoverHex,
  ]);

  const value = useMemo<UiSettingsContextValue>(() => {
    const mergedPrefs: UiPreferences = {
      ...DEFAULT_UI_PREFERENCES,
      ...uiPreferences,
      customAccentHex,
      darkSidebarHoverHex,
      themeMode,
      cardStyle,
      interactiveHoverEffects,
      posGridColumns: uiPreferences.posGridColumns || DEFAULT_UI_PREFERENCES.posGridColumns,
      posCardSize: uiPreferences.posCardSize || DEFAULT_UI_PREFERENCES.posCardSize,
    };
    const mergedCompany: CompanySettings = {
      ...DEFAULT_COMPANY_SETTINGS,
      ...companySettings,
    };
    const accent = ACCENT_TOKENS[mergedPrefs.accentColor] || ACCENT_TOKENS.slate;
    const effectiveSidebarKey = isDarkTheme ? 'dark_slate' : mergedPrefs.sidebarTheme;
    const sidebarTokens = SIDEBAR_CLASSES[effectiveSidebarKey] || SIDEBAR_CLASSES.white;
    const radiusClass = RADIUS_CLASS[mergedPrefs.borderRadius] || RADIUS_CLASS.standard;
    const densityTokens = DENSITY_CLASSES[mergedPrefs.density] || DENSITY_CLASSES.standard;
    const fontScaleClass = mergedPrefs.fontScale === 'large' ? 'text-[15px]' : 'text-sm';

    return {
      companySettings: mergedCompany,
      uiPreferences: mergedPrefs,
      accent,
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
