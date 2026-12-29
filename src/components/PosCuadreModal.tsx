import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Download,
  History,
  Lock,
  Printer,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { extractReadableError, formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import {
  computePosCuadreAnalysis,
  computeTotalSalesGross,
  deletePosLocalCuadre,
  downloadPosCuadrePdf,
  formatCuadreSigned,
  loadPosLocalCuadres,
  savePosLocalCuadre,
  shortCuadreChannelLabel,
  type CuadrePrintFormat,
  type PosCuadreMovementItem,
  type PosLocalCuadreRecord,
} from '../lib/posLocalCuadre.ts';
import { fetchCashMovementsBySessionId, fetchSalesBySessionId } from '../services/erpStage4Service.ts';
import type { Branch, CashRegister, CashSession, CompanySettings } from '../types/erp.ts';

interface PosCuadreModalProps {
  open: boolean;
  uid?: string;
  cashierName: string;
  isAdminUser: boolean;
  branchScope: string[];
  branch: Branch | null;
  register: CashRegister | null;
  session: CashSession | null;
  recentClosedSessions?: CashSession[];
  company: Omit<CompanySettings, 'updatedByUid' | 'updatedAt'>;
  onClose: () => void;
  onProceedToCloseShift?: (declaredCash: number, notes: string) => void;
}

const PEN_DENOMINATIONS = [200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function PosCuadreModal({
  open,
  uid,
  cashierName,
  isAdminUser,
  branchScope,
  branch,
  register,
  session,
  recentClosedSessions = [],
  company,
  onClose,
  onProceedToCloseShift,
}: PosCuadreModalProps) {
  const [tab, setTab] = useState<'form' | 'receipt' | 'history'>('form');
  const [printFormat, setPrintFormat] = useState<CuadrePrintFormat>('ticket80');
  const [loadingSystem, setLoadingSystem] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Datos autorrellenados del sistema
  const [salesCount, setSalesCount] = useState(0);
  const [cashSalesSystem, setCashSalesSystem] = useState(0);
  const [yapeOnlySystem, setYapeOnlySystem] = useState(0);
  const [otherDigitalSystem, setOtherDigitalSystem] = useState(0);
  const [tarjetaDebitoSystem, setTarjetaDebitoSystem] = useState(0);
  const [tarjetaCreditoSystem, setTarjetaCreditoSystem] = useState(0);
  const [cashInSystem, setCashInSystem] = useState(0);
  const [cashOutSystem, setCashOutSystem] = useState(0);
  const [efectivoSystem, setEfectivoSystem] = useState(0);
  const [movements, setMovements] = useState<PosCuadreMovementItem[]>([]);
  const [showMovDetails, setShowMovDetails] = useState(false);

  // Campos reales que llena el cajero
  const [efectivoRealInput, setEfectivoRealInput] = useState('');
  const [yapeRealInput, setYapeRealInput] = useState('');
  const [tarjetaRealInput, setTarjetaRealInput] = useState('');
  const [posBatchNumber, setPosBatchNumber] = useState('');
  const [notes, setNotes] = useState('');

  // Conteo guiado de billetes/monedas (opcional)
  const [showBillCounter, setShowBillCounter] = useState(false);
  const [billCounts, setBillCounts] = useState<Record<string, string>>({});

  // Historial local (localStorage)
  const [history, setHistory] = useState<PosLocalCuadreRecord[]>([]);
  const [activeRecord, setActiveRecord] = useState<PosLocalCuadreRecord | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');

  const selectableSessions = useMemo(() => {
    const list: CashSession[] = [];
    const seen = new Set<string>();
    if (session) {
      list.push(session);
      seen.add(session.id);
    }
    for (const s of recentClosedSessions) {
      if (!seen.has(s.id)) {
        list.push(s);
        seen.add(s.id);
      }
    }
    return list;
  }, [session, recentClosedSessions]);

  const effectiveSession = useMemo(() => {
    if (selectedSessionId) {
      const found = selectableSessions.find((s) => s.id === selectedSessionId);
      if (found) return found;
    }
    return session ?? selectableSessions[0] ?? null;
  }, [selectedSessionId, selectableSessions, session]);

  const isClosedSession = effectiveSession?.status === 'closed';

  const loadSnapshotFromSystem = async (targetSession: CashSession) => {
    setLoadingSystem(true);
    setLoadError('');
    try {
      const [salesRes, movRes] = await Promise.allSettled([
        fetchSalesBySessionId({
          sessionId: targetSession.id,
          branchCode: targetSession.branchCode,
          isAdminUser,
          branchScope,
        }),
        fetchCashMovementsBySessionId({
          sessionId: targetSession.id,
          branchCode: targetSession.branchCode,
          isAdminUser,
          branchScope,
        }),
      ]);

      const errs: string[] = [];
      const salesList = salesRes.status === 'fulfilled' ? salesRes.value : [];
      if (salesRes.status === 'rejected') {
        errs.push(extractReadableError(salesRes.reason));
      }
      const movList = movRes.status === 'fulfilled' ? movRes.value : [];
      if (movRes.status === 'rejected') {
        errs.push(extractReadableError(movRes.reason));
      }
      if (errs.length > 0) {
        setLoadError(errs.join(' · '));
      }

      const completed = salesList.filter((s) => s.status === 'completed');
      let eff = 0;
      let yape = 0;
      let otherDig = 0;
      let debit = 0;
      let credit = 0;
      for (const s of completed) {
        for (const p of s.payments) {
          if (p.method === 'efectivo') eff = round2(eff + p.amount);
          else if (p.method === 'yape') yape = round2(yape + p.amount);
          else if (p.method === 'tarjeta_debito') debit = round2(debit + p.amount);
          else if (p.method === 'tarjeta_credito') credit = round2(credit + p.amount);
          else otherDig = round2(otherDig + p.amount);
        }
      }

      const activeMovList = movList.filter((m) => m.status !== 'voided');

      const movItems: PosCuadreMovementItem[] = activeMovList.map((m) => ({
        id: m.id,
        type: m.type,
        amount: m.amount,
        reason: m.reason,
        actorName: m.actorName,
        createdAtLabel: formatLimaDateTime(m.createdAt),
      }));

      const movIn = round2(
        activeMovList.filter((m) => m.type === 'income').reduce((a, m) => a + m.amount, 0)
      );
      const movOut = round2(
        activeMovList.filter((m) => m.type === 'withdrawal').reduce((a, m) => a + m.amount, 0)
      );

      setSalesCount(completed.length || targetSession.salesCount || 0);
      // Si la consulta de ventas falló o vino vacía mientras el turno sí registra ventas, usar totales de sesión
      const hasSales = salesRes.status === 'fulfilled' && completed.length > 0;
      const finalCashSales = hasSales ? eff : round2(targetSession.cashSalesTotal);
      const finalYape = hasSales ? yape : round2(targetSession.digitalSalesTotal);
      const finalOtherDig = hasSales ? otherDig : 0;
      const finalDebit = hasSales ? debit : 0;
      const finalCredit = hasSales ? credit : round2(targetSession.cardSalesTotal);
      const finalIn = movRes.status === 'fulfilled' && movList.length > 0 ? movIn : round2(targetSession.cashInTotal);
      const finalOut = movRes.status === 'fulfilled' && movList.length > 0 ? movOut : round2(targetSession.cashOutTotal);

      setCashSalesSystem(finalCashSales);
      setYapeOnlySystem(finalYape);
      setOtherDigitalSystem(finalOtherDig);
      setTarjetaDebitoSystem(finalDebit);
      setTarjetaCreditoSystem(finalCredit);
      setCashInSystem(finalIn);
      setCashOutSystem(finalOut);
      setEfectivoSystem(
        round2(targetSession.openingAmount + finalCashSales + finalIn - finalOut)
      );
      setMovements(movItems);
    } catch (err) {
      setLoadError(extractReadableError(err));
      setSalesCount(targetSession.salesCount || 0);
      setCashSalesSystem(round2(targetSession.cashSalesTotal));
      setYapeOnlySystem(round2(targetSession.digitalSalesTotal));
      setOtherDigitalSystem(0);
      setTarjetaDebitoSystem(0);
      setTarjetaCreditoSystem(round2(targetSession.cardSalesTotal));
      setCashInSystem(round2(targetSession.cashInTotal));
      setCashOutSystem(round2(targetSession.cashOutTotal));
      setEfectivoSystem(round2(targetSession.expectedCash));
      setMovements([]);
    } finally {
      setLoadingSystem(false);
    }
  };

  const resetFormForSession = (targetSession: CashSession) => {
    setFeedback('');
    setLoadError('');
    setEfectivoRealInput(
      targetSession.status === 'closed' && targetSession.declaredCash > 0
        ? String(round2(targetSession.declaredCash))
        : ''
    );
    setYapeRealInput('');
    setTarjetaRealInput('');
    setPosBatchNumber('');
    setNotes(targetSession.status === 'closed' ? targetSession.closingNotes || '' : '');
    setBillCounts({});
    setShowBillCounter(false);
    setShowMovDetails(false);
    void loadSnapshotFromSystem(targetSession);
  };

  useEffect(() => {
    if (!open) return;
    setFeedback('');
    setLoadError('');
    const saved = loadPosLocalCuadres(uid);
    setHistory(saved);
    const defaultSession = session ?? recentClosedSessions[0] ?? null;
    if (defaultSession) {
      setSelectedSessionId(defaultSession.id);
      setTab('form');
      resetFormForSession(defaultSession);
    } else {
      setSelectedSessionId('');
      setTab('history');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session?.id, uid]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || tab !== 'receipt' || typeof document === 'undefined') return;
    const styleId = 'erp-pos-cuadre-print-page-rule';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    if (printFormat === 'ticket58') {
      styleEl.textContent =
        '@media print { @page { size: 58mm auto; margin: 1.5mm 2.2mm; } body, #root { width: 100% !important; max-width: 100% !important; } }';
    } else if (printFormat === 'ticket80') {
      styleEl.textContent =
        '@media print { @page { size: 80mm auto; margin: 2mm 3mm; } body, #root { width: 100% !important; max-width: 100% !important; } }';
    } else {
      styleEl.textContent =
        '@media print { @page { size: A4 portrait; margin: 10mm; } }';
    }
    return () => {
      if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
    };
  }, [open, tab, printFormat]);

  const yapeSystem = useMemo(
    () => round2(yapeOnlySystem + otherDigitalSystem),
    [yapeOnlySystem, otherDigitalSystem]
  );
  const tarjetaSystem = useMemo(
    () => round2(tarjetaDebitoSystem + tarjetaCreditoSystem),
    [tarjetaDebitoSystem, tarjetaCreditoSystem]
  );
  const totalSalesGrossSystem = useMemo(
    () => round2(cashSalesSystem + yapeSystem + tarjetaSystem),
    [cashSalesSystem, yapeSystem, tarjetaSystem]
  );

  const hasAnyRealInput =
    efectivoRealInput.trim() !== '' ||
    yapeRealInput.trim() !== '' ||
    tarjetaRealInput.trim() !== '';

  const analysis = useMemo(
    () =>
      computePosCuadreAnalysis({
        efectivoSystem,
        yapeSystem,
        tarjetaSystem,
        efectivoReal: efectivoRealInput.trim() === '' ? 0 : Number(efectivoRealInput) || 0,
        yapeReal: yapeRealInput.trim() === '' ? 0 : Number(yapeRealInput) || 0,
        tarjetaReal: tarjetaRealInput.trim() === '' ? 0 : Number(tarjetaRealInput) || 0,
      }),
    [efectivoSystem, yapeSystem, tarjetaSystem, efectivoRealInput, yapeRealInput, tarjetaRealInput]
  );

  const billTotal = useMemo(
    () =>
      round2(
        PEN_DENOMINATIONS.reduce((acc, d) => {
          const qty = Math.max(0, Math.floor(Number(billCounts[String(d)]) || 0));
          return acc + qty * d;
        }, 0)
      ),
    [billCounts]
  );

  if (!open) return null;

  const buildCurrentRecord = (): PosLocalCuadreRecord | null => {
    if (!effectiveSession) return null;
    const now = new Date();
    const savedAtLabel = now.toLocaleString('es-PE', {
      timeZone: 'America/Lima',
      dateStyle: 'short',
      timeStyle: 'short',
    });
    return {
      id: `cuadre_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      savedAtIso: now.toISOString(),
      savedAtLabel,
      sessionId: effectiveSession.id,
      branchCode: effectiveSession.branchCode,
      branchName:
        effectiveSession.branchId === branch?.id
          ? branch?.name || effectiveSession.branchCode
          : effectiveSession.branchCode,
      registerCode: effectiveSession.registerCode,
      registerName:
        effectiveSession.registerId === register?.id
          ? register?.name || effectiveSession.registerName
          : effectiveSession.registerName,
      cashierUid: effectiveSession.openedByUid || uid || '',
      cashierName: effectiveSession.openedByName || cashierName,
      companyBusinessName: company.businessName,
      companyTradeName: company.tradeName || company.businessName,
      companyRuc: company.ruc,
      companyAddress: branch?.address || company.fiscalAddress || '',
      companyPhone: company.phone || '',
      openedAtLabel: formatLimaDateTime(effectiveSession.openedAt),
      salesCount,
      openingAmount: round2(effectiveSession.openingAmount),
      cashSalesSystem,
      cashInSystem,
      cashOutSystem,
      efectivoSystem,
      yapeOnlySystem,
      otherDigitalSystem,
      yapeSystem,
      tarjetaDebitoSystem,
      tarjetaCreditoSystem,
      tarjetaSystem,
      efectivoReal: round2(Number(efectivoRealInput) || 0),
      yapeReal: round2(Number(yapeRealInput) || 0),
      tarjetaReal: round2(Number(tarjetaRealInput) || 0),
      rows: analysis.rows,
      totalSystem: analysis.totalSystem,
      totalReal: analysis.totalReal,
      netDifference: analysis.netDifference,
      crossAlerts: analysis.crossAlerts,
      posBatchNumber: posBatchNumber.trim(),
      notes: notes.trim(),
      movements,
    };
  };

  const handleSaveAndPreview = () => {
    const rec = buildCurrentRecord();
    if (!rec) return;
    const updated = savePosLocalCuadre(uid, rec);
    setHistory(updated);
    setActiveRecord(rec);
    setTab('receipt');
    setFeedback('Cuadre guardado localmente en este navegador.');
  };

  const handleDeleteHistory = (id: string) => {
    const updated = deletePosLocalCuadre(uid, id);
    setHistory(updated);
    if (activeRecord?.id === id) setActiveRecord(null);
  };

  const isTicket = printFormat === 'ticket80' || printFormat === 'ticket58';
  const is58 = printFormat === 'ticket58';

  const receiptMetrics = (() => {
    if (!activeRecord) {
      return {
        netMov: 0,
        totalSalesGross: 0,
        maxAmtLen: 6,
        lblPct: 30,
        numPct: 23.33,
        tableTextClass: 'text-[10.5px]',
        cellPadClass: 'px-1.5',
      };
    }
    const netMov = round2(activeRecord.cashInSystem - activeRecord.cashOutSystem);
    const totalSalesGross = computeTotalSalesGross(activeRecord);
    const maxAmtLen = Math.max(
      ...[
        ...activeRecord.rows.flatMap((r) => [
          r.systemAmount.toFixed(2),
          r.realAmount.toFixed(2),
          formatCuadreSigned(r.difference),
        ]),
        activeRecord.totalSystem.toFixed(2),
        activeRecord.totalReal.toFixed(2),
        formatCuadreSigned(activeRecord.netDifference),
        formatCuadreSigned(netMov),
      ].map((s) => s.length)
    );
    const numPct = maxAmtLen >= 10 ? 26.5 : maxAmtLen >= 8 ? 25 : 23;
    const lblPct = 100 - numPct * 3;
    const tableTextClass = is58
      ? maxAmtLen >= 10
        ? 'text-[7.5px]'
        : maxAmtLen >= 8
          ? 'text-[8.5px]'
          : 'text-[9px]'
      : isTicket
        ? maxAmtLen >= 10
          ? 'text-[8.5px]'
          : maxAmtLen >= 8
            ? 'text-[9.5px]'
            : 'text-[10px]'
        : maxAmtLen >= 11
          ? 'text-[10.5px]'
          : 'text-xs';
    const cellPadClass = is58 ? 'px-0.5' : maxAmtLen >= 10 ? 'px-1' : 'px-1.5';
    return { netMov, totalSalesGross, maxAmtLen, lblPct, numPct, tableTextClass, cellPadClass };
  })();

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-5 print:static print:inset-auto print:bg-transparent print:p-0 print:block">
      <div
        className={`print-modal-card bg-white rounded-xl border border-slate-200 w-full flex flex-col max-h-[92vh] shadow-2xl overflow-hidden text-slate-900 print:block print:bg-white print:w-full print:max-w-none print:max-h-none print:border-0 print:shadow-none print:rounded-none print:overflow-visible ${
          tab === 'receipt' && isTicket ? 'max-w-xl' : 'max-w-3xl'
        }`}
      >
        {/* Cabecera */}
        <div className="pos-aurora-modal-header px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
              Cuadre de Caja {effectiveSession ? `· ${effectiveSession.registerCode}` : ''}
            </h2>
            <p className="text-[11px] text-slate-500">
              Guardado local en este navegador · No consume datos de Firebase
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="pos-aurora-modal-tabs p-1 rounded-full flex items-center gap-1">
              {effectiveSession && (
                <button
                  type="button"
                  data-active={tab === 'form' ? 'true' : undefined}
                  onClick={() => {
                    setFeedback('');
                    setTab('form');
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    tab === 'form'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {isClosedSession ? 'Cuadrar turno' : 'Cuadre actual'}
                </button>
              )}
              {activeRecord && (
                <button
                  type="button"
                  data-active={tab === 'receipt' ? 'true' : undefined}
                  onClick={() => setTab('receipt')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    tab === 'receipt'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Comprobante
                </button>
              )}
              <button
                type="button"
                data-active={tab === 'history' ? 'true' : undefined}
                onClick={() => {
                  setHistory(loadPosLocalCuadres(uid));
                  setTab('history');
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                  tab === 'history'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                Historial ({history.length})
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Cerrar cuadre de caja"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Contenido */}
        <div className="overflow-y-auto flex-1 p-4 sm:p-5 space-y-4 text-xs print:overflow-visible print:p-0 print:bg-white">
          {feedback && (
            <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 print:hidden">
              {feedback}
            </div>
          )}

          {loadError && (
            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 print:hidden">
              No se pudo actualizar el detalle completo ({loadError}). Se muestran los totales actuales de la sesión.
            </div>
          )}

          {/* TAB 1: CUADRE ACTUAL O TURNO CERRADO */}
          {tab === 'form' && effectiveSession && (
            <div className="space-y-4">
              {(selectableSessions.length > 1 || isClosedSession) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold shrink-0 ${
                        isClosedSession
                          ? 'bg-amber-100 text-amber-900 border border-amber-300'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      }`}
                    >
                      {isClosedSession ? (
                        <>
                          <Lock className="w-3 h-3" />
                          Turno cerrado
                        </>
                      ) : (
                        'Turno abierto'
                      )}
                    </span>
                    <span className="text-[11px] text-amber-950 truncate">
                      {isClosedSession
                        ? 'Puedes generar y guardar el cuadre/comprobante aunque la caja ya esté cerrada.'
                        : 'También puedes seleccionar un turno cerrado anterior para cuadrar.'}
                    </span>
                  </div>
                  {selectableSessions.length > 1 && (
                    <select
                      aria-label="Seleccionar turno para cuadrar"
                      value={effectiveSession.id}
                      onChange={(e) => {
                        const chosen = selectableSessions.find((s) => s.id === e.target.value);
                        if (!chosen) return;
                        setSelectedSessionId(chosen.id);
                        resetFormForSession(chosen);
                      }}
                      className="text-[11px] font-medium bg-white text-slate-800 border border-amber-300 rounded-lg px-2.5 py-1.5 max-w-full sm:max-w-xs cursor-pointer"
                    >
                      {selectableSessions.map((s) => {
                        const statusLbl = s.status === 'open' ? 'Abierto' : 'Cerrado';
                        const dateLbl = formatLimaDateTime(s.closedAt ?? s.openedAt);
                        return (
                          <option key={s.id} value={s.id}>
                            {s.registerCode} · {statusLbl} · {dateLbl} · {formatPEN(s.salesTotal)}
                          </option>
                        );
                      })}
                    </select>
                  )}
                </div>
              )}

              {/* BLOQUE 1: DATOS DEL SISTEMA (AUTORRELLENADO) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-800">
                      1. Montos del Sistema (automático)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {isClosedSession
                        ? `Turno cerrado · Apertura ${formatLimaDateTime(effectiveSession.openedAt)} · Cierre ${formatLimaDateTime(effectiveSession.closedAt)} · ${salesCount} venta(s)`
                        : `Turno abierto desde ${formatLimaDateTime(effectiveSession.openedAt)} · ${salesCount} venta(s)`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadSnapshotFromSystem(effectiveSession)}
                    disabled={loadingSystem}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingSystem ? 'animate-spin' : ''}`} />
                    Actualizar
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="bg-white rounded-lg border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500">Efectivo Sistema</p>
                    <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                      {formatPEN(efectivoSystem)}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-0.5 tabular-nums leading-tight">
                      Fondo {formatPEN(effectiveSession.openingAmount)} + Vta {formatPEN(cashSalesSystem)}
                      {cashInSystem > 0 ? ` + Ing ${formatPEN(cashInSystem)}` : ''}
                      {cashOutSystem > 0 ? ` - Ret ${formatPEN(cashOutSystem)}` : ''}
                    </p>
                  </div>

                  <div className="bg-white rounded-lg border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500">Yape Sistema</p>
                    <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                      {formatPEN(yapeSystem)}
                    </p>
                    {otherDigitalSystem > 0 && (
                      <p className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                        Yape {formatPEN(yapeOnlySystem)} + Otros dig. {formatPEN(otherDigitalSystem)}
                      </p>
                    )}
                  </div>

                  <div className="bg-white rounded-lg border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500">Tarjeta Déb. / Créd.</p>
                    <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                      {formatPEN(tarjetaSystem)}
                    </p>
                    {(tarjetaDebitoSystem > 0 || tarjetaCreditoSystem > 0) && (
                      <p className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                        Déb {formatPEN(tarjetaDebitoSystem)} · Créd {formatPEN(tarjetaCreditoSystem)}
                      </p>
                    )}
                  </div>

                  <div className="bg-white rounded-lg border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500">Movimientos ({movements.length})</p>
                    <p className="mt-1 font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                      +{formatPEN(cashInSystem)} ing.
                    </p>
                    <p className="font-mono text-xs font-semibold text-rose-700 tabular-nums">
                      -{formatPEN(cashOutSystem)} ret./gasto
                    </p>
                  </div>
                </div>

                <div className="bg-white rounded-lg border border-slate-300 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      Total General del Sistema (a cuadrar)
                    </p>
                    <p className="text-[10.5px] text-slate-500 tabular-nums">
                      Total cobrado en ventas: <strong>{formatPEN(totalSalesGrossSystem)}</strong>
                      {effectiveSession.openingAmount > 0 ? ` + Fondo ${formatPEN(effectiveSession.openingAmount)}` : ''}
                      {cashInSystem > 0 ? ` + Ing ${formatPEN(cashInSystem)}` : ''}
                      {cashOutSystem > 0 ? ` − Ret ${formatPEN(cashOutSystem)}` : ''}
                    </p>
                  </div>
                  <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {formatPEN(analysis.totalSystem)}
                  </p>
                </div>

                {movements.length > 0 && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowMovDetails((v) => !v)}
                      className="text-[11px] font-medium text-emerald-700 hover:underline cursor-pointer"
                    >
                      {showMovDetails ? 'Ocultar detalle de movimientos' : `Ver detalle de movimientos (${movements.length})`}
                    </button>
                    {showMovDetails && (
                      <div className="mt-2 max-h-36 overflow-y-auto bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
                        {movements.map((m) => (
                          <div key={m.id} className="px-3 py-1.5 flex items-start justify-between gap-2 text-[11px]">
                            <div className="min-w-0">
                              <p className="font-medium text-slate-800 break-words">{m.reason}</p>
                              <p className="text-[10px] text-slate-400">
                                {m.type === 'income' ? 'Ingreso' : 'Retiro / Gasto'} · {m.createdAtLabel} · {m.actorName}
                              </p>
                            </div>
                            <span
                              className={`font-mono font-semibold shrink-0 tabular-nums ${
                                m.type === 'income' ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {m.type === 'income' ? '+' : '-'}{formatPEN(m.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* BLOQUE 2: DATOS REALES */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-800">
                    2. Ingresa tus montos reales
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowBillCounter((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                    {showBillCounter ? 'Ocultar conteo' : 'Contar billetes / monedas'}
                  </button>
                </div>

                {showBillCounter && (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {PEN_DENOMINATIONS.map((d) => (
                        <label key={d} className="flex items-center justify-between gap-1.5 bg-white px-2 py-1 rounded border border-slate-200">
                          <span className="font-mono text-[11px] text-slate-600 whitespace-nowrap">
                            S/ {d >= 1 ? d.toFixed(0) : d.toFixed(2)}
                          </span>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={billCounts[String(d)] ?? ''}
                            onChange={(e) =>
                              setBillCounts((prev) => ({ ...prev, [String(d)]: e.target.value }))
                            }
                            placeholder="0"
                            className="w-12 text-right font-mono text-[11px] border-b border-slate-300 focus:outline-none"
                          />
                        </label>
                      ))}
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="font-mono font-semibold text-slate-800">
                        Total contado: {formatPEN(billTotal)}
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setBillCounts({})}
                          className="text-[11px] text-slate-500 hover:text-slate-800 underline cursor-pointer"
                        >
                          Limpiar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEfectivoRealInput(billTotal.toFixed(2));
                            setShowBillCounter(false);
                          }}
                          className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 cursor-pointer"
                        >
                          Usar en Efectivo Real
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Efectivo Real (S/)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={efectivoRealInput}
                      onChange={(e) => setEfectivoRealInput(e.target.value)}
                      placeholder={efectivoSystem.toFixed(2)}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Yape Real (S/)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={yapeRealInput}
                      onChange={(e) => setYapeRealInput(e.target.value)}
                      placeholder={yapeSystem.toFixed(2)}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Tarjeta Real — Déb./Créd. (S/)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={tarjetaRealInput}
                      onChange={(e) => setTarjetaRealInput(e.target.value)}
                      placeholder={tarjetaSystem.toFixed(2)}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      N° Lote POS <span className="text-slate-400 font-normal">(opcional)</span>
                    </label>
                    <input
                      type="text"
                      value={posBatchNumber}
                      onChange={(e) => setPosBatchNumber(e.target.value)}
                      placeholder="Ej. Lote 0042"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">
                      Observaciones <span className="text-slate-400 font-normal">(opcional)</span>
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Ej. Venta marcada como Yape pero cobrada en efectivo"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              {/* BLOQUE 3: RESULTADO AUTOMÁTICO DEL CUADRE */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-800">
                    3. Resultado del cuadre (en tiempo real)
                  </h3>
                  {hasAnyRealInput && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                        Math.abs(analysis.netDifference) < 0.01
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : analysis.netDifference > 0
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                    >
                      {Math.abs(analysis.netDifference) < 0.01 ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      {Math.abs(analysis.netDifference) < 0.01
                        ? 'Cuadrado exacto'
                        : analysis.netDifference > 0
                          ? `Sobrante neto: +${formatPEN(analysis.netDifference)}`
                          : `Faltante neto: ${formatPEN(analysis.netDifference)}`}
                    </span>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50/60 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-2">Medio</th>
                        <th className="px-4 py-2 text-right">Sistema</th>
                        <th className="px-4 py-2 text-right">Real</th>
                        <th className="px-4 py-2 text-right">Diferencia</th>
                        <th className="px-4 py-2 text-right">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {analysis.rows.map((r) => (
                        <tr key={r.key}>
                          <td className="px-4 py-2 font-medium text-slate-900">{r.label}</td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {formatPEN(r.systemAmount)}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">
                            {formatPEN(r.realAmount)}
                          </td>
                          <td
                            className={`px-4 py-2 text-right font-mono tabular-nums font-semibold ${
                              r.status === 'ok'
                                ? 'text-emerald-700'
                                : r.status === 'sobra'
                                  ? 'text-sky-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {r.difference > 0 ? `+${formatPEN(r.difference)}` : formatPEN(r.difference)}
                          </td>
                          <td className="px-4 py-2 text-right font-semibold">
                            <span
                              className={
                                r.status === 'ok'
                                  ? 'text-emerald-700'
                                  : r.status === 'sobra'
                                    ? 'text-sky-700'
                                    : 'text-rose-700'
                              }
                            >
                              {r.status === 'ok' ? 'Cuadrado' : r.status === 'sobra' ? 'Sobra' : 'Falta'}
                            </span>
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-bold border-t border-slate-200">
                        <td className="px-4 py-2.5 text-slate-900">TOTAL</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatPEN(analysis.totalSystem)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatPEN(analysis.totalReal)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono tabular-nums ${
                            Math.abs(analysis.netDifference) < 0.01
                              ? 'text-emerald-700'
                              : analysis.netDifference > 0
                                ? 'text-sky-700'
                                : 'text-rose-700'
                          }`}
                        >
                          {analysis.netDifference > 0
                            ? `+${formatPEN(analysis.netDifference)}`
                            : formatPEN(analysis.netDifference)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {Math.abs(analysis.netDifference) < 0.01
                            ? 'Cuadrado'
                            : analysis.netDifference > 0
                              ? 'Sobrante'
                              : 'Faltante'}
                        </td>
                      </tr>
                      <tr className="bg-slate-100/80 font-bold border-t border-slate-300">
                        <td colSpan={3} className="px-4 py-2 text-slate-900">
                          TOTAL GENERAL (Ventas)
                        </td>
                        <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums text-slate-900">
                          {formatPEN(totalSalesGrossSystem)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {analysis.crossAlerts.length > 0 && (
                  <div className="p-3 bg-amber-50 border-t border-amber-200 space-y-1">
                    {analysis.crossAlerts.map((c, idx) => (
                      <p key={idx} className="text-[11.5px] text-amber-900 flex items-start gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-px" />
                        <span>
                          <strong>Posible cruce de {formatPEN(c.amount)}:</strong> sobra en{' '}
                          <strong>{c.overLabel}</strong> y falta en <strong>{c.shortLabel}</strong>.
                          Revisa si un cobro se registró con el medio de pago equivocado.
                        </span>
                      </p>
                    ))}
                  </div>
                )}
              </div>

              {/* Acciones */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <div className="flex flex-wrap gap-2">
                  {onProceedToCloseShift && !isClosedSession && (
                    <button
                      type="button"
                      onClick={() => {
                        const rec = buildCurrentRecord();
                        if (rec) {
                          const updated = savePosLocalCuadre(uid, rec);
                          setHistory(updated);
                        }
                        onClose();
                        onProceedToCloseShift(
                          efectivoRealInput.trim() === '' ? efectivoSystem : round2(Number(efectivoRealInput) || 0),
                          notes.trim()
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 font-medium hover:bg-amber-100 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      Guardar e ir a cerrar caja
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleSaveAndPreview}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    Guardar cuadre y ver comprobante
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: COMPROBANTE IMPRIMIBLE */}
          {tab === 'receipt' && activeRecord && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                <div className="flex items-center gap-1.5">
                  {(['ticket80', 'ticket58', 'a4'] as CuadrePrintFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setPrintFormat(fmt)}
                      className={`px-2.5 py-1.5 rounded-md border text-xs font-medium cursor-pointer ${
                        printFormat === fmt
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {fmt === 'ticket80' ? 'Ticket 80mm' : fmt === 'ticket58' ? 'Ticket 58mm' : 'PDF / A4'}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadPosCuadrePdf(activeRecord, printFormat)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Descargar PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Imprimir
                  </button>
                </div>
              </div>

              <div className="bg-slate-100/70 p-3 sm:p-5 rounded-lg print:bg-white print:p-0">
                <div
                  className={`thermal-receipt-sheet w-full mx-auto bg-white text-black border border-slate-300 rounded-lg shadow-sm font-mono space-y-2.5 print:w-full print:max-w-full print:mx-0 print:border-0 print:rounded-none print:shadow-none print:overflow-visible print:font-semibold ${
                    isTicket
                      ? is58
                        ? 'max-w-[250px] p-2.5 text-[10px] leading-snug print:px-[0.8mm] print:py-[1mm] print:text-[8.8px]'
                        : 'max-w-[330px] p-3.5 text-[11px] leading-snug print:px-[1mm] print:py-[1mm] print:text-[9.8px]'
                      : 'max-w-2xl p-6 text-xs leading-normal font-sans print:p-0 print:text-[11px]'
                  }`}
                >
                  <div className="text-center border-b-2 border-black pb-2 space-y-0.5">
                    <p className="font-bold uppercase text-xs">{activeRecord.companyTradeName}</p>
                    <p className="font-bold text-[11px]">RUC: {activeRecord.companyRuc}</p>
                    {activeRecord.companyAddress && (
                      <p className="text-[10px]">{activeRecord.companyAddress}</p>
                    )}
                    <div className="thermal-inverted-band bg-black text-white rounded print:rounded-none py-1 px-2 mt-1.5">
                      <p className="font-bold text-[11px] uppercase tracking-wide">
                        Comprobante de Cuadre de Caja
                      </p>
                    </div>
                  </div>

                  <div className="space-y-0.5 break-words">
                    <p><span className="font-bold">Sede:</span> {activeRecord.branchName}</p>
                    <p><span className="font-bold">Caja:</span> {activeRecord.registerCode} ({activeRecord.registerName})</p>
                    <p><span className="font-bold">Cajero:</span> {activeRecord.cashierName}</p>
                    <p><span className="font-bold">Apertura:</span> {activeRecord.openedAtLabel}</p>
                    <p><span className="font-bold">Cuadre:</span> {activeRecord.savedAtLabel}</p>
                    {activeRecord.posBatchNumber && (
                      <p><span className="font-bold">Lote POS:</span> {activeRecord.posBatchNumber}</p>
                    )}
                  </div>

                  <table
                    className={`w-full table-fixed border-collapse border border-black ${receiptMetrics.tableTextClass}`}
                  >
                    <colgroup>
                      <col style={{ width: `${receiptMetrics.lblPct}%` }} />
                      <col style={{ width: `${receiptMetrics.numPct}%` }} />
                      <col style={{ width: `${receiptMetrics.numPct}%` }} />
                      <col style={{ width: `${receiptMetrics.numPct}%` }} />
                    </colgroup>
                    <thead>
                      <tr className="thermal-inverted-band bg-black text-white">
                        <th className={`bg-black text-white border border-black ${receiptMetrics.cellPadClass} py-1 text-left`}>Medio</th>
                        <th className={`bg-black text-white border border-black ${receiptMetrics.cellPadClass} py-1 text-right`}>Sist.</th>
                        <th className={`bg-black text-white border border-black ${receiptMetrics.cellPadClass} py-1 text-right`}>Real</th>
                        <th className={`bg-black text-white border border-black ${receiptMetrics.cellPadClass} py-1 text-right`}>Dif.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeRecord.rows.map((r) => (
                        <tr key={r.key} className="break-inside-avoid">
                          <td className={`border border-black ${receiptMetrics.cellPadClass} py-0.5 font-medium truncate`}>
                            {shortCuadreChannelLabel(r.key)}
                          </td>
                          <td className={`border border-black ${receiptMetrics.cellPadClass} py-0.5 text-right tabular-nums tracking-tight whitespace-nowrap`}>
                            {r.systemAmount.toFixed(2)}
                          </td>
                          <td className={`border border-black ${receiptMetrics.cellPadClass} py-0.5 text-right tabular-nums tracking-tight font-semibold whitespace-nowrap`}>
                            {r.realAmount.toFixed(2)}
                          </td>
                          <td className={`border border-black ${receiptMetrics.cellPadClass} py-0.5 text-right tabular-nums tracking-tight font-semibold whitespace-nowrap`}>
                            {formatCuadreSigned(r.difference)}
                          </td>
                        </tr>
                      ))}
                      <tr className="break-inside-avoid">
                        <td className={`border border-black ${receiptMetrics.cellPadClass} py-0.5 font-semibold`}>
                          {isTicket ? 'Mov.' : 'Movimientos'}
                        </td>
                        <td className={`border border-black ${receiptMetrics.cellPadClass} py-0.5 text-right tabular-nums tracking-tight font-semibold whitespace-nowrap`}>
                          {formatCuadreSigned(receiptMetrics.netMov)}
                        </td>
                        <td className={`border border-black ${receiptMetrics.cellPadClass} py-0.5 text-right`}>
                          —
                        </td>
                        <td className={`border border-black ${receiptMetrics.cellPadClass} py-0.5 text-right`}>
                          —
                        </td>
                      </tr>
                      <tr className="font-bold break-inside-avoid">
                        <td className={`border border-black ${receiptMetrics.cellPadClass} py-1`}>TOTAL</td>
                        <td className={`border border-black ${receiptMetrics.cellPadClass} py-1 text-right tabular-nums tracking-tight whitespace-nowrap`}>
                          {activeRecord.totalSystem.toFixed(2)}
                        </td>
                        <td className={`border border-black ${receiptMetrics.cellPadClass} py-1 text-right tabular-nums tracking-tight whitespace-nowrap`}>
                          {activeRecord.totalReal.toFixed(2)}
                        </td>
                        <td className={`border border-black ${receiptMetrics.cellPadClass} py-1 text-right tabular-nums tracking-tight whitespace-nowrap`}>
                          {formatCuadreSigned(activeRecord.netDifference)}
                        </td>
                      </tr>
                      <tr className="font-bold break-inside-avoid">
                        <td
                          colSpan={2}
                          className={`border border-black border-t-2 border-r-0 ${receiptMetrics.cellPadClass} py-1 text-left uppercase`}
                        >
                          TOTAL GENERAL
                        </td>
                        <td
                          colSpan={2}
                          className={`border border-black border-t-2 border-l-0 ${receiptMetrics.cellPadClass} py-1 text-right tabular-nums tracking-tight whitespace-nowrap`}
                        >
                          {formatPEN(receiptMetrics.totalSalesGross)}
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  <div className="flex justify-between font-bold text-[10.5px] print:text-[9.5px] pt-0.5">
                    <span>
                      RESULTADO (
                      {Math.abs(activeRecord.netDifference) < 0.01
                        ? 'CUADRADO'
                        : activeRecord.netDifference > 0
                          ? 'SOBRANTE'
                          : 'FALTANTE'}
                      ):
                    </span>
                    <span className="tabular-nums">
                      {formatCuadreSigned(activeRecord.netDifference)}
                    </span>
                  </div>

                  {activeRecord.crossAlerts.length > 0 && (
                    <div className="border-2 border-black p-1.5 text-[10px] print:text-[9px] space-y-0.5 break-inside-avoid">
                      <p className="font-bold uppercase">Cruces detectados:</p>
                      {activeRecord.crossAlerts.map((c, idx) => (
                        <p key={idx} className="break-words font-semibold">
                          • {formatPEN(c.amount)}: sobra en {shortCuadreChannelLabel(c.overKey)}, falta en {shortCuadreChannelLabel(c.shortKey)}
                        </p>
                      ))}
                    </div>
                  )}

                  <div className="border-t-2 border-dashed border-black pt-1.5 space-y-0.5 text-[10.5px] print:text-[9px] break-inside-avoid">
                    <p className="font-bold uppercase tracking-wide">
                      {isTicket ? 'Cálculo del Efectivo' : 'Cómo se calculó el Efectivo del Sistema'}
                    </p>
                    <div className="flex justify-between gap-2"><span>Fondo inicial (+):</span><span className="tabular-nums whitespace-nowrap">{formatPEN(activeRecord.openingAmount)}</span></div>
                    <div className="flex justify-between gap-2"><span>Ventas efectivo (+):</span><span className="tabular-nums whitespace-nowrap">{formatPEN(activeRecord.cashSalesSystem)}</span></div>
                    <div className="flex justify-between gap-2"><span>Ingresos a caja (+):</span><span className="tabular-nums whitespace-nowrap">{formatPEN(activeRecord.cashInSystem)}</span></div>
                    <div className="flex justify-between gap-2"><span>Retiros / gastos (-):</span><span className="tabular-nums whitespace-nowrap">{formatPEN(activeRecord.cashOutSystem)}</span></div>
                    <div className="flex justify-between gap-2 border-t border-black pt-0.5 mt-0.5 font-bold">
                      <span>= Efectivo Sistema:</span>
                      <span className="tabular-nums whitespace-nowrap">{formatPEN(activeRecord.efectivoSystem)}</span>
                    </div>
                  </div>

                  {activeRecord.movements.length > 0 && (
                    <table className={`w-full table-fixed border-collapse border border-black ${is58 ? 'text-[8.5px]' : 'text-[9.5px]'}`}>
                      <colgroup>
                        <col style={{ width: is58 ? '20%' : '18%' }} />
                        <col style={{ width: is58 ? '54%' : '58%' }} />
                        <col style={{ width: is58 ? '26%' : '24%' }} />
                      </colgroup>
                      <thead>
                        <tr className="thermal-inverted-band bg-black text-white">
                          <th className="bg-black text-white border border-black px-1 py-0.5 text-left">Mov.</th>
                          <th className="bg-black text-white border border-black px-1 py-0.5 text-left">Motivo / Detalle</th>
                          <th className="bg-black text-white border border-black px-1 py-0.5 text-right">Monto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeRecord.movements.map((m) => (
                          <tr key={m.id} className="break-inside-avoid">
                            <td className="border border-black px-1 py-0.5 align-top font-bold break-words">
                              {m.type === 'income' ? 'Ing(+)' : 'Ret(-)'}
                            </td>
                            <td className="border border-black px-1 py-0.5 break-words">
                              <p className="font-semibold leading-tight">{m.reason}</p>
                              <p className={`${is58 ? 'text-[7.5px]' : 'text-[8.5px]'} leading-tight`}>{m.createdAtLabel} · {m.actorName}</p>
                            </td>
                            <td className="border border-black px-1 py-0.5 text-right align-top tabular-nums font-bold whitespace-nowrap">
                              {m.type === 'income' ? '+' : '-'}{m.amount.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {activeRecord.notes && (
                    <div className="border-t border-dashed border-black pt-1.5 text-[10px]">
                      <span className="font-bold">Obs.:</span> {activeRecord.notes}
                    </div>
                  )}

                  <div className="border-t border-dashed border-black pt-4 mt-2 text-center text-[10px] space-y-2">
                    <div className="pt-4 border-b border-black w-4/5 mx-auto" />
                    <p className="font-semibold">Firma Cajero: {activeRecord.cashierName}</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: HISTORIAL LOCAL */}
          {tab === 'history' && (
            <div className="space-y-3">
              {history.length === 0 ? (
                <div className="py-10 text-center border border-dashed border-slate-300 rounded-xl text-slate-500">
                  Aún no hay cuadres guardados en este navegador.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                  {history.map((rec) => (
                    <div key={rec.id} className="p-3.5 bg-white flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {rec.registerCode}
                          </span>
                          <span className="text-[11px] text-slate-500">{rec.savedAtLabel}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                              Math.abs(rec.netDifference) < 0.01
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : rec.netDifference > 0
                                  ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {Math.abs(rec.netDifference) < 0.01
                              ? 'Cuadrado'
                              : rec.netDifference > 0
                                ? `+${formatPEN(rec.netDifference)}`
                                : formatPEN(rec.netDifference)}
                          </span>
                          {rec.crossAlerts.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                              Cruce
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          Sistema {formatPEN(rec.totalSystem)} · Real {formatPEN(rec.totalReal)} · {rec.cashierName}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveRecord(rec);
                            setTab('receipt');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-50 cursor-pointer"
                        >
                          Ver / Imprimir
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadPosCuadrePdf(rec, 'ticket80')}
                          className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                          title="Descargar PDF 80mm"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteHistory(rec.id)}
                          className="p-1.5 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 cursor-pointer"
                          title="Eliminar cuadre local"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
