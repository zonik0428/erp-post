import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, Calculator, Delete, Keyboard, Lock, LogOut, RotateCcw, Unlock, X } from 'lucide-react';
import { formatPEN } from '../lib/firestoreErrors.ts';
import { verifyPosLockPin, type PosShortcutsConfig } from '../lib/posLocalPrefs.ts';

interface PosQuickCalculatorModalProps {
  open: boolean;
  cartTotal: number;
  onClose: () => void;
}

const PEN_DENOMINATIONS = [200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];

export function PosQuickCalculatorModal({
  open,
  cartTotal,
  onClose,
}: PosQuickCalculatorModalProps) {
  const [tab, setTab] = useState<'calc' | 'bills' | 'discount'>('calc');
  const [expr, setExpr] = useState('');
  const [result, setResult] = useState<string>('');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [discBase, setDiscBase] = useState('');
  const [discPct, setDiscPct] = useState('10');

  const billTotal = useMemo(
    () =>
      PEN_DENOMINATIONS.reduce((acc, d) => {
        const qty = Math.max(0, Math.floor(Number(counts[String(d)]) || 0));
        return acc + qty * d;
      }, 0),
    [counts]
  );

  if (!open) return null;

  const evalExpression = (raw: string) => {
    const clean = raw.replace(/[^0-9+\-*/.() ]/g, '').trim();
    if (!clean) {
      setResult('');
      return;
    }
    try {
      const value = Function(`"use strict"; return (${clean});`)() as unknown;
      if (typeof value === 'number' && Number.isFinite(value)) {
        setResult(String(Math.round(value * 10000) / 10000));
      } else {
        setResult('Error');
      }
    } catch {
      setResult('Error');
    }
  };

  const appendToken = (t: string) => {
    setExpr((prev) => prev + t);
  };

  const baseVal = discBase.trim() !== '' ? Number(discBase) : cartTotal;
  const pctVal = Math.max(0, Math.min(100, Number(discPct) || 0));
  const discAmount = Number.isFinite(baseVal) ? Math.round(baseVal * (pctVal / 100) * 100) / 100 : 0;
  const discFinal = Number.isFinite(baseVal) ? Math.max(0, Math.round((baseVal - discAmount) * 100) / 100) : 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4 print:hidden">
      <div className="bg-white rounded-xl max-w-sm w-full border border-slate-200 shadow-xl overflow-hidden">
        <div className="pos-aurora-modal-header px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
            <Calculator className="w-4 h-4 text-emerald-600" />
            Calculadora rápida
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pos-aurora-modal-tabs px-3 pt-2 border-b border-slate-200 flex gap-1 bg-slate-50">
          {[
            { id: 'calc' as const, label: 'Básica' },
            { id: 'bills' as const, label: 'Conteo billetes' },
            { id: 'discount' as const, label: 'Descuento %' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              data-active={tab === t.id ? 'true' : undefined}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium border-b-2 cursor-pointer whitespace-nowrap ${
                tab === t.id
                  ? 'border-emerald-600 text-emerald-700 bg-white rounded-t'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-4 text-xs">
          {tab === 'calc' && (
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-right space-y-1">
                <input
                  type="text"
                  value={expr}
                  onChange={(e) => setExpr(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      evalExpression(expr);
                    }
                  }}
                  placeholder="0"
                  className="w-full text-right bg-transparent font-mono text-sm text-slate-700 focus:outline-none"
                />
                <p className="font-mono text-xl font-bold text-slate-900 tabular-nums min-h-[28px]">
                  {result || (expr ? '' : '0')}
                </p>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {['C', '(', ')', '/'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      if (k === 'C') {
                        setExpr('');
                        setResult('');
                      } else appendToken(k);
                    }}
                    className="py-2.5 rounded-lg border border-slate-200 bg-slate-100 font-mono font-semibold text-slate-800 hover:bg-slate-200 cursor-pointer"
                  >
                    {k}
                  </button>
                ))}
                {['7', '8', '9', '*'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => appendToken(k)}
                    className={`py-2.5 rounded-lg border font-mono font-semibold cursor-pointer ${
                      k === '*'
                        ? 'border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200'
                        : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    {k === '*' ? '×' : k}
                  </button>
                ))}
                {['4', '5', '6', '-'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => appendToken(k)}
                    className={`py-2.5 rounded-lg border font-mono font-semibold cursor-pointer ${
                      k === '-'
                        ? 'border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200'
                        : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    {k}
                  </button>
                ))}
                {['1', '2', '3', '+'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => appendToken(k)}
                    className={`py-2.5 rounded-lg border font-mono font-semibold cursor-pointer ${
                      k === '+'
                        ? 'border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200'
                        : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    {k}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => appendToken('0')}
                  className="py-2.5 rounded-lg border border-slate-200 bg-white font-mono font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => appendToken('.')}
                  className="py-2.5 rounded-lg border border-slate-200 bg-white font-mono font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer"
                >
                  .
                </button>
                <button
                  type="button"
                  onClick={() => setExpr((prev) => prev.slice(0, -1))}
                  className="py-2.5 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-700 hover:bg-slate-50 cursor-pointer"
                  aria-label="Borrar último dígito"
                >
                  <Delete className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => evalExpression(expr)}
                  className="py-2.5 rounded-lg bg-emerald-600 font-mono font-bold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  =
                </button>
              </div>
              {cartTotal > 0 && (
                <button
                  type="button"
                  onClick={() => setExpr(String(cartTotal))}
                  className="w-full py-1.5 text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
                >
                  Cargar total del carrito ({formatPEN(cartTotal)})
                </button>
              )}
            </div>
          )}

          {tab === 'bills' && (
            <div className="space-y-3">
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {PEN_DENOMINATIONS.map((d) => {
                  const qty = Math.max(0, Math.floor(Number(counts[String(d)]) || 0));
                  return (
                    <div key={d} className="px-3 py-1.5 flex items-center justify-between gap-2 bg-white">
                      <span className="font-mono text-slate-700 inline-flex items-center gap-1.5 min-w-[70px]">
                        <Banknote className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        S/ {d >= 1 ? d.toFixed(0) : d.toFixed(2)}
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={counts[String(d)] ?? ''}
                        onChange={(e) => setCounts((prev) => ({ ...prev, [String(d)]: e.target.value }))}
                        placeholder="0"
                        className="w-16 px-2 py-1 border border-slate-300 rounded font-mono text-right"
                      />
                      <span className="font-mono text-slate-900 tabular-nums text-right min-w-[72px]">
                        {formatPEN(qty * d)}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div>
                  <p className="text-[11px] text-slate-500">Total contado</p>
                  <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {formatPEN(billTotal)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCounts({})}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Limpiar
                </button>
              </div>
            </div>
          )}

          {tab === 'discount' && (
            <div className="space-y-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Monto base (vacío = total carrito {formatPEN(cartTotal)})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={discBase}
                  onChange={(e) => setDiscBase(e.target.value)}
                  placeholder={String(cartTotal || 0)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Descuento (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={discPct}
                  onChange={(e) => setDiscPct(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[5, 10, 15, 20, 25, 30].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setDiscPct(String(p))}
                    className="px-2.5 py-1 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 font-mono text-[11px] cursor-pointer"
                  >
                    {p}%
                  </button>
                ))}
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 font-mono tabular-nums">
                <div className="flex justify-between text-slate-600">
                  <span>Rebaja:</span>
                  <span>-{formatPEN(discAmount)}</span>
                </div>
                <div className="flex justify-between text-base font-bold text-slate-900 pt-1 border-t border-slate-200">
                  <span>Total final:</span>
                  <span>{formatPEN(discFinal)}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface PosShortcutsHelpModalProps {
  open: boolean;
  shortcuts: PosShortcutsConfig;
  onOpenPrefs: () => void;
  onClose: () => void;
}

export function PosShortcutsHelpModal({
  open,
  shortcuts,
  onOpenPrefs,
  onClose,
}: PosShortcutsHelpModalProps) {
  if (!open) return null;

  const rows = [
    { key: shortcuts.focusSearch, label: 'Enfocar buscador de productos' },
    { key: shortcuts.openCheckout, label: 'Abrir ventana de cobro' },
    { key: shortcuts.holdOrder, label: 'Dejar venta en espera / proforma' },
    { key: shortcuts.clearCart, label: 'Vaciar carrito actual' },
    { key: shortcuts.lastReceipt, label: 'Ver / reimprimir último comprobante' },
    { key: shortcuts.toggleCalc, label: 'Abrir / cerrar calculadora rápida' },
    { key: shortcuts.toggleHelp, label: 'Mostrar / ocultar esta guía' },
    { key: 'Enter', label: 'En buscador: agrega coincidencia exacta o única' },
    { key: 'Esc', label: 'En buscador: limpia el texto escrito' },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4 print:hidden">
      <div className="bg-white rounded-xl max-w-md w-full border border-slate-200 shadow-xl overflow-hidden">
        <div className="pos-aurora-modal-header px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
            <Keyboard className="w-4 h-4 text-emerald-600" />
            Atajos de teclado del POS
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 divide-y divide-slate-100 text-xs">
          {rows.map((r, i) => (
            <div key={i} className="py-2 flex items-center justify-between gap-3">
              <span className="text-slate-700">{r.label}</span>
              <kbd className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-mono text-[11px] font-semibold text-slate-800 whitespace-nowrap shrink-0">
                {r.key}
              </kbd>
            </div>
          ))}
        </div>
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenPrefs();
            }}
            className="text-xs font-medium text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
          >
            Personalizar atajos
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

interface PosVisualLockOverlayProps {
  locked: boolean;
  cashierName: string;
  registerCode: string;
  uid?: string;
  pinRequired?: boolean;
  pinHash?: string;
  onUnlock: () => void;
  onOpenPinSettings?: () => void;
  onLogout?: () => void;
}

export function PosVisualLockOverlay({
  locked,
  cashierName,
  registerCode,
  uid,
  pinRequired = false,
  pinHash = '',
  onUnlock,
  onOpenPinSettings,
  onLogout,
}: PosVisualLockOverlayProps) {
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!locked) {
      setPinInput('');
      setPinError('');
      setChecking(false);
      return;
    }
    if (pinRequired) {
      const t = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(t);
    }
  }, [locked, pinRequired]);

  if (!locked) return null;

  const isPinActive = pinRequired && Boolean(pinHash);

  const handleSubmitPin = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isPinActive) {
      onUnlock();
      return;
    }
    const clean = pinInput.replace(/\D/g, '');
    if (clean.length < 4) {
      setPinError('Ingresa tu PIN de 4 a 6 dígitos.');
      return;
    }
    setChecking(true);
    setPinError('');
    try {
      const ok = await verifyPosLockPin(clean, pinHash, uid);
      if (ok) {
        setPinInput('');
        setPinError('');
        onUnlock();
      } else {
        setPinError('PIN incorrecto. Inténtalo nuevamente.');
        setPinInput('');
        inputRef.current?.focus();
      }
    } finally {
      setChecking(false);
    }
  };

  const appendDigit = (digit: string) => {
    setPinError('');
    setPinInput((prev) => (prev.length >= 6 ? prev : prev + digit));
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4 print:hidden">
      <div className="bg-white rounded-xl max-w-sm w-full p-6 border border-slate-200 shadow-2xl text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-slate-800">
          <Lock className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900">Pantalla de caja bloqueada</h2>
          <p className="text-xs text-slate-500">
            {cashierName} {registerCode ? `· ${registerCode}` : ''}
          </p>
          <p className="text-[11px] text-slate-400">
            Pantalla en pausa — tu turno y tu carrito siguen intactos.
          </p>
        </div>

        {isPinActive ? (
          <form onSubmit={(e) => void handleSubmitPin(e)} className="space-y-3 text-left">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1.5 text-center">
                Ingresa tu PIN para desbloquear
              </label>
              <input
                ref={inputRef}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={pinInput}
                onChange={(e) => {
                  setPinError('');
                  setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                }}
                placeholder="••••"
                className={`w-full px-3 py-2.5 text-center text-lg font-mono tracking-[0.5em] bg-slate-50 text-slate-900 border rounded-lg focus:outline-none focus:ring-2 ${
                  pinError
                    ? 'border-red-400 focus:ring-red-200'
                    : 'border-slate-300 focus:ring-emerald-200 focus:border-emerald-500'
                }`}
              />
              {pinError && (
                <p className="text-[11px] text-red-600 font-medium text-center mt-1.5">{pinError}</p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => appendDigit(d)}
                  className="py-2 rounded-lg border border-slate-200 bg-white text-sm font-mono font-semibold text-slate-800 hover:bg-slate-50 active:bg-slate-100 cursor-pointer"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPinInput('');
                  setPinError('');
                  inputRef.current?.focus();
                }}
                className="py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Limpiar
              </button>
              <button
                type="button"
                onClick={() => appendDigit('0')}
                className="py-2 rounded-lg border border-slate-200 bg-white text-sm font-mono font-semibold text-slate-800 hover:bg-slate-50 active:bg-slate-100 cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => {
                  setPinInput((prev) => prev.slice(0, -1));
                  setPinError('');
                  inputRef.current?.focus();
                }}
                className="py-2 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Borrar último dígito"
              >
                <Delete className="w-4 h-4" />
              </button>
            </div>

            <button
              type="submit"
              disabled={checking || pinInput.length < 4}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Unlock className="w-4 h-4" />
              {checking ? 'Verificando...' : 'Desbloquear pantalla'}
            </button>

            {onLogout && (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 underline cursor-pointer"
                >
                  <LogOut className="w-3 h-3" />
                  ¿Olvidaste tu PIN? Cerrar sesión
                </button>
              </div>
            )}
          </form>
        ) : (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={onUnlock}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer"
            >
              <Unlock className="w-4 h-4" />
              Desbloquear pantalla
            </button>
            {onOpenPinSettings && (
              <button
                type="button"
                onClick={() => {
                  onUnlock();
                  onOpenPinSettings();
                }}
                className="text-[11px] text-slate-500 hover:text-emerald-700 underline cursor-pointer"
              >
                Configurar PIN de bloqueo en Ajustes POS
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
