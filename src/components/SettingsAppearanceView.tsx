import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileCode2,
  LayoutGrid,
  Package,
  Palette,
  RefreshCw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import { extractReadableError } from '../lib/firestoreErrors.ts';
import {
  fetchSunatServerStatus,
  saveCompanySettings,
  saveUiPreferences,
  type SunatServerStatus,
} from '../services/erpStage5Service.ts';
import {
  MULTI_RUC_BRANCH_PRESETS,
  type Branch,
  type CompanySettings,
  type SunatPseProvider,
  type UiAccentColor,
  type UiBorderRadius,
  type UiDensity,
  type UiFontScale,
  type UiPosCardSize,
  type UiPosGridColumns,
  type UiPreferences,
  type UiSidebarTheme,
} from '../types/erp.ts';

type SettingsTab = 'company' | 'pse' | 'appearance';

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
];

export function SettingsAppearanceView({ branches = [] }: SettingsAppearanceViewProps) {
  const { profile, can } = useAuth();
  const { companySettings, uiPreferences, accent, radiusClass } = useUiSettings();
  const canEdit = Boolean(profile?.isSuperAdmin) || can('panel_admin', 'editar');

  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [serverStatus, setServerStatus] = useState<SunatServerStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [companyForm, setCompanyForm] = useState<Omit<CompanySettings, 'updatedByUid' | 'updatedAt'>>({
    ruc: companySettings.ruc,
    businessName: companySettings.businessName,
    tradeName: companySettings.tradeName,
    fiscalAddress: companySettings.fiscalAddress,
    phone: companySettings.phone,
    email: companySettings.email,
    ticketFooter: companySettings.ticketFooter,
    logoUrl: companySettings.logoUrl,
    pseProvider: companySettings.pseProvider,
    pseMode: companySettings.pseMode,
    pseEndpointUrl: companySettings.pseEndpointUrl,
  });

  const [uiForm, setUiForm] = useState<Omit<UiPreferences, 'updatedByUid' | 'updatedAt'>>({
    accentColor: uiPreferences.accentColor,
    sidebarTheme: uiPreferences.sidebarTheme,
    density: uiPreferences.density,
    fontScale: uiPreferences.fontScale,
    borderRadius: uiPreferences.borderRadius,
    brandSubtitle: uiPreferences.brandSubtitle,
    showClockLima: uiPreferences.showClockLima,
    posGridColumns: uiPreferences.posGridColumns || 'auto',
    posCardSize: uiPreferences.posCardSize || 'large',
  });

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
      pseProvider: companySettings.pseProvider,
      pseMode: companySettings.pseMode,
      pseEndpointUrl: companySettings.pseEndpointUrl,
    });
  }, [companySettings]);

  useEffect(() => {
    setUiForm({
      accentColor: uiPreferences.accentColor,
      sidebarTheme: uiPreferences.sidebarTheme,
      density: uiPreferences.density,
      fontScale: uiPreferences.fontScale,
      borderRadius: uiPreferences.borderRadius,
      brandSubtitle: uiPreferences.brandSubtitle,
      showClockLima: uiPreferences.showClockLima,
      posGridColumns: uiPreferences.posGridColumns || 'auto',
      posCardSize: uiPreferences.posCardSize || 'large',
    });
  }, [uiPreferences]);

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
    if (tab === 'pse') {
      void refreshServerStatus();
    }
  }, [tab]);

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
      setFeedback({ type: 'ok', text: 'Datos de empresa, ticket y PSE guardados en tiempo real.' });
    } catch (err) {
      setFeedback({ type: 'err', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAppearance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canEdit) return;
    setSaving(true);
    setFeedback(null);
    try {
      await saveUiPreferences({
        actorUid: profile.uid,
        actorName: profile.fullName,
        prefs: uiForm,
      });
      setFeedback({ type: 'ok', text: 'Personalización de interfaz aplicada a toda la plataforma.' });
    } catch (err) {
      setFeedback({ type: 'err', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="border-b border-slate-200 pb-5">
        <p className="text-xs font-medium text-slate-500">Identidad Corporativa, SUNAT y Apariencia</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">
          Configuración de Empresa y Personalización de Interfaz
        </h1>
      </div>

      {!canEdit && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          Tu rol tiene acceso de solo lectura. Solo el Administrador General o usuarios con permiso de edición en Panel Ejecutivo pueden guardar cambios globales.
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
            {feedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="underline cursor-pointer">
            Cerrar
          </button>
        </div>
      )}

      {/* Pestañas */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'appearance', label: 'Personalización de Interfaz', icon: <Palette className="w-3.5 h-3.5" /> },
          { id: 'company', label: 'Empresa y Ticket', icon: <Building2 className="w-3.5 h-3.5" /> },
          { id: 'pse', label: 'Facturación SUNAT', icon: <FileCode2 className="w-3.5 h-3.5" /> },
        ].map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as SettingsTab)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                active ? `${accent.navActive} border-transparent` : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: PERSONALIZACIÓN DE INTERFAZ */}
      {tab === 'appearance' && (
        <form onSubmit={handleSaveAppearance} className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-6 text-xs`}>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Color de acento principal</h2>
            <p className="text-slate-500 mt-0.5">Define el color de botones principales, enlaces activos e indicadores del ERP.</p>
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {ACCENT_OPTIONS.map((opt) => {
                const selected = uiForm.accentColor === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setUiForm((p) => ({ ...p, accentColor: opt.id }))}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      selected
                        ? 'border-slate-900 ring-2 ring-slate-900/15 bg-slate-50'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <span className={`block w-7 h-7 rounded-lg ${opt.swatch} mb-2`} />
                    <span className="font-medium text-slate-900 block truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-200">
            <div>
              <label className="block font-semibold text-slate-800 mb-1.5">Tema de la barra lateral</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'white', label: 'Blanco limpio' },
                  { id: 'soft_gray', label: 'Gris suave' },
                  { id: 'dark_slate', label: 'Pizarra oscuro' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setUiForm((p) => ({ ...p, sidebarTheme: opt.id as UiSidebarTheme }))}
                    className={`py-2.5 px-3 rounded-lg border font-medium cursor-pointer ${
                      uiForm.sidebarTheme === opt.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                El Terminal POS se mantiene siempre en modo claro de alto contraste para lectura rápida en caja.
              </p>
            </div>

            <div>
              <label className="block font-semibold text-slate-800 mb-1.5">Densidad del espacio de trabajo</label>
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
                    className={`py-2.5 px-3 rounded-lg border font-medium cursor-pointer ${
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
              <label className="block font-semibold text-slate-800 mb-1.5">Estilo de bordes en tarjetas</label>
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
                    onClick={() => setUiForm((p) => ({ ...p, borderRadius: opt.id as UiBorderRadius }))}
                    className={`py-2.5 px-3 rounded-lg border font-medium cursor-pointer ${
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
              <label className="block font-semibold text-slate-800 mb-1.5">Tamaño tipográfico</label>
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
                    className={`py-2.5 px-3 rounded-lg border font-medium cursor-pointer ${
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

          <div className="pt-4 border-t border-slate-200 space-y-4">
            <div className="flex items-center gap-2">
              <LayoutGrid className="w-4 h-4 text-slate-700" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Catálogo visual del Terminal POS</h2>
                <p className="text-slate-500">
                  Ajusta cuántas columnas de productos se muestran por fila y el tamaño de imagen de cada tarjeta en caja.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block font-semibold text-slate-800 mb-1.5">Columnas de productos por fila</label>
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
                      onClick={() => setUiForm((p) => ({ ...p, posGridColumns: opt.id as UiPosGridColumns }))}
                      className={`py-2.5 px-2 rounded-lg border font-medium cursor-pointer text-center ${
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
                  En pantallas móviles o tablets se adapta automáticamente; en monitor POS aplica el número seleccionado.
                </p>
              </div>

              <div>
                <label className="block font-semibold text-slate-800 mb-1.5">Tamaño de tarjetas e imagen</label>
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
                      onClick={() => setUiForm((p) => ({ ...p, posCardSize: opt.id as UiPosCardSize }))}
                      className={`py-2.5 px-3 rounded-lg border font-medium cursor-pointer ${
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
                  La vista Grande destaca la fotografía del producto para identificación rápida al tacto.
                </p>
              </div>
            </div>

            {/* Vista previa en vivo del Grid POS */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                Vista previa en Terminal POS ({uiForm.posGridColumns === 'auto' ? 'Automático 4 col.' : `${uiForm.posGridColumns} columnas`} · Tarjeta {uiForm.posCardSize === 'compact' ? 'Compacta' : uiForm.posCardSize === 'standard' ? 'Estándar' : 'Grande'})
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
                    <span className="text-[11px] font-bold text-slate-800 line-clamp-1">{sample.name}</span>
                    <span className="text-xs font-bold font-mono text-indigo-700">{sample.price}</span>
                    <span className="text-[10px] font-mono text-slate-500 border border-slate-200 rounded px-1.5 py-0.5">
                      Stock: {sample.stock}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-200">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Subtítulo corporativo en menú lateral</label>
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

      {/* TAB 2: EMPRESA Y TICKET */}
      {tab === 'company' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveCompany}
            className={`lg:col-span-8 bg-white border border-slate-200 ${radiusClass} p-6 space-y-4 text-xs`}
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-medium text-slate-700 mb-1">RUC (11 dígitos) *</label>
                <input
                  type="text"
                  required
                  disabled={!canEdit}
                  maxLength={11}
                  value={companyForm.ruc}
                  onChange={(e) => setCompanyForm((p) => ({ ...p, ruc: e.target.value.replace(/\D/g, '').slice(0, 11) }))}
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Razón Social *</label>
                <input
                  type="text"
                  required
                  disabled={!canEdit}
                  value={companyForm.businessName}
                  onChange={(e) => setCompanyForm((p) => ({ ...p, businessName: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nombre Comercial (encabezado POS y tickets)</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={companyForm.tradeName}
                  onChange={(e) => setCompanyForm((p) => ({ ...p, tradeName: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Teléfono</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={companyForm.phone}
                  onChange={(e) => setCompanyForm((p) => ({ ...p, phone: e.target.value }))}
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Dirección Fiscal</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={companyForm.fiscalAddress}
                  onChange={(e) => setCompanyForm((p) => ({ ...p, fiscalAddress: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Correo Corporativo</label>
                <input
                  type="email"
                  disabled={!canEdit}
                  value={companyForm.email}
                  onChange={(e) => setCompanyForm((p) => ({ ...p, email: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Pie de página del comprobante / ticket</label>
              <textarea
                rows={2}
                disabled={!canEdit}
                value={companyForm.ticketFooter}
                onChange={(e) => setCompanyForm((p) => ({ ...p, ticketFooter: e.target.value }))}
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
                {saving ? 'Guardando...' : 'Guardar datos de empresa'}
              </button>
            </div>
          </form>

          {/* Vista previa del Ticket */}
          <div className={`lg:col-span-4 bg-white border border-slate-200 ${radiusClass} p-5 space-y-3`}>
            <p className="text-xs font-semibold text-slate-700">Vista previa del encabezado de ticket</p>
            <div className="p-4 rounded-lg bg-slate-50 border border-dashed border-slate-300 font-mono text-[11px] text-center space-y-1">
              <p className="font-bold text-xs uppercase text-slate-900">{companyForm.tradeName || companyForm.businessName}</p>
              <p className="text-slate-600">RUC: {companyForm.ruc || '00000000000'}</p>
              {companyForm.fiscalAddress && <p className="text-slate-500 text-[10px]">{companyForm.fiscalAddress}</p>}
              {companyForm.phone && <p className="text-slate-500 text-[10px]">Tel: {companyForm.phone}</p>}
              <div className="border-t border-dashed border-slate-300 my-2 pt-2 text-slate-500">
                BOLETA B001-00000001
              </div>
              <p className="text-[10px] text-slate-500 pt-2 border-t border-dashed border-slate-300">
                {companyForm.ticketFooter || 'Gracias por su preferencia'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: FACTURACIÓN SUNAT */}
      {tab === 'pse' && (
        <form onSubmit={handleSaveCompany} className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-5 text-xs max-w-3xl`}>
          <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-emerald-700" />
            <div className="space-y-1">
              <p className="font-semibold">
                Conexión Directa a SUNAT (GRATIS S/ 0/mes en OSE/PSE) con Greenter + CDT
              </p>
              <p className="text-[11px] text-emerald-900/90 leading-relaxed">
                Tu servidor firma el XML UBL 2.1, genera el Código QR oficial y recibe el CDR directamente de SUNAT sin pagar mensualidades a intermediarios. Puedes empezar hoy mismo en <strong>SUNAT Directo — Pruebas Beta</strong> sin Clave SOL ni certificado, y luego activar Producción cargando tu CDT gratuito y Usuario Secundario SOL en Railway.
              </p>
            </div>
          </div>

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
                <span className={`font-semibold ${serverStatus?.greenterReady ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {serverStatus === null
                    ? 'Verificando...'
                    : serverStatus.greenterReady
                      ? 'Activo en servidor'
                      : 'Disponible al desplegar en Railway'}
                </span>
              </div>
              <div className="p-2.5 rounded-md bg-white border border-slate-200">
                <span className="text-slate-500 block">Certificado Digital (CDT)</span>
                <span className={`font-semibold ${serverStatus?.hasCert ? 'text-emerald-700' : 'text-slate-600'}`}>
                  {serverStatus === null
                    ? 'Verificando...'
                    : serverStatus.hasCert
                      ? 'Cargado en variables'
                      : 'Pendiente (solo para Producción)'}
                </span>
              </div>
              <div className="p-2.5 rounded-md bg-white border border-slate-200">
                <span className="text-slate-500 block">Usuario Secundario SOL</span>
                <span className={`font-semibold ${serverStatus?.hasSolCreds ? 'text-emerald-700' : 'text-slate-600'}`}>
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
                      const partial = Boolean(srvMatch && (srvMatch.hasCert || srvMatch.hasSolCreds));
                      return (
                        <div key={`${ent.code}_${ent.ruc}`} className="p-2.5 rounded-md bg-white border border-slate-200 space-y-1">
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
                    nextProv === 'sunat_prod' || nextProv === 'nubefact_prod' ? 'produccion' : 'sandbox';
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
                <option value="sunat_beta">SUNAT Directo — Pruebas Beta (GRATIS, sin Clave SOL)</option>
                <option value="sunat_prod">SUNAT Directo — Producción con CDT (GRATIS S/ 0)</option>
                <option value="interno">Solo Registro Interno (Sin transmisión a SUNAT)</option>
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
                  setCompanyForm((p) => ({ ...p, pseMode: e.target.value as 'sandbox' | 'produccion' }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="sandbox">Pruebas / Beta (sin validez ante SUNAT)</option>
                <option value="produccion">Producción (Comprobantes válidos ante SUNAT)</option>
              </select>
            </div>
          </div>

          {companyForm.pseProvider === 'sunat_beta' && (
            <div className="p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-[11px] leading-relaxed">
              <strong>Listo para probar gratis hoy:</strong> en modo <strong>SUNAT Beta</strong>, si aún no configuras tu Clave SOL ni CDT, el sistema usa automáticamente el entorno oficial de pruebas de SUNAT (RUC de pruebas <code>20000000001</code> / <code>MODDATOS</code>) para firmar XML reales y recibir CDR de prueba sin costo para cada sede.
            </div>
          )}

          {companyForm.pseProvider === 'sunat_prod' && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-[11px] space-y-2 leading-relaxed">
              <p className="font-semibold">Variables requeridas en Railway para emitir en Producción Multi-RUC:</p>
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
                <div key={`vars_${ent.code}_${ent.ruc}`} className="p-2 rounded bg-white/80 border border-amber-200/80 space-y-0.5">
                  <p className="font-semibold text-amber-950">
                    {ent.code} · RUC {ent.ruc} ({ent.businessName})
                  </p>
                  <p className="font-mono text-[10px] break-all text-slate-700">
                    SUNAT_SOL_USER_{ent.ruc} · SUNAT_SOL_PASS_{ent.ruc} · SUNAT_CERT_PFX_B64_{ent.ruc} · SUNAT_CERT_PASSWORD_{ent.ruc}
                  </p>
                </div>
              ))}
              <p>
                Asegúrate de usar un <strong>Usuario Secundario SOL</strong> y el <strong>CDT Gratuito</strong> correspondiente a cada RUC convertido a Base64.
              </p>
            </div>
          )}

          {(companyForm.pseProvider === 'nubefact_sandbox' || companyForm.pseProvider === 'nubefact_prod') && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">URL Endpoint API PSE (HTTPS)</label>
              <input
                type="url"
                disabled={!canEdit}
                value={companyForm.pseEndpointUrl}
                onChange={(e) => setCompanyForm((p) => ({ ...p, pseEndpointUrl: e.target.value }))}
                placeholder="https://api.nubefact.com/api/v1/..."
                className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg bg-white"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Para NubeFact debes configurar también <code>SUNAT_PSE_TOKEN</code> en las variables de Railway.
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
    </div>
  );
}
