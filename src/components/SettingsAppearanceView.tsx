import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileCode2,
  LayoutGrid,
  Package,
  Palette,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import { extractReadableError } from '../lib/firestoreErrors.ts';
import { saveCompanySettings, saveUiPreferences } from '../services/erpStage5Service.ts';
import type {
  CompanySettings,
  SunatPseProvider,
  UiAccentColor,
  UiBorderRadius,
  UiDensity,
  UiFontScale,
  UiPosCardSize,
  UiPosGridColumns,
  UiPreferences,
  UiSidebarTheme,
} from '../types/erp.ts';

type SettingsTab = 'company' | 'pse' | 'appearance';

const ACCENT_OPTIONS: { id: UiAccentColor; label: string; swatch: string }[] = [
  { id: 'slate', label: 'Grafito Ejecutivo', swatch: 'bg-slate-900' },
  { id: 'emerald', label: 'Esmeralda Comercial', swatch: 'bg-emerald-700' },
  { id: 'blue', label: 'Azul Corporativo', swatch: 'bg-blue-700' },
  { id: 'indigo', label: 'Índigo Moderno', swatch: 'bg-indigo-700' },
  { id: 'rose', label: 'Rubí Retail', swatch: 'bg-rose-700' },
  { id: 'amber', label: 'Ámbar Cálido', swatch: 'bg-amber-600' },
];

export function SettingsAppearanceView() {
  const { profile, can } = useAuth();
  const { companySettings, uiPreferences, accent, radiusClass } = useUiSettings();
  const canEdit = Boolean(profile?.isSuperAdmin) || can('panel_admin', 'editar');

  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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
          { id: 'pse', label: 'Facturación SUNAT (PSE)', icon: <FileCode2 className="w-3.5 h-3.5" /> },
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

      {/* TAB 3: FACTURACIÓN SUNAT (PSE) */}
      {tab === 'pse' && (
        <form onSubmit={handleSaveCompany} className={`bg-white border border-slate-200 ${radiusClass} p-6 space-y-5 text-xs max-w-3xl`}>
          <div className="p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">Arquitectura segura del Adaptador PSE (Nubefact / SUNAT)</p>
              <p className="mt-0.5 text-[11px] opacity-90">
                Por seguridad, las llaves o tokens secretos del PSE nunca se guardan en Firestore. En modo <strong>Sandbox</strong> el ERP genera el JSON oficial Nubefact v1 y hash CDR determinístico automáticamente; en modo <strong>Producción</strong> el token se ingresa solo en memoria de sesión en el módulo Ventas y SUNAT (o mediante proxy backend en despliegue VPS).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Proveedor PSE</label>
              <select
                disabled={!canEdit}
                value={companyForm.pseProvider}
                onChange={(e) => setCompanyForm((p) => ({ ...p, pseProvider: e.target.value as SunatPseProvider }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="nubefact_sandbox">Nubefact Sandbox / Homologación</option>
                <option value="nubefact_prod">Nubefact API Producción (JSON v1)</option>
                <option value="interno">Registro Interno (Sin transmisión externa)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Modo de Operación</label>
              <select
                disabled={!canEdit}
                value={companyForm.pseMode}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, pseMode: e.target.value as 'sandbox' | 'produccion' }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="sandbox">Sandbox (Pruebas / Homologación)</option>
                <option value="produccion">Producción (Envío API HTTPS)</option>
              </select>
            </div>
          </div>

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
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-200">
            <button
              type="submit"
              disabled={!canEdit || saving}
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${accent.primaryBtn}`}
            >
              <Save className="w-4 h-4" />
              {saving ? 'Guardando...' : 'Guardar configuración PSE'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
