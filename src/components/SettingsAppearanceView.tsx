import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  CreditCard,
  FileCode2,
  HardDrive,
  Image as ImageIcon,
  Laptop,
  LayoutGrid,
  Lock,
  Moon,
  Package,
  Palette,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Upload,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  clampSidebarBlurPx,
  clampSidebarTransparency,
  getContrastTextHex,
  normalizeHexColor,
  useUiSettings,
} from '../context/UiSettingsContext.tsx';
import { extractReadableError } from '../lib/firestoreErrors.ts';
import { isDisplayableProductImage, uploadImageAsset } from '../lib/imageUtils.ts';
import {
  migrateLegacyBase64ImagesToRailway,
  migrateLegacySunatBlobsToRailway,
  type RailwayMigrationProgress,
} from '../lib/railwayStorageMigration.ts';
import {
  DEFAULT_LOGIN_SUPPORT_TEXT,
  DEFAULT_LOGIN_WELCOME_TEXT,
  LOGIN_DESIGN_OPTIONS,
  LOGIN_WELCOME_ANIMATION_OPTIONS,
  formatLoginWelcomeMessage,
  normalizeLoginDesign,
  normalizeLoginWelcomeAnimation,
  resolveLoginImage,
  sanitizeLoginImageUrl,
  sanitizeLoginSupportText,
} from '../lib/loginAppearance.ts';
import {
  POS_TOTAL_ANIMATION_OPTIONS,
  POS_TOTAL_ANIMATION_TARGET_OPTIONS,
  PosAnimatedCobrarButton,
  PosAnimatedTotal,
  normalizePosTotalAnimation,
  normalizePosTotalAnimationTarget,
} from './PosAnimatedTotal.tsx';
import { PosDesignAppearanceControls } from './PosDesignAppearanceControls.tsx';
import {
  loadPosDeviceDesign,
  savePosDeviceDesign,
  sanitizePosDeviceDesign,
  type PosDeviceDesignConfig,
} from '../lib/posLocalPrefs.ts';
import {
  fetchSunatServerStatus,
  saveBranchCardSurchargeRule,
  saveBranchCompanyAndTicket,
  saveCompanySettings,
  saveUiPreferences,
  type SunatServerStatus,
} from '../services/erpStage5Service.ts';
import {
  MULTI_RUC_BRANCH_PRESETS,
  normalizeDefaultPosDocumentType,
  resolveBranchFiscalCompany,
  type Branch,
  type CompanySettings,
  type SunatPseProvider,
  type TicketPaperSize,
  type TicketTemplateId,
  type UiAccentColor,
  type UiBorderRadius,
  type UiCardStyle,
  type UiDensity,
  type UiFontScale,
  type UiLoginDesign,
  type UiLoginWelcomeAnimation,
  type UiPosCardSize,
  type UiPosTotalAnimation,
  type UiPosTotalAnimationTarget,
  type UiPosGridColumns,
  type UiPreferences,
  type UiSidebarTheme,
  type UiThemeMode,
} from '../types/erp.ts';
import { AnimatedWelcomeText } from './AnimatedWelcomeText.tsx';
import {
  PrintableReceiptDocument,
  TICKET_PAPER_SIZE_OPTIONS,
  TICKET_TEMPLATE_OPTIONS,
} from './PrintableReceiptDocument.tsx';

type SettingsSection =
  | 'hub'
  | 'appearance_theme'
  | 'appearance_pos'
  | 'sleep_mode'
  | 'pos_billing'
  | 'company_fiscal'
  | 'company_ticket'
  | 'pse_sunat';

interface SettingsAppearanceViewProps {
  branches?: Branch[];
}

const ACCENT_OPTIONS: { id: UiAccentColor; label: string; swatch: string }[] = [
  { id: 'slate', label: 'Grafito Ejecutivo', swatch: 'bg-slate-900' },
  { id: 'emerald', label: 'Esmeralda Comercial', swatch: 'bg-emerald-700' },
  { id: 'blue', label: 'Azul Corporativo', swatch: 'bg-blue-700' },
  { id: 'indigo', label: 'Índigo Moderno', swatch: 'bg-indigo-700' },
  { id: 'rose', label: 'Rubí Retail', swatch: 'bg-rose-700' },
  { id: 'amber', label: 'Ámbar Cálido', swatch: 'bg-amber-600' },
  { id: 'custom', label: 'Color Personalizado', swatch: 'erp-preview-accent-swatch' },
];

const CUSTOM_ACCENT_SWATCHES: { hex: string; label: string; bgClass: string }[] = [
  { hex: '#2563eb', label: 'Azul Real', bgClass: 'bg-blue-600' },
  { hex: '#0891b2', label: 'Cian Eléctrico', bgClass: 'bg-cyan-600' },
  { hex: '#0d9488', label: 'Teal Moderno', bgClass: 'bg-teal-600' },
  { hex: '#7c3aed', label: 'Violeta', bgClass: 'bg-violet-600' },
  { hex: '#c026d3', label: 'Fucsia', bgClass: 'bg-fuchsia-600' },
  { hex: '#ea580c', label: 'Terracota', bgClass: 'bg-orange-600' },
  { hex: '#15803d', label: 'Bosque', bgClass: 'bg-green-700' },
  { hex: '#dc2626', label: 'Carmesí', bgClass: 'bg-red-600' },
];

const DARK_SIDEBAR_HOVER_SWATCHES: { hex: string; label: string; bgClass: string }[] = [
  { hex: '#e2e8f0', label: 'Gris Niebla (Claro)', bgClass: 'bg-slate-200 border border-slate-300' },
  { hex: '#dbeafe', label: 'Azul Hielo (Claro)', bgClass: 'bg-blue-100 border border-blue-300' },
  { hex: '#d1fae5', label: 'Menta Suave (Claro)', bgClass: 'bg-emerald-100 border border-emerald-300' },
  { hex: '#1e293b', label: 'Pizarra Oscuro', bgClass: 'bg-slate-800' },
  { hex: '#1d4ed8', label: 'Azul Intenso', bgClass: 'bg-blue-700' },
  { hex: '#4338ca', label: 'Índigo', bgClass: 'bg-indigo-700' },
  { hex: '#047857', label: 'Esmeralda', bgClass: 'bg-emerald-700' },
  { hex: '#0e7490', label: 'Cian Oscuro', bgClass: 'bg-cyan-700' },
  { hex: '#6d28d9', label: 'Violeta', bgClass: 'bg-violet-700' },
  { hex: '#be123c', label: 'Rubí', bgClass: 'bg-rose-700' },
  { hex: '#b45309', label: 'Ámbar Oscuro', bgClass: 'bg-amber-700' },
];

const THEME_MODE_OPTIONS: { id: UiThemeMode; label: string; description: string; icon: React.ReactNode }[] = [
  {
    id: 'light',
    label: 'Modo Claro',
    description: 'Contraste nítido para turnos diurnos o tiendas iluminadas',
    icon: <Sun className="w-4 h-4 text-amber-500" />,
  },
  {
    id: 'dark',
    label: 'Modo Oscuro Total',
    description: 'Fondo grafito/negro en toda la aplicación para reducir fatiga visual',
    icon: <Moon className="w-4 h-4 text-indigo-400" />,
  },
  {
    id: 'auto',
    label: 'Automático',
    description: 'Sincronizado con la preferencia del sistema operativo de cada dispositivo',
    icon: <Laptop className="w-4 h-4 text-slate-400" />,
  },
];

const CARD_STYLE_OPTIONS: { id: UiCardStyle; label: string; description: string; swatch: string }[] = [
  {
    id: 'pure_white',
    label: 'Blanco Puro',
    description: 'Fondo blanco estándar limpio y minimalista',
    swatch: 'bg-white border-slate-300',
  },
  {
    id: 'soft_gray',
    label: 'Gris Suave',
    description: 'Fondo tenue que reduce el deslumbramiento ocular',
    swatch: 'bg-slate-100 border-slate-300',
  },
  {
    id: 'high_contrast',
    label: 'Alto Contraste',
    description: 'Bordes oscuros reforzados para pantallas táctiles POS',
    swatch: 'bg-white border-slate-900 border-2',
  },
  {
    id: 'accent_tint',
    label: 'Tinte Acento',
    description: 'Matiz translúcido suave con el color institucional activo',
    swatch: 'bg-indigo-50/70 border-indigo-300',
  },
];

export function SettingsAppearanceView({ branches = [] }: SettingsAppearanceViewProps) {
  const { profile, can } = useAuth();
  const { companySettings, uiPreferences, accent, accentHex, radiusClass } = useUiSettings();
  const canEdit = Boolean(profile?.isSuperAdmin) || can('panel_admin', 'editar');

  const [section, setSection] = useState<SettingsSection>('hub');
  const [devicePosDesign, setDevicePosDesign] = useState<PosDeviceDesignConfig>(() =>
    uiPreferences.posDesignConfig
      ? sanitizePosDeviceDesign(uiPreferences.posDesignConfig)
      : loadPosDeviceDesign()
  );
  const [saving, setSaving] = useState(false);

  const handleUpdateDevicePosDesign = (next: PosDeviceDesignConfig) => {
    if (!canEdit) return;
    const clean = sanitizePosDeviceDesign(next);
    setDevicePosDesign(clean);
    setUiForm((prev) => ({ ...prev, posDesignConfig: clean }));
  };
  const [savingBranchSurcharge, setSavingBranchSurcharge] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [serverStatus, setServerStatus] = useState<SunatServerStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [sunatMigrationRunning, setSunatMigrationRunning] = useState(false);
  const [sunatMigrationProgress, setSunatMigrationProgress] =
    useState<RailwayMigrationProgress | null>(null);
  const [imageMigrationRunning, setImageMigrationRunning] = useState(false);
  const [imageMigrationProgress, setImageMigrationProgress] =
    useState<RailwayMigrationProgress | null>(null);

  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const selectedBranch = useMemo(
    () =>
      branches.find((b) => b.id === selectedBranchId) ??
      branches.find((b) => b.isMain) ??
      branches[0] ??
      null,
    [branches, selectedBranchId]
  );

  const [companyForm, setCompanyForm] = useState<
    Omit<CompanySettings, 'updatedByUid' | 'updatedAt'>
  >({
    ruc: companySettings.ruc,
    businessName: companySettings.businessName,
    tradeName: companySettings.tradeName,
    fiscalAddress: companySettings.fiscalAddress,
    phone: companySettings.phone,
    email: companySettings.email,
    ticketFooter: companySettings.ticketFooter,
    logoUrl: companySettings.logoUrl,
    ticketTemplate: companySettings.ticketTemplate || 'classic',
    ticketPaperSize: companySettings.ticketPaperSize || '80mm',
    cardSurchargeEnabled: companySettings.cardSurchargeEnabled !== false,
    cardSurchargePercent: companySettings.cardSurchargePercent ?? 5,
    allowNegativeStock: Boolean(companySettings.allowNegativeStock),
    maxDiscountWithoutPinPercent: companySettings.maxDiscountWithoutPinPercent ?? 0,
    autoPrintReceiptOnSale: Boolean(companySettings.autoPrintReceiptOnSale),
    allowManualUnitPriceEditInPos: Boolean(companySettings.allowManualUnitPriceEditInPos),
    defaultPosDocumentType: normalizeDefaultPosDocumentType(companySettings.defaultPosDocumentType),
    pseProvider: companySettings.pseProvider,
    pseMode: companySettings.pseMode,
    pseEndpointUrl: companySettings.pseEndpointUrl,
  });

  const [branchSurchargeOverride, setBranchSurchargeOverride] = useState<{
    enabled: boolean;
    percent: number;
    useCustom: boolean;
  }>({
    enabled: true,
    percent: 5,
    useCustom: false,
  });

  const [branchTicketForm, setBranchTicketForm] = useState<{
    ruc: string;
    businessName: string;
    tradeName: string;
    fiscalAddress: string;
    phone: string;
    email: string;
    sunatEstablishmentCode: string;
    ticketFooter: string;
    logoUrl: string;
    ticketTemplate: TicketTemplateId;
    ticketPaperSize: TicketPaperSize;
  }>({
    ruc: companySettings.ruc,
    businessName: companySettings.businessName,
    tradeName: companySettings.tradeName,
    fiscalAddress: companySettings.fiscalAddress,
    phone: companySettings.phone,
    email: companySettings.email,
    sunatEstablishmentCode: '0000',
    ticketFooter: companySettings.ticketFooter,
    logoUrl: companySettings.logoUrl || '',
    ticketTemplate: companySettings.ticketTemplate || 'classic',
    ticketPaperSize: companySettings.ticketPaperSize || '80mm',
  });

  const [uiForm, setUiForm] = useState<Omit<UiPreferences, 'updatedByUid' | 'updatedAt'>>({
    accentColor: uiPreferences.accentColor,
    customAccentHex: normalizeHexColor(uiPreferences.customAccentHex, '#2563eb'),
    darkSidebarHoverHex: normalizeHexColor(uiPreferences.darkSidebarHoverHex, '#1e293b'),
    sidebarTheme: uiPreferences.sidebarTheme,
    sidebarBlurPx: clampSidebarBlurPx(uiPreferences.sidebarBlurPx),
    sidebarTransparency: clampSidebarTransparency(uiPreferences.sidebarTransparency),
    themeMode: uiPreferences.themeMode || 'light',
    cardStyle: uiPreferences.cardStyle || 'pure_white',
    interactiveHoverEffects: uiPreferences.interactiveHoverEffects !== false,
    density: uiPreferences.density,
    fontScale: uiPreferences.fontScale,
    borderRadius: uiPreferences.borderRadius,
    brandSubtitle: uiPreferences.brandSubtitle,
    showClockLima: uiPreferences.showClockLima,
    posGridColumns: uiPreferences.posGridColumns || 'auto',
    posCardSize: uiPreferences.posCardSize || 'large',
    posTotalAnimation: normalizePosTotalAnimation(uiPreferences.posTotalAnimation),
    posTotalAnimationTarget: normalizePosTotalAnimationTarget(
      uiPreferences.posTotalAnimationTarget
    ),
    posDesignConfig: uiPreferences.posDesignConfig
      ? sanitizePosDeviceDesign(uiPreferences.posDesignConfig)
      : loadPosDeviceDesign(),
    loginDesign: normalizeLoginDesign(uiPreferences.loginDesign),
    loginImageGlassUrl: sanitizeLoginImageUrl(uiPreferences.loginImageGlassUrl),
    loginImageSplitUrl: sanitizeLoginImageUrl(uiPreferences.loginImageSplitUrl),
    loginImageDarkUrl: sanitizeLoginImageUrl(uiPreferences.loginImageDarkUrl),
    loginWelcomeEnabled: uiPreferences.loginWelcomeEnabled !== false,
    loginWelcomeText: uiPreferences.loginWelcomeText ?? DEFAULT_LOGIN_WELCOME_TEXT,
    loginWelcomeDynamicGreeting: uiPreferences.loginWelcomeDynamicGreeting !== false,
    loginWelcomeAnimation: normalizeLoginWelcomeAnimation(uiPreferences.loginWelcomeAnimation),
    loginSupportText:
      typeof uiPreferences.loginSupportText === 'string'
        ? sanitizeLoginSupportText(uiPreferences.loginSupportText)
        : DEFAULT_LOGIN_SUPPORT_TEXT,
    sleepPosEnabled: uiPreferences.sleepPosEnabled !== false,
    sleepPosMinutes:
      typeof uiPreferences.sleepPosMinutes === 'number' && Number.isFinite(uiPreferences.sleepPosMinutes)
        ? Math.max(1, Math.min(240, Math.round(uiPreferences.sleepPosMinutes)))
        : 15,
    sleepAdminEnabled: uiPreferences.sleepAdminEnabled !== false,
    sleepAdminMinutes:
      typeof uiPreferences.sleepAdminMinutes === 'number' && Number.isFinite(uiPreferences.sleepAdminMinutes)
        ? Math.max(1, Math.min(240, Math.round(uiPreferences.sleepAdminMinutes)))
        : 15,
  });
  const [customHexDraft, setCustomHexDraft] = useState<string>(
    normalizeHexColor(uiPreferences.customAccentHex, '#2563eb')
  );
  const [darkHoverHexDraft, setDarkHoverHexDraft] = useState<string>(
    normalizeHexColor(uiPreferences.darkSidebarHoverHex, '#1e293b')
  );
  const [uploadingLoginDesign, setUploadingLoginDesign] = useState<UiLoginDesign | null>(null);
  const [loginImageError, setLoginImageError] = useState<string | null>(null);
  const [welcomePreviewReplayKey, setWelcomePreviewReplayKey] = useState(0);
  const [totalAnimPreviewAmount, setTotalAnimPreviewAmount] = useState(45.5);
  const [uploadingTicketLogo, setUploadingTicketLogo] = useState(false);
  const [ticketLogoError, setTicketLogoError] = useState<string | null>(null);
  const [applyLogoAllBranches, setApplyLogoAllBranches] = useState(true);
  const [applyDesignAllBranches, setApplyDesignAllBranches] = useState(false);

  useEffect(() => {
    setCompanyForm({
      ruc: companySettings.ruc,
      businessName: companySettings.businessName,
      tradeName: companySettings.tradeName,
      fiscalAddress: companySettings.fiscalAddress,
      phone: companySettings.phone,
      email: companySettings.email,
      ticketFooter: companySettings.ticketFooter,
      logoUrl: companySettings.logoUrl,
      ticketTemplate: companySettings.ticketTemplate || 'classic',
      ticketPaperSize: companySettings.ticketPaperSize || '80mm',
      cardSurchargeEnabled: companySettings.cardSurchargeEnabled !== false,
      cardSurchargePercent: companySettings.cardSurchargePercent ?? 5,
      allowNegativeStock: Boolean(companySettings.allowNegativeStock),
      maxDiscountWithoutPinPercent: companySettings.maxDiscountWithoutPinPercent ?? 0,
      autoPrintReceiptOnSale: Boolean(companySettings.autoPrintReceiptOnSale),
      allowManualUnitPriceEditInPos: Boolean(companySettings.allowManualUnitPriceEditInPos),
      defaultPosDocumentType: normalizeDefaultPosDocumentType(companySettings.defaultPosDocumentType),
      pseProvider: companySettings.pseProvider,
      pseMode: companySettings.pseMode,
      pseEndpointUrl: companySettings.pseEndpointUrl,
    });
  }, [companySettings]);

  useEffect(() => {
    const resolved = resolveBranchFiscalCompany(selectedBranch, companySettings);
    setBranchTicketForm({
      ruc: resolved.ruc,
      businessName: resolved.businessName,
      tradeName: resolved.tradeName,
      fiscalAddress: resolved.fiscalAddress,
      phone: resolved.phone,
      email: resolved.email,
      sunatEstablishmentCode: resolved.establishmentCode || '0000',
      ticketFooter: resolved.ticketFooter,
      logoUrl: resolved.logoUrl || '',
      ticketTemplate: resolved.ticketTemplate || 'classic',
      ticketPaperSize: resolved.ticketPaperSize || '80mm',
    });
    if (selectedBranch) {
      const hasCustom = typeof selectedBranch.cardSurchargeEnabled === 'boolean';
      setBranchSurchargeOverride({
        enabled: hasCustom
          ? Boolean(selectedBranch.cardSurchargeEnabled)
          : companySettings.cardSurchargeEnabled !== false,
        percent:
          typeof selectedBranch.cardSurchargePercent === 'number'
            ? selectedBranch.cardSurchargePercent
            : (companySettings.cardSurchargePercent ?? 5),
        useCustom: hasCustom,
      });
    }
  }, [selectedBranch, companySettings]);

  useEffect(() => {
    const nextAccentHex = normalizeHexColor(uiPreferences.customAccentHex, '#2563eb');
    const nextHoverHex = normalizeHexColor(uiPreferences.darkSidebarHoverHex, '#1e293b');
    const nextBlurPx = clampSidebarBlurPx(uiPreferences.sidebarBlurPx);
    const nextTransparency = clampSidebarTransparency(uiPreferences.sidebarTransparency);
    setUiForm({
      accentColor: uiPreferences.accentColor,
      customAccentHex: nextAccentHex,
      darkSidebarHoverHex: nextHoverHex,
      sidebarTheme: uiPreferences.sidebarTheme,
      sidebarBlurPx: nextBlurPx,
      sidebarTransparency: nextTransparency,
      themeMode: uiPreferences.themeMode || 'light',
      cardStyle: uiPreferences.cardStyle || 'pure_white',
      interactiveHoverEffects: uiPreferences.interactiveHoverEffects !== false,
      density: uiPreferences.density,
      fontScale: uiPreferences.fontScale,
      borderRadius: uiPreferences.borderRadius,
      brandSubtitle: uiPreferences.brandSubtitle,
      showClockLima: uiPreferences.showClockLima,
      posGridColumns: uiPreferences.posGridColumns || 'auto',
      posCardSize: uiPreferences.posCardSize || 'large',
      posTotalAnimation: normalizePosTotalAnimation(uiPreferences.posTotalAnimation),
      posTotalAnimationTarget: normalizePosTotalAnimationTarget(
        uiPreferences.posTotalAnimationTarget
      ),
      posDesignConfig: uiPreferences.posDesignConfig
        ? sanitizePosDeviceDesign(uiPreferences.posDesignConfig)
        : loadPosDeviceDesign(),
      loginDesign: normalizeLoginDesign(uiPreferences.loginDesign),
      loginImageGlassUrl: sanitizeLoginImageUrl(uiPreferences.loginImageGlassUrl),
      loginImageSplitUrl: sanitizeLoginImageUrl(uiPreferences.loginImageSplitUrl),
      loginImageDarkUrl: sanitizeLoginImageUrl(uiPreferences.loginImageDarkUrl),
      loginWelcomeEnabled: uiPreferences.loginWelcomeEnabled !== false,
      loginWelcomeText: uiPreferences.loginWelcomeText ?? DEFAULT_LOGIN_WELCOME_TEXT,
      loginWelcomeDynamicGreeting: uiPreferences.loginWelcomeDynamicGreeting !== false,
      loginWelcomeAnimation: normalizeLoginWelcomeAnimation(uiPreferences.loginWelcomeAnimation),
      loginSupportText:
        typeof uiPreferences.loginSupportText === 'string'
          ? sanitizeLoginSupportText(uiPreferences.loginSupportText)
          : DEFAULT_LOGIN_SUPPORT_TEXT,
      sleepPosEnabled: uiPreferences.sleepPosEnabled !== false,
      sleepPosMinutes:
        typeof uiPreferences.sleepPosMinutes === 'number' && Number.isFinite(uiPreferences.sleepPosMinutes)
          ? Math.max(1, Math.min(240, Math.round(uiPreferences.sleepPosMinutes)))
          : 15,
      sleepAdminEnabled: uiPreferences.sleepAdminEnabled !== false,
      sleepAdminMinutes:
        typeof uiPreferences.sleepAdminMinutes === 'number' && Number.isFinite(uiPreferences.sleepAdminMinutes)
          ? Math.max(1, Math.min(240, Math.round(uiPreferences.sleepAdminMinutes)))
          : 15,
    });
    if (uiPreferences.posDesignConfig) {
      setDevicePosDesign(sanitizePosDeviceDesign(uiPreferences.posDesignConfig));
    }
    setCustomHexDraft(nextAccentHex);
    setDarkHoverHexDraft(nextHoverHex);
  }, [uiPreferences]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const accentHex = normalizeHexColor(uiForm.customAccentHex, '#2563eb');
    const hoverHex = normalizeHexColor(uiForm.darkSidebarHoverHex, '#1e293b');
    const previewBlurPx = clampSidebarBlurPx(uiForm.sidebarBlurPx);
    const previewTransparency = clampSidebarTransparency(uiForm.sidebarTransparency);
    const previewAlpha = Math.max(0.15, Math.min(0.9, (100 - previewTransparency) / 100));
    const previewCardAlpha = Math.max(0.18, Math.min(0.76, previewAlpha * 0.72));
    const previewIsDark =
      uiForm.themeMode === 'dark' ||
      (uiForm.themeMode === 'auto' &&
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-color-scheme: dark)').matches);

    root.style.setProperty('--erp-preview-accent-hex', accentHex);
    root.style.setProperty('--erp-preview-accent-fg', getContrastTextHex(accentHex));
    root.style.setProperty('--erp-preview-sidebar-hover-hex', hoverHex);
    root.style.setProperty('--erp-preview-sidebar-hover-fg', getContrastTextHex(hoverHex));
    root.style.setProperty('--erp-preview-sidebar-blur', `${previewBlurPx}px`);
    root.style.setProperty(
      '--erp-preview-sidebar-glass-bg',
      previewIsDark
        ? `rgba(15, 23, 42, ${previewAlpha.toFixed(2)})`
        : `rgba(255, 255, 255, ${previewAlpha.toFixed(2)})`
    );
    root.style.setProperty(
      '--erp-preview-sidebar-glass-card-bg',
      previewIsDark
        ? `rgba(30, 41, 59, ${previewCardAlpha.toFixed(2)})`
        : `rgba(255, 255, 255, ${previewCardAlpha.toFixed(2)})`
    );
  }, [
    uiForm.customAccentHex,
    uiForm.darkSidebarHoverHex,
    uiForm.sidebarBlurPx,
    uiForm.sidebarTransparency,
    uiForm.themeMode,
  ]);

  const refreshServerStatus = async () => {
    setLoadingStatus(true);
    try {
      const status = await fetchSunatServerStatus();
      setServerStatus(status);
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    if (section === 'pse_sunat') {
      void refreshServerStatus();
    }
  }, [section]);

  const handleSaveBranchCompanyTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit) return;
    setSaving(true);
    setFeedback(null);
    try {
      if (selectedBranch) {
        const syncLogoAll = section === 'company_ticket' && applyLogoAllBranches;
        const syncDesignAll = section === 'company_ticket' && applyDesignAllBranches;
        await saveBranchCompanyAndTicket({
          actorUid: profile.uid,
          actorName: profile.fullName,
          branch: selectedBranch,
          ...branchTicketForm,
          globalCompanyForMainSync: companySettings,
          applyLogoToAllBranches: syncLogoAll,
          applyDesignToAllBranches: syncDesignAll,
          allBranches: branches,
        });
        setFeedback({
          type: 'ok',
          text:
            syncLogoAll || syncDesignAll
              ? `Cambios guardados en ${selectedBranch.code} y sincronizados globalmente para todas las sedes y computadoras.`
              : `Datos fiscales y diseño de ticket guardados para ${selectedBranch.code} (${selectedBranch.name}).`,
        });
      } else {
        await saveCompanySettings({
          actorUid: profile.uid,
          actorName: profile.fullName,
          settings: {
            ...companyForm,
            ruc: branchTicketForm.ruc,
            businessName: branchTicketForm.businessName,
            tradeName: branchTicketForm.tradeName,
            fiscalAddress: branchTicketForm.fiscalAddress,
            phone: branchTicketForm.phone,
            email: branchTicketForm.email,
            ticketFooter: branchTicketForm.ticketFooter,
            logoUrl: branchTicketForm.logoUrl,
            ticketTemplate: branchTicketForm.ticketTemplate,
            ticketPaperSize: branchTicketForm.ticketPaperSize,
          },
        });
        setFeedback({
          type: 'ok',
          text: 'Datos de empresa y diseño de ticket guardados en tiempo real.',
        });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit) return;
    setSaving(true);
    setFeedback(null);
    try {
      await saveCompanySettings({
        actorUid: profile.uid,
        actorName: profile.fullName,
        settings: companyForm,
      });
      setFeedback({
        type: 'ok',
        text:
          section === 'pos_billing'
            ? 'Reglas operativas y recargo por tarjeta guardados en tiempo real para todas las cajas.'
            : 'Configuración SUNAT guardada en tiempo real.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBranchSurcharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit || !selectedBranch) return;
    setSavingBranchSurcharge(true);
    setFeedback(null);
    try {
      await saveBranchCardSurchargeRule({
        actorUid: profile.uid,
        actorName: profile.fullName,
        branch: selectedBranch,
        cardSurchargeEnabled: branchSurchargeOverride.enabled,
        cardSurchargePercent: branchSurchargeOverride.percent,
      });
      setFeedback({
        type: 'ok',
        text: `Regla de recargo guardada para sede ${selectedBranch.code} (${selectedBranch.name}): ${
          branchSurchargeOverride.enabled ? `${branchSurchargeOverride.percent}%` : 'desactivado'
        }.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: extractReadableError(err) });
    } finally {
      setSavingBranchSurcharge(false);
    }
  };

  const handleSaveAppearance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit) return;
    setSaving(true);
    setFeedback(null);
    try {
      const cleanDesign = sanitizePosDeviceDesign(uiForm.posDesignConfig ?? devicePosDesign);
      savePosDeviceDesign(cleanDesign);
      const result = await saveUiPreferences({
        actorUid: profile.uid,
        actorName: profile.fullName,
        prefs: { ...uiForm, posDesignConfig: cleanDesign },
      });
      const fullySynced = result.cloudSyncedAll && result.publicLoginSynced;
      setFeedback({
        type: fullySynced ? 'ok' : 'err',
        text: fullySynced
          ? 'Personalización visual, diseño del POS y pantalla de inicio guardados para todos los usuarios, cajas y sedes.'
          : !result.cloudSyncedAll && !result.publicLoginSynced
            ? 'No se pudo sincronizar la configuración en todos los equipos. Se aplicó en este equipo; publica las reglas actualizadas de Firebase (firestore.rules) o verifica tus permisos de administrador.'
            : !result.publicLoginSynced
              ? 'La interfaz se guardó para todos, pero no se pudo actualizar la pantalla pública de inicio de sesión. Intenta nuevamente en unos segundos.'
              : 'No se pudieron sincronizar los estilos personalizados (incluyendo Aurora Cristal) para los cajeros. Se aplicó solo en este equipo: publica la versión actualizada de firestore.rules en Firebase.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const normalizedCustomAccentHex = normalizeHexColor(uiForm.customAccentHex, '#2563eb');
  const normalizedDarkHoverHex = normalizeHexColor(uiForm.darkSidebarHoverHex, '#1e293b');
  const activeAccentLabel =
    uiForm.accentColor === 'custom'
      ? `Personalizado (${normalizedCustomAccentHex.toUpperCase()})`
      : ACCENT_OPTIONS.find((a) => a.id === uiForm.accentColor)?.label || 'Grafito';
  const activeAccentSwatch =
    uiForm.accentColor === 'custom'
      ? 'erp-preview-accent-swatch erp-swatch'
      : ACCENT_OPTIONS.find((a) => a.id === uiForm.accentColor)?.swatch || 'bg-slate-900';

  const activeLoginDesignMeta =
    LOGIN_DESIGN_OPTIONS.find((opt) => opt.id === normalizeLoginDesign(uiForm.loginDesign)) ||
    LOGIN_DESIGN_OPTIONS[0];

  const handleUploadLoginImage = async (
    design: UiLoginDesign,
    field: 'loginImageGlassUrl' | 'loginImageSplitUrl' | 'loginImageDarkUrl',
    file: File | null
  ) => {
    if (!file || !canEdit) return;
    setLoginImageError(null);
    setUploadingLoginDesign(design);
    try {
      const savedUrl = await uploadImageAsset({ file, folder: 'login' });
      setUiForm((prev) => ({ ...prev, [field]: savedUrl }));
    } catch (err) {
      setLoginImageError(extractReadableError(err));
    } finally {
      setUploadingLoginDesign(null);
    }
  };

  const handleUploadTicketLogo = async (file: File | null) => {
    if (!file || !canEdit) return;
    setTicketLogoError(null);
    setUploadingTicketLogo(true);
    try {
      const savedUrl = await uploadImageAsset({ file, folder: 'logos' });
      setBranchTicketForm((prev) => ({ ...prev, logoUrl: savedUrl }));
    } catch (err) {
      setTicketLogoError(extractReadableError(err));
    } finally {
      setUploadingTicketLogo(false);
    }
  };

  const settingsCards: Array<{
    id: Exclude<SettingsSection, 'hub'>;
    title: string;
    description: string;
    badge: string;
    icon: React.ReactNode;
    accentBg: string;
    summary: string;
  }> = [
    {
      id: 'appearance_theme',
      title: 'Colores, Tema y Pantalla de Login',
      description:
        'Diseño del inicio de sesión con foto personalizable, modo oscuro total, estilo de tarjetas, colores institucionales y tipografía.',
      badge: 'Personalización Visual',
      icon: <Palette className="w-5 h-5 text-indigo-700" />,
      accentBg: 'bg-indigo-50 border-indigo-200/70',
      summary: `${
        uiForm.themeMode === 'dark'
          ? 'Modo Oscuro'
          : uiForm.themeMode === 'auto'
            ? 'Auto (Sistema)'
            : 'Modo Claro'
      } · Login ${activeLoginDesignMeta.label} · ${activeAccentLabel}`,
    },
    {
      id: 'appearance_pos',
      title: 'Diseño y Catálogo del POS',
      description:
        'Cambia entre Clásico actual y Aurora Cristal, personaliza el color de borde del POS, columnas por fila y tamaño de tarjeta.',
      badge: 'Punto de Venta',
      icon: <LayoutGrid className="w-5 h-5 text-emerald-700" />,
      accentBg: 'bg-emerald-50 border-emerald-200/70',
      summary: `${
        devicePosDesign.designPreset === 'aurora_cristal' ? 'Aurora Cristal' : 'Clásico actual'
      } · ${
        uiForm.posGridColumns === 'auto' ? 'Auto' : `${uiForm.posGridColumns} col.`
      } · Tarjeta ${
        uiForm.posCardSize === 'compact'
          ? 'Compacta'
          : uiForm.posCardSize === 'standard'
            ? 'Estándar'
            : 'Grande'
      }`,
    },
    {
      id: 'sleep_mode',
      title: 'Modo Sleep (Inactividad)',
      description:
        'Pausa automáticamente la sincronización tras un lapso sin actividad para optimizar el rendimiento. Muestra el botón Reanudar sin cerrar el turno ni perder tu trabajo.',
      badge: 'Ahorro y Pausa',
      icon: <Moon className="w-5 h-5 text-indigo-700" />,
      accentBg: 'bg-indigo-50 border-indigo-200/70',
      summary: `POS: ${
        uiForm.sleepPosEnabled !== false ? `${uiForm.sleepPosMinutes ?? 15} min` : 'Desactivado'
      } · Admin: ${
        uiForm.sleepAdminEnabled !== false ? `${uiForm.sleepAdminMinutes ?? 15} min` : 'Desactivado'
      }`,
    },
    {
      id: 'pos_billing',
      title: 'Reglas Operativas y Cobros POS',
      description:
        'Reglas con 1 clic: permitir o bloquear venta con stock 0, recargo por tarjeta configurable (global y por sede), descuento máximo sin PIN, cobro e impresión rápida.',
      badge: 'Reglas Operativas',
      icon: <CreditCard className="w-5 h-5 text-violet-700" />,
      accentBg: 'bg-violet-50 border-violet-200/70',
      summary: `${
        companyForm.allowNegativeStock ? 'Stock 0 libre' : 'Stock 0 bloqueado'
      } · Recargo ${
        companyForm.cardSurchargeEnabled !== false
          ? `${companyForm.cardSurchargePercent ?? 5}%`
          : 'desactivado'
      }`,
    },
    {
      id: 'company_fiscal',
      title: 'Empresa y Datos Fiscales por Sede',
      description:
        'Administra RUC, razón social, nombre comercial, dirección fiscal, teléfono, correo y código de anexo SUNAT independiente por sede.',
      badge: 'Multi-RUC',
      icon: <Building2 className="w-5 h-5 text-sky-700" />,
      accentBg: 'bg-sky-50 border-sky-200/70',
      summary: `${selectedBranch?.code || 'Sede'} · RUC ${branchTicketForm.ruc || companyForm.ruc}`,
    },
    {
      id: 'company_ticket',
      title: 'Diseño de Ticket e Impresión',
      description:
        'Selecciona la plantilla visual, ancho de papel térmico (80mm, 58mm o A4) y mensaje de pie de página con vista previa en vivo.',
      badge: 'Comprobantes',
      icon: <Printer className="w-5 h-5 text-amber-700" />,
      accentBg: 'bg-amber-50 border-amber-200/70',
      summary: `${
        TICKET_TEMPLATE_OPTIONS.find((t) => t.id === branchTicketForm.ticketTemplate)?.label ||
        'Clásico'
      } · ${
        TICKET_PAPER_SIZE_OPTIONS.find((p) => p.id === branchTicketForm.ticketPaperSize)?.label ||
        '80mm'
      }`,
    },
    {
      id: 'pse_sunat',
      title: 'Facturación Electrónica SUNAT',
      description:
        'Configura el modo de emisión (SUNAT Beta, Producción con CDT o NubeFact PSE) y verifica el estado de certificados por RUC en servidor.',
      badge: 'Tributario',
      icon: <FileCode2 className="w-5 h-5 text-rose-700" />,
      accentBg: 'bg-rose-50 border-rose-200/70',
      summary:
        companyForm.pseMode === 'produccion'
          ? `Producción (${companyForm.pseProvider})`
          : `Pruebas / Beta (${companyForm.pseProvider})`,
    },
  ];

  const activeCardMeta = settingsCards.find((c) => c.id === section);

  const renderBranchSelector = () => (
    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
          <Building2 className="w-4 h-4 text-slate-700" />
          Sede a configurar
        </label>
        {selectedBranch && (
          <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
            {selectedBranch.code}
            {selectedBranch.isMain ? ' · Sede principal' : ''}
          </span>
        )}
      </div>
      {branches.length > 0 ? (
        <select
          value={selectedBranch?.id ?? ''}
          onChange={(e) => setSelectedBranchId(e.target.value)}
          className="w-full px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-900"
        >
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.code} · {b.name} {b.ruc ? `(RUC ${b.ruc})` : ''}
            </option>
          ))}
        </select>
      ) : (
        <p className="text-[11px] text-slate-500">
          Aún no hay sedes registradas; editando configuración general de la empresa.
        </p>
      )}
      <p className="text-[11px] text-slate-500">
        Cada sede conserva su propio RUC, razón social, dirección, pie de ticket, tamaño de papel y
        diseño de impresión.
      </p>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Identidad Corporativa, SUNAT y Apariencia
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            {section === 'hub'
              ? 'Centro de Configuración y Personalización'
              : activeCardMeta?.title || 'Configuración del Sistema'}
          </h1>
          {section !== 'hub' && activeCardMeta && (
            <p className="mt-1 text-xs text-slate-500">{activeCardMeta.description}</p>
          )}
        </div>
        {section !== 'hub' && (
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setSection('hub');
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 active:scale-[0.98] transition-all cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            Volver a tarjetas de configuración
          </button>
        )}
      </div>

      {!canEdit && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          Tu rol tiene acceso de solo lectura. Solo el Administrador General o usuarios con permiso
          de edición en Panel Ejecutivo pueden guardar cambios globales.
        </div>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <AlertTriangle className="w-4 h-4" />
            )}
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* VISTA HUB: TARJETAS INTERACTIVAS DE CONFIGURACIÓN */}
      {section === 'hub' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {settingsCards.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => {
                setFeedback(null);
                setSection(card.id);
              }}
              className={`group relative text-left bg-white border border-slate-200 ${radiusClass} p-6 flex flex-col justify-between gap-5 transition-all duration-200 hover:-translate-y-1 hover:shadow-lg hover:border-slate-400 active:scale-[0.985] cursor-pointer focus:outline-none focus:ring-2 focus:ring-slate-900/20`}
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div
                    className={`w-11 h-11 rounded-xl border flex items-center justify-center transition-transform duration-200 group-hover:scale-105 ${card.accentBg}`}
                  >
                    {card.icon}
                  </div>
                  <span className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 border border-slate-200/80">
                    {card.badge}
                  </span>
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900 group-hover:text-slate-950">
                    {card.title}
                  </h2>
                  <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">
                    {card.description}
                  </p>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-2 text-slate-600 font-medium truncate">
                  {card.id === 'appearance_theme' && (
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${activeAccentSwatch}`} />
                  )}
                  <span className="truncate">{card.summary}</span>
                </span>
                <span className="inline-flex items-center gap-1 font-semibold text-slate-900 shrink-0">
                  Abrir
                  <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-1" />
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* BARRA RÁPIDA CUANDO SE ESTÁ DENTRO DE UN APARTADO */}
      {section !== 'hub' && (
        <div className="flex flex-wrap gap-2">
          {settingsCards.map((card) => {
            const active = section === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setSection(card.id);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-all active:scale-[0.98] cursor-pointer ${
                  active
                    ? `${accent.navActive} border-transparent`
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 hover:border-slate-400'
                }`}
              >
                {card.title}
              </button>
            );
          })}
        </div>
      )}

      {/* APARTADO 1: COLORES, TEMA Y TIPOGRAFÍA */}
      {section === 'appearance_theme' && (
        <form
          onSubmit={handleSaveAppearance}
          className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-6 text-xs`}
        >
          {/* ACCESO DIRECTO A PRESET VISUAL DEL POS */}
          <div className="p-3.5 rounded-xl border border-indigo-200/80 bg-indigo-50/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-indigo-950">
                Estilo visual del Punto de Venta:{' '}
                {devicePosDesign.designPreset === 'aurora_cristal'
                  ? 'Aurora Cristal'
                  : 'Clásico actual'}
              </p>
              <p className="text-[11px] text-indigo-800/80">
                Cambia el preset completo (ondas, bordes coloreables, Ticket y modal Cobrar) en
                Diseño y Catálogo del POS.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setSection('appearance_pos');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700 transition-colors cursor-pointer shrink-0 self-start sm:self-auto"
            >
              Configurar POS
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* MODO OSCURO TOTAL */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
                  <Moon className="w-4 h-4 text-indigo-700" />
                  Modo Oscuro Total (Toda la plataforma)
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Aplica el tema oscuro a todas las vistas, tarjetas, tablas, modales e inputs del ERP.
                </p>
              </div>
              <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 shrink-0 self-start sm:self-auto">
                {uiForm.themeMode === 'dark'
                  ? 'Oscuro Activo'
                  : uiForm.themeMode === 'auto'
                    ? 'Auto (Sistema)'
                    : 'Claro Activo'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {THEME_MODE_OPTIONS.map((opt) => {
                const selected = uiForm.themeMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setUiForm((p) => ({ ...p, themeMode: opt.id }))}
                    className={`p-3.5 rounded-xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                      selected
                        ? 'border-slate-900 ring-2 ring-slate-900/15 bg-slate-50'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:-translate-y-0.5'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center">
                        {opt.icon}
                      </div>
                      {selected && <Check className="w-4 h-4 text-slate-900" />}
                    </div>
                    <span className="font-semibold text-slate-900 block">{opt.label}</span>
                    <span className="text-[11px] text-slate-500 block mt-1 leading-snug">
                      {opt.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ESTILO Y FONDO DE TARJETAS (CARDS) */}
          <div className="space-y-3 pt-5 border-t border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
                <Sliders className="w-4 h-4 text-slate-700" />
                Estilo y Fondo de Tarjetas (Cards)
              </h2>
              <p className="text-slate-500 mt-0.5">
                Personaliza la superficie visual de las tarjetas de información, métricas y módulos.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {CARD_STYLE_OPTIONS.map((opt) => {
                const selected = uiForm.cardStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setUiForm((p) => ({ ...p, cardStyle: opt.id }))}
                    className={`p-3.5 rounded-xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                      selected
                        ? 'border-slate-900 ring-2 ring-slate-900/15 bg-slate-50'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:-translate-y-0.5'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className={`w-8 h-8 rounded-lg ${opt.swatch}`} />
                      {selected && <Check className="w-4 h-4 text-slate-900" />}
                    </div>
                    <span className="font-semibold text-slate-900 block">{opt.label}</span>
                    <span className="text-[11px] text-slate-500 block mt-1 leading-snug">
                      {opt.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* EFECTO INTERACTIVO DE ELEVACIÓN Y ZOOM */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-500" />
                Efecto interactivo de zoom suave y elevación
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Al pasar el cursor sobre los módulos del menú lateral y las tarjetas del sistema, aplica micro-animaciones fluidas de elevación.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-slate-300 font-semibold text-slate-800 cursor-pointer shrink-0">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={uiForm.interactiveHoverEffects !== false}
                onChange={(e) =>
                  setUiForm((p) => ({ ...p, interactiveHoverEffects: e.target.checked }))
                }
              />
              {uiForm.interactiveHoverEffects !== false ? 'Activo' : 'Desactivado'}
            </label>
          </div>

          <div className="pt-5 border-t border-slate-200 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Color de acento principal</h2>
              <p className="text-slate-500 mt-0.5">
                Define el color de botones principales, enlaces activos e indicadores del ERP, o
                elige cualquier tono con el selector personalizado.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              {ACCENT_OPTIONS.map((opt) => {
                const selected = uiForm.accentColor === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setUiForm((p) => ({ ...p, accentColor: opt.id }))}
                    className={`p-3 rounded-xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                      selected
                        ? 'border-slate-900 ring-2 ring-slate-900/15 bg-slate-50'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:-translate-y-0.5'
                    }`}
                  >
                    <span className={`block w-7 h-7 rounded-lg erp-swatch ${opt.swatch} mb-2`} />
                    <span className="font-medium text-slate-900 block truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Selector de color personalizado para acento principal */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Selector de Color Personalizado (Acento Principal)
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Elige cualquier color exacto o código hexadecimal; al aplicarlo se actualizarán
                    botones, tarjetas activas y resaltes del ERP.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-3 py-1.5 rounded-lg text-[11px] font-semibold erp-preview-accent-swatch shadow-sm">
                    Botón Vista Previa
                  </span>
                  {uiForm.accentColor !== 'custom' && (
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setUiForm((p) => ({ ...p, accentColor: 'custom' }))}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-[11px] font-medium hover:bg-slate-100 cursor-pointer"
                    >
                      Usar este color
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-white border border-slate-300 cursor-pointer">
                  <input
                    type="color"
                    disabled={!canEdit}
                    aria-label="Seleccionar color de acento personalizado"
                    value={normalizedCustomAccentHex}
                    onChange={(e) => {
                      const hex = e.target.value.toLowerCase();
                      setCustomHexDraft(hex);
                      setUiForm((p) => ({
                        ...p,
                        accentColor: 'custom',
                        customAccentHex: hex,
                      }));
                    }}
                    className="w-8 h-8 rounded-lg border-0 bg-transparent p-0 cursor-pointer"
                  />
                  <span className="text-[11px] font-medium text-slate-700">Paleta libre</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 font-medium">HEX:</span>
                  <input
                    type="text"
                    disabled={!canEdit}
                    maxLength={7}
                    value={customHexDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setCustomHexDraft(raw);
                      if (/^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
                        setUiForm((p) => ({
                          ...p,
                          accentColor: 'custom',
                          customAccentHex: raw.trim().toLowerCase(),
                        }));
                      }
                    }}
                    onBlur={() => setCustomHexDraft(normalizedCustomAccentHex)}
                    placeholder="#2563eb"
                    className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs uppercase"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {CUSTOM_ACCENT_SWATCHES.map((sw) => {
                    const isMatch =
                      uiForm.accentColor === 'custom' && normalizedCustomAccentHex === sw.hex;
                    return (
                      <button
                        key={sw.hex}
                        type="button"
                        disabled={!canEdit}
                        title={`${sw.label} (${sw.hex})`}
                        onClick={() => {
                          setCustomHexDraft(sw.hex);
                          setUiForm((p) => ({
                            ...p,
                            accentColor: 'custom',
                            customAccentHex: sw.hex,
                          }));
                        }}
                        className={`w-7 h-7 rounded-lg erp-swatch ${sw.bgClass} transition-transform hover:scale-110 cursor-pointer flex items-center justify-center ${
                          isMatch ? 'ring-2 ring-slate-900 ring-offset-2' : ''
                        }`}
                      >
                        {isMatch && <Check className="w-3.5 h-3.5 text-white" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* TEMA DE BARRA LATERAL (INCLUYE BLUR TRANSPARENTE) + COLOR HOVER UNIVERSAL */}
          <div className="pt-5 border-t border-slate-200 space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="space-y-3">
                <div>
                  <label className="block font-semibold text-slate-800 mb-1.5">
                    Estilo de la barra lateral
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      {
                        id: 'white',
                        label: 'Blanco limpio',
                        desc: 'Fondo blanco minimalista',
                      },
                      {
                        id: 'soft_gray',
                        label: 'Gris suave',
                        desc: 'Contraste tenue y descansado',
                      },
                      {
                        id: 'dark_slate',
                        label: 'Pizarra oscuro',
                        desc: 'Barra grafito ejecutiva',
                      },
                      {
                        id: 'glass_blur',
                        label: 'Blur transparente',
                        desc: 'Efecto cristal esmerilado',
                      },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          setUiForm((p) => ({ ...p, sidebarTheme: opt.id as UiSidebarTheme }))
                        }
                        className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                          uiForm.sidebarTheme === opt.id
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <span className="block font-semibold">{opt.label}</span>
                        <span
                          className={`block text-[10px] mt-0.5 ${
                            uiForm.sidebarTheme === opt.id ? 'text-white/75' : 'text-slate-500'
                          }`}
                        >
                          {opt.desc}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {uiForm.sidebarTheme === 'glass_blur' && (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">
                          Intensidad del Efecto Blur y Transparencia
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Ajusta el desenfoque de fondo y qué tan translúcida se ve la barra lateral.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          setUiForm((p) => ({
                            ...p,
                            sidebarBlurPx: 16,
                            sidebarTransparency: 35,
                          }))
                        }
                        className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px] text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                      >
                        Por defecto
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-700">Intensidad del Blur</span>
                        <span className="font-mono font-semibold text-slate-900">
                          {clampSidebarBlurPx(uiForm.sidebarBlurPx)} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={32}
                        step={1}
                        disabled={!canEdit}
                        value={clampSidebarBlurPx(uiForm.sidebarBlurPx)}
                        onChange={(e) =>
                          setUiForm((p) => ({
                            ...p,
                            sidebarBlurPx: clampSidebarBlurPx(Number(e.target.value)),
                          }))
                        }
                        className="w-full accent-slate-900 cursor-pointer"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { label: 'Suave (8px)', val: 8 },
                          { label: 'Medio (16px)', val: 16 },
                          { label: 'Intenso (26px)', val: 26 },
                        ].map((preset) => (
                          <button
                            key={preset.val}
                            type="button"
                            disabled={!canEdit}
                            onClick={() => setUiForm((p) => ({ ...p, sidebarBlurPx: preset.val }))}
                            className={`px-2 py-1 rounded border text-[10px] font-medium cursor-pointer ${
                              clampSidebarBlurPx(uiForm.sidebarBlurPx) === preset.val
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-700">Nivel de Transparencia</span>
                        <span className="font-mono font-semibold text-slate-900">
                          {clampSidebarTransparency(uiForm.sidebarTransparency)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={85}
                        step={5}
                        disabled={!canEdit}
                        value={clampSidebarTransparency(uiForm.sidebarTransparency)}
                        onChange={(e) =>
                          setUiForm((p) => ({
                            ...p,
                            sidebarTransparency: clampSidebarTransparency(Number(e.target.value)),
                          }))
                        }
                        className="w-full accent-slate-900 cursor-pointer"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { label: 'Sutil (20%)', val: 20 },
                          { label: 'Equilibrado (35%)', val: 35 },
                          { label: 'Cristal (60%)', val: 60 },
                          { label: 'Ultra Cristal (75%)', val: 75 },
                        ].map((preset) => (
                          <button
                            key={preset.val}
                            type="button"
                            disabled={!canEdit}
                            onClick={() =>
                              setUiForm((p) => ({ ...p, sidebarTransparency: preset.val }))
                            }
                            className={`px-2 py-1 rounded border text-[10px] font-medium cursor-pointer ${
                              clampSidebarTransparency(uiForm.sidebarTransparency) === preset.val
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-slate-500">
                  {uiForm.sidebarTheme === 'glass_blur'
                    ? 'Blur transparente funciona tanto en Modo Claro como en Modo Oscuro, difuminando tarjetas y cabeceras al deslizar el menú.'
                    : 'En Modo Oscuro Total, Blanco limpio y Gris suave cambian automáticamente a oscuro; Blur transparente conserva el efecto cristal.'}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      Color al pasar el cursor en la barra lateral
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Aplica en todos los temas: Blanco limpio, Gris suave, Pizarra oscuro y Blur
                      transparente (en modo claro y oscuro).
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => {
                      const defaultHex =
                        uiForm.sidebarTheme === 'dark_slate' || uiForm.themeMode === 'dark'
                          ? '#1e293b'
                          : '#e2e8f0';
                      setDarkHoverHexDraft(defaultHex);
                      setUiForm((p) => ({ ...p, darkSidebarHoverHex: defaultHex }));
                    }}
                    className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px] text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                  >
                    Restaurar
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 cursor-pointer">
                    <input
                      type="color"
                      disabled={!canEdit}
                      aria-label="Color hover barra lateral"
                      value={normalizedDarkHoverHex}
                      onChange={(e) => {
                        const hex = e.target.value.toLowerCase();
                        setDarkHoverHexDraft(hex);
                        setUiForm((p) => ({ ...p, darkSidebarHoverHex: hex }));
                      }}
                      className="w-7 h-7 rounded-lg border-0 bg-transparent p-0 cursor-pointer"
                    />
                    <span className="text-[11px] font-medium text-slate-700">Elegir color</span>
                  </label>

                  <input
                    type="text"
                    disabled={!canEdit}
                    maxLength={7}
                    value={darkHoverHexDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setDarkHoverHexDraft(raw);
                      if (/^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
                        setUiForm((p) => ({
                          ...p,
                          darkSidebarHoverHex: raw.trim().toLowerCase(),
                        }));
                      }
                    }}
                    onBlur={() => setDarkHoverHexDraft(normalizedDarkHoverHex)}
                    placeholder="#1e293b"
                    className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs uppercase"
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    {DARK_SIDEBAR_HOVER_SWATCHES.map((sw) => {
                      const isMatch = normalizedDarkHoverHex === sw.hex;
                      const checkClass =
                        getContrastTextHex(sw.hex) === '#0f172a' ? 'text-slate-900' : 'text-white';
                      return (
                        <button
                          key={sw.hex}
                          type="button"
                          disabled={!canEdit}
                          title={`${sw.label} (${sw.hex})`}
                          onClick={() => {
                            setDarkHoverHexDraft(sw.hex);
                            setUiForm((p) => ({ ...p, darkSidebarHoverHex: sw.hex }));
                          }}
                          className={`w-6 h-6 rounded-md erp-swatch ${sw.bgClass} transition-transform hover:scale-110 cursor-pointer flex items-center justify-center ${
                            isMatch ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                          }`}
                        >
                          {isMatch && <Check className={`w-3 h-3 ${checkClass}`} />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Vista previa interactiva adaptada al tema de barra elegido */}
                <div className="relative overflow-hidden rounded-xl border border-slate-300">
                  {uiForm.sidebarTheme === 'glass_blur' && (
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-br from-blue-500/35 via-indigo-400/25 to-emerald-400/35 flex items-center justify-between px-3 pointer-events-none"
                    >
                      <div className="w-16 h-16 rounded-full bg-blue-600/50 blur-[1px]" />
                      <div className="px-2 py-1 rounded bg-white/80 text-[10px] font-bold text-slate-900 shadow-sm">
                        FONDO ERP
                      </div>
                      <div className="w-14 h-14 rounded-xl bg-rose-500/45 rotate-12" />
                    </div>
                  )}

                  <div
                    className={`relative p-3 space-y-2 ${
                      uiForm.sidebarTheme === 'glass_blur'
                        ? 'erp-preview-glass-panel text-slate-900 dark:text-slate-100'
                        : uiForm.sidebarTheme === 'dark_slate'
                          ? 'bg-slate-900 text-slate-100'
                          : uiForm.sidebarTheme === 'soft_gray'
                            ? 'bg-slate-100 text-slate-900'
                            : 'bg-white text-slate-900'
                    }`}
                  >
                    <p
                      className={`text-[10px] font-mono uppercase tracking-wider ${
                        uiForm.sidebarTheme === 'dark_slate' ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      Vista previa ({uiForm.sidebarTheme === 'glass_blur' ? `Blur ${clampSidebarBlurPx(uiForm.sidebarBlurPx)}px · Transparencia ${clampSidebarTransparency(uiForm.sidebarTransparency)}%` : uiForm.sidebarTheme === 'dark_slate' ? 'Pizarra oscuro' : uiForm.sidebarTheme === 'soft_gray' ? 'Gris suave' : 'Blanco limpio'}):
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div
                        className={`erp-preview-sidebar-hover-card px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-default ${
                          uiForm.sidebarTheme === 'glass_blur'
                            ? 'erp-preview-glass-card border-white/50 text-slate-900 dark:text-white'
                            : uiForm.sidebarTheme === 'dark_slate'
                              ? 'bg-slate-800 border-slate-700 text-slate-200'
                              : 'bg-white border-slate-200 text-slate-800'
                        }`}
                      >
                        Pasa el cursor aquí
                      </div>
                      <div className="erp-preview-dark-hover-swatch px-3 py-2 rounded-lg text-xs font-semibold text-center">
                        Hover ({normalizedDarkHoverHex.toUpperCase()})
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-4 border-t border-slate-200">

            <div>
              <label className="block font-semibold text-slate-800 mb-1.5">
                Densidad del espacio de trabajo
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'compact', label: 'Compacta' },
                  { id: 'standard', label: 'Estándar' },
                  { id: 'comfortable', label: 'Amplia' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setUiForm((p) => ({ ...p, density: opt.id as UiDensity }))}
                    className={`py-2.5 px-3 rounded-lg border font-medium transition-all cursor-pointer ${
                      uiForm.density === opt.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-800 mb-1.5">
                Estilo de bordes en tarjetas
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'sharp', label: 'Recto' },
                  { id: 'standard', label: 'Estándar' },
                  { id: 'rounded', label: 'Redondeado' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      setUiForm((p) => ({ ...p, borderRadius: opt.id as UiBorderRadius }))
                    }
                    className={`py-2.5 px-3 rounded-lg border font-medium transition-all cursor-pointer ${
                      uiForm.borderRadius === opt.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-800 mb-1.5">
                Tamaño tipográfico
              </label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'normal', label: 'Estándar (14px)' },
                  { id: 'large', label: 'Grande (15px)' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setUiForm((p) => ({ ...p, fontScale: opt.id as UiFontScale }))}
                    className={`py-2.5 px-3 rounded-lg border font-medium transition-all cursor-pointer ${
                      uiForm.fontScale === opt.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* DISEÑO DE PANTALLA DE INICIO DE SESIÓN (LOGIN) */}
          <div className="pt-5 border-t border-slate-200 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
                  <ImageIcon className="w-4 h-4 text-emerald-700" />
                  Pantalla de Inicio de Sesión (Login)
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Elige el diseño de ingreso entre las 3 opciones disponibles y personaliza la imagen de empresa de cada una.
                </p>
              </div>
              <span className="text-[11px] font-mono font-semibold px-2.5 py-1 rounded bg-slate-100 text-slate-700 border border-slate-200 shrink-0 self-start sm:self-auto">
                Activo: {activeLoginDesignMeta.label}
              </span>
            </div>

            {loginImageError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center justify-between gap-2">
                <span>{loginImageError}</span>
                <button
                  type="button"
                  onClick={() => setLoginImageError(null)}
                  className="underline cursor-pointer shrink-0"
                >
                  Cerrar
                </button>
              </div>
            )}

            {/* 3 tarjetas de selección de diseño */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {LOGIN_DESIGN_OPTIONS.map((opt) => {
                const selected = normalizeLoginDesign(uiForm.loginDesign) === opt.id;
                const resolved = resolveLoginImage(opt.id, uiForm);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setUiForm((p) => ({ ...p, loginDesign: opt.id }))}
                    className={`group rounded-2xl border p-3.5 text-left transition-all cursor-pointer flex flex-col gap-3 ${
                      selected
                        ? 'border-slate-900 ring-2 ring-slate-900/15 bg-slate-50'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:-translate-y-0.5'
                    }`}
                  >
                    {/* Mini vista previa del diseño elegido */}
                    <div className="relative h-32 w-full rounded-xl overflow-hidden border border-slate-200/80 bg-slate-900">
                      {opt.id === 'glass_blur' && (
                        <>
                          <img
                            src={resolved.src}
                            alt={opt.label}
                            referrerPolicy="no-referrer"
                            className="absolute inset-0 w-full h-full object-cover scale-110 blur-[3px] brightness-75"
                          />
                          <div className="relative h-full w-full flex items-center justify-center p-3">
                            <div className="w-36 rounded-xl bg-white/85 backdrop-blur-md border border-white/60 shadow-md p-2.5 space-y-1.5">
                              <div className="h-2 w-16 rounded bg-slate-800/80 mx-auto" />
                              <div className="h-3 rounded bg-white/90 border border-slate-200" />
                              <div className="h-3 rounded bg-white/90 border border-slate-200" />
                              <div className="h-4 rounded bg-slate-900 text-[8px] font-semibold text-white flex items-center justify-center">
                                Ingresar
                              </div>
                            </div>
                          </div>
                        </>
                      )}

                      {opt.id === 'split_photo' && (
                        <div className="grid grid-cols-12 h-full w-full">
                          <div className="col-span-6 relative h-full overflow-hidden">
                            <img
                              src={resolved.src}
                              alt={opt.label}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent flex items-end p-2">
                              <span className="text-[8px] font-semibold text-white leading-tight truncate">
                                Verónica Valladares
                              </span>
                            </div>
                          </div>
                          <div className="col-span-6 bg-white p-2.5 flex flex-col justify-center gap-1.5">
                            <div className="h-2 w-14 rounded bg-slate-800" />
                            <div className="h-2.5 rounded bg-slate-100 border border-slate-200" />
                            <div className="h-2.5 rounded bg-slate-100 border border-slate-200" />
                            <div className="h-3.5 rounded bg-slate-900 text-[7px] font-semibold text-white flex items-center justify-center">
                              Ingresar
                            </div>
                          </div>
                        </div>
                      )}

                      {opt.id === 'dark_aurora' && (
                        <div className="relative h-full w-full bg-[#060b16] flex items-center justify-center p-3 overflow-hidden">
                          <div className="absolute -top-6 -left-6 w-24 h-24 rounded-full bg-emerald-500/25 blur-xl" />
                          <div className="absolute -bottom-6 -right-6 w-24 h-24 rounded-full bg-sky-500/20 blur-xl" />
                          <div className="relative w-36 rounded-xl bg-slate-900/85 border border-white/15 p-2.5 space-y-1.5">
                            <img
                              src={resolved.src}
                              alt={opt.label}
                              referrerPolicy="no-referrer"
                              className="w-6 h-6 rounded-lg object-cover mx-auto ring-1 ring-emerald-400/50"
                            />
                            <div className="h-2.5 rounded bg-slate-800 border border-slate-700" />
                            <div className="h-3.5 rounded bg-emerald-500 text-[8px] font-semibold text-slate-950 flex items-center justify-center">
                              Ingresar
                            </div>
                          </div>
                        </div>
                      )}

                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-950/75 text-white backdrop-blur-xs">
                        {opt.optionNumber}
                      </span>
                      {selected && (
                        <span className="absolute top-2 right-2 w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow">
                          <Check className="w-3 h-3" />
                        </span>
                      )}
                    </div>

                    <div>
                      <span className="font-semibold text-slate-900 block">{opt.label}</span>
                      <span className="text-[11px] text-slate-500 block mt-1 leading-snug">
                        {opt.subtitle}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Imagen personalizada independiente por diseño */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Imagen de empresa por diseño (configurable independientemente)
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Sube una foto desde tu PC o pega un enlace para cada diseño. Si no subes una imagen, se usará la fotografía corporativa predeterminada.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {LOGIN_DESIGN_OPTIONS.map((opt) => {
                  const customValue = sanitizeLoginImageUrl(uiForm[opt.imageField]);
                  const resolved = resolveLoginImage(opt.id, uiForm);
                  const isBusy = uploadingLoginDesign === opt.id;
                  const isActiveDesign = normalizeLoginDesign(uiForm.loginDesign) === opt.id;

                  return (
                    <div
                      key={opt.id}
                      className={`rounded-xl bg-white border p-3.5 space-y-3 ${
                        isActiveDesign ? 'border-slate-900/50 shadow-xs' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 text-xs truncate">
                          {opt.imageLabel}
                        </span>
                        <span
                          className={`text-[10px] font-medium px-2 py-0.5 rounded shrink-0 ${
                            resolved.isCustom
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {resolved.isCustom ? 'Personalizada' : 'Predeterminada'}
                        </span>
                      </div>

                      <div className="relative h-24 w-full rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                        <img
                          src={resolved.src}
                          alt={opt.imageLabel}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>

                      <p className="text-[11px] text-slate-500 leading-snug">{opt.imageHint}</p>

                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-medium text-slate-800 hover:bg-slate-50 transition-colors ${
                            canEdit && !isBusy ? 'cursor-pointer' : 'opacity-50 pointer-events-none'
                          }`}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{isBusy ? 'Procesando...' : 'Subir foto'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={!canEdit || isBusy}
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0] ?? null;
                              void handleUploadLoginImage(opt.id, opt.imageField, file);
                              e.currentTarget.value = '';
                            }}
                          />
                        </label>

                        {resolved.isCustom && (
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() => setUiForm((p) => ({ ...p, [opt.imageField]: '' }))}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restaurar
                          </button>
                        )}
                      </div>

                      <div>
                        <input
                          type="url"
                          disabled={!canEdit}
                          value={
                            customValue.startsWith('data:') || customValue.startsWith('/api/media/')
                              ? ''
                              : customValue
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            setUiForm((p) => ({
                              ...p,
                              [opt.imageField]: val.trim(),
                            }));
                          }}
                          placeholder={
                            customValue.startsWith('data:') || customValue.startsWith('/api/media/')
                              ? 'Foto subida desde tu equipo'
                              : 'O pega URL https://...'
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] text-slate-800 placeholder:text-slate-400"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Mensaje de bienvenida animado en Login */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Mensaje de bienvenida animado (aplica a los 3 modelos de login)
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Muestra un saludo animado al abrir la pantalla de inicio de sesión y elige el efecto visual.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={uiForm.loginWelcomeEnabled !== false}
                    onChange={(e) => {
                      setUiForm((p) => ({ ...p, loginWelcomeEnabled: e.target.checked }));
                      setWelcomePreviewReplayKey((k) => k + 1);
                    }}
                  />
                  <span>{uiForm.loginWelcomeEnabled !== false ? 'Activado' : 'Desactivado'}</span>
                </label>
              </div>

              {uiForm.loginWelcomeEnabled !== false && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    <div className="md:col-span-9">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Texto de bienvenida (máx. 120 caracteres)
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit}
                        maxLength={120}
                        value={uiForm.loginWelcomeText ?? DEFAULT_LOGIN_WELCOME_TEXT}
                        onChange={(e) =>
                          setUiForm((p) => ({ ...p, loginWelcomeText: e.target.value }))
                        }
                        placeholder={DEFAULT_LOGIN_WELCOME_TEXT}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                      />
                    </div>
                    <div className="md:col-span-3 flex gap-2">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          setUiForm((p) => ({
                            ...p,
                            loginWelcomeText: DEFAULT_LOGIN_WELCOME_TEXT,
                          }));
                          setWelcomePreviewReplayKey((k) => k + 1);
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Predeterminado
                      </button>
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={uiForm.loginWelcomeDynamicGreeting !== false}
                      onChange={(e) => {
                        setUiForm((p) => ({
                          ...p,
                          loginWelcomeDynamicGreeting: e.target.checked,
                        }));
                        setWelcomePreviewReplayKey((k) => k + 1);
                      }}
                    />
                    <span>
                      Adaptar saludo automáticamente según la hora (Buenos días / tardes / noches)
                    </span>
                  </label>

                  <div>
                    <p className="text-[11px] font-medium text-slate-700 mb-2">
                      Estilo de animación del texto
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {LOGIN_WELCOME_ANIMATION_OPTIONS.map((animOpt) => {
                        const isSelected =
                          normalizeLoginWelcomeAnimation(uiForm.loginWelcomeAnimation) === animOpt.id;
                        return (
                          <button
                            key={animOpt.id}
                            type="button"
                            disabled={!canEdit}
                            onClick={() => {
                              setUiForm((p) => ({ ...p, loginWelcomeAnimation: animOpt.id }));
                              setWelcomePreviewReplayKey((k) => k + 1);
                            }}
                            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                              isSelected
                                ? 'border-slate-900 ring-2 ring-slate-900/15 bg-white shadow-xs'
                                : 'border-slate-200 bg-white/80 hover:border-slate-300'
                            }`}
                          >
                            <span className="font-semibold text-slate-900 block text-xs">
                              {animOpt.label}
                            </span>
                            <span className="text-[11px] text-slate-500 block mt-0.5 leading-snug">
                              {animOpt.description}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                      normalizeLoginDesign(uiForm.loginDesign) === 'dark_aurora'
                        ? 'bg-[#060b16] border-slate-800 text-slate-100'
                        : 'bg-white border-slate-200 text-slate-900'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wider block ${
                          normalizeLoginDesign(uiForm.loginDesign) === 'dark_aurora'
                            ? 'text-slate-400'
                            : 'text-slate-500'
                        }`}
                      >
                        Vista previa en vivo ({activeLoginDesignMeta.label})
                      </span>
                      <AnimatedWelcomeText
                        text={formatLoginWelcomeMessage(
                          uiForm.loginWelcomeText || DEFAULT_LOGIN_WELCOME_TEXT,
                          uiForm.loginWelcomeDynamicGreeting !== false
                        )}
                        animation={normalizeLoginWelcomeAnimation(uiForm.loginWelcomeAnimation)}
                        variant={
                          normalizeLoginDesign(uiForm.loginDesign) === 'dark_aurora'
                            ? 'dark_card'
                            : normalizeLoginDesign(uiForm.loginDesign) === 'split_photo'
                              ? 'split_panel'
                              : 'light_card'
                        }
                        replayKey={welcomePreviewReplayKey}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setWelcomePreviewReplayKey((k) => k + 1)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-medium shrink-0 cursor-pointer ${
                        normalizeLoginDesign(uiForm.loginDesign) === 'dark_aurora'
                          ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                          : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <RefreshCw className="w-3 h-3" />
                      Repetir animación
                    </button>
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-9">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Nota discreta de soporte al pie del Login (opcional, máx. 120 caracteres)
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    maxLength={120}
                    value={uiForm.loginSupportText ?? ''}
                    onChange={(e) =>
                      setUiForm((p) => ({ ...p, loginSupportText: e.target.value }))
                    }
                    placeholder={DEFAULT_LOGIN_SUPPORT_TEXT}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                  />
                </div>
                <div className="md:col-span-3">
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      setUiForm((p) => ({
                        ...p,
                        loginSupportText: DEFAULT_LOGIN_SUPPORT_TEXT,
                      }))
                    }
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Predeterminado
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-200">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Subtítulo corporativo en menú lateral
              </label>
              <input
                type="text"
                disabled={!canEdit}
                maxLength={80}
                value={uiForm.brandSubtitle}
                onChange={(e) => setUiForm((p) => ({ ...p, brandSubtitle: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={uiForm.showClockLima}
                  onChange={(e) => setUiForm((p) => ({ ...p, showClockLima: e.target.checked }))}
                />
                Mostrar indicador horario America/Lima en barra superior
              </label>
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-200">
            <button
              type="submit"
              disabled={!canEdit || saving}
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${accent.primaryBtn}`}
            >
              <Save className="w-4 h-4" />
              {saving ? 'Aplicando...' : 'Guardar personalización visual'}
            </button>
          </div>
        </form>
      )}

      {/* APARTADO 2: CATÁLOGO VISUAL DEL POS */}
      {section === 'appearance_pos' && (
        <form onSubmit={handleSaveAppearance} className="space-y-6">
          <div className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-4 text-xs`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Diseño visual y borde del Punto de Venta
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Cambia entre el diseño Clásico actual y Aurora Cristal (compatible con modo claro
                  y oscuro). Solo el Administrador puede modificarlo y al guardar se aplica en
                  tiempo real para todos los cajeros, computadoras y sedes.
                </p>
              </div>
              <button
                type="submit"
                disabled={!canEdit || saving}
                className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer shrink-0 ${accent.primaryBtn}`}
              >
                <Save className="w-4 h-4" />
                {saving ? 'Aplicando...' : 'Guardar diseño para todos'}
              </button>
            </div>
            <PosDesignAppearanceControls
              design={devicePosDesign}
              onChange={handleUpdateDevicePosDesign}
              globalAccentHex={accentHex}
              disabled={!canEdit}
            />
          </div>

          <div
            className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-6 text-xs`}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block font-semibold text-slate-800 mb-1.5">
                Columnas de productos por fila
              </label>
              <div className="grid grid-cols-5 gap-2">
                {[
                  { id: 'auto', label: 'Auto' },
                  { id: '3', label: '3 col.' },
                  { id: '4', label: '4 col.' },
                  { id: '5', label: '5 col.' },
                  { id: '6', label: '6 col.' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      setUiForm((p) => ({ ...p, posGridColumns: opt.id as UiPosGridColumns }))
                    }
                    className={`py-2.5 px-2 rounded-lg border font-medium cursor-pointer text-center transition-all ${
                      uiForm.posGridColumns === opt.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                En pantallas móviles o tablets se adapta automáticamente; en monitor POS aplica el
                número seleccionado.
              </p>
            </div>

            <div>
              <label className="block font-semibold text-slate-800 mb-1.5">
                Tamaño de tarjetas e imagen
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'compact', label: 'Compacta' },
                  { id: 'standard', label: 'Estándar' },
                  { id: 'large', label: 'Grande' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      setUiForm((p) => ({ ...p, posCardSize: opt.id as UiPosCardSize }))
                    }
                    className={`py-2.5 px-3 rounded-lg border font-medium cursor-pointer transition-all ${
                      uiForm.posCardSize === opt.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                La vista Grande destaca la fotografía del producto para identificación rápida al
                tacto.
              </p>
            </div>
          </div>

          {/* Vista previa en vivo del Grid POS */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
              Vista previa en Punto de Venta (
              {uiForm.posGridColumns === 'auto'
                ? 'Automático 4 col.'
                : `${uiForm.posGridColumns} columnas`}{' '}
              · Tarjeta{' '}
              {uiForm.posCardSize === 'compact'
                ? 'Compacta'
                : uiForm.posCardSize === 'standard'
                  ? 'Estándar'
                  : 'Grande'}
              )
            </p>
            <div
              className={`grid gap-2.5 ${
                uiForm.posGridColumns === '3'
                  ? 'grid-cols-3'
                  : uiForm.posGridColumns === '5'
                    ? 'grid-cols-5'
                    : uiForm.posGridColumns === '6'
                      ? 'grid-cols-6'
                      : 'grid-cols-4'
              }`}
            >
              {[
                { name: 'ADORNO NAVIDEÑO BOTA', code: 'NIU', price: 'S/ 6.50', stock: 18 },
                { name: 'ACIDO BORICO 100G', code: 'NIU', price: 'S/ 1.50', stock: 42 },
                { name: 'ADORNO FLOR ROJA', code: 'SKU-04', price: 'S/ 13.90', stock: 9 },
                { name: 'GLOBO NAVIDEÑO', code: 'NIU', price: 'S/ 19.90', stock: 5 },
                ...(uiForm.posGridColumns === '5' || uiForm.posGridColumns === '6'
                  ? [{ name: 'CARAMELO DECO', code: 'NIU', price: 'S/ 4.90', stock: 24 }]
                  : []),
                ...(uiForm.posGridColumns === '6'
                  ? [{ name: 'ESTRELLA METAL', code: 'NIU', price: 'S/ 8.90', stock: 11 }]
                  : []),
              ].map((sample, idx) => (
                <div
                  key={idx}
                  className={`bg-white border border-slate-200 rounded-xl flex flex-col items-center text-center ${
                    uiForm.posCardSize === 'compact'
                      ? 'p-2 gap-1'
                      : uiForm.posCardSize === 'standard'
                        ? 'p-2.5 gap-1.5'
                        : 'p-3 gap-2'
                  }`}
                >
                  <div
                    className={`w-full rounded-lg bg-slate-50 border border-dashed border-slate-300 flex items-center justify-center text-slate-300 ${
                      uiForm.posCardSize === 'compact'
                        ? 'h-10'
                        : uiForm.posCardSize === 'standard'
                          ? 'h-14'
                          : 'h-20'
                    }`}
                  >
                    <Package className="w-5 h-5" />
                  </div>
                  <span className="text-[10px] font-mono text-slate-400">{sample.code}</span>
                  <span className="text-[11px] font-bold text-slate-800 line-clamp-1">
                    {sample.name}
                  </span>
                  <span className="text-xs font-bold font-mono text-indigo-700">{sample.price}</span>
                  <span className="text-[10px] font-mono text-slate-500 border border-slate-200 rounded px-1.5 py-0.5">
                    Stock: {sample.stock}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Animación de "Total a cobrar" en Punto de Venta */}
          <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Animación de "Total a cobrar"
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Elige cómo reacciona el monto total cuando se agrega un producto o cambia una
                cantidad en el carrito.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {POS_TOTAL_ANIMATION_OPTIONS.map((opt) => {
                const active =
                  normalizePosTotalAnimation(uiForm.posTotalAnimation) === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      setUiForm((p) => ({
                        ...p,
                        posTotalAnimation: opt.id as UiPosTotalAnimation,
                      }))
                    }
                    className={`p-3 rounded-lg border text-left transition-all cursor-pointer disabled:opacity-60 ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <p className="font-semibold">{opt.label}</p>
                    <p
                      className={`text-[11px] mt-0.5 leading-snug ${
                        active ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {opt.description}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-800">Dónde mostrar la animación</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                {POS_TOTAL_ANIMATION_TARGET_OPTIONS.map((opt) => {
                  const active =
                    normalizePosTotalAnimationTarget(uiForm.posTotalAnimationTarget) === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!canEdit}
                      onClick={() =>
                        setUiForm((p) => ({
                          ...p,
                          posTotalAnimationTarget: opt.id as UiPosTotalAnimationTarget,
                        }))
                      }
                      className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer disabled:opacity-60 ${
                        active
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <p className="font-semibold">{opt.label}</p>
                      <p
                        className={`text-[10.5px] mt-0.5 leading-snug ${
                          active ? 'text-emerald-100' : 'text-slate-500'
                        }`}
                      >
                        {opt.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  Vista previa en vivo
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setTotalAnimPreviewAmount((prev) =>
                        Math.max(0, Math.round((prev - 5) * 100) / 100)
                      )
                    }
                    className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 cursor-pointer"
                  >
                    − S/ 5.00
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTotalAnimPreviewAmount((prev) =>
                        Math.round((prev + 15) * 100) / 100
                      )
                    }
                    className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                  >
                    + S/ 15.00
                  </button>
                </div>
              </div>
              {(() => {
                const previewAnim = normalizePosTotalAnimation(uiForm.posTotalAnimation);
                const previewTarget = normalizePosTotalAnimationTarget(
                  uiForm.posTotalAnimationTarget
                );
                return (
                  <div className="space-y-2.5">
                    <PosAnimatedTotal
                      amount={totalAnimPreviewAmount}
                      label="Total a cobrar"
                      animation={previewAnim}
                      enabled={previewTarget === 'total' || previewTarget === 'both'}
                      formatAmount={(v) => `S/ ${v.toFixed(2)}`}
                    />
                    <PosAnimatedCobrarButton
                      amount={totalAnimPreviewAmount}
                      animation={previewAnim}
                      enabled={previewTarget === 'cobrar_button' || previewTarget === 'both'}
                      formatAmount={(v) => `S/ ${v.toFixed(2)}`}
                      renderLabel={(formatted) => `Cobrar ${formatted}`}
                      icon={<CreditCard className="w-4 h-4 shrink-0" />}
                      className="w-full py-3 px-4 text-sm font-semibold text-white bg-emerald-600 rounded-xl shadow-sm shadow-emerald-900/15 inline-flex items-center justify-center gap-2 transition-all"
                    />
                  </div>
                );
              })()}
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-200">
            <button
              type="submit"
              disabled={!canEdit || saving}
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${accent.primaryBtn}`}
            >
              <Save className="w-4 h-4" />
              {saving ? 'Aplicando...' : 'Guardar configuración del POS'}
            </button>
          </div>
          </div>
        </form>
      )}

      {/* APARTADO 2C: MODO SLEEP POR INACTIVIDAD */}
      {section === 'sleep_mode' && (
        <form
          onSubmit={handleSaveAppearance}
          className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-6 max-w-4xl`}
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Modo Sleep por inactividad
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Si un equipo permanece abierto sin actividad, el sistema pausa las actualizaciones en tiempo real y muestra una pantalla con el botón <strong>Reanudar</strong>. No cierra la sesión ni borra carritos o formularios.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* POS */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">Punto de Venta (POS)</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Pausa la sincronización y el pulso periódico de caja. El turno y el carrito siguen intactos.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                  <input
                    type="checkbox"
                    checked={uiForm.sleepPosEnabled !== false}
                    onChange={(e) => setUiForm((p) => ({ ...p, sleepPosEnabled: e.target.checked }))}
                    disabled={!canEdit}
                    className="sr-only peer"
                  />
                  <div className="w-10 h-5 bg-slate-300 rounded-full peer peer-checked:bg-indigo-600 transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-5" />
                </label>
              </div>

              <div className={uiForm.sleepPosEnabled === false ? 'opacity-50 pointer-events-none' : ''}>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Tiempo de espera (minutos)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={uiForm.sleepPosMinutes ?? 15}
                    onChange={(e) =>
                      setUiForm((p) => ({
                        ...p,
                        sleepPosMinutes: Math.max(1, Math.min(240, Math.round(Number(e.target.value) || 15))),
                      }))
                    }
                    disabled={!canEdit}
                    className="w-24 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white text-right"
                  />
                  <div className="flex flex-wrap gap-1">
                    {[5, 10, 15, 30, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setUiForm((p) => ({ ...p, sleepPosMinutes: m }))}
                        className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer ${
                          (uiForm.sleepPosMinutes ?? 15) === m
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Módulos administrativos */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">Módulos administrativos</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Aplica en Resumen, Ventas, Catálogo, Inventario, Compras, Reportes y Configuración.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                  <input
                    type="checkbox"
                    checked={uiForm.sleepAdminEnabled !== false}
                    onChange={(e) => setUiForm((p) => ({ ...p, sleepAdminEnabled: e.target.checked }))}
                    disabled={!canEdit}
                    className="sr-only peer"
                  />
                  <div className="w-10 h-5 bg-slate-300 rounded-full peer peer-checked:bg-indigo-600 transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-5" />
                </label>
              </div>

              <div className={uiForm.sleepAdminEnabled === false ? 'opacity-50 pointer-events-none' : ''}>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Tiempo de espera (minutos)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={uiForm.sleepAdminMinutes ?? 15}
                    onChange={(e) =>
                      setUiForm((p) => ({
                        ...p,
                        sleepAdminMinutes: Math.max(1, Math.min(240, Math.round(Number(e.target.value) || 15))),
                      }))
                    }
                    disabled={!canEdit}
                    className="w-24 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white text-right"
                  />
                  <div className="flex flex-wrap gap-1">
                    {[5, 10, 15, 30, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setUiForm((p) => ({ ...p, sleepAdminMinutes: m }))}
                        className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer ${
                          (uiForm.sleepAdminMinutes ?? 15) === m
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-200">
            <button
              type="submit"
              disabled={!canEdit || saving}
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${accent.primaryBtn}`}
            >
              <Save className="w-4 h-4" />
              {saving ? 'Guardando...' : 'Guardar Modo Sleep'}
            </button>
          </div>
        </form>
      )}

      {/* APARTADO 2B: REGLAS OPERATIVAS DEL NEGOCIO Y COBROS POS */}
      {section === 'pos_billing' && (
        <div className="space-y-6 max-w-4xl">
          {/* FORMULARIO 1: REGLAS OPERATIVAS GLOBALES (1 CLIC) */}
          <form
            onSubmit={handleSaveCompany}
            className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-6 text-xs`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-violet-700" />
                  Reglas Operativas del Punto de Venta (Sincronizadas para todas las cajas)
                </h2>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-violet-50 text-violet-800 border border-violet-200">
                  Control en tiempo real
                </span>
              </div>
              <p className="text-slate-500 mt-0.5">
                Ajusta las políticas comerciales con un solo clic. Los cambios aplican de forma instantánea a todas las terminales de venta.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* REGLA 1: VENTA CON STOCK 0 */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                      <Package className="w-4 h-4 text-slate-700" />
                      Permitir venta con stock 0 (negativo)
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                        companyForm.allowNegativeStock
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {companyForm.allowNegativeStock ? 'Permitido' : 'Bloqueado'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Si está activo, los cajeros pueden registrar ventas aun si el stock marca 0 unidades (útil para mercadería recién descargada). Si está desactivado, el POS bloquea la venta al agotarse el producto.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-lg bg-white border border-slate-300 font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(companyForm.allowNegativeStock)}
                    onChange={(e) =>
                      setCompanyForm((p) => ({ ...p, allowNegativeStock: e.target.checked }))
                    }
                  />
                  {companyForm.allowNegativeStock ? 'Venta libre activada' : 'Bloquear sin stock'}
                </label>
              </div>

              {/* REGLA 2: IMPRESIÓN AUTOMÁTICA DE TICKET */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                      <Printer className="w-4 h-4 text-slate-700" />
                      Impresión automática de ticket al cobrar
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                        companyForm.autoPrintReceiptOnSale
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {companyForm.autoPrintReceiptOnSale ? 'Automática' : 'Manual'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Al confirmar el cobro en caja, abre inmediatamente el diálogo de impresión térmica del navegador para entrega veloz al cliente.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-lg bg-white border border-slate-300 font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(companyForm.autoPrintReceiptOnSale)}
                    onChange={(e) =>
                      setCompanyForm((p) => ({ ...p, autoPrintReceiptOnSale: e.target.checked }))
                    }
                  />
                  {companyForm.autoPrintReceiptOnSale ? 'Auto-impresión activa' : 'Preguntar / Manual'}
                </label>
              </div>

              {/* REGLA 3: DESCUENTO MÁXIMO DIRECTO SIN PIN */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                      <Lock className="w-4 h-4 text-slate-700" />
                      Descuento máximo sin PIN de supervisor
                    </span>
                    <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                      {Number(companyForm.maxDiscountWithoutPinPercent ?? 0) === 0
                        ? 'PIN siempre requerido'
                        : `Hasta ${companyForm.maxDiscountWithoutPinPercent}% directo`}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Si se fija en 0%, cualquier descuento exigirá el PIN de un Encargado o Administrador. Si se fija por ejemplo en 5%, el vendedor puede descontar hasta 5% directo y el PIN solo se exigirá si supera ese porcentaje.
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      disabled={!canEdit}
                      value={companyForm.maxDiscountWithoutPinPercent ?? 0}
                      onChange={(e) => {
                        const val = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                        setCompanyForm((p) => ({ ...p, maxDiscountWithoutPinPercent: val }));
                      }}
                      className="w-24 px-3 py-1.5 font-mono text-sm font-semibold border border-slate-300 rounded-lg bg-white"
                    />
                    <span className="text-xs font-semibold text-slate-600">% directo</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[0, 3, 5, 10, 15, 20].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          setCompanyForm((p) => ({ ...p, maxDiscountWithoutPinPercent: pct }))
                        }
                        className={`px-2 py-0.5 rounded border font-mono text-[11px] font-medium cursor-pointer ${
                          Number(companyForm.maxDiscountWithoutPinPercent ?? 0) === pct
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {pct === 0 ? '0% (Exigir PIN)' : `${pct}%`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* REGLA 4: EDITAR PRECIO UNITARIO EN POS */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                      <Zap className="w-4 h-4 text-slate-700" />
                      Permitir editar precio unitario en POS
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                        companyForm.allowManualUnitPriceEditInPos
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {companyForm.allowManualUnitPriceEditInPos ? 'Edición libre' : 'Precios fijos'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Habilita que el cajero modifique el precio por unidad directamente en la fila del producto en el carrito (para acuerdos por volumen o remates autorizados).
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-lg bg-white border border-slate-300 font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(companyForm.allowManualUnitPriceEditInPos)}
                    onChange={(e) =>
                      setCompanyForm((p) => ({
                        ...p,
                        allowManualUnitPriceEditInPos: e.target.checked,
                      }))
                    }
                  />
                  {companyForm.allowManualUnitPriceEditInPos
                    ? 'Edición de precio activa'
                    : 'Bloquear precio de lista'}
                </label>
              </div>

              {/* REGLA 5: COMPROBANTE PREDETERMINADO EN POS */}
              <div className="md:col-span-2 p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                      <Receipt className="w-4 h-4 text-slate-700" />
                      Comprobante predeterminado en Punto de Venta
                    </span>
                    <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                      {companyForm.defaultPosDocumentType === 'boleta'
                        ? 'Boleta'
                        : companyForm.defaultPosDocumentType === 'factura'
                          ? 'Factura'
                          : 'Ticket'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed max-w-2xl">
                    Define qué tipo de comprobante aparecerá seleccionado por defecto al abrir el POS y después de cada venta. El cajero podrá cambiarlo en cualquier venta puntual. Si eliges <strong>Factura</strong>, recuerda que al cobrar se requerirá un cliente con RUC válido.
                  </p>
                </div>
                <div className="inline-flex items-center gap-1.5 p-1 rounded-lg bg-white border border-slate-300 shrink-0 self-start sm:self-center">
                  {(
                    [
                      { id: 'ticket', label: 'Ticket' },
                      { id: 'boleta', label: 'Boleta' },
                      { id: 'factura', label: 'Factura' },
                    ] as const
                  ).map((opt) => {
                    const active = (companyForm.defaultPosDocumentType || 'ticket') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          setCompanyForm((p) => ({ ...p, defaultPosDocumentType: opt.id }))
                        }
                        className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          active
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* RECARGO GLOBAL POR PAGO CON TARJETA */}
            <div className="pt-6 border-t border-slate-200 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <p className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-violet-700" />
                    Recargo por pago con tarjeta (Configuración Global)
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Cuando está activo, el POS agrega el porcentaje configurado al seleccionar pago con tarjeta e imprime la línea de recargo en comprobantes.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 cursor-pointer shrink-0 font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={companyForm.cardSurchargeEnabled !== false}
                    onChange={(e) =>
                      setCompanyForm((p) => ({ ...p, cardSurchargeEnabled: e.target.checked }))
                    }
                  />
                  {companyForm.cardSurchargeEnabled !== false ? 'Recargo Activo' : 'Desactivado'}
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 items-start">
                <div className="space-y-2">
                  <label className="block font-semibold text-slate-800">
                    Porcentaje de recargo global (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={25}
                    step={0.1}
                    disabled={!canEdit || companyForm.cardSurchargeEnabled === false}
                    value={companyForm.cardSurchargePercent ?? 5}
                    onChange={(e) => {
                      const val = Math.min(25, Math.max(0, Number(e.target.value) || 0));
                      setCompanyForm((p) => ({ ...p, cardSurchargePercent: val }));
                    }}
                    className="w-full px-3 py-2.5 font-mono text-sm font-semibold border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 disabled:text-slate-400"
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {[0, 3, 3.5, 4, 5, 6].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        disabled={!canEdit || companyForm.cardSurchargeEnabled === false}
                        onClick={() => setCompanyForm((p) => ({ ...p, cardSurchargePercent: pct }))}
                        className={`px-2.5 py-1 rounded-md border font-mono text-[11px] font-medium cursor-pointer disabled:opacity-45 ${
                          Number(companyForm.cardSurchargePercent ?? 5) === pct
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Simulación de cobro (Venta base S/ 100.00)
                  </p>
                  {(() => {
                    const enabled = companyForm.cardSurchargeEnabled !== false;
                    const pct = enabled
                      ? Math.min(25, Math.max(0, Number(companyForm.cardSurchargePercent ?? 5) || 0))
                      : 0;
                    const gross =
                      pct > 0
                        ? Math.max(
                            100,
                            Math.round((Math.round(100 * (1 + pct / 100) * 10) / 10) * 100) / 100
                          )
                        : 100;
                    const fee = Math.round((gross - 100) * 100) / 100;
                    return (
                      <div className="space-y-1 text-xs font-mono">
                        <div className="flex justify-between text-slate-600">
                          <span>Base carrito:</span>
                          <span>S/ 100.00</span>
                        </div>
                        <div className="flex justify-between text-amber-800">
                          <span>Recargo tarjeta ({pct}%):</span>
                          <span>+S/ {fee.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between pt-1.5 border-t border-slate-200 font-bold text-slate-900 text-sm">
                          <span>Total a cobrar:</span>
                          <span>S/ {gross.toFixed(2)}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-slate-200">
              <button
                type="submit"
                disabled={!canEdit || saving}
                className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${accent.primaryBtn}`}
              >
                <Save className="w-4 h-4" />
                {saving ? 'Guardando políticas...' : 'Guardar reglas operativas globales'}
              </button>
            </div>
          </form>

          {/* FORMULARIO 2: SOBRESCRITURA DE RECARGO ESPECÍFICO POR SEDE */}
          {branches.length > 0 && selectedBranch && (
            <form
              onSubmit={handleSaveBranchSurcharge}
              className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-5 text-xs`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-sky-700" />
                    Sobrescritura de recargo por tarjeta para {selectedBranch.code} ({selectedBranch.name})
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    Opcionalmente define un recargo exclusivo para esta sede (por ejemplo, 0% o 3% si tiene terminal POS bancario negociado con menor comisión).
                  </p>
                </div>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700">
                  {selectedBranch.code}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-sky-50/50 border border-sky-200/70 items-center">
                <div className="sm:col-span-2 space-y-1">
                  <p className="font-semibold text-slate-900">Estado de recargo en {selectedBranch.code}</p>
                  <p className="text-[11px] text-slate-600">
                    {branchSurchargeOverride.enabled
                      ? `Aplicando ${branchSurchargeOverride.percent}% de recargo con tarjeta en esta sede.`
                      : 'Sin recargo con tarjeta en esta sede (cobro 1:1).'}
                  </p>
                </div>
                <label className="inline-flex items-center justify-end gap-2 px-3 py-2 rounded-lg bg-white border border-slate-300 font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={branchSurchargeOverride.enabled}
                    onChange={(e) =>
                      setBranchSurchargeOverride((p) => ({ ...p, enabled: e.target.checked }))
                    }
                  />
                  {branchSurchargeOverride.enabled ? 'Activo en sede' : 'Desactivado'}
                </label>
              </div>

              {branchSurchargeOverride.enabled && (
                <div className="space-y-2">
                  <label className="block font-semibold text-slate-800">
                    Porcentaje para {selectedBranch.code} (%)
                  </label>
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="number"
                      min={0}
                      max={25}
                      step={0.1}
                      disabled={!canEdit}
                      value={branchSurchargeOverride.percent}
                      onChange={(e) => {
                        const val = Math.min(25, Math.max(0, Number(e.target.value) || 0));
                        setBranchSurchargeOverride((p) => ({ ...p, percent: val }));
                      }}
                      className="w-28 px-3 py-2 font-mono text-sm font-semibold border border-slate-300 rounded-lg bg-white"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[0, 3, 3.5, 4, 5, 6].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => setBranchSurchargeOverride((p) => ({ ...p, percent: pct }))}
                          className={`px-2.5 py-1 rounded-md border font-mono text-[11px] font-medium cursor-pointer ${
                            Number(branchSurchargeOverride.percent) === pct
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex justify-end pt-3 border-t border-slate-200">
                <button
                  type="submit"
                  disabled={!canEdit || savingBranchSurcharge}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-700 text-white hover:bg-sky-600 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  {savingBranchSurcharge
                    ? 'Guardando...'
                    : `Guardar recargo específico para ${selectedBranch.code}`}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* APARTADO 3: EMPRESA Y DATOS FISCALES POR SEDE */}
      {section === 'company_fiscal' && (
        <form
          onSubmit={handleSaveBranchCompanyTicket}
          className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-5 text-xs max-w-4xl`}
        >
          {renderBranchSelector()}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">RUC (11 dígitos) *</label>
              <input
                type="text"
                required
                disabled={!canEdit}
                maxLength={11}
                value={branchTicketForm.ruc}
                onChange={(e) =>
                  setBranchTicketForm((p) => ({
                    ...p,
                    ruc: e.target.value.replace(/\D/g, '').slice(0, 11),
                  }))
                }
                className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Razón Social *</label>
              <input
                type="text"
                required
                disabled={!canEdit}
                value={branchTicketForm.businessName}
                onChange={(e) =>
                  setBranchTicketForm((p) => ({ ...p, businessName: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Nombre Comercial (encabezado POS y tickets)
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={branchTicketForm.tradeName}
                onChange={(e) => setBranchTicketForm((p) => ({ ...p, tradeName: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Teléfono</label>
              <input
                type="text"
                disabled={!canEdit}
                value={branchTicketForm.phone}
                onChange={(e) => setBranchTicketForm((p) => ({ ...p, phone: e.target.value }))}
                className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Dirección Fiscal</label>
              <input
                type="text"
                disabled={!canEdit}
                value={branchTicketForm.fiscalAddress}
                onChange={(e) =>
                  setBranchTicketForm((p) => ({ ...p, fiscalAddress: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Cód. Anexo SUNAT</label>
              <input
                type="text"
                disabled={!canEdit}
                maxLength={8}
                value={branchTicketForm.sunatEstablishmentCode}
                onChange={(e) =>
                  setBranchTicketForm((p) => ({
                    ...p,
                    sunatEstablishmentCode: e.target.value.replace(/\D/g, '').slice(0, 8),
                  }))
                }
                placeholder="0000"
                className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Correo Corporativo</label>
            <input
              type="email"
              disabled={!canEdit}
              value={branchTicketForm.email}
              onChange={(e) => setBranchTicketForm((p) => ({ ...p, email: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-200">
            <button
              type="submit"
              disabled={!canEdit || saving}
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${accent.primaryBtn}`}
            >
              <Save className="w-4 h-4" />
              {saving
                ? 'Guardando...'
                : selectedBranch
                  ? `Guardar datos fiscales de ${selectedBranch.code}`
                  : 'Guardar datos de empresa'}
            </button>
          </div>
        </form>
      )}

      {/* APARTADO 4: DISEÑO DE TICKET E IMPRESIÓN */}
      {section === 'company_ticket' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveBranchCompanyTicket}
            className={`xl:col-span-7 bg-white border border-slate-200 ${radiusClass} p-6 space-y-5 text-xs`}
          >
            {renderBranchSelector()}

            {/* Logo de empresa para tickets y PDFs */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <label className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-slate-700" />
                    Logo de la empresa en comprobantes
                  </label>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                    Si agregas un logo, reemplaza el título superior («
                    {branchTicketForm.tradeName || 'Importaciones Verónica Valladares'}») y debajo se mantiene la Razón Social (
                    <span className="font-semibold text-slate-700">
                      {branchTicketForm.businessName || 'IMPORTACIONES VERONICA VALLADARES S.A.C.'}
                    </span>
                    ).
                  </p>
                </div>
                <span
                  className={`text-[10px] font-medium px-2 py-0.5 rounded shrink-0 ${
                    isDisplayableProductImage(branchTicketForm.logoUrl)
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}
                >
                  {isDisplayableProductImage(branchTicketForm.logoUrl)
                    ? 'Logo activo'
                    : 'Usa título de texto'}
                </span>
              </div>

              {ticketLogoError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px]">
                  {ticketLogoError}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="h-16 w-44 rounded-lg border border-slate-300 bg-white flex items-center justify-center p-2 shrink-0 overflow-hidden">
                  {isDisplayableProductImage(branchTicketForm.logoUrl) ? (
                    <img
                      src={branchTicketForm.logoUrl}
                      alt="Logo de comprobante"
                      referrerPolicy="no-referrer"
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-[11px] text-slate-400 text-center leading-tight">
                      Sin logo configurado
                    </span>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-medium text-slate-800 hover:bg-slate-100 transition-colors ${
                        canEdit && !uploadingTicketLogo
                          ? 'cursor-pointer'
                          : 'opacity-50 pointer-events-none'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingTicketLogo ? 'Procesando...' : 'Subir logo'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={!canEdit || uploadingTicketLogo}
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0] ?? null;
                          void handleUploadTicketLogo(file);
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>

                    {branchTicketForm.logoUrl.trim() && (
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          setTicketLogoError(null);
                          setBranchTicketForm((p) => ({ ...p, logoUrl: '' }));
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Quitar logo (usar texto)
                      </button>
                    )}
                  </div>

                  <input
                    type="url"
                    disabled={!canEdit}
                    value={
                      branchTicketForm.logoUrl.startsWith('data:') ||
                      branchTicketForm.logoUrl.startsWith('/api/media/')
                        ? ''
                        : branchTicketForm.logoUrl
                    }
                    onChange={(e) =>
                      setBranchTicketForm((p) => ({ ...p, logoUrl: e.target.value.trim() }))
                    }
                    placeholder={
                      branchTicketForm.logoUrl.startsWith('data:') ||
                      branchTicketForm.logoUrl.startsWith('/api/media/')
                        ? 'Logo subido desde tu PC (haz clic en "Guardar diseño" para aplicar)'
                        : 'O pega URL https://... del logo'
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] text-slate-800 placeholder:text-slate-400"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Pie de página del comprobante / ticket
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={branchTicketForm.ticketFooter}
                onChange={(e) =>
                  setBranchTicketForm((p) => ({ ...p, ticketFooter: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              />
            </div>

            {/* Tamaño de impresión por defecto */}
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                  <Printer className="w-4 h-4 text-slate-700" />
                  Tamaño de impresión por defecto
                </label>
                <span className="text-[11px] text-slate-500">
                  Negro puro de alta nitidez térmica
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {TICKET_PAPER_SIZE_OPTIONS.map((opt) => {
                  const active = branchTicketForm.ticketPaperSize === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!canEdit}
                      onClick={() =>
                        setBranchTicketForm((p) => ({ ...p, ticketPaperSize: opt.id }))
                      }
                      className={`p-3 rounded-xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                        active
                          ? 'border-slate-900 ring-2 ring-slate-900/15 bg-slate-50'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <span className="font-semibold text-slate-900 block">{opt.label}</span>
                      <span className="text-[11px] text-slate-500 block mt-0.5 leading-snug">
                        {opt.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Diseño predeterminado de ticket */}
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <label className="block font-semibold text-slate-900">
                Diseño del ticket (vista previa en tiempo real)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {TICKET_TEMPLATE_OPTIONS.map((tpl) => {
                  const active = branchTicketForm.ticketTemplate === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setBranchTicketForm((p) => ({ ...p, ticketTemplate: tpl.id }))}
                      className={`p-3 rounded-xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                        active
                          ? 'border-slate-900 ring-2 ring-slate-900/15 bg-slate-50'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <span className="font-semibold text-slate-900 block">{tpl.label}</span>
                      <span className="text-[11px] text-slate-500 block mt-0.5 leading-snug">
                        {tpl.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {branches.length > 1 && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <p className="text-[11px] font-semibold text-slate-900">
                  Sincronización entre sedes y computadoras
                </p>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={applyLogoAllBranches}
                    onChange={(e) => setApplyLogoAllBranches(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span className="text-[11px] text-slate-700 leading-snug">
                    Aplicar este mismo logo en todas las sedes (recomendado para que se imprima en cualquier PC o caja).
                  </span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={applyDesignAllBranches}
                    onChange={(e) => setApplyDesignAllBranches(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span className="text-[11px] text-slate-700 leading-snug">
                    Aplicar también el diseño, tamaño de papel y pie de página a todas las sedes.
                  </span>
                </label>
              </div>
            )}

            <div className="flex justify-end pt-3 border-t border-slate-200">
              <button
                type="submit"
                disabled={!canEdit || saving}
                className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${accent.primaryBtn}`}
              >
                <Save className="w-4 h-4" />
                {saving
                  ? 'Guardando...'
                  : applyLogoAllBranches && branches.length > 1
                    ? 'Guardar y sincronizar en todas las sedes'
                    : selectedBranch
                      ? `Guardar diseño de ${selectedBranch.code}`
                      : 'Guardar diseño de ticket'}
              </button>
            </div>
          </form>

          {/* Vista previa en tiempo real del Ticket */}
          <div className={`xl:col-span-5 bg-white border border-slate-200 ${radiusClass} p-5 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-900">Vista previa en tiempo real</p>
                <p className="text-[11px] text-slate-500">
                  {selectedBranch?.code || 'PRINCIPAL'} ·{' '}
                  {
                    TICKET_TEMPLATE_OPTIONS.find(
                      (t) => t.id === branchTicketForm.ticketTemplate
                    )?.label
                  }{' '}
                  ·{' '}
                  {
                    TICKET_PAPER_SIZE_OPTIONS.find(
                      (s) => s.id === branchTicketForm.ticketPaperSize
                    )?.label
                  }
                </p>
              </div>
            </div>
            <div className="p-3 sm:p-4 rounded-xl bg-slate-100 border border-slate-200 overflow-x-auto">
              <PrintableReceiptDocument
                template={branchTicketForm.ticketTemplate}
                paperSize={branchTicketForm.ticketPaperSize}
                companyName={
                  branchTicketForm.tradeName || branchTicketForm.businessName || 'EMPRESA DEMO'
                }
                legalBusinessName={branchTicketForm.businessName}
                logoUrl={branchTicketForm.logoUrl}
                ruc={branchTicketForm.ruc || '00000000000'}
                fiscalAddress={branchTicketForm.fiscalAddress}
                phone={branchTicketForm.phone}
                email={branchTicketForm.email}
                branchCode={selectedBranch?.code || 'SEDE-01'}
                registerCode="CAJA-01"
                documentTitle="Boleta de Venta Electrónica"
                fullNumber="B008-00000012"
                dateTimeLabel="12/12/2026, 10:35:00"
                customerName="CLIENTES VARIOS"
                customerDocNumber="00000000"
                cashierName={profile?.fullName || 'Cajero'}
                items={[
                  { name: 'AUDIFONO BLUETOOTH PRO', quantity: 1, unitPrice: 85.0, lineTotal: 85.0 },
                  {
                    name: 'CABLE USB-C REFORZADO 1.5M',
                    quantity: 2,
                    unitPrice: 17.5,
                    lineTotal: 35.0,
                  },
                ]}
                taxTotal={18.31}
                total={120.0}
                payments={[{ label: 'Efectivo', amount: 120.0 }]}
                cashReceived={150.0}
                changeAmount={30.0}
                qrValue={`${branchTicketForm.ruc || '20613593692'}|03|B008|00000012|18.31|120.00|2026-12-12|1|00000000|`}
                footer={branchTicketForm.ticketFooter || 'Gracias por su compra.'}
              />
            </div>
          </div>
        </div>
      )}

      {/* APARTADO 5: FACTURACIÓN ELECTRÓNICA SUNAT */}
      {section === 'pse_sunat' && (
        <form
          onSubmit={handleSaveCompany}
          className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-5 text-xs max-w-3xl`}
        >
          {/* Estado del motor en el servidor */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-800">Estado del servidor de facturación</p>
              <button
                type="button"
                onClick={() => void refreshServerStatus()}
                disabled={loadingStatus}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loadingStatus ? 'animate-spin' : ''}`} />
                Verificar servidor
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              <div className="p-2.5 rounded-md bg-white border border-slate-200">
                <span className="text-slate-500 block">Motor Greenter PHP</span>
                <span
                  className={`font-semibold ${
                    serverStatus?.greenterReady ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {serverStatus === null
                    ? 'Verificando...'
                    : serverStatus.greenterReady
                      ? 'Activo en servidor'
                      : 'Disponible al desplegar en Railway'}
                </span>
              </div>
              <div className="p-2.5 rounded-md bg-white border border-slate-200">
                <span className="text-slate-500 block">Certificado Digital (CDT)</span>
                <span
                  className={`font-semibold ${
                    serverStatus?.hasCert ? 'text-emerald-700' : 'text-slate-600'
                  }`}
                >
                  {serverStatus === null
                    ? 'Verificando...'
                    : serverStatus.hasCert
                      ? 'Cargado en variables'
                      : 'Pendiente (solo para Producción)'}
                </span>
              </div>
              <div className="p-2.5 rounded-md bg-white border border-slate-200">
                <span className="text-slate-500 block">Usuario Secundario SOL</span>
                <span
                  className={`font-semibold ${
                    serverStatus?.hasSolCreds ? 'text-emerald-700' : 'text-slate-600'
                  }`}
                >
                  {serverStatus === null
                    ? 'Verificando...'
                    : serverStatus.hasSolCreds
                      ? `Cargado${serverStatus.rucMasked ? ` (${serverStatus.rucMasked})` : ''}`
                      : 'Pendiente (solo para Producción)'}
                </span>
              </div>
            </div>

            {(() => {
              const branchEntities =
                branches.filter((b) => /^\d{11}$/.test((b.ruc || '').replace(/\D/g, ''))).length > 0
                  ? branches
                      .filter((b) => /^\d{11}$/.test((b.ruc || '').replace(/\D/g, '')))
                      .map((b) => ({
                        code: b.code,
                        ruc: (b.ruc || '').replace(/\D/g, ''),
                        businessName: b.businessName || b.name,
                      }))
                  : MULTI_RUC_BRANCH_PRESETS.map((p) => ({
                      code: p.code,
                      ruc: p.ruc,
                      businessName: p.businessName,
                    }));

              return (
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <p className="text-[11px] font-semibold text-slate-700">
                    Estado Multi-RUC por Sede en Railway
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {branchEntities.map((ent) => {
                      const srvMatch = serverStatus?.configuredRucs?.find((r) => r.ruc === ent.ruc);
                      const readyBoth = Boolean(srvMatch?.hasCert && srvMatch?.hasSolCreds);
                      const partial = Boolean(
                        srvMatch && (srvMatch.hasCert || srvMatch.hasSolCreds)
                      );
                      return (
                        <div
                          key={`${ent.code}_${ent.ruc}`}
                          className="p-2.5 rounded-md bg-white border border-slate-200 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-bold text-slate-900">
                              {ent.code} · RUC {ent.ruc}
                            </span>
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                                serverStatus === null
                                  ? 'bg-slate-100 text-slate-500'
                                  : readyBoth
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : partial
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                      : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {serverStatus === null
                                ? '...'
                                : readyBoth
                                  ? 'CDT + SOL listo'
                                  : partial
                                    ? 'Incompleto'
                                    : 'Pendiente'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 truncate" title={ent.businessName}>
                            {ent.businessName}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Modo de Emisión SUNAT</label>
              <select
                disabled={!canEdit}
                value={companyForm.pseProvider}
                onChange={(e) => {
                  const nextProv = e.target.value as SunatPseProvider;
                  const nextMode =
                    nextProv === 'sunat_prod' || nextProv === 'nubefact_prod'
                      ? 'produccion'
                      : 'sandbox';
                  const nextUrl =
                    nextProv === 'sunat_beta'
                      ? 'https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService'
                      : nextProv === 'sunat_prod'
                        ? 'https://e-factura.sunat.gob.pe/ol-ti-itcpfegem/billService'
                        : companyForm.pseEndpointUrl;
                  setCompanyForm((p) => ({
                    ...p,
                    pseProvider: nextProv,
                    pseMode: nextMode,
                    pseEndpointUrl: nextUrl,
                  }));
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="sunat_beta">
                  SUNAT Directo — Pruebas Beta (GRATIS, sin Clave SOL)
                </option>
                <option value="sunat_prod">
                  SUNAT Directo — Producción con CDT (GRATIS S/ 0)
                </option>
                <option value="interno">
                  Solo Registro Interno (Sin transmisión a SUNAT)
                </option>
                <option value="nubefact_sandbox">NubeFact DEMO (PSE externo)</option>
                <option value="nubefact_prod">NubeFact Producción (PSE externo)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Entorno Tributario</label>
              <select
                disabled={!canEdit}
                value={companyForm.pseMode}
                onChange={(e) =>
                  setCompanyForm((p) => ({
                    ...p,
                    pseMode: e.target.value as 'sandbox' | 'produccion',
                  }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="sandbox">Pruebas / Beta (sin validez ante SUNAT)</option>
                <option value="produccion">Producción (Comprobantes válidos ante SUNAT)</option>
              </select>
            </div>
          </div>

          {companyForm.pseProvider === 'sunat_prod' && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-[11px] space-y-2 leading-relaxed">
              <p className="font-semibold">
                Variables requeridas en Railway para emitir en Producción Multi-RUC:
              </p>
              {(branches.filter((b) => /^\d{11}$/.test((b.ruc || '').replace(/\D/g, ''))).length > 0
                ? branches
                    .filter((b) => /^\d{11}$/.test((b.ruc || '').replace(/\D/g, '')))
                    .map((b) => ({
                      code: b.code,
                      ruc: (b.ruc || '').replace(/\D/g, ''),
                      businessName: b.businessName || b.name,
                    }))
                : MULTI_RUC_BRANCH_PRESETS.map((p) => ({
                    code: p.code,
                    ruc: p.ruc,
                    businessName: p.businessName,
                  }))
              ).map((ent) => (
                <div
                  key={`vars_${ent.code}_${ent.ruc}`}
                  className="p-2 rounded bg-white/80 border border-amber-200/80 space-y-0.5"
                >
                  <p className="font-semibold text-amber-950">
                    {ent.code} · RUC {ent.ruc} ({ent.businessName})
                  </p>
                  <p className="font-mono text-[10px] break-all text-slate-700">
                    SUNAT_SOL_USER_{ent.ruc} · SUNAT_SOL_PASS_{ent.ruc} · SUNAT_CERT_PFX_B64_
                    {ent.ruc} · SUNAT_CERT_PASSWORD_{ent.ruc}
                  </p>
                </div>
              ))}
              <p>
                Asegúrate de usar un <strong>Usuario Secundario SOL</strong> y el{' '}
                <strong>CDT Gratuito</strong> correspondiente a cada RUC convertido a Base64.
              </p>
            </div>
          )}

          {(companyForm.pseProvider === 'nubefact_sandbox' ||
            companyForm.pseProvider === 'nubefact_prod') && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                URL Endpoint API PSE (HTTPS)
              </label>
              <input
                type="url"
                disabled={!canEdit}
                value={companyForm.pseEndpointUrl}
                onChange={(e) => setCompanyForm((p) => ({ ...p, pseEndpointUrl: e.target.value }))}
                placeholder="https://api.nubefact.com/api/v1/..."
                className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg bg-white"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Para NubeFact debes configurar también <code>SUNAT_PSE_TOKEN</code> en las variables
                de Railway.
              </p>
            </div>
          )}

          <div className="flex justify-end pt-3 border-t border-slate-200">
            <button
              type="submit"
              disabled={!canEdit || saving}
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${accent.primaryBtn}`}
            >
              <Save className="w-4 h-4" />
              {saving ? 'Guardando...' : 'Guardar configuración SUNAT'}
            </button>
          </div>
        </form>
      )}

      {section === 'pse_sunat' && (
        <div
          className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-4 text-xs max-w-3xl`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-slate-700" />
              <div>
                <h3 className="font-semibold text-slate-900">
                  Almacenamiento Persistente en Railway (XML, CDR, JSON e imágenes)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Los archivos pesados viven en Railway y solo se descargan cuando alguien pulsa descargar.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void refreshServerStatus()}
              disabled={loadingStatus}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${loadingStatus ? 'animate-spin' : ''}`} />
              Actualizar uso
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">Volumen</span>
              <span
                className={`font-semibold ${
                  serverStatus?.storage?.isPersistentMount ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {serverStatus === null
                  ? 'Verificando...'
                  : serverStatus.storage?.isPersistentMount
                    ? 'Persistente activo'
                    : 'Modo local'}
              </span>
            </div>
            <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">XML / CDR</span>
              <span className="font-semibold text-slate-800">
                {serverStatus?.storage
                  ? `${serverStatus.storage.xmlFiles} XML · ${serverStatus.storage.cdrFiles} CDR`
                  : '—'}
              </span>
            </div>
            <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">JSON / Imágenes</span>
              <span className="font-semibold text-slate-800">
                {serverStatus?.storage
                  ? `${serverStatus.storage.payloadFiles} JSON · ${serverStatus.storage.mediaFiles} img`
                  : '—'}
              </span>
            </div>
            <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">Espacio usado</span>
              <span className="font-semibold text-slate-800">
                {serverStatus?.storage
                  ? `${(serverStatus.storage.totalBytes / (1024 * 1024)).toFixed(2)} MB`
                  : '—'}
              </span>
            </div>
          </div>

          {profile?.isSuperAdmin ? (
            <div className="pt-3 border-t border-slate-200 space-y-3">
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Herramientas seguras de migración (uso único): mueven datos antiguos guardados dentro de
                Firestore hacia el disco persistente de Railway, <strong>verifican que se puedan descargar</strong>{' '}
                y recién después limpian Firestore para reducir tu consumo de transferencia.
              </p>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={sunatMigrationRunning || imageMigrationRunning}
                  onClick={async () => {
                    setSunatMigrationRunning(true);
                    setFeedback(null);
                    try {
                      const res = await migrateLegacySunatBlobsToRailway((p) =>
                        setSunatMigrationProgress(p)
                      );
                      void refreshServerStatus();
                      setFeedback({
                        type: res.failed > 0 ? 'err' : 'ok',
                        text: `${res.label} Liberados ~${(res.freedBytes / 1024).toFixed(1)} KB de Firestore.${res.failed > 0 ? ` (${res.failed} con error: ${res.lastError || ''})` : ''}`,
                      });
                    } catch (err) {
                      setFeedback({ type: 'err', text: extractReadableError(err) });
                    } finally {
                      setSunatMigrationRunning(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  {sunatMigrationRunning
                    ? 'Migrando SUNAT...'
                    : 'Migrar XML / CDR / JSON antiguos'}
                </button>

                <button
                  type="button"
                  disabled={imageMigrationRunning || sunatMigrationRunning}
                  onClick={async () => {
                    setImageMigrationRunning(true);
                    setFeedback(null);
                    try {
                      const res = await migrateLegacyBase64ImagesToRailway((p) =>
                        setImageMigrationProgress(p)
                      );
                      void refreshServerStatus();
                      setFeedback({
                        type: res.failed > 0 ? 'err' : 'ok',
                        text: `${res.label} Liberados ~${(res.freedBytes / 1024).toFixed(1)} KB de Firestore.${res.failed > 0 ? ` (${res.failed} con error: ${res.lastError || ''})` : ''}`,
                      });
                    } catch (err) {
                      setFeedback({ type: 'err', text: extractReadableError(err) });
                    } finally {
                      setImageMigrationRunning(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  {imageMigrationRunning
                    ? 'Migrando imágenes...'
                    : 'Migrar imágenes y logos base64'}
                </button>
              </div>

              {sunatMigrationProgress && (
                <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-700 space-y-0.5">
                  <p className="font-medium">{sunatMigrationProgress.label}</p>
                  <p className="text-slate-500">
                    Revisados: {sunatMigrationProgress.processed} · Migrados:{' '}
                    {sunatMigrationProgress.migrated} · Ya ligeros:{' '}
                    {sunatMigrationProgress.skipped} · Errores: {sunatMigrationProgress.failed} ·
                    Liberado: {(sunatMigrationProgress.freedBytes / 1024).toFixed(1)} KB
                  </p>
                  {sunatMigrationProgress.lastError && (
                    <p className="text-rose-700">{sunatMigrationProgress.lastError}</p>
                  )}
                </div>
              )}

              {imageMigrationProgress && (
                <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-700 space-y-0.5">
                  <p className="font-medium">{imageMigrationProgress.label}</p>
                  <p className="text-slate-500">
                    Revisados: {imageMigrationProgress.processed} · Migrados:{' '}
                    {imageMigrationProgress.migrated} · Ya ligeros:{' '}
                    {imageMigrationProgress.skipped} · Errores: {imageMigrationProgress.failed} ·
                    Liberado: {(imageMigrationProgress.freedBytes / 1024).toFixed(1)} KB
                  </p>
                  {imageMigrationProgress.lastError && (
                    <p className="text-rose-700">{imageMigrationProgress.lastError}</p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">
              Solo el administrador principal puede ejecutar la migración de archivos históricos.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
