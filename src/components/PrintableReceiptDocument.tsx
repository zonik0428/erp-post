import React, { useEffect, useState } from 'react';
import { formatPEN } from '../lib/firestoreErrors.ts';
import { isDisplayableProductImage } from '../lib/imageUtils.ts';
import type { TicketPaperSize, TicketTemplateId } from '../types/erp.ts';
import { SunatQrCode } from './SunatQrCode.tsx';

export const TICKET_TEMPLATE_OPTIONS: {
  id: TicketTemplateId;
  label: string;
  description: string;
}[] = [
  {
    id: 'classic',
    label: 'Clásico Térmico',
    description: 'Formato tradicional de caja con separadores punteados y lectura rápida.',
  },
  {
    id: 'modern',
    label: 'Moderno Corporativo',
    description: 'Franja de comprobante en alto contraste negro/blanco y tabla ordenada.',
  },
  {
    id: 'compact',
    label: 'Compacto Ahorro',
    description: 'Diseño condensado de una línea por ítem para ahorrar rollo térmico.',
  },
  {
    id: 'detailed',
    label: 'Detallado SUNAT',
    description: 'Recuadro fiscal RUC + documento y columnas detalladas ideal para 80 mm o A4.',
  },
];

export const TICKET_PAPER_SIZE_OPTIONS: {
  id: TicketPaperSize;
  label: string;
  hint: string;
}[] = [
  {
    id: '80mm',
    label: 'Térmico 80 mm',
    hint: 'Rollo estándar (ocupa todo el ancho imprimible)',
  },
  {
    id: '58mm',
    label: 'Térmico 58 mm',
    hint: 'Rollo angosto / ticketera portátil',
  },
  {
    id: 'a4',
    label: 'Hoja A4 (210 mm)',
    hint: 'Impresora convencional o PDF oficina',
  },
];

export interface PrintableReceiptItem {
  name: string;
  quantity: number;
  unitPrice?: number;
  discountAmount?: number;
  lineTotal: number;
}

export interface PrintableReceiptPayment {
  label: string;
  amount: number;
}

export interface PrintableReceiptDocumentProps {
  template: TicketTemplateId;
  paperSize: TicketPaperSize;
  enablePrintPageRule?: boolean;
  companyName: string;
  legalBusinessName?: string;
  logoUrl?: string;
  ruc: string;
  fiscalAddress?: string;
  phone?: string;
  email?: string;
  branchCode: string;
  registerCode?: string;
  documentTitle: string;
  fullNumber: string;
  dateTimeLabel: string;
  customerName: string;
  customerDocNumber: string;
  cashierName?: string;
  notes?: string;
  relatedFullNumber?: string;
  creditNoteReason?: string;
  isVoided?: boolean;
  items: PrintableReceiptItem[];
  discountTotal?: number;
  cardSurcharge?: number;
  cardSurchargePercent?: number;
  taxTotal: number;
  total: number;
  payments?: PrintableReceiptPayment[];
  cashReceived?: number;
  changeAmount?: number;
  qrValue?: string;
  hash?: string;
  pseMessage?: string;
  footer?: string;
  validityLabel?: string;
  nonFiscalNotice?: string;
  advanceOrderCode?: string;
  advanceDepositAmount?: number;
  advanceDepositMethodLabel?: string;
  pendingBalanceAmount?: number;
}

export function PrintableReceiptDocument(props: PrintableReceiptDocumentProps) {
  const {
    template = 'classic',
    paperSize = '80mm',
    enablePrintPageRule = false,
    companyName,
    legalBusinessName,
    logoUrl,
    ruc,
    fiscalAddress,
    phone,
    email,
    branchCode,
    registerCode,
    documentTitle,
    fullNumber,
    dateTimeLabel,
    customerName,
    customerDocNumber,
    cashierName,
    notes,
    relatedFullNumber,
    creditNoteReason,
    isVoided = false,
    items,
    discountTotal = 0,
    cardSurcharge = 0,
    cardSurchargePercent,
    taxTotal,
    total,
    payments = [],
    cashReceived = 0,
    changeAmount = 0,
    qrValue,
    hash,
    pseMessage,
    footer,
    validityLabel,
    nonFiscalNotice,
    advanceOrderCode,
    advanceDepositAmount = 0,
    advanceDepositMethodLabel,
    pendingBalanceAmount,
  } = props;

  useEffect(() => {
    if (!enablePrintPageRule || typeof document === 'undefined') return;
    const styleId = 'erp-thermal-print-page-rule';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }

    if (paperSize === '58mm') {
      styleEl.textContent = '@media print { @page { size: 58mm auto; margin: 1.5mm 2mm; } }';
    } else if (paperSize === 'a4') {
      styleEl.textContent = '@media print { @page { size: A4 portrait; margin: 10mm; } }';
    } else {
      styleEl.textContent = '@media print { @page { size: 80mm auto; margin: 1.5mm 2.5mm; } }';
    }

    return () => {
      if (styleEl && styleEl.parentNode) {
        styleEl.parentNode.removeChild(styleEl);
      }
    };
  }, [enablePrintPageRule, paperSize]);

  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  const is58 = paperSize === '58mm';
  const isA4 = paperSize === 'a4';
  const isCompact = template === 'compact';
  const isModern = template === 'modern';
  const isDetailed = template === 'detailed';

  const previewWidthClass = is58
    ? 'max-w-[250px]'
    : isA4
      ? 'max-w-[620px]'
      : 'max-w-[330px]';

  const fontSizeClass = is58
    ? 'text-[10.5px] leading-snug'
    : isA4
      ? 'text-xs leading-normal'
      : isCompact
        ? 'text-[11px] leading-tight'
        : 'text-xs leading-snug';

  const fontFamilyClass = isModern || isDetailed ? 'font-sans' : 'font-mono';
  const qrSize = is58 ? 88 : isA4 ? 120 : 108;
  const opGravada = Math.max(0, total - taxTotal);
  const surchargePctLabel =
    typeof cardSurchargePercent === 'number' && cardSurchargePercent > 0 ? cardSurchargePercent : 5;

  const cleanLogoUrl = (logoUrl || '').trim();
  const hasLogo = !logoFailed && isDisplayableProductImage(cleanLogoUrl);
  const legalLineText = (legalBusinessName || '').trim() || companyName.trim();
  const showLegalSubtitle =
    hasLogo ||
    (Boolean(legalBusinessName) &&
      legalBusinessName!.trim().toUpperCase() !== companyName.trim().toUpperCase());

  const logoSizeClass = isA4
    ? 'max-h-14 max-w-[210px]'
    : is58
      ? 'max-h-9 max-w-[140px]'
      : isCompact
        ? 'max-h-10 max-w-[165px]'
        : 'max-h-12 max-w-[190px]';

  const printSafeWidthClass = is58
    ? 'print:w-full print:max-w-[46mm] print:mx-auto print:pl-[0.5mm] print:pr-[2mm]'
    : isA4
      ? 'print:w-full print:max-w-none print:p-0'
      : 'print:w-full print:max-w-[68mm] print:mx-auto print:pl-[0.5mm] print:pr-[2mm]';

  return (
    <div
      data-paper-size={paperSize}
      className={`thermal-receipt-sheet w-full mx-auto bg-white text-black border border-slate-300 rounded-lg ${previewWidthClass} ${fontSizeClass} ${fontFamilyClass} ${
        isA4 ? 'p-6 sm:p-8' : is58 ? 'p-2.5' : 'p-3.5'
      } ${printSafeWidthClass} print:border-0 print:rounded-none print:shadow-none print:py-0 print:box-border`}
    >
      {/* CABECERA SEGÚN DISEÑO */}
      {isDetailed && isA4 ? (
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b-2 border-black pb-3 mb-3">
          <div className="space-y-0.5 min-w-0">
            {hasLogo ? (
              <img
                src={cleanLogoUrl}
                alt={legalLineText}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className={`thermal-company-logo block mb-1.5 object-contain object-left ${logoSizeClass}`}
              />
            ) : (
              <p className="font-bold text-base uppercase tracking-tight text-black">{companyName}</p>
            )}
            {showLegalSubtitle && (
              <p className="text-[11px] font-semibold uppercase text-black">{legalLineText}</p>
            )}
            {fiscalAddress && <p className="text-[11px] text-black">{fiscalAddress}</p>}
            <p className="text-[11px] text-black">
              Sede: {branchCode}
              {registerCode ? ` · Caja: ${registerCode}` : ''}
              {phone ? ` · Tel: ${phone}` : ''}
            </p>
            {email && <p className="text-[11px] text-black">{email}</p>}
          </div>
          <div className="border-2 border-black rounded px-4 py-2 text-center shrink-0">
            <p className="font-bold text-xs font-mono">RUC: {ruc}</p>
            <p className="font-bold text-xs uppercase mt-0.5">{documentTitle}</p>
            <p className="font-bold text-sm font-mono mt-0.5">{fullNumber}</p>
          </div>
        </div>
      ) : isDetailed ? (
        <div className="text-center space-y-1 pb-2.5 mb-2 border-b-2 border-black">
          {hasLogo ? (
            <img
              src={cleanLogoUrl}
              alt={legalLineText}
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className={`thermal-company-logo block mx-auto mb-1 object-contain ${logoSizeClass}`}
            />
          ) : (
            <p className="font-bold text-sm uppercase leading-tight">{companyName}</p>
          )}
          {showLegalSubtitle && (
            <p className="text-[10px] font-semibold uppercase">{legalLineText}</p>
          )}
          {fiscalAddress && <p className="text-[10px]">{fiscalAddress}</p>}
          {(phone || email) && (
            <p className="text-[10px]">
              {[phone ? `Tel: ${phone}` : '', email || ''].filter(Boolean).join(' · ')}
            </p>
          )}
          <div className="mt-1.5 border border-black rounded py-1.5 px-2">
            <p className="font-mono font-bold text-[11px]">RUC: {ruc}</p>
            <p className="font-bold uppercase text-xs">{documentTitle}</p>
            <p className="font-mono font-bold text-sm">{fullNumber}</p>
          </div>
          <p className="text-[10px] font-mono pt-0.5">
            {branchCode}
            {registerCode ? ` · Caja ${registerCode}` : ''} · {dateTimeLabel}
          </p>
        </div>
      ) : isModern ? (
        <div className="text-center space-y-1 pb-2.5 mb-2 border-b border-black">
          {hasLogo ? (
            <img
              src={cleanLogoUrl}
              alt={legalLineText}
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className={`thermal-company-logo block mx-auto mb-1 object-contain ${logoSizeClass}`}
            />
          ) : (
            <p className="font-bold text-sm uppercase tracking-wide">{companyName}</p>
          )}
          {showLegalSubtitle && (
            <p className="text-[10px] font-semibold uppercase">{legalLineText}</p>
          )}
          <p className="font-mono font-bold text-[11px]">RUC: {ruc}</p>
          {fiscalAddress && <p className="text-[10px]">{fiscalAddress}</p>}
          {(phone || email) && (
            <p className="text-[10px]">
              {[phone ? `Tel: ${phone}` : '', email || ''].filter(Boolean).join(' · ')}
            </p>
          )}
          <div className="thermal-inverted-band bg-slate-900 text-white rounded print:rounded-none py-1.5 px-2 mt-1.5">
            <p className="font-bold uppercase text-[11px] tracking-wide">{documentTitle}</p>
            <p className="font-mono font-bold text-sm">{fullNumber}</p>
          </div>
          <p className="text-[10px] font-mono pt-0.5">
            Sede {branchCode}
            {registerCode ? ` · Caja ${registerCode}` : ''} · {dateTimeLabel}
          </p>
        </div>
      ) : (
        <div
          className={`text-center border-b border-dashed border-slate-500 print:border-black ${
            isCompact ? 'pb-1.5 mb-1.5 space-y-0.5' : 'pb-2.5 mb-2 space-y-0.5'
          }`}
        >
          {hasLogo ? (
            <img
              src={cleanLogoUrl}
              alt={legalLineText}
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className={`thermal-company-logo block mx-auto mb-1 object-contain ${logoSizeClass}`}
            />
          ) : (
            <p className="font-bold text-sm uppercase leading-tight">{companyName}</p>
          )}
          {(hasLogo || (showLegalSubtitle && !isCompact)) && (
            <p className="text-[10px] font-semibold uppercase">{legalLineText}</p>
          )}
          <p className="font-bold text-[11px]">RUC: {ruc}</p>
          {fiscalAddress && <p className="text-[10px] leading-tight">{fiscalAddress}</p>}
          {!isCompact && (phone || email) && (
            <p className="text-[10px]">
              {[phone ? `Tel: ${phone}` : '', email || ''].filter(Boolean).join(' · ')}
            </p>
          )}
          <p className="text-[10px]">
            Sede {branchCode}
            {registerCode ? ` · Caja ${registerCode}` : ''}
          </p>
          <p className="font-bold text-xs uppercase pt-1">{documentTitle}</p>
          <p className="font-bold text-sm">{fullNumber}</p>
          <p className="text-[10px]">{dateTimeLabel}</p>
        </div>
      )}

      {isVoided && (
        <div className="thermal-voided-banner mb-2 border border-red-600 print:border-black py-1 px-2 text-center font-bold text-red-700 print:text-black uppercase text-[11px]">
          *** COMPROBANTE ANULADO ***
        </div>
      )}

      {/* DATOS DEL CLIENTE Y REFERENCIA */}
      <div
        className={`border-b ${
          isModern || isDetailed ? 'border-slate-300 print:border-black' : 'border-dashed border-slate-500 print:border-black'
        } ${isCompact ? 'pb-1.5 mb-1.5 space-y-0.5 text-[10px]' : 'pb-2 mb-2 space-y-0.5 text-[11px]'}`}
      >
        {(isDetailed || isModern) && (
          <p>
            <span className="font-semibold">Fecha:</span> {dateTimeLabel}
          </p>
        )}
        <p className="break-words">
          <span className="font-semibold">Cliente:</span> {customerName}
        </p>
        <p>
          <span className="font-semibold">Doc.:</span> {customerDocNumber}
        </p>
        {cashierName && (
          <p>
            <span className="font-semibold">Cajero:</span> {cashierName}
          </p>
        )}
        {notes && (
          <p className="font-semibold break-words">Ref.: {notes}</p>
        )}
        {relatedFullNumber && (
          <p className="font-semibold">Comprobante ref.: {relatedFullNumber}</p>
        )}
        {creditNoteReason && (
          <p className="break-words">
            <span className="font-semibold">Motivo NC:</span> {creditNoteReason}
          </p>
        )}
        {validityLabel && (
          <p className="font-semibold break-words">{validityLabel}</p>
        )}
      </div>

      {nonFiscalNotice && (
        <div className="mb-2 border border-dashed border-slate-500 print:border-black py-1 px-2 text-center font-bold uppercase text-[9.5px]">
          {nonFiscalNotice}
        </div>
      )}

      {/* DETALLE DE PRODUCTOS */}
      {isModern || isDetailed ? (
        <div className="border-b border-slate-300 print:border-black pb-2 mb-2">
          <table className={`w-full border-collapse ${is58 ? 'text-[10px]' : 'text-[11px]'}`}>
            <thead>
              <tr className="border-b border-black text-left font-bold">
                <th className="py-1 pr-1">Cant / Descripción</th>
                {!is58 && <th className="py-1 px-1 text-right whitespace-nowrap">P.U.</th>}
                <th className="py-1 pl-1 text-right whitespace-nowrap">Importe</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 print:divide-black/30">
              {items.map((item, idx) => (
                <tr key={`${item.name}_${idx}`}>
                  <td className="py-1 pr-1 align-top min-w-0">
                    <p className="font-semibold break-words leading-tight">{item.name}</p>
                    <p className="text-[10px] font-mono">
                      {item.quantity} {typeof item.unitPrice === 'number' && is58 ? `x ${formatPEN(item.unitPrice)}` : 'und'}
                      {(item.discountAmount ?? 0) > 0 ? ` (-${formatPEN(item.discountAmount)})` : ''}
                    </p>
                  </td>
                  {!is58 && (
                    <td className="py-1 px-1 text-right align-top font-mono whitespace-nowrap tabular-nums">
                      {typeof item.unitPrice === 'number' ? formatPEN(item.unitPrice) : '—'}
                    </td>
                  )}
                  <td className="py-1 pl-1 text-right align-top font-mono font-bold whitespace-nowrap tabular-nums">
                    {formatPEN(item.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className={`border-b border-dashed border-slate-500 print:border-black ${
            isCompact ? 'pb-1.5 mb-1.5 space-y-1' : 'pb-2 mb-2 space-y-1.5'
          }`}
        >
          {items.map((item, idx) => (
            <div key={`${item.name}_${idx}`} className={`flex justify-between gap-1.5 ${is58 ? 'text-[10px]' : 'text-[11px]'}`}>
              <div className="min-w-0 flex-1">
                <p className="font-semibold break-words leading-tight">
                  {isCompact ? `${item.quantity}x ${item.name}` : item.name}
                </p>
                {!isCompact && (
                  <p className="text-[10px]">
                    {typeof item.unitPrice === 'number'
                      ? `${item.quantity} x ${formatPEN(item.unitPrice)}`
                      : `Cant: ${item.quantity}`}
                    {(item.discountAmount ?? 0) > 0 ? ` (-${formatPEN(item.discountAmount)})` : ''}
                  </p>
                )}
              </div>
              <span className="font-bold shrink-0 text-right font-mono tabular-nums whitespace-nowrap">
                {formatPEN(item.lineTotal)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* TOTALES */}
      <div className={`space-y-0.5 mb-2 ${is58 ? 'text-[10px]' : 'text-[11px]'}`}>
        <div className="flex justify-between gap-1.5 items-baseline">
          <span className="min-w-0">Op. Gravada:</span>
          <span className="font-mono tabular-nums shrink-0 whitespace-nowrap">{formatPEN(opGravada)}</span>
        </div>
        <div className="flex justify-between gap-1.5 items-baseline">
          <span className="min-w-0">IGV (18%):</span>
          <span className="font-mono tabular-nums shrink-0 whitespace-nowrap">{formatPEN(taxTotal)}</span>
        </div>
        {discountTotal > 0 && (
          <div className="flex justify-between gap-1.5 items-baseline">
            <span className="min-w-0">Descuento:</span>
            <span className="font-mono tabular-nums shrink-0 whitespace-nowrap">-{formatPEN(discountTotal)}</span>
          </div>
        )}
        {cardSurcharge > 0 && (
          <div className="flex justify-between gap-1.5 items-baseline font-semibold">
            <span className="min-w-0">Recargo {surchargePctLabel}% pago con tarjeta:</span>
            <span className="font-mono tabular-nums shrink-0 whitespace-nowrap">+{formatPEN(cardSurcharge)}</span>
          </div>
        )}
        <div
          className={`flex justify-between gap-1.5 items-baseline font-bold pt-1 mt-1 border-t border-black ${
            is58 ? 'text-[11px]' : 'text-[13px]'
          }`}
        >
          <span className="min-w-0">IMPORTE TOTAL:</span>
          <span className="font-mono tabular-nums shrink-0 whitespace-nowrap">{formatPEN(total)}</span>
        </div>
        {cardSurcharge > 0 && (
          <p className="text-[9.5px] font-sans pt-0.5 leading-tight">
            * Incluye recargo del {surchargePctLabel}% por pago con tarjeta (monto redondeado).
          </p>
        )}
        {advanceDepositAmount > 0 && (
          <div className="pt-1 mt-1 border-t border-dashed border-slate-400 print:border-black space-y-0.5">
            <div className="flex justify-between gap-1.5 items-baseline font-semibold">
              <span className="min-w-0">
                Adelanto recibido
                {advanceOrderCode ? ` (${advanceOrderCode})` : ''}
                {advanceDepositMethodLabel ? ` · ${advanceDepositMethodLabel}` : ''}:
              </span>
              <span className="font-mono tabular-nums shrink-0 whitespace-nowrap">-{formatPEN(advanceDepositAmount)}</span>
            </div>
            {typeof pendingBalanceAmount === 'number' && pendingBalanceAmount > 0 && (
              <div className={`flex justify-between gap-1.5 items-baseline font-bold pt-0.5 ${is58 ? 'text-[10.5px]' : 'text-xs'}`}>
                <span className="min-w-0">SALDO PENDIENTE AL RECOGER:</span>
                <span className="font-mono tabular-nums shrink-0 whitespace-nowrap">{formatPEN(pendingBalanceAmount)}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* MEDIOS DE PAGO */}
      {(payments.length > 0 || advanceDepositAmount > 0) && (
        <div
          className={`border-t ${
            isModern || isDetailed ? 'border-slate-300 print:border-black' : 'border-dashed border-slate-500 print:border-black'
          } pt-1.5 mb-2 space-y-0.5 ${is58 ? 'text-[9.5px]' : 'text-[10.5px]'}`}
        >
          {payments.map((p, idx) => (
            <div key={idx} className="flex justify-between gap-1.5 items-baseline">
              <span className="min-w-0 truncate">{p.label}</span>
              <span className="font-mono font-semibold shrink-0 tabular-nums whitespace-nowrap">{formatPEN(p.amount)}</span>
            </div>
          ))}
          {cashReceived > 0 && (
            <div className="flex justify-between gap-1.5 items-baseline">
              <span className="min-w-0">Efectivo entregado:</span>
              <span className="font-mono font-semibold shrink-0 tabular-nums whitespace-nowrap">{formatPEN(cashReceived)}</span>
            </div>
          )}
          {changeAmount > 0 && (
            <div className="flex justify-between gap-1.5 items-baseline font-bold">
              <span className="min-w-0">Vuelto entregado:</span>
              <span className="font-mono shrink-0 tabular-nums whitespace-nowrap">{formatPEN(changeAmount)}</span>
            </div>
          )}
        </div>
      )}

      {/* QR SUNAT Y MENSAJE DE VALIDACIÓN */}
      {qrValue && (
        <div
          className={`border-t ${
            isModern || isDetailed ? 'border-slate-300 print:border-black' : 'border-dashed border-slate-500 print:border-black'
          } pt-2 text-center space-y-1`}
        >
          <SunatQrCode value={qrValue} size={qrSize} />
          {hash && <p className="text-[8.5px] font-mono break-all">Resumen: {hash}</p>}
          <p className="text-[9.5px] font-sans leading-tight">
            Representación impresa de la {documentTitle.toLowerCase()}
          </p>
          {pseMessage && (
            <p className="text-[9.5px] font-sans leading-tight">{pseMessage}</p>
          )}
        </div>
      )}

      {/* PIE DE PÁGINA */}
      {footer && (
        <p
          className={`text-center text-[9.5px] font-sans border-t ${
            isModern || isDetailed ? 'border-slate-300 print:border-black' : 'border-dashed border-slate-500 print:border-black'
          } mt-2 pt-2 leading-tight`}
        >
          {footer}
        </p>
      )}
    </div>
  );
}
