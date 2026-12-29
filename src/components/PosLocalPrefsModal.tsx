import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Keyboard,
  LayoutGrid,
  List,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  Volume2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_POS_LOCAL_PREFS,
  DEFAULT_POS_SHORTCUTS,
  exportPosLocalPrefsJson,
  formatShortcutFromEvent,
  hashPosLockPin,
  parsePosLocalPrefsJson,
  playPosSound,
  verifyPosLockPin,
  type PosAfterSelectBehavior,
  type PosAutoPrintOverride,
  type PosCardSizeOverride,
  type PosInitialCategoryTab,
  type PosLocalPrefs,
  type PosLocalPrintFormat,
  type PosPreferredPayment,
  type PosShortcutsConfig,
  type PosSortMode,
  type PosTextScale,
} from '../lib/posLocalPrefs.ts';
interface PosLocalPrefsModalProps {
  open: boolean;
  uid?: string;
  initialTab?: PrefsTab;
  prefs: PosLocalPrefs;
  onChange: (next: PosLocalPrefs) => void;
  onReset: () => void;
  onClearRecents: () => void;
  onClose: () => void;
}

export type PrefsTab = 'view' | 'flow' | 'sound' | 'print' | 'security' | 'tools';

const SHORTCUT_LABELS: { key: keyof PosShortcutsConfig; label: string; hint: string }[] = [
  { key: 'focusSearch', label: 'Enfocar buscador', hint: 'Lleva el cursor a la barra de búsqueda' },
  { key: 'openCheckout', label: 'Cobrar venta', hint: 'Abre el modal de cobro' },
  { key: 'holdOrder', label: 'Dejar en espera', hint: 'Guarda el carrito como pedido pendiente' },
  { key: 'clearCart', label: 'Vaciar carrito', hint: 'Limpia los productos actuales del ticket' },
  { key: 'lastReceipt', label: 'Último comprobante', hint: 'Reabre la última venta registrada' },
  { key: 'toggleCalc', label: 'Calculadora rápida', hint: 'Abre/cierra la calculadora y cambio' },
  { key: 'toggleHelp', label: 'Guía de atajos', hint: 'Muestra el resumen de teclas activas' },
];

export function PosLocalPrefsModal({
  open,
  uid,
  initialTab,
  prefs,
  onChange,
  onReset,
  onClearRecents,
  onClose,
}: PosLocalPrefsModalProps) {
  const [tab, setTab] = useState<PrefsTab>(initialTab || 'view');
  const [newBillInput, setNewBillInput] = useState('');
  const [recordingKey, setRecordingKey] = useState<keyof PosShortcutsConfig | null>(null);
  const [ioFeedback, setIoFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinMode, setPinMode] = useState<'idle' | 'change' | 'disable' | 'remove'>('idle');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open && initialTab) {
      setTab(initialTab);
      setIoFeedback(null);
      setPinMode('idle');
      setCurrentPinInput('');
      setNewPinInput('');
      setConfirmPinInput('');
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || recordingKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, recordingKey, onClose]);

  if (!open) return null;

  const hasSavedPin = Boolean(prefs.lockPinHash);

  const clearPinFields = () => {
    setCurrentPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
    setPinMode('idle');
  };

  const handleSaveNewPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNew = newPinInput.replace(/\D/g, '');
    const cleanConfirm = confirmPinInput.replace(/\D/g, '');
    if (cleanNew.length < 4 || cleanNew.length > 6) {
      setIoFeedback({ type: 'err', text: 'El PIN debe tener entre 4 y 6 dígitos numéricos.' });
      return;
    }
    if (cleanNew !== cleanConfirm) {
      setIoFeedback({ type: 'err', text: 'El PIN y la confirmación no coinciden.' });
      return;
    }
    setPinBusy(true);
    try {
      if (hasSavedPin) {
        const ok = await verifyPosLockPin(currentPinInput, prefs.lockPinHash, uid);
        if (!ok) {
          setIoFeedback({ type: 'err', text: 'El PIN actual ingresado es incorrecto.' });
          return;
        }
      }
      const nextHash = await hashPosLockPin(cleanNew, uid);
      onChange({ ...prefs, lockPinHash: nextHash, lockPinEnabled: true });
      clearPinFields();
      setIoFeedback({
        type: 'ok',
        text: hasSavedPin
          ? 'PIN de bloqueo actualizado correctamente.'
          : 'PIN de bloqueo activado correctamente.',
      });
    } finally {
      setPinBusy(false);
    }
  };

  const handleVerifyCurrentAction = async (action: 'disable' | 'remove') => {
    setPinBusy(true);
    try {
      const ok = await verifyPosLockPin(currentPinInput, prefs.lockPinHash, uid);
      if (!ok) {
        setIoFeedback({ type: 'err', text: 'El PIN actual ingresado es incorrecto.' });
        return;
      }
      if (action === 'disable') {
        onChange({ ...prefs, lockPinEnabled: false });
        setIoFeedback({
          type: 'ok',
          text: 'Bloqueo con PIN desactivado. Puedes volver a activarlo cuando quieras.',
        });
      } else {
        onChange({ ...prefs, lockPinEnabled: false, lockPinHash: '' });
        setIoFeedback({ type: 'ok', text: 'PIN de bloqueo eliminado correctamente.' });
      }
      clearPinFields();
    } finally {
      setPinBusy(false);
    }
  };

  const update = <K extends keyof PosLocalPrefs>(key: K, value: PosLocalPrefs[K]) => {
    onChange({ ...prefs, [key]: value });
  };

  const handleAddBill = () => {
    const val = Math.round(Number(newBillInput) * 100) / 100;
    if (!Number.isFinite(val) || val <= 0 || val > 10000) {
      setIoFeedback({ type: 'err', text: 'Ingresa un monto válido entre S/ 0.10 y S/ 10,000.' });
      return;
    }
    if (prefs.quickCashAmounts.includes(val)) {
      setNewBillInput('');
      return;
    }
    const next = [...prefs.quickCashAmounts, val].sort((a, b) => a - b).slice(0, 8);
    update('quickCashAmounts', next);
    setNewBillInput('');
    setIoFeedback(null);
  };

  const handleExport = () => {
    try {
      const json = exportPosLocalPrefsJson(prefs);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ajustes_pos_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setIoFeedback({ type: 'ok', text: 'Preferencias exportadas correctamente.' });
    } catch {
      setIoFeedback({ type: 'err', text: 'No se pudo exportar las preferencias.' });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parsePosLocalPrefsJson(text);
      onChange({
        ...imported,
        lockPinEnabled: prefs.lockPinEnabled,
        lockPinHash: prefs.lockPinHash,
      });
      setIoFeedback({ type: 'ok', text: 'Preferencias importadas y aplicadas correctamente.' });
    } catch {
      setIoFeedback({ type: 'err', text: 'El archivo seleccionado no es una configuración válida.' });
    }
  };

  const tabs: { id: PrefsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'view', label: 'Vista', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { id: 'flow', label: 'Flujo', icon: <Zap className="w-3.5 h-3.5" /> },
    { id: 'sound', label: 'Sonidos', icon: <Volume2 className="w-3.5 h-3.5" /> },
    { id: 'print', label: 'Impresión', icon: <Printer className="w-3.5 h-3.5" /> },
    { id: 'security', label: 'Bloqueo PIN', icon: <Lock className="w-3.5 h-3.5" /> },
    { id: 'tools', label: 'Atajos y Datos', icon: <Wrench className="w-3.5 h-3.5" /> },
  ];

  const ToggleRow = ({
    label,
    hint,
    checked,
    onToggle,
  }: {
    label: string;
    hint?: string;
    checked: boolean;
    onToggle: (val: boolean) => void;
  }) => (
    <label className="flex items-center justify-between gap-4 py-2.5 cursor-pointer border-b border-slate-100 last:border-b-0">
      <div className="min-w-0">
        <p className="text-xs font-medium text-slate-900">{label}</p>
        {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onToggle(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors cursor-pointer ${
          checked ? 'bg-emerald-600 border-emerald-600' : 'bg-slate-200 border-slate-300'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white transition-transform mt-px ${
            checked ? 'translate-x-4' : 'translate-x-0.5'
          }`}
        />
      </button>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
      <div className="bg-white rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col border border-slate-200 shadow-xl overflow-hidden">
        {/* Cabecera */}
        <div className="pos-aurora-modal-header px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                Personalización del Punto de Venta
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Preferencias personales de esta caja y usuario
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Cerrar ajustes"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Pestañas */}
        <div className="pos-aurora-modal-tabs px-5 py-2 border-b border-slate-200 flex items-center gap-1 overflow-x-auto bg-slate-50/70">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-active={active ? 'true' : undefined}
                onClick={() => {
                  setTab(t.id);
                  setRecordingKey(null);
                  setIoFeedback(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-emerald-600 text-emerald-700 bg-white rounded-t-md'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Contenido */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5 text-xs">
          {ioFeedback && (
            <div
              className={`px-3 py-2 rounded-lg border text-xs ${
                ioFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {ioFeedback.text}
            </div>
          )}

          {tab === 'view' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Modo de vista del catálogo
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => update('catalogViewMode', 'grid')}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border font-medium cursor-pointer ${
                        prefs.catalogViewMode === 'grid'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                      Tarjetas
                    </button>
                    <button
                      type="button"
                      onClick={() => update('catalogViewMode', 'list')}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border font-medium cursor-pointer ${
                        prefs.catalogViewMode === 'list'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                      Lista rápida
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Posición del carrito
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => update('cartPosition', 'left')}
                      className={`px-3 py-2 rounded-lg border font-medium cursor-pointer ${
                        prefs.cartPosition === 'left'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      Izquierda
                    </button>
                    <button
                      type="button"
                      onClick={() => update('cartPosition', 'right')}
                      className={`px-3 py-2 rounded-lg border font-medium cursor-pointer ${
                        prefs.cartPosition === 'right'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      Derecha
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Tamaño de tarjetas
                  </label>
                  <select
                    value={prefs.cardSizeOverride}
                    onChange={(e) => update('cardSizeOverride', e.target.value as PosCardSizeOverride)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="global">Usar ajuste global del sistema</option>
                    <option value="compact">Compacto</option>
                    <option value="standard">Estándar</option>
                    <option value="large">Grande</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Tamaño de texto / zoom POS
                  </label>
                  <select
                    value={prefs.textScale}
                    onChange={(e) => update('textScale', e.target.value as PosTextScale)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="normal">Normal</option>
                    <option value="large">Grande</option>
                    <option value="xlarge">Extra grande</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Categoría inicial al abrir POS
                  </label>
                  <select
                    value={prefs.initialCategoryTab}
                    onChange={(e) => update('initialCategoryTab', e.target.value as PosInitialCategoryTab)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="all">Todos</option>
                    <option value="__favorites__">Favoritos</option>
                    <option value="__offers__">Ofertas</option>
                    <option value="__unassigned__">Otros</option>
                    <option value="__packs__">Packs / Promos</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <ToggleRow
                  label="Mostrar imágenes de producto"
                  hint="Desactívalo en equipos lentos o para ver más productos en pantalla."
                  checked={prefs.showProductImages}
                  onToggle={(v) => update('showProductImages', v)}
                />
                <ToggleRow
                  label="Mostrar código SKU / unidad"
                  checked={prefs.showProductSku}
                  onToggle={(v) => update('showProductSku', v)}
                />
                <ToggleRow
                  label="Mostrar indicador de stock en catálogo"
                  checked={prefs.showProductStock}
                  onToggle={(v) => update('showProductStock', v)}
                />
                <ToggleRow
                  label="Mostrar barra de productos recientes"
                  hint="Acceso rápido a los últimos productos que agregaste en esta caja."
                  checked={prefs.showRecentProducts}
                  onToggle={(v) => update('showRecentProducts', v)}
                />
              </div>
            </div>
          )}

          {tab === 'flow' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Al seleccionar un producto
                  </label>
                  <select
                    value={prefs.afterSelectBehavior}
                    onChange={(e) => update('afterSelectBehavior', e.target.value as PosAfterSelectBehavior)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="refocus_select">Volver al buscador y seleccionar texto</option>
                    <option value="refocus_clear">Volver al buscador y limpiar texto</option>
                    <option value="focus_qty">Ir directo a la cantidad en el carrito</option>
                    <option value="stay">Quedarse donde hice clic</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Modo de búsqueda
                  </label>
                  <select
                    value={prefs.searchMode}
                    onChange={(e) => update('searchMode', e.target.value as PosLocalPrefs['searchMode'])}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="instant">Instantánea al escribir</option>
                    <option value="enter_only">Solo al presionar Enter (lector rápido)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Ordenamiento del catálogo
                  </label>
                  <select
                    value={prefs.defaultSort}
                    onChange={(e) => update('defaultSort', e.target.value as PosSortMode)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="default">Relevancia / orden normal</option>
                    <option value="name_asc">Nombre (A – Z)</option>
                    <option value="price_asc">Menor precio primero</option>
                    <option value="price_desc">Mayor precio primero</option>
                    <option value="stock_desc">Mayor stock primero</option>
                    <option value="favorites_first">Favoritos primero</option>
                    <option value="offers_first">Ofertas primero</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Método de pago inicial al cobrar
                  </label>
                  <select
                    value={prefs.preferredPaymentMethod}
                    onChange={(e) => update('preferredPaymentMethod', e.target.value as PosPreferredPayment)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="efectivo">Efectivo</option>
                    <option value="yape">Yape</option>
                    <option value="plin">Plin</option>
                    <option value="tarjeta_debito">Tarjeta Débito</option>
                    <option value="tarjeta_credito">Tarjeta Crédito</option>
                    <option value="transferencia">Transferencia</option>
                    <option value="last">Recordar último utilizado</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-slate-900">Botones de efectivo rápido</p>
                    <p className="text-[11px] text-slate-500">
                      Se muestran en el modal de cobro junto al botón &ldquo;Exacto&rdquo; (máx. 8).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => update('quickCashAmounts', [...DEFAULT_POS_LOCAL_PREFS.quickCashAmounts])}
                    className="text-[11px] text-slate-600 hover:text-slate-900 underline cursor-pointer"
                  >
                    Restaurar
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {prefs.quickCashAmounts.map((amount) => (
                    <span
                      key={amount}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 bg-slate-50 font-mono text-[11px] text-slate-800"
                    >
                      S/ {amount}
                      <button
                        type="button"
                        onClick={() => {
                          if (prefs.quickCashAmounts.length <= 1) return;
                          update(
                            'quickCashAmounts',
                            prefs.quickCashAmounts.filter((b) => b !== amount)
                          );
                        }}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                        aria-label={`Quitar S/ ${amount}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-2 max-w-xs">
                  <input
                    type="number"
                    min="0.1"
                    step="any"
                    value={newBillInput}
                    onChange={(e) => setNewBillInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddBill();
                      }
                    }}
                    placeholder="Agregar monto (ej: 150)"
                    className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleAddBill}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Añadir
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <ToggleRow
                  label="Auto-enfocar “Efectivo entregado” al cobrar"
                  hint="Selecciona automáticamente el campo para digitar el billete sin usar el mouse."
                  checked={prefs.autoFocusAmountReceived}
                  onToggle={(v) => update('autoFocusAmountReceived', v)}
                />
                <ToggleRow
                  label="Pedir confirmación antes de vaciar carrito"
                  hint="Evita borrar accidentalmente una venta con varios productos."
                  checked={prefs.confirmClearCart}
                  onToggle={(v) => update('confirmClearCart', v)}
                />
              </div>
            </div>
          )}

          {tab === 'sound' && (
            <div className="space-y-5">
              <div className="space-y-3">
                <ToggleRow
                  label="Activar sonidos de caja"
                  hint="Avisos sonoros breves al agregar productos, detectar alertas o finalizar una venta."
                  checked={prefs.soundEnabled}
                  onToggle={(v) => update('soundEnabled', v)}
                />

                <div className="py-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">Volumen</span>
                    <span className="font-mono text-slate-500 tabular-nums">
                      {Math.round(prefs.soundVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.05"
                    max="1"
                    step="0.05"
                    value={prefs.soundVolume}
                    onChange={(e) => update('soundVolume', Number(e.target.value))}
                    className="w-full accent-emerald-600 cursor-pointer"
                  />
                </div>

                <ToggleRow
                  label="Beep al agregar / escanear producto"
                  checked={prefs.soundOnAdd}
                  onToggle={(v) => update('soundOnAdd', v)}
                />
                <ToggleRow
                  label="Alerta sonora si no hay stock o no se encuentra"
                  checked={prefs.soundOnError}
                  onToggle={(v) => update('soundOnError', v)}
                />
                <ToggleRow
                  label="Sonido de éxito al completar la venta"
                  checked={prefs.soundOnSale}
                  onToggle={(v) => update('soundOnSale', v)}
                />

                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => playPosSound('add', prefs, true)}
                    className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Probar agregar
                  </button>
                  <button
                    type="button"
                    onClick={() => playPosSound('error', prefs, true)}
                    className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Probar alerta
                  </button>
                  <button
                    type="button"
                    onClick={() => playPosSound('sale', prefs, true)}
                    className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Probar venta
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2">
                <ToggleRow
                  label="Alerta visual de stock bajo"
                  hint="Resalta productos cuando el stock disponible sea igual o menor al umbral."
                  checked={prefs.lowStockAlertEnabled}
                  onToggle={(v) => update('lowStockAlertEnabled', v)}
                />
                {prefs.lowStockAlertEnabled && (
                  <div className="flex items-center justify-between gap-4 pt-1">
                    <span className="font-medium text-slate-700">Umbral de stock bajo</span>
                    <input
                      type="number"
                      min="0"
                      max="999"
                      value={prefs.lowStockThreshold}
                      onChange={(e) =>
                        update('lowStockThreshold', Math.max(0, Math.min(999, Math.floor(Number(e.target.value) || 0))))
                      }
                      className="w-24 px-3 py-1.5 border border-slate-300 rounded-lg font-mono text-right"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'print' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Auto-impresión en este equipo
                  </label>
                  <select
                    value={prefs.autoPrintOverride}
                    onChange={(e) => update('autoPrintOverride', e.target.value as PosAutoPrintOverride)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="global">Seguir configuración global</option>
                    <option value="on">Siempre imprimir al cobrar</option>
                    <option value="off">Nunca auto-imprimir aquí</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Formato de papel en este equipo
                  </label>
                  <select
                    value={prefs.localPrintFormat}
                    onChange={(e) => update('localPrintFormat', e.target.value as PosLocalPrintFormat)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="global">Seguir formato de sede/empresa</option>
                    <option value="80mm">Ticket térmico 80 mm</option>
                    <option value="58mm">Ticket térmico 58 mm</option>
                    <option value="a4">Hoja A4</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Copias al imprimir comprobante
                  </label>
                  <select
                    value={String(prefs.ticketCopies)}
                    onChange={(e) => update('ticketCopies', e.target.value === '2' ? 2 : 1)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="1">1 copia (solo cliente)</option>
                    <option value="2">2 copias (cliente + control interno)</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <ToggleRow
                  label="Mostrar vista previa del comprobante al cobrar"
                  hint="Si lo desactivas, se imprimirá directo (cuando auto-impresión esté activa) sin dejar abierto el modal."
                  checked={prefs.showReceiptPreview}
                  onToggle={(v) => update('showReceiptPreview', v)}
                />
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                      hasSavedPin && prefs.lockPinEnabled
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    {hasSavedPin && prefs.lockPinEnabled ? (
                      <ShieldCheck className="w-4 h-4" />
                    ) : (
                      <Lock className="w-4 h-4" />
                    )}
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-slate-900">
                      Bloqueo visual de pantalla con PIN
                    </p>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      {hasSavedPin && prefs.lockPinEnabled
                        ? 'Activo: al bloquear la pantalla con el candado del POS, nadie podrá desbloquearla sin ingresar tu PIN.'
                        : hasSavedPin
                          ? 'Tienes un PIN guardado, pero actualmente está desactivado.'
                          : 'Sin PIN configurado: al bloquear la pantalla, cualquiera puede presionar “Desbloquear pantalla”.'}
                    </p>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 text-[10.5px] font-semibold rounded border shrink-0 ${
                    hasSavedPin && prefs.lockPinEnabled
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : 'bg-white border-slate-300 text-slate-600'
                  }`}
                >
                  {hasSavedPin && prefs.lockPinEnabled ? 'Activo' : 'Desactivado'}
                </span>
              </div>

              {!hasSavedPin && (
                <form onSubmit={(e) => void handleSaveNewPin(e)} className="space-y-3 p-4 rounded-xl border border-slate-200 bg-white">
                  <p className="font-semibold text-slate-900">Configurar nuevo PIN (4 a 6 dígitos)</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Nuevo PIN *</label>
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="new-password"
                        maxLength={6}
                        value={newPinInput}
                        onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="Ej. 1234"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tracking-[0.25em] bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Confirmar PIN *</label>
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="new-password"
                        maxLength={6}
                        value={confirmPinInput}
                        onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="Repetir PIN"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tracking-[0.25em] bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={pinBusy || newPinInput.length < 4 || confirmPinInput.length < 4}
                      className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      {pinBusy ? 'Guardando...' : 'Guardar y activar PIN'}
                    </button>
                  </div>
                </form>
              )}

              {hasSavedPin && (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl border border-slate-200 bg-white">
                    <ToggleRow
                      label="Requerir PIN al desbloquear pantalla"
                      hint={
                        prefs.lockPinEnabled
                          ? 'Para desactivar se te pedirá confirmar tu PIN actual.'
                          : 'Activa esta opción para volver a proteger el candado del POS con tu PIN guardado.'
                      }
                      checked={prefs.lockPinEnabled}
                      onToggle={(nextVal) => {
                        setIoFeedback(null);
                        if (nextVal) {
                          onChange({ ...prefs, lockPinEnabled: true });
                          setPinMode('idle');
                          setIoFeedback({ type: 'ok', text: 'Bloqueo con PIN activado.' });
                        } else {
                          setCurrentPinInput('');
                          setPinMode('disable');
                        }
                      }}
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIoFeedback(null);
                        setCurrentPinInput('');
                        setNewPinInput('');
                        setConfirmPinInput('');
                        setPinMode(pinMode === 'change' ? 'idle' : 'change');
                      }}
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-50 cursor-pointer"
                    >
                      Cambiar PIN
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIoFeedback(null);
                        setCurrentPinInput('');
                        setPinMode(pinMode === 'remove' ? 'idle' : 'remove');
                      }}
                      className="px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-red-700 font-medium hover:bg-red-100 cursor-pointer"
                    >
                      Eliminar PIN
                    </button>
                  </div>

                  {pinMode === 'change' && (
                    <form onSubmit={(e) => void handleSaveNewPin(e)} className="space-y-3 p-4 rounded-xl border border-slate-200 bg-white">
                      <p className="font-semibold text-slate-900">Cambiar PIN de bloqueo</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">PIN actual *</label>
                          <input
                            type="password"
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={6}
                            value={currentPinInput}
                            onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tracking-[0.2em]"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">Nuevo PIN *</label>
                          <input
                            type="password"
                            inputMode="numeric"
                            autoComplete="new-password"
                            maxLength={6}
                            value={newPinInput}
                            onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tracking-[0.2em]"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">Confirmar *</label>
                          <input
                            type="password"
                            inputMode="numeric"
                            autoComplete="new-password"
                            maxLength={6}
                            value={confirmPinInput}
                            onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tracking-[0.2em]"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={clearPinFields}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={pinBusy || currentPinInput.length < 4 || newPinInput.length < 4 || confirmPinInput.length < 4}
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          {pinBusy ? 'Actualizando...' : 'Guardar nuevo PIN'}
                        </button>
                      </div>
                    </form>
                  )}

                  {(pinMode === 'disable' || pinMode === 'remove') && (
                    <div className="space-y-3 p-4 rounded-xl border border-amber-200 bg-amber-50/70">
                      <p className="font-semibold text-amber-900">
                        {pinMode === 'disable'
                          ? 'Confirma tu PIN actual para desactivar la protección'
                          : 'Confirma tu PIN actual para eliminar el PIN guardado'}
                      </p>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <input
                          type="password"
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={6}
                          value={currentPinInput}
                          onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="PIN actual"
                          className="sm:w-44 px-3 py-2 border border-slate-300 rounded-lg font-mono tracking-[0.25em] bg-white"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => void handleVerifyCurrentAction(pinMode)}
                            disabled={pinBusy || currentPinInput.length < 4}
                            className={`px-3.5 py-2 rounded-lg text-white font-semibold disabled:opacity-50 cursor-pointer ${
                              pinMode === 'remove'
                                ? 'bg-red-600 hover:bg-red-700'
                                : 'bg-slate-900 hover:bg-slate-800'
                            }`}
                          >
                            {pinBusy
                              ? 'Verificando...'
                              : pinMode === 'remove'
                                ? 'Confirmar eliminación'
                                : 'Confirmar y desactivar'}
                          </button>
                          <button
                            type="button"
                            onClick={clearPinFields}
                            className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <p className="text-[11px] text-slate-500">
                El PIN se guarda cifrado únicamente para tu usuario en este equipo y no se incluye al exportar ajustes. Si lo olvidas, puedes desbloquear cerrando sesión con tu contraseña.
              </p>
            </div>
          )}

          {tab === 'tools' && (
            <div className="space-y-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Keyboard className="w-4 h-4 text-slate-600" />
                    <span className="font-semibold text-slate-900">Atajos de teclado personalizados</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => update('shortcuts', { ...DEFAULT_POS_SHORTCUTS })}
                    className="text-[11px] text-slate-600 hover:text-slate-900 underline cursor-pointer"
                  >
                    Restaurar teclas
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Haz clic en una tecla y presiona la nueva combinación en tu teclado (Esc cancela).
                </p>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                  {SHORTCUT_LABELS.map((item) => {
                    const isRecording = recordingKey === item.key;
                    return (
                      <div
                        key={item.key}
                        className="px-3 py-2.5 flex items-center justify-between gap-3 bg-white"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900">{item.label}</p>
                          <p className="text-[11px] text-slate-500">{item.hint}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setRecordingKey(isRecording ? null : item.key)}
                          onKeyDown={(e) => {
                            if (!isRecording) return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.key === 'Escape') {
                              setRecordingKey(null);
                              return;
                            }
                            const combo = formatShortcutFromEvent(e.nativeEvent);
                            if (!combo) return;
                            update('shortcuts', { ...prefs.shortcuts, [item.key]: combo });
                            setRecordingKey(null);
                          }}
                          className={`px-2.5 py-1 min-w-[74px] text-center font-mono text-[11px] rounded-md border cursor-pointer transition-colors ${
                            isRecording
                              ? 'bg-emerald-50 border-emerald-500 text-emerald-700 ring-2 ring-emerald-200'
                              : 'bg-slate-50 border-slate-300 text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          {isRecording ? 'Pulsa...' : prefs.shortcuts[item.key]}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="font-medium text-slate-900">Cantidad de productos recientes</p>
                    <p className="text-[11px] text-slate-500">Acceso rápido para agilizar ventas frecuentes.</p>
                  </div>
                  <input
                    type="number"
                    min="4"
                    max="16"
                    value={prefs.maxRecentProducts}
                    onChange={(e) =>
                      update('maxRecentProducts', Math.max(4, Math.min(16, Math.floor(Number(e.target.value) || 8))))
                    }
                    className="w-20 px-3 py-1.5 border border-slate-300 rounded-lg font-mono text-right"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClearRecents();
                    setIoFeedback({ type: 'ok', text: 'Historial de productos recientes limpiado.' });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 text-slate-500" />
                  Limpiar historial de recientes
                </button>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <p className="font-semibold text-slate-900">Respaldo y copia entre cajas</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleExport}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Exportar ajustes
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-50 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Importar ajustes
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={(e) => void handleImportFile(e)}
                    className="hidden"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Pie */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onReset();
              setIoFeedback({ type: 'ok', text: 'Configuración restablecida a los valores iniciales.' });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restablecer todo
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}
