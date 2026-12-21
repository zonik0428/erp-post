import React, { useEffect } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import type { CashReportFormat, CashSessionReportData } from '../lib/cashSessionReports.ts';
import { downloadCashReportPdf } from '../lib/pdfDownloads.ts';

interface CashSessionReportModalProps {
  report: CashSessionReportData;
  format: CashReportFormat;
  allowFullReports?: boolean;
  onChangeFormat: (fmt: CashReportFormat) => void;
  onExportExcel: () => void;
  onClose: () => void;
}

const FORMAT_TABS: { id: CashReportFormat; label: string; fullOnly?: boolean }[] = [
  { id: 'ticket80', label: 'Ticket 80mm' },
  { id: 'ticket58', label: 'Ticket 58mm' },
  { id: 'a4', label: 'PDF / A4 General', fullOnly: true },
  { id: 'efectivo', label: 'Reporte Efectivo' },
  { id: 'productos', label: 'Reporte Productos', fullOnly: true },
];

export const CashSessionReportModal: React.FC<CashSessionReportModalProps> = ({
  report,
  format,
  allowFullReports = true,
  onChangeFormat,
  onExportExcel,
  onClose,
}) => {
  const visibleFormatTabs = allowFullReports
    ? FORMAT_TABS
    : FORMAT_TABS.filter((t) => !t.fullOnly);
  const { session, branch, company } = report;
  const isTicket = format === 'ticket80' || format === 'ticket58';
  const is58 = format === 'ticket58';
  const branchLocation = branch
    ? `${branch.name}${branch.address ? ` · ${branch.address}` : ''}`
    : session.branchCode;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const styleId = 'erp-cash-report-print-page-rule';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }

    if (format === 'ticket58') {
      styleEl.textContent = '@media print { @page { size: 58mm auto; margin: 1.5mm 2mm; } }';
    } else if (format === 'ticket80') {
      styleEl.textContent = '@media print { @page { size: 80mm auto; margin: 1.5mm 2.5mm; } }';
    } else {
      styleEl.textContent = '@media print { @page { size: A4 portrait; margin: 10mm; } }';
    }

    return () => {
      if (styleEl && styleEl.parentNode) {
        styleEl.parentNode.removeChild(styleEl);
      }
    };
  }, [format]);

  const diffStatusLabel =
    session.status === 'open'
      ? 'Turno en curso'
      : Math.abs(session.differenceAmount) < 0.01
        ? 'Cuadrado'
        : session.differenceAmount < 0
          ? 'Faltante'
          : 'Sobrante';

  const companyDisplayName = company.tradeName || company.businessName;
  const showLegalSubtitle =
    Boolean(company.businessName) &&
    company.businessName.trim().toUpperCase() !== companyDisplayName.trim().toUpperCase();

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-5 print:static print:inset-auto print:bg-transparent print:p-0 print:block">
      <div
        className={`print-modal-card bg-white rounded-xl border border-slate-200 w-full flex flex-col max-h-[92vh] shadow-2xl print:block print:bg-white print:w-full print:max-w-none print:max-h-none print:border-0 print:shadow-none print:rounded-none print:overflow-visible ${
          isTicket ? 'max-w-lg' : 'max-w-4xl'
        }`}
      >
        {/* Barra de controles (no se imprime) */}
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex flex-wrap items-center gap-1.5">
            {visibleFormatTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeFormat(t.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                  format === t.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {allowFullReports && (
              <button
                type="button"
                onClick={onExportExcel}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Excel (.xlsx)
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadCashReportPdf(report, format)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar PDF
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimir
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              title="Cerrar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Contenido imprimible */}
        <div className="overflow-y-auto p-4 sm:p-6 bg-slate-100/70 print:bg-white print:p-0 print:overflow-visible">
          {/* FORMATO TICKET 80MM / 58MM */}
          {isTicket && (
            <div
              className={`thermal-receipt-sheet w-full mx-auto bg-white text-black border border-slate-300 rounded-lg shadow-sm font-mono space-y-2.5 print:w-full print:border-0 print:rounded-none print:shadow-none print:py-0 print:box-border ${
                is58
                  ? 'max-w-[250px] p-2.5 text-[10px] leading-snug print:max-w-[46mm] print:mx-auto print:pl-[0.5mm] print:pr-[2mm]'
                  : 'max-w-[330px] p-3.5 text-[11px] leading-snug print:max-w-[68mm] print:mx-auto print:pl-[0.5mm] print:pr-[2mm]'
              }`}
            >
              <div className="text-center border-b-2 border-black pb-2 space-y-0.5">
                <p className="font-bold text-xs uppercase leading-tight text-black">
                  {companyDisplayName}
                </p>
                {showLegalSubtitle && (
                  <p className="text-[10px] font-semibold uppercase leading-tight text-black">
                    {company.businessName}
                  </p>
                )}
                <p className="font-bold text-[11px] text-black">RUC: {company.ruc}</p>
                {company.fiscalAddress && (
                  <p className="text-[10px] leading-tight text-black">{company.fiscalAddress}</p>
                )}
                {company.phone && (
                  <p className="text-[10px] text-black">Tel: {company.phone}</p>
                )}
                <div className="thermal-inverted-band bg-black text-white rounded print:rounded-none py-1 px-2 mt-1.5">
                  <p className="font-bold text-[11px] uppercase tracking-wide">
                    Reporte Cierre / Turno POS
                  </p>
                </div>
              </div>

              <div className="space-y-0.5 leading-snug text-black">
                <p>
                  <span className="font-bold">Establecimiento:</span> {branchLocation}
                </p>
                <p>
                  <span className="font-bold">Caja:</span> {session.registerCode} ({session.registerName})
                </p>
                <p>
                  <span className="font-bold">Vendedor:</span> {session.openedByName}
                </p>
                <p>
                  <span className="font-bold">Estado de caja:</span>{' '}
                  {session.status === 'open' ? 'Aperturada (En curso)' : 'Cerrada'}
                </p>
                <p>
                  <span className="font-bold">Apertura:</span> {formatLimaDateTime(session.openedAt)}
                </p>
                <p>
                  <span className="font-bold">Cierre:</span>{' '}
                  {session.status === 'closed' ? formatLimaDateTime(session.closedAt) : 'En curso'}
                </p>
                <p>
                  <span className="font-bold">Emitido:</span> {report.generatedAtLabel}
                </p>
              </div>

              <div className="border-t border-dashed border-black pt-2 space-y-0.5 text-black">
                <p className="font-bold uppercase text-[10.5px] mb-1">Montos de operación</p>
                <div className="flex justify-between gap-2">
                  <span>Saldo inicial:</span>
                  <span className="tabular-nums font-semibold">{formatPEN(session.openingAmount)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Ventas efectivo:</span>
                  <span className="tabular-nums">{formatPEN(session.cashSalesTotal)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Ventas digitales:</span>
                  <span className="tabular-nums">{formatPEN(session.digitalSalesTotal)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Ventas tarjeta:</span>
                  <span className="tabular-nums">{formatPEN(session.cardSalesTotal)}</span>
                </div>
                <div className="flex justify-between gap-2 font-bold">
                  <span>Total ventas ({report.completedSales.length}):</span>
                  <span className="tabular-nums">{formatPEN(session.salesTotal)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Ingresos manuales (+):</span>
                  <span className="tabular-nums">{formatPEN(session.cashInTotal)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Egresos / Retiros (-):</span>
                  <span className="tabular-nums">{formatPEN(session.cashOutTotal)}</span>
                </div>
                <div className="flex justify-between gap-2 font-bold border-t border-black pt-1 mt-1 text-xs">
                  <span>Efectivo esperado:</span>
                  <span className="tabular-nums">{formatPEN(session.expectedCash)}</span>
                </div>
                {session.status === 'closed' && (
                  <>
                    <div className="flex justify-between gap-2">
                      <span>Efectivo declarado:</span>
                      <span className="tabular-nums font-semibold">{formatPEN(session.declaredCash)}</span>
                    </div>
                    <div className="flex justify-between gap-2 font-bold">
                      <span>Diferencia ({diffStatusLabel}):</span>
                      <span className="tabular-nums">
                        {session.differenceAmount > 0
                          ? `+${formatPEN(session.differenceAmount)}`
                          : formatPEN(session.differenceAmount)}
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div className="border-t border-dashed border-black pt-2 space-y-0.5 text-black">
                <p className="font-bold uppercase text-[10.5px] mb-1">Resumen tributario</p>
                <div className="flex justify-between gap-2">
                  <span>CPE Bol./Fact. ({report.cpeCount}):</span>
                  <span className="tabular-nums">{formatPEN(report.cpeTotal)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Efectivo CPE:</span>
                  <span className="tabular-nums">{formatPEN(report.cpeCashTotal)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Nota Venta ({report.ticketCount}):</span>
                  <span className="tabular-nums">{formatPEN(report.ticketTotal)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Efectivo Nota Venta:</span>
                  <span className="tabular-nums">{formatPEN(report.ticketCashTotal)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Notas Crédito ({report.creditNotesCount}):</span>
                  <span className="tabular-nums">{formatPEN(report.creditNotesTotal)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Anuladas ({report.voidedSales.length}):</span>
                  <span className="tabular-nums">{formatPEN(report.voidedTotal)}</span>
                </div>
              </div>

              {/* Tabla por método de pago */}
              <div className="space-y-1 pt-1">
                <p className="font-bold uppercase text-[10.5px] text-black">Desglose por medio de pago</p>
                <table className="w-full border-collapse border border-black text-[10.5px] text-black">
                  <thead>
                    <tr className="thermal-inverted-band bg-black text-white">
                      <th className="bg-black text-white border border-black px-1 py-1 text-left">#</th>
                      <th className="bg-black text-white border border-black px-1.5 py-1 text-left">Descripción</th>
                      <th className="bg-black text-white border border-black px-1.5 py-1 text-right">Suma S/</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.paymentRows.map((row, idx) => (
                      <tr key={row.method} className="break-inside-avoid">
                        <td className="border border-black px-1 py-0.5 text-center tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="border border-black px-1.5 py-0.5 font-medium">{row.label}</td>
                        <td className="border border-black px-1.5 py-0.5 text-right tabular-nums">
                          {row.amount.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                    <tr className="font-bold break-inside-avoid">
                      <td colSpan={2} className="border border-black px-1.5 py-1">
                        TOTAL COBRADO
                      </td>
                      <td className="border border-black px-1.5 py-1 text-right tabular-nums">
                        {session.salesTotal.toFixed(2)}
                      </td>
                    </tr>
                    {report.sessionMovements.length > 0 && (
                      <>
                        <tr className="thermal-inverted-band bg-black text-white">
                          <th className="bg-black text-white border border-black px-1 py-1 text-left text-[9.5px] uppercase">
                            Mov.
                          </th>
                          <th className="bg-black text-white border border-black px-1.5 py-1 text-left text-[9.5px] uppercase">
                            Motivo / Detalle ({report.sessionMovements.length})
                          </th>
                          <th className="bg-black text-white border border-black px-1.5 py-1 text-right text-[9.5px] uppercase">
                            Monto S/
                          </th>
                        </tr>
                        {report.sessionMovements.map((m) => (
                          <tr key={m.id} className={`break-inside-avoid ${m.status === 'voided' ? 'opacity-60' : ''}`}>
                            <td className="border border-black px-1 py-0.5 font-semibold align-top whitespace-nowrap">
                              {m.status === 'voided' ? 'ANUL' : m.type === 'income' ? 'Ing(+)' : 'Ret(-)'}
                            </td>
                            <td className="border border-black px-1.5 py-0.5">
                              <p className={`font-medium leading-tight break-words ${m.status === 'voided' ? 'line-through' : ''}`}>
                                {m.reason}
                              </p>
                              <p className="text-[8.5px] opacity-80 leading-tight">
                                {formatLimaDateTime(m.createdAt)} · {m.actorName}
                                {m.status === 'voided' && m.voidReason ? ` · Anulado: ${m.voidReason}` : ''}
                              </p>
                            </td>
                            <td className={`border border-black px-1.5 py-0.5 text-right tabular-nums font-semibold align-top whitespace-nowrap ${m.status === 'voided' ? 'line-through' : ''}`}>
                              {m.type === 'income' ? '+' : '-'}
                              {m.amount.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                        <tr className="font-bold break-inside-avoid">
                          <td colSpan={2} className="border border-black px-1.5 py-1">
                            NETO MOV. MANUALES
                          </td>
                          <td className="border border-black px-1.5 py-1 text-right tabular-nums whitespace-nowrap">
                            {(() => {
                              const net = session.cashInTotal - session.cashOutTotal;
                              return `${net >= 0 ? '+' : '-'}${Math.abs(net).toFixed(2)}`;
                            })()}
                          </td>
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Tabla detalle de transacciones */}
              <div className="space-y-1 pt-1">
                <p className="font-bold uppercase text-[10.5px] text-black">
                  Detalle de transacciones ({report.sessionSales.length})
                </p>
                <table className="w-full border-collapse border border-black text-[10px] text-black">
                  <thead>
                    <tr className="thermal-inverted-band bg-black text-white">
                      <th className="bg-black text-white border border-black px-1 py-1">#</th>
                      <th className="bg-black text-white border border-black px-1 py-1 text-left">Est.</th>
                      <th className="bg-black text-white border border-black px-1 py-1 text-left">Documento</th>
                      <th className="bg-black text-white border border-black px-1 py-1 text-right">Total S/</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.sessionSales.map((s, idx) => (
                      <tr
                        key={s.id}
                        className={`break-inside-avoid ${s.status === 'voided' ? 'line-through font-normal' : 'font-medium'}`}
                      >
                        <td className="border border-black px-1 py-0.5 text-center tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="border border-black px-1 py-0.5">
                          {s.status === 'voided' ? 'Anul' : 'Ok'}
                        </td>
                        <td className="border border-black px-1 py-0.5 break-all">{s.fullNumber}</td>
                        <td className="border border-black px-1 py-0.5 text-right tabular-nums">
                          {s.total.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                    {report.sessionSales.length === 0 && (
                      <tr>
                        <td colSpan={4} className="border border-black px-2 py-2 text-center">
                          Sin ventas registradas en este turno.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="border-t border-dashed border-black pt-3 mt-2 text-center text-[10px] text-black space-y-4">
                <div className="pt-4 border-b border-black w-4/5 mx-auto" />
                <p className="font-semibold">Firma Cajero: {session.openedByName}</p>
              </div>
            </div>
          )}

          {/* FORMATO A4 GENERAL */}
          {format === 'a4' && (
            <div className="bg-white mx-auto border border-slate-200 shadow-sm p-6 sm:p-8 text-slate-900 space-y-6 max-w-3xl print:border-0 print:shadow-none print:p-0">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <p className="font-mono text-xs text-slate-500">RUC {company.ruc}</p>
                  <h2 className="text-lg font-bold text-slate-900">{company.businessName}</h2>
                  <p className="text-xs text-slate-600">
                    Sede: {branchLocation} · Caja: <span className="font-mono font-semibold">{session.registerCode}</span> ({session.registerName})
                  </p>
                </div>
                <div className="text-left sm:text-right text-xs">
                  <p className="font-bold uppercase tracking-wide text-slate-900">
                    Reporte General de Caja
                  </p>
                  <p className="text-slate-600 mt-0.5">Cajero: {session.openedByName}</p>
                  <p className="font-mono text-slate-500">
                    Apertura: {formatLimaDateTime(session.openedAt)}
                  </p>
                  <p className="font-mono text-slate-500">
                    Cierre: {session.status === 'closed' ? formatLimaDateTime(session.closedAt) : 'Turno abierto'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-lg border border-slate-200 p-3">
                  <p className="text-slate-500">Saldo inicial</p>
                  <p className="mt-1 text-base font-bold font-mono">{formatPEN(session.openingAmount)}</p>
                </div>
                <div className="rounded-lg border border-slate-200 p-3">
                  <p className="text-slate-500">Ventas turno ({report.completedSales.length})</p>
                  <p className="mt-1 text-base font-bold font-mono">{formatPEN(session.salesTotal)}</p>
                </div>
                <div className="rounded-lg border border-slate-200 p-3">
                  <p className="text-slate-500">Efectivo esperado</p>
                  <p className="mt-1 text-base font-bold font-mono">{formatPEN(session.expectedCash)}</p>
                </div>
                <div className="rounded-lg border border-slate-200 p-3">
                  <p className="text-slate-500">Declarado / Diferencia</p>
                  <p className="mt-1 text-base font-bold font-mono">
                    {session.status === 'closed'
                      ? `${formatPEN(session.declaredCash)} (${diffStatusLabel})`
                      : 'Pendiente cierre'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="rounded-lg border border-slate-200 overflow-hidden">
                  <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b border-slate-200">
                    Resumen por Medio de Pago
                  </div>
                  <table className="w-full">
                    <tbody className="divide-y divide-slate-100">
                      {report.paymentRows.map((row) => (
                        <tr key={row.method}>
                          <td className="px-3 py-1.5 text-slate-700">{row.label}</td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatPEN(row.amount)}
                          </td>
                        </tr>
                      ))}
                      {report.sessionMovements.length > 0 && (
                        <>
                          <tr className="bg-slate-50 border-t border-slate-200">
                            <td colSpan={2} className="px-3 py-1.5 text-[11px] font-semibold text-slate-800">
                              Movimientos manuales ({report.sessionMovements.length})
                            </td>
                          </tr>
                          {report.sessionMovements.map((m) => (
                            <tr key={m.id} className={m.status === 'voided' ? 'bg-slate-50 text-slate-400' : ''}>
                              <td className="px-3 py-1.5 align-top">
                                <span
                                  className={`font-semibold mr-1 ${
                                    m.status === 'voided'
                                      ? 'text-rose-600'
                                      : m.type === 'income'
                                        ? 'text-emerald-700'
                                        : 'text-rose-700'
                                  }`}
                                >
                                  {m.status === 'voided'
                                    ? '[Anulado]'
                                    : m.type === 'income'
                                      ? 'Ing(+)'
                                      : 'Ret(-)'}
                                </span>
                                <span className={`break-words ${m.status === 'voided' ? 'line-through' : 'text-slate-700'}`}>
                                  {m.reason}
                                </span>
                                <p className="text-[10.5px] text-slate-400">
                                  {formatLimaDateTime(m.createdAt)} · {m.actorName}
                                  {m.status === 'voided' && m.voidReason ? ` · ${m.voidReason}` : ''}
                                </p>
                              </td>
                              <td
                                className={`px-3 py-1.5 text-right font-mono tabular-nums align-top whitespace-nowrap font-semibold ${
                                  m.status === 'voided'
                                    ? 'text-slate-400 line-through'
                                    : m.type === 'income'
                                      ? 'text-emerald-700'
                                      : 'text-rose-700'
                                }`}
                              >
                                {m.type === 'income' ? `+${formatPEN(m.amount)}` : `-${formatPEN(m.amount)}`}
                              </td>
                            </tr>
                          ))}
                        </>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="rounded-lg border border-slate-200 overflow-hidden">
                  <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b border-slate-200">
                    Resumen por Comprobante y Caja
                  </div>
                  <table className="w-full">
                    <tbody className="divide-y divide-slate-100">
                      <tr>
                        <td className="px-3 py-1.5 text-slate-700">CPE Boletas/Facturas ({report.cpeCount})</td>
                        <td className="px-3 py-1.5 text-right font-mono">{formatPEN(report.cpeTotal)}</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 text-slate-700">Efectivo CPE</td>
                        <td className="px-3 py-1.5 text-right font-mono">{formatPEN(report.cpeCashTotal)}</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 text-slate-700">Notas de Venta / Ticket ({report.ticketCount})</td>
                        <td className="px-3 py-1.5 text-right font-mono">{formatPEN(report.ticketTotal)}</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 text-slate-700">Efectivo Nota Venta / Ticket</td>
                        <td className="px-3 py-1.5 text-right font-mono">{formatPEN(report.ticketCashTotal)}</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 text-slate-700">Ingresos manuales (+)</td>
                        <td className="px-3 py-1.5 text-right font-mono text-emerald-700">
                          +{formatPEN(session.cashInTotal)}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 text-slate-700">Retiros manuales (-)</td>
                        <td className="px-3 py-1.5 text-right font-mono text-rose-700">
                          -{formatPEN(session.cashOutTotal)}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3 py-1.5 text-slate-700">Anulaciones ({report.voidedSales.length})</td>
                        <td className="px-3 py-1.5 text-right font-mono text-slate-500">
                          {formatPEN(report.voidedTotal)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 overflow-hidden text-xs">
                <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b border-slate-200">
                  Listado de Comprobantes del Turno ({report.sessionSales.length})
                </div>
                <table className="w-full text-left">
                  <thead className="bg-slate-50/60 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Documento</th>
                      <th className="px-3 py-2">Fecha/Hora</th>
                      <th className="px-3 py-2">Cliente</th>
                      <th className="px-3 py-2">Estado</th>
                      <th className="px-3 py-2 text-right">Total S/</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.sessionSales.map((s, idx) => (
                      <tr key={s.id}>
                        <td className="px-3 py-1.5 font-mono">{idx + 1}</td>
                        <td className="px-3 py-1.5 font-mono font-medium">{s.fullNumber}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-500">{formatLimaDateTime(s.createdAt)}</td>
                        <td className="px-3 py-1.5">{s.customerName}</td>
                        <td className="px-3 py-1.5">{s.status === 'completed' ? 'Vigente' : 'Anulada'}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{formatPEN(s.total)}</td>
                      </tr>
                    ))}
                    {report.sessionSales.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                          No hay comprobantes registrados en este turno.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-2 gap-8 pt-8 text-center text-xs text-slate-600">
                <div>
                  <div className="border-t border-slate-400 pt-2 max-w-[220px] mx-auto">
                    Firma Cajero ({session.openedByName})
                  </div>
                </div>
                <div>
                  <div className="border-t border-slate-400 pt-2 max-w-[220px] mx-auto">
                    Firma Administrador / Supervisor
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* FORMATO REPORTE DE EFECTIVO */}
          {format === 'efectivo' && (
            <div className="bg-white mx-auto border border-slate-200 shadow-sm p-6 sm:p-8 text-slate-900 space-y-6 max-w-3xl print:border-0 print:shadow-none print:p-0">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <p className="font-mono text-xs text-slate-500">{company.businessName} · RUC {company.ruc}</p>
                  <h2 className="text-lg font-bold text-slate-900">
                    Reporte de Efectivo en Caja · {session.registerCode}
                  </h2>
                  <p className="text-xs text-slate-600">
                    Sede: {branchLocation} · Cajero: {session.openedByName}
                  </p>
                </div>
                <div className="text-xs text-left sm:text-right font-mono text-slate-500">
                  <p>Apertura: {formatLimaDateTime(session.openedAt)}</p>
                  <p>Cierre: {session.status === 'closed' ? formatLimaDateTime(session.closedAt) : 'En curso'}</p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-4 bg-slate-50 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">(+) Fondo inicial en gaveta:</span>
                  <span className="font-mono font-semibold">{formatPEN(session.openingAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">(+) Cobros de ventas en efectivo:</span>
                  <span className="font-mono font-semibold">{formatPEN(session.cashSalesTotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">(+) Ingresos manuales de efectivo:</span>
                  <span className="font-mono font-semibold text-emerald-700">+{formatPEN(session.cashInTotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">(-) Retiros / egresos manuales:</span>
                  <span className="font-mono font-semibold text-rose-700">-{formatPEN(session.cashOutTotal)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-300 pt-2 text-sm font-bold">
                  <span>(=) Efectivo esperado a entregar:</span>
                  <span className="font-mono">{formatPEN(session.expectedCash)}</span>
                </div>
                {session.status === 'closed' && (
                  <>
                    <div className="flex justify-between text-sm">
                      <span>Efectivo físico declarado:</span>
                      <span className="font-mono font-semibold">{formatPEN(session.declaredCash)}</span>
                    </div>
                    <div className="flex justify-between text-sm font-bold">
                      <span>Diferencia ({diffStatusLabel}):</span>
                      <span className="font-mono">
                        {session.differenceAmount > 0
                          ? `+${formatPEN(session.differenceAmount)}`
                          : formatPEN(session.differenceAmount)}
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 overflow-hidden text-xs">
                <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b border-slate-200">
                  Ingresos y Retiros Manuales de Efectivo ({report.sessionMovements.length})
                </div>
                <table className="w-full text-left">
                  <thead className="bg-slate-50/60 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">Fecha/Hora</th>
                      <th className="px-3 py-2">Tipo</th>
                      <th className="px-3 py-2">Motivo</th>
                      <th className="px-3 py-2">Responsable</th>
                      <th className="px-3 py-2 text-right">Monto S/</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.sessionMovements.map((m) => (
                      <tr key={m.id} className={m.status === 'voided' ? 'bg-slate-50 text-slate-400' : ''}>
                        <td className="px-3 py-1.5 font-mono text-slate-500">{formatLimaDateTime(m.createdAt)}</td>
                        <td className="px-3 py-1.5 font-medium">
                          {m.status === 'voided'
                            ? 'Anulado'
                            : m.type === 'income'
                              ? 'Ingreso (+)'
                              : 'Retiro (-)'}
                        </td>
                        <td className="px-3 py-1.5">
                          <span className={m.status === 'voided' ? 'line-through' : ''}>{m.reason}</span>
                          {m.status === 'voided' && m.voidReason ? (
                            <span className="block text-[10px] text-rose-600">
                              Anulación: {m.voidReason}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-1.5">{m.actorName}</td>
                        <td className={`px-3 py-1.5 text-right font-mono ${m.status === 'voided' ? 'line-through' : ''}`}>
                          {m.type === 'income' ? `+${formatPEN(m.amount)}` : `-${formatPEN(m.amount)}`}
                        </td>
                      </tr>
                    ))}
                    {report.sessionMovements.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-3 py-5 text-center text-slate-400">
                          Sin movimientos manuales en este turno.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="rounded-lg border border-slate-200 overflow-hidden text-xs">
                <div className="bg-slate-50 px-3 py-2 font-semibold text-slate-800 border-b border-slate-200">
                  Ventas con Cobro en Efectivo ({report.cashSalesRows.length})
                </div>
                <table className="w-full text-left">
                  <thead className="bg-slate-50/60 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">Documento</th>
                      <th className="px-3 py-2">Hora</th>
                      <th className="px-3 py-2">Cliente</th>
                      <th className="px-3 py-2 text-right">Efectivo S/</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.cashSalesRows.map((row) => (
                      <tr key={row.saleId}>
                        <td className="px-3 py-1.5 font-mono font-medium">{row.fullNumber}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-500">{row.createdAtLabel}</td>
                        <td className="px-3 py-1.5">{row.customerName}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{formatPEN(row.cashAmount)}</td>
                      </tr>
                    ))}
                    {report.cashSalesRows.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-3 py-5 text-center text-slate-400">
                          No hay cobros en efectivo en este turno.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* FORMATO REPORTE DE PRODUCTOS VENDIDOS */}
          {format === 'productos' && (
            <div className="bg-white mx-auto border border-slate-200 shadow-sm p-6 sm:p-8 text-slate-900 space-y-5 max-w-3xl print:border-0 print:shadow-none print:p-0">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <p className="font-mono text-xs text-slate-500">{company.businessName} · RUC {company.ruc}</p>
                  <h2 className="text-lg font-bold text-slate-900">
                    Productos Vendidos en Turno · {session.registerCode}
                  </h2>
                  <p className="text-xs text-slate-600">
                    Sede: {branchLocation} · Cajero: {session.openedByName}
                  </p>
                </div>
                <div className="text-xs text-left sm:text-right font-mono text-slate-500">
                  <p>{report.productsSummary.length} productos · {report.totalUnitsSold} und.</p>
                  <p className="font-semibold text-slate-900">Total: {formatPEN(session.salesTotal)}</p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 overflow-hidden text-xs">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">SKU</th>
                      <th className="px-3 py-2">Producto</th>
                      <th className="px-3 py-2">Unidad</th>
                      <th className="px-3 py-2 text-right">Cant. Vendida</th>
                      <th className="px-3 py-2 text-right">Total S/</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.productsSummary.map((p, idx) => (
                      <tr key={`${p.productId}_${idx}`}>
                        <td className="px-3 py-1.5 font-mono text-slate-500">{idx + 1}</td>
                        <td className="px-3 py-1.5 font-mono">{p.productCode}</td>
                        <td className="px-3 py-1.5 font-medium text-slate-900">{p.productName}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-500">{p.unitOfMeasure}</td>
                        <td className="px-3 py-1.5 text-right font-mono font-semibold">{p.quantitySum}</td>
                        <td className="px-3 py-1.5 text-right font-mono font-semibold">{formatPEN(p.totalPen)}</td>
                      </tr>
                    ))}
                    {report.productsSummary.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                          No hay productos vendidos registrados en este turno.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
