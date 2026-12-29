import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, CheckCircle2, Clock, ShieldCheck, X, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { extractReadableError, formatPEN } from '../lib/firestoreErrors.ts';
import {
  playDiscountAlertChime,
  respondDiscountRequest,
  subscribePendingDiscountRequests,
} from '../services/discountApprovalService.ts';
import type { DiscountRequest } from '../types/erp.ts';

interface DiscountApprovalCenterProps {
  isSleeping?: boolean;
  compact?: boolean;
}

export function DiscountApprovalCenter({
  isSleeping = false,
  compact = false,
}: DiscountApprovalCenterProps) {
  const { profile, can } = useAuth();
  const canAuthorize = Boolean(profile?.isSuperAdmin || can('pos_ventas', 'autorizar'));

  const [requests, setRequests] = useState<DiscountRequest[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [toastRequest, setToastRequest] = useState<DiscountRequest | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [approvedAmountById, setApprovedAmountById] = useState<Record<string, string>>({});
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const initialLoadRef = useRef(true);
  const knownIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!canAuthorize || !profile?.uid || isSleeping) return;
    initialLoadRef.current = true;
    const unsub = subscribePendingDiscountRequests(
      (items) => {
        setRequests(items);
        const activeNow = Date.now();
        const freshUnexpired = items.filter(
          (item) => !knownIdsRef.current.has(item.id) && item.expiresAtMs > activeNow
        );
        if (!initialLoadRef.current && freshUnexpired.length > 0) {
          playDiscountAlertChime();
          setToastRequest(freshUnexpired[0]);
        }
        initialLoadRef.current = false;
        knownIdsRef.current = new Set(items.map((i) => i.id));
      },
      () => {
        // Silencioso para evitar ruido en pantalla si reglas aún no fueron publicadas
      }
    );
    return () => unsub();
  }, [canAuthorize, profile?.uid, isSleeping]);

  useEffect(() => {
    if (!modalOpen && requests.length === 0) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [modalOpen, requests.length]);

  useEffect(() => {
    if (!toastRequest) return;
    const timer = window.setTimeout(() => setToastRequest(null), 9000);
    return () => window.clearTimeout(timer);
  }, [toastRequest]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  const activePending = useMemo(
    () => requests.filter((r) => r.status === 'pending' && r.expiresAtMs > nowMs),
    [requests, nowMs]
  );

  if (!canAuthorize || !profile) return null;

  const formatCountdown = (expiresAtMs: number): string => {
    const diffSec = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000));
    const mm = Math.floor(diffSec / 60);
    const ss = diffSec % 60;
    return `${mm}:${String(ss).padStart(2, '0')}`;
  };

  const handleDecision = async (req: DiscountRequest, decision: 'approved' | 'rejected') => {
    setErrorMsg('');
    const rawApproved = approvedAmountById[req.id];
    const parsedApproved =
      rawApproved !== undefined && rawApproved.trim() !== ''
        ? Number(rawApproved)
        : req.requestedDiscountTotal;

    if (decision === 'approved') {
      if (!Number.isFinite(parsedApproved) || parsedApproved <= 0) {
        setErrorMsg('Ingresa un monto máximo de descuento válido mayor a S/ 0.00.');
        return;
      }
      if (parsedApproved > req.subtotal) {
        setErrorMsg('El descuento aprobado no puede superar el subtotal de la venta.');
        return;
      }
    }

    setBusyId(req.id);
    try {
      await respondDiscountRequest({
        requestId: req.id,
        decision,
        approvedMaxDiscount: decision === 'approved' ? parsedApproved : 0,
        respondedByUid: profile.uid,
        respondedByName: profile.fullName,
        responseNote: noteById[req.id] || '',
      });
      if (toastRequest?.id === req.id) setToastRequest(null);
    } catch (err) {
      setErrorMsg(extractReadableError(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setErrorMsg('');
          setModalOpen(true);
          setToastRequest(null);
        }}
        title="Solicitudes de autorización de descuento en vivo"
        aria-label="Solicitudes de descuento"
        className={`relative inline-flex items-center justify-center gap-1.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
          compact ? 'p-2' : 'px-2.5 py-1.5 text-xs font-medium'
        } ${
          activePending.length > 0
            ? 'bg-amber-50 border-amber-400 text-amber-800 hover:bg-amber-100'
            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
        }`}
      >
        <Bell className={`w-4 h-4 ${activePending.length > 0 ? 'animate-bounce text-amber-600' : ''}`} />
        {!compact && activePending.length > 0 && (
          <span className="hidden sm:inline whitespace-nowrap">Descuentos</span>
        )}
        {activePending.length > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center leading-none shadow-sm">
            {activePending.length}
          </span>
        )}
      </button>

      {/* Aviso flotante cuando llega una nueva solicitud de caja */}
      {toastRequest && !modalOpen && activePending.some((r) => r.id === toastRequest.id) && (
        <div className="fixed bottom-4 right-4 z-[65] w-[min(360px,calc(100vw-2rem))] rounded-xl border border-amber-300 bg-white shadow-2xl p-3.5 text-xs text-slate-900 print:hidden">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-amber-800">
              <Bell className="w-4 h-4 shrink-0 text-amber-600" />
              <span>Solicitud de descuento</span>
            </div>
            <button
              type="button"
              onClick={() => setToastRequest(null)}
              aria-label="Cerrar alerta"
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="mt-1.5 text-slate-700 leading-snug">
            <strong>{toastRequest.requesterName}</strong> ({toastRequest.branchCode} ·{' '}
            {toastRequest.registerCode}) pide{' '}
            <strong className="text-amber-700 font-mono">
              {formatPEN(toastRequest.requestedDiscountTotal)}
            </strong>{' '}
            ({toastRequest.requestedDiscountPct.toFixed(1)}%) sobre {formatPEN(toastRequest.subtotal)}.
          </p>
          {toastRequest.reason && (
            <p className="mt-1 text-[11px] text-slate-500 line-clamp-2">
              Motivo: {toastRequest.reason}
            </p>
          )}
          <div className="mt-2.5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setToastRequest(null)}
              className="px-2.5 py-1 rounded-md border border-slate-300 text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Luego
            </button>
            <button
              type="button"
              onClick={() => {
                setToastRequest(null);
                setModalOpen(true);
              }}
              className="px-3 py-1 rounded-md bg-amber-600 text-white font-semibold hover:bg-amber-700 cursor-pointer"
            >
              Ver y responder
            </button>
          </div>
        </div>
      )}

      {/* Modal bandeja de solicitudes pendientes */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full max-h-[88vh] flex flex-col overflow-hidden text-slate-900 shadow-xl">
            <div className="pos-aurora-modal-header px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900 truncate">
                  Autorizaciones de descuento ({activePending.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Cerrar autorizaciones de descuento"
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-3 text-xs">
              {errorMsg && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700">
                  {errorMsg}
                </div>
              )}

              {activePending.length === 0 ? (
                <div className="py-10 text-center space-y-1.5 text-slate-500">
                  <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500/70" />
                  <p className="font-medium text-slate-700">No hay solicitudes pendientes</p>
                  <p className="text-[11px]">
                    Cuando una caja solicite autorización remota de descuento, aparecerá aquí al
                    instante con aviso sonoro.
                  </p>
                </div>
              ) : (
                activePending.map((req) => {
                  const approvedVal =
                    approvedAmountById[req.id] !== undefined
                      ? approvedAmountById[req.id]
                      : String(req.requestedDiscountTotal.toFixed(2));
                  const isBusy = busyId === req.id;

                  return (
                    <div
                      key={req.id}
                      className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {req.requesterName}
                          </p>
                          <p className="text-[11px] text-slate-600 font-mono">
                            {req.branchCode} · Caja {req.registerCode} · {req.itemCount} ítem(s)
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-amber-300 text-[11px] font-mono font-semibold text-amber-800 shrink-0">
                          <Clock className="w-3 h-3" />
                          {formatCountdown(req.expiresAtMs)}
                        </span>
                      </div>

                      {req.itemsSummary && (
                        <p className="text-[11px] text-slate-700 bg-white/85 border border-slate-200 rounded-lg px-2.5 py-1.5 leading-snug">
                          {req.itemsSummary}
                        </p>
                      )}

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                        <div className="p-2 rounded-lg bg-white border border-slate-200">
                          <span className="block text-slate-500">Subtotal</span>
                          <span className="font-mono font-semibold text-slate-900">
                            {formatPEN(req.subtotal)}
                          </span>
                        </div>
                        <div className="p-2 rounded-lg bg-white border border-slate-200">
                          <span className="block text-slate-500">Descuento pedido</span>
                          <span className="font-mono font-bold text-amber-700">
                            {formatPEN(req.requestedDiscountTotal)} ({req.requestedDiscountPct.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="p-2 rounded-lg bg-white border border-slate-200 col-span-2 sm:col-span-1">
                          <span className="block text-slate-500">Total con desc.</span>
                          <span className="font-mono font-bold text-emerald-700">
                            {formatPEN(Math.max(0, req.subtotal - req.requestedDiscountTotal))}
                          </span>
                        </div>
                      </div>

                      {(req.lineDiscountTotal > 0 || req.globalDiscountAmount > 0) && (
                        <p className="text-[10.5px] text-slate-600 font-mono">
                          Detalle: Producto {formatPEN(req.lineDiscountTotal)} · Global{' '}
                          {formatPEN(req.globalDiscountAmount)}
                        </p>
                      )}

                      {req.reason && (
                        <p className="text-[11px] text-slate-700">
                          <span className="font-semibold">Motivo:</span> {req.reason}
                        </p>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <label className="space-y-1">
                          <span className="block text-[10.5px] font-medium text-slate-700">
                            Monto máx. a aprobar (S/)
                          </span>
                          <input
                            type="number"
                            min={0.01}
                            max={req.subtotal}
                            step="0.10"
                            value={approvedVal}
                            disabled={isBusy}
                            onChange={(e) =>
                              setApprovedAmountById((prev) => ({
                                ...prev,
                                [req.id]: e.target.value,
                              }))
                            }
                            className="w-full px-2.5 py-1.5 font-mono text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="block text-[10.5px] font-medium text-slate-700">
                            Nota al cajero (opcional)
                          </span>
                          <input
                            type="text"
                            maxLength={240}
                            value={noteById[req.id] ?? ''}
                            disabled={isBusy}
                            onChange={(e) =>
                              setNoteById((prev) => ({
                                ...prev,
                                [req.id]: e.target.value,
                              }))
                            }
                            placeholder="Ej: Solo por hoy"
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                          />
                        </label>
                      </div>

                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDecision(req, 'rejected')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-rose-700 font-semibold hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Rechazar
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDecision(req, 'approved')}
                          className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {isBusy ? 'Enviando...' : 'Aprobar descuento'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
