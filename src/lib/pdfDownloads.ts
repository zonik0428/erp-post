import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { formatLimaDateTime, formatPEN } from './firestoreErrors.ts';
import { isSafeStoredMediaPath } from './imageUtils.ts';
import type { CashReportFormat, CashSessionReportData } from './cashSessionReports.ts';

import type { TicketPaperSize, TicketTemplateId } from '../types/erp.ts';

export interface ReceiptPdfParams {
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
  paperSize?: TicketPaperSize;
  template?: TicketTemplateId;
  items: Array<{
    name: string;
    quantity: number;
    unitPrice?: number;
    lineTotal: number;
  }>;
  discountTotal?: number;
  cardSurcharge?: number;
  cardSurchargePercent?: number;
  taxTotal: number;
  total: number;
  payments?: Array<{ label: string; amount: number }>;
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
  filename: string;
}

function safePdfFilename(raw: string): string {
  const clean = (raw || 'comprobante')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_');
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
}

export async function downloadReceiptPdf(params: ReceiptPdfParams): Promise<void> {
  const paperSize: TicketPaperSize = params.paperSize || '80mm';
  const template: TicketTemplateId = params.template || 'classic';
  const widthMm = paperSize === '58mm' ? 58 : paperSize === 'a4' ? 210 : 80;
  const margin = paperSize === 'a4' ? 14 : 4.5;
  const contentWidth = widthMm - margin * 2;
  const is58 = paperSize === '58mm';
  const isA4 = paperSize === 'a4';
  const isCompact = template === 'compact';
  const isModern = template === 'modern';
  const isDetailed = template === 'detailed';
  const fontScale = is58 ? 0.86 : isA4 ? 1.15 : 1;

  const measureDoc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: isA4 ? 'a4' : [widthMm, 260],
  });

  const qrDataUrl = params.qrValue
    ? await QRCode.toDataURL(params.qrValue, {
        width: 360,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#000000', light: '#ffffff' },
      })
    : '';

  const pdfLogo = await (async (): Promise<{
    dataUrl: string;
    width: number;
    height: number;
  } | null> => {
    const src = (params.logoUrl || '').trim();
    if (!src || typeof document === 'undefined') return null;
    if (
      !isSafeStoredMediaPath(src) &&
      !(/^https?:\/\//i.test(src)) &&
      !(/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(src))
    ) {
      return null;
    }
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        const timeout = window.setTimeout(() => reject(new Error('timeout')), 2200);
        if (/^https?:\/\//i.test(src)) {
          el.crossOrigin = 'anonymous';
        }
        el.onload = () => {
          window.clearTimeout(timeout);
          resolve(el);
        };
        el.onerror = () => {
          window.clearTimeout(timeout);
          reject(new Error('logo-load-error'));
        };
        el.src = src;
      });
      const w = img.naturalWidth || img.width || 1;
      const h = img.naturalHeight || img.height || 1;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const jpegUrl = canvas.toDataURL('image/jpeg', 0.9);
      return { dataUrl: jpegUrl, width: w, height: h };
    } catch {
      return null;
    }
  })();

  const renderIntoDoc = (doc: jsPDF, draw: boolean): number => {
    let y = isA4 ? 14 : 6;
    const rightColWidth = isA4 ? 42 : is58 ? 16 : 22;

    const addCentered = (text: string, fontSize: number, bold = false, gap = 3.8) => {
      if (!text.trim()) return;
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(fontSize * fontScale);
      const lines = doc.splitTextToSize(text.trim(), contentWidth) as string[];
      for (const line of lines) {
        if (draw) doc.text(line, widthMm / 2, y, { align: 'center' });
        y += gap * fontScale;
      }
    };

    const addLeft = (text: string, fontSize = 8, bold = false, gap = 3.5) => {
      if (!text.trim()) return;
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(fontSize * fontScale);
      const lines = doc.splitTextToSize(text.trim(), contentWidth) as string[];
      for (const line of lines) {
        if (draw) doc.text(line, margin, y);
        y += gap * fontScale;
      }
    };

    const addRow = (left: string, right: string, fontSize = 8, bold = false, gap = 3.8) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(fontSize * fontScale);
      const maxLeftWidth = contentWidth - rightColWidth;
      const lines = doc.splitTextToSize(left, maxLeftWidth) as string[];
      if (draw) {
        doc.text(lines[0] || '', margin, y);
        doc.text(right, widthMm - margin, y, { align: 'right' });
      }
      y += gap * fontScale;
      for (let i = 1; i < lines.length; i += 1) {
        if (draw) doc.text(lines[i], margin, y);
        y += (gap - 0.4) * fontScale;
      }
    };

    const addDivider = (solid = false) => {
      y += 1;
      if (draw) {
        doc.setDrawColor(0, 0, 0);
        if (!solid && !isModern && !isDetailed) {
          doc.setLineDashPattern([1, 1], 0);
        }
        doc.line(margin, y, widthMm - margin, y);
        doc.setLineDashPattern([], 0);
      }
      y += 3.0;
    };

    if (draw) doc.setTextColor(0, 0, 0);

    const legalDisplay = (params.legalBusinessName || params.companyName).trim();
    if (pdfLogo) {
      const maxLogoW = is58 ? 34 : isA4 ? 58 : 46;
      const maxLogoH = is58 ? 12 : isA4 ? 20 : 16;
      const scale = Math.min(maxLogoW / pdfLogo.width, maxLogoH / pdfLogo.height);
      const drawW = Math.max(8, pdfLogo.width * scale);
      const drawH = Math.max(5, pdfLogo.height * scale);
      if (draw) {
        doc.addImage(pdfLogo.dataUrl, 'JPEG', (widthMm - drawW) / 2, y, drawW, drawH);
      }
      y += drawH + 3.2;
      addCentered(legalDisplay.toUpperCase(), 7.8, true, 3.4);
    } else {
      addCentered(params.companyName.toUpperCase(), 9.5, true, 4.0);
      if (
        params.legalBusinessName &&
        params.legalBusinessName.trim().toUpperCase() !== params.companyName.trim().toUpperCase() &&
        !isCompact
      ) {
        addCentered(params.legalBusinessName.toUpperCase(), 7.5, true, 3.2);
      }
    }
    addCentered(`RUC: ${params.ruc}`, 8.5, true, 3.6);
    if (params.fiscalAddress) {
      addCentered(params.fiscalAddress, 7.2, false, 3.1);
    }
    if (!isCompact && (params.phone || params.email)) {
      addCentered(
        [params.phone ? `Tel: ${params.phone}` : '', params.email || ''].filter(Boolean).join(' · '),
        7.0,
        false,
        3.0
      );
    }
    addCentered(
      params.registerCode ? `Sede ${params.branchCode} · Caja ${params.registerCode}` : `Sede ${params.branchCode}`,
      7.4,
      false,
      3.4
    );

    y += 1;
    if (isModern) {
      const boxH = 10.5 * fontScale;
      if (draw) {
        doc.setFillColor(0, 0, 0);
        doc.rect(margin, y - 3, contentWidth, boxH, 'F');
        doc.setTextColor(255, 255, 255);
      }
      addCentered(params.documentTitle.toUpperCase(), 8.5, true, 3.8);
      addCentered(params.fullNumber, 9.8, true, 4.2);
      if (draw) doc.setTextColor(0, 0, 0);
      y += 1.5;
    } else if (isDetailed) {
      const boxStart = y - 2.5;
      addCentered(params.documentTitle.toUpperCase(), 9, true, 3.8);
      addCentered(params.fullNumber, 10, true, 4.2);
      if (draw) {
        doc.setDrawColor(0, 0, 0);
        doc.rect(margin, boxStart, contentWidth, y - boxStart);
      }
      y += 1.5;
    } else {
      addCentered(params.documentTitle.toUpperCase(), 9, true, 3.8);
      addCentered(params.fullNumber, 10, true, 4.4);
    }

    if (params.isVoided) {
      if (draw) doc.setTextColor(185, 28, 28);
      addCentered('*** COMPROBANTE ANULADO ***', 8.5, true, 4.0);
      if (draw) doc.setTextColor(0, 0, 0);
    }

    addDivider();

    addLeft(`Fecha: ${params.dateTimeLabel}`, 7.8, false, 3.3);
    addLeft(`Cliente: ${params.customerName}`, 7.8, false, 3.3);
    addLeft(`Doc.: ${params.customerDocNumber}`, 7.8, false, 3.3);
    if (params.cashierName) addLeft(`Cajero: ${params.cashierName}`, 7.8, false, 3.3);
    if (params.notes) addLeft(`Ref.: ${params.notes}`, 7.8, true, 3.3);
    if (params.relatedFullNumber) addLeft(`Comprobante ref.: ${params.relatedFullNumber}`, 7.8, true, 3.3);
    if (params.creditNoteReason) addLeft(`Motivo: ${params.creditNoteReason}`, 7.8, false, 3.3);
    if (params.validityLabel) addLeft(params.validityLabel, 7.6, true, 3.3);
    if (params.nonFiscalNotice) {
      y += 0.5;
      addCentered(params.nonFiscalNotice.toUpperCase(), 7.4, true, 3.4);
    }

    addDivider();

    for (const item of params.items) {
      if (isCompact) {
        addRow(`${item.quantity}x ${item.name}`, formatPEN(item.lineTotal), 7.6, true, 3.2);
      } else {
        const subLabel =
          typeof item.unitPrice === 'number'
            ? `${item.quantity} x ${formatPEN(item.unitPrice)}`
            : `Cant: ${item.quantity}`;
        addRow(item.name, formatPEN(item.lineTotal), 7.8, true, 3.3);
        addLeft(`  ${subLabel}`, 7.2, false, 3.0);
      }
    }

    addDivider();

    addRow('Op. Gravada:', formatPEN(params.total - params.taxTotal), 7.8, false, 3.4);
    addRow('IGV (18%):', formatPEN(params.taxTotal), 7.8, false, 3.4);
    if ((params.discountTotal ?? 0) > 0) {
      addRow('Descuento:', `-${formatPEN(params.discountTotal ?? 0)}`, 7.8, false, 3.4);
    }
    const surchargePctLabel =
      typeof params.cardSurchargePercent === 'number' && params.cardSurchargePercent > 0
        ? params.cardSurchargePercent
        : 5;
    if ((params.cardSurcharge ?? 0) > 0) {
      addRow(`Recargo ${surchargePctLabel}% tarjeta:`, `+${formatPEN(params.cardSurcharge ?? 0)}`, 7.8, false, 3.4);
    }
    y += 0.5;
    addRow('IMPORTE TOTAL:', formatPEN(params.total), 9.4, true, 4.4);

    if ((params.cardSurcharge ?? 0) > 0) {
      addLeft(`* Incluye recargo del ${surchargePctLabel}% por pago con tarjeta (redondeado).`, 6.8, false, 3.0);
    }

    if ((params.advanceDepositAmount ?? 0) > 0) {
      y += 1;
      const advLabel = `Adelanto${params.advanceOrderCode ? ` (${params.advanceOrderCode})` : ''}${
        params.advanceDepositMethodLabel ? ` · ${params.advanceDepositMethodLabel}` : ''
      }:`;
      addRow(advLabel, `-${formatPEN(params.advanceDepositAmount ?? 0)}`, 7.6, true, 3.5);
      if (typeof params.pendingBalanceAmount === 'number' && params.pendingBalanceAmount > 0) {
        addRow('SALDO PENDIENTE:', formatPEN(params.pendingBalanceAmount), 8.5, true, 4.0);
      }
    }

    if (params.payments && params.payments.length > 0) {
      addDivider();
      for (const p of params.payments) {
        addRow(p.label, formatPEN(p.amount), 7.5, false, 3.3);
      }
      if ((params.cashReceived ?? 0) > 0) {
        addRow('Efectivo entregado:', formatPEN(params.cashReceived ?? 0), 7.5, false, 3.3);
      }
      if ((params.changeAmount ?? 0) > 0) {
        addRow('Vuelto entregado:', formatPEN(params.changeAmount ?? 0), 7.5, true, 3.3);
      }
    }

    if (qrDataUrl) {
      addDivider();
      const qrSize = is58 ? 22 : isA4 ? 32 : 27;
      if (draw) {
        doc.addImage(qrDataUrl, 'PNG', (widthMm - qrSize) / 2, y, qrSize, qrSize);
      }
      y += qrSize + 3;
      if (params.hash) {
        addCentered(`Resumen: ${params.hash}`, 6.5, false, 2.8);
      }
      addCentered(`Representación impresa de la ${params.documentTitle.toLowerCase()}`, 7.0, false, 3.1);
    }

    if (params.footer) {
      addDivider();
      addCentered(params.footer, 7.0, false, 3.1);
    }

    return y + 5;
  };

  if (isA4) {
    const finalDoc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });
    renderIntoDoc(finalDoc, true);
    finalDoc.save(safePdfFilename(params.filename));
    return;
  }

  const finalHeight = Math.max(95, Math.ceil(renderIntoDoc(measureDoc, false)));
  const finalDoc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [widthMm, finalHeight],
  });
  renderIntoDoc(finalDoc, true);
  finalDoc.save(safePdfFilename(params.filename));
}

export function downloadCashReportPdf(report: CashSessionReportData, format: CashReportFormat): void {
  const { session, branch, company } = report;
  const isTicket = format === 'ticket80' || format === 'ticket58';

  if (isTicket) {
    const widthMm = format === 'ticket58' ? 58 : 80;
    const is58 = format === 'ticket58';
    const margin = is58 ? 2.5 : 3.5;
    const contentWidth = widthMm - margin * 2;
    const measureDoc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [widthMm, 260] });

    const renderTicket = (doc: jsPDF, draw: boolean): number => {
      let y = 6;
      const lineGap = is58 ? 3.2 : 3.6;
      const baseSize = is58 ? 7.2 : 8.0;
      const rightColW = is58 ? 16 : 22;

      if (draw) doc.setTextColor(0, 0, 0);

      const center = (text: string, size: number, bold = false) => {
        if (!text.trim()) return;
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(size);
        const lines = doc.splitTextToSize(text.trim(), contentWidth) as string[];
        for (const l of lines) {
          if (draw) doc.text(l, widthMm / 2, y, { align: 'center' });
          y += lineGap + 0.3;
        }
      };
      const left = (text: string, size = baseSize, bold = false) => {
        if (!text.trim()) return;
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(size);
        const lines = doc.splitTextToSize(text.trim(), contentWidth) as string[];
        for (const l of lines) {
          if (draw) doc.text(l, margin, y);
          y += lineGap;
        }
      };
      const row = (lText: string, rText: string, size = baseSize, bold = false) => {
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(size);
        const lines = doc.splitTextToSize(lText, contentWidth - rightColW) as string[];
        if (draw) {
          doc.text(lines[0] || '', margin, y);
          doc.text(rText, widthMm - margin, y, { align: 'right' });
        }
        y += lineGap;
        for (let i = 1; i < lines.length; i += 1) {
          if (draw) doc.text(lines[i], margin, y);
          y += lineGap - 0.3;
        }
      };
      const div = (solid = false) => {
        y += 0.8;
        if (draw) {
          doc.setDrawColor(0, 0, 0);
          if (!solid) doc.setLineDashPattern([1, 1], 0);
          doc.line(margin, y, widthMm - margin, y);
          doc.setLineDashPattern([], 0);
        }
        y += 2.8;
      };

      const companyDisplay = company.tradeName || company.businessName;
      center(companyDisplay.toUpperCase(), baseSize + 1.2, true);
      if (
        company.businessName &&
        company.businessName.trim().toUpperCase() !== companyDisplay.trim().toUpperCase()
      ) {
        center(company.businessName.toUpperCase(), baseSize - 0.6, true);
      }
      center(`RUC: ${company.ruc}`, baseSize + 0.4, true);
      if (company.fiscalAddress) center(company.fiscalAddress, baseSize - 0.8, false);
      if (company.phone) center(`Tel: ${company.phone}`, baseSize - 0.8, false);

      y += 0.8;
      if (draw) {
        doc.setFillColor(0, 0, 0);
        doc.rect(margin, y - 3.2, contentWidth, 5.2, 'F');
        doc.setTextColor(255, 255, 255);
      }
      center('REPORTE CIERRE / TURNO POS', baseSize + 0.3, true);
      if (draw) doc.setTextColor(0, 0, 0);
      y += 1.2;

      left(`Sede: ${branch ? branch.name : session.branchCode}`);
      left(`Caja: ${session.registerCode} (${session.registerName})`);
      left(`Cajero: ${session.openedByName}`);
      left(`Estado: ${session.status === 'open' ? 'Aperturada (En curso)' : 'Cerrada'}`);
      left(`Apertura: ${formatLimaDateTime(session.openedAt)}`);
      left(`Cierre: ${session.status === 'closed' ? formatLimaDateTime(session.closedAt) : 'En curso'}`);
      left(`Emitido: ${report.generatedAtLabel}`);

      div();
      left('MONTOS DE OPERACIÓN', baseSize, true);
      row('Saldo inicial:', formatPEN(session.openingAmount));
      row('Ventas efectivo:', formatPEN(session.cashSalesTotal));
      row('Ventas digitales:', formatPEN(session.digitalSalesTotal));
      row('Ventas tarjeta:', formatPEN(session.cardSalesTotal));
      row(`Total ventas (${report.completedSales.length}):`, formatPEN(session.salesTotal), baseSize, true);
      row('Ingresos manuales (+):', formatPEN(session.cashInTotal));
      row('Egresos / Retiros (-):', formatPEN(session.cashOutTotal));
      div(true);
      row('EFECTIVO ESPERADO:', formatPEN(session.expectedCash), baseSize + 0.4, true);
      if (session.status === 'closed') {
        row('Efectivo declarado:', formatPEN(session.declaredCash));
        const diffTag =
          Math.abs(session.differenceAmount) < 0.01
            ? 'Cuadrado'
            : session.differenceAmount < 0
              ? 'Faltante'
              : 'Sobrante';
        row(`Diferencia (${diffTag}):`, formatPEN(session.differenceAmount), baseSize, true);
      }

      div();
      left('RESUMEN TRIBUTARIO', baseSize, true);
      row(`CPE Bol./Fact. (${report.cpeCount}):`, formatPEN(report.cpeTotal));
      row('Efectivo CPE:', formatPEN(report.cpeCashTotal));
      row(`Nota Venta (${report.ticketCount}):`, formatPEN(report.ticketTotal));
      row('Efectivo Nota Venta:', formatPEN(report.ticketCashTotal));
      row(`Notas Crédito (${report.creditNotesCount}):`, formatPEN(report.creditNotesTotal));
      row(`Anuladas (${report.voidedSales.length}):`, formatPEN(report.voidedTotal));

      div();
      left('MEDIOS DE PAGO', baseSize, true);
      for (const pr of report.paymentRows) {
        row(pr.label, formatPEN(pr.amount));
      }
      row('TOTAL COBRADO:', formatPEN(session.salesTotal), baseSize, true);

      if (report.sessionMovements.length > 0) {
        y += 1.2;
        left(`MOVIMIENTOS MANUALES (${report.sessionMovements.length})`, baseSize - 0.3, true);
        for (const m of report.sessionMovements) {
          const sign = m.type === 'income' ? '+' : '-';
          const tag = m.status === 'voided' ? '[ANUL]' : m.type === 'income' ? 'Ing(+)' : 'Ret(-)';
          row(`${tag} ${m.reason}`, `${sign}${formatPEN(m.amount)}`, baseSize - 0.1, true);
          left(
            `  ${formatLimaDateTime(m.createdAt)} · ${m.actorName}${m.status === 'voided' && m.voidReason ? ` · ${m.voidReason}` : ''}`,
            baseSize - 0.9,
            false
          );
        }
        const net = session.cashInTotal - session.cashOutTotal;
        row(
          'NETO MOV. MANUALES:',
          `${net >= 0 ? '+' : '-'}${formatPEN(Math.abs(net))}`,
          baseSize - 0.1,
          true
        );
      }

      div();
      left(`TRANSACCIONES (${report.sessionSales.length})`, baseSize, true);
      for (const s of report.sessionSales) {
        row(`${s.status === 'voided' ? '[ANUL] ' : ''}${s.fullNumber}`, formatPEN(s.total));
      }

      y += 6;
      div(true);
      center(`Firma Cajero: ${session.openedByName}`, baseSize - 0.5, true);
      return y + 4;
    };

    const h = Math.max(95, Math.ceil(renderTicket(measureDoc, false)));
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [widthMm, h] });
    renderTicket(pdf, true);
    pdf.save(safePdfFilename(`caja-${session.registerCode}-${format}.pdf`));
    return;
  }

  // Formato A4 (General, Efectivo, Productos)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 14;
  const pageW = 210;
  const maxW = pageW - margin * 2;
  let y = 16;

  const ensureSpace = (needed = 10) => {
    if (y + needed > 282) {
      doc.addPage();
      y = 16;
    }
  };

  const titleMap: Record<CashReportFormat, string> = {
    ticket80: 'Reporte de Caja',
    ticket58: 'Reporte de Caja',
    a4: 'Reporte General de Caja',
    efectivo: 'Reporte Detallado de Efectivo',
    productos: 'Reporte de Productos Vendidos',
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(company.businessName, margin, y);
  doc.setFontSize(10);
  doc.text(titleMap[format], pageW - margin, y, { align: 'right' });
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `RUC ${company.ruc} · Sede ${branch ? branch.name : session.branchCode} · Caja ${session.registerCode} · Cajero: ${session.openedByName}`,
    margin,
    y
  );
  y += 4.5;
  doc.text(
    `Apertura: ${formatLimaDateTime(session.openedAt)} · Cierre: ${session.status === 'closed' ? formatLimaDateTime(session.closedAt) : 'Turno en curso'}`,
    margin,
    y
  );
  y += 4;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageW - margin, y);
  y += 7;

  doc.setTextColor(15, 23, 42);
  const addSectionTitle = (title: string) => {
    ensureSpace(12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(title, margin, y);
    y += 5;
  };

  const addTableRow = (cols: string[], widths: number[], aligns: ('left' | 'right')[], bold = false) => {
    ensureSpace(6.5);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(8.3);
    let x = margin;
    cols.forEach((txt, idx) => {
      const w = widths[idx];
      const truncated = (doc.splitTextToSize(txt, w - 2) as string[])[0] || '';
      if (aligns[idx] === 'right') {
        doc.text(truncated, x + w - 1, y, { align: 'right' });
      } else {
        doc.text(truncated, x + 1, y);
      }
      x += w;
    });
    y += 5.2;
  };

  addSectionTitle('Resumen de Caja');
  addTableRow(['Concepto', 'Importe'], [130, 52], ['left', 'right'], true);
  addTableRow(['Saldo inicial', formatPEN(session.openingAmount)], [130, 52], ['left', 'right']);
  addTableRow(['Total ventas completadas', formatPEN(session.salesTotal)], [130, 52], ['left', 'right']);
  addTableRow(['Ingresos manuales', formatPEN(session.cashInTotal)], [130, 52], ['left', 'right']);
  addTableRow(['Retiros / egresos manuales', formatPEN(session.cashOutTotal)], [130, 52], ['left', 'right']);
  addTableRow(['Efectivo esperado en caja', formatPEN(session.expectedCash)], [130, 52], ['left', 'right'], true);
  if (session.status === 'closed') {
    addTableRow(['Efectivo declarado', formatPEN(session.declaredCash)], [130, 52], ['left', 'right']);
    addTableRow(['Diferencia de arqueo', formatPEN(session.differenceAmount)], [130, 52], ['left', 'right'], true);
  }
  addTableRow(
    [`Notas de Crédito emitidas (${report.creditNotesCount})`, formatPEN(report.creditNotesTotal)],
    [130, 52],
    ['left', 'right']
  );
  y += 4;

  const renderMovementsRows = (compactHeader = false) => {
    if (report.sessionMovements.length === 0) return;
    if (compactHeader) {
      y += 1.5;
      addTableRow(
        [`Movimientos manuales (${report.sessionMovements.length})`, 'Monto'],
        [146, 36],
        ['left', 'right'],
        true
      );
    } else {
      y += 4;
      addSectionTitle(`Ingresos y Retiros Manuales (${report.sessionMovements.length})`);
      addTableRow(
        ['Fecha/Hora', 'Tipo', 'Motivo / Detalle', 'Responsable', 'Monto'],
        [32, 20, 70, 32, 28],
        ['left', 'left', 'left', 'left', 'right'],
        true
      );
    }

    for (const m of report.sessionMovements) {
      const sign = m.type === 'income' ? '+' : '-';
      const typeTag = m.status === 'voided' ? '[ANUL]' : m.type === 'income' ? 'Ing(+)' : 'Ret(-)';
      if (compactHeader) {
        const desc = `${typeTag} ${m.reason || '—'}`;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.2);
        const lines = doc.splitTextToSize(desc, 144) as string[];
        ensureSpace(lines.length * 4.2 + 5);
        lines.forEach((ln, idx) => {
          doc.text(ln, margin + 1, y + idx * 4.2);
        });
        doc.setFont('helvetica', 'bold');
        doc.text(`${sign}${formatPEN(m.amount)}`, margin + 181, y, { align: 'right' });
        y += lines.length * 4.2;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `${formatLimaDateTime(m.createdAt)} · ${m.actorName}${m.status === 'voided' && m.voidReason ? ` · ${m.voidReason}` : ''}`,
          margin + 1,
          y
        );
        doc.setTextColor(15, 23, 42);
        y += 4.3;
      } else {
        const widths = [32, 20, 70, 32, 28];
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.3);
        const reasonText =
          m.status === 'voided' && m.voidReason
            ? `${m.reason || '—'} (Anulado: ${m.voidReason})`
            : m.reason || '—';
        const reasonLines = doc.splitTextToSize(reasonText, widths[2] - 2) as string[];
        const rowLines = Math.max(1, reasonLines.length);
        ensureSpace(rowLines * 4.6 + 2);
        doc.text(
          (doc.splitTextToSize(formatLimaDateTime(m.createdAt), widths[0] - 2) as string[])[0] || '',
          margin + 1,
          y
        );
        doc.text(
          m.status === 'voided' ? 'Anulado' : m.type === 'income' ? 'Ingreso (+)' : 'Retiro (-)',
          margin + widths[0] + 1,
          y
        );
        reasonLines.forEach((rl, rIdx) => {
          doc.text(rl, margin + widths[0] + widths[1] + 1, y + rIdx * 4.3);
        });
        doc.text(
          (doc.splitTextToSize(m.actorName || '—', widths[3] - 2) as string[])[0] || '',
          margin + widths[0] + widths[1] + widths[2] + 1,
          y
        );
        doc.setFont('helvetica', 'bold');
        doc.text(`${sign}${formatPEN(m.amount)}`, margin + 181, y, { align: 'right' });
        y += Math.max(5.2, rowLines * 4.3 + 1.2);
      }
    }
  };

  if (format === 'productos') {
    addSectionTitle(`Productos Vendidos (${report.productsSummary.length})`);
    addTableRow(['Código', 'Producto', 'Cant.', 'Total'], [30, 96, 24, 32], ['left', 'left', 'right', 'right'], true);
    for (const p of report.productsSummary) {
      addTableRow(
        [p.productCode, p.productName, `${p.quantitySum} ${p.unitOfMeasure}`, formatPEN(p.totalPen)],
        [30, 96, 24, 32],
        ['left', 'left', 'right', 'right']
      );
    }
  } else if (format === 'efectivo') {
    renderMovementsRows(false);
    y += 4;
    addSectionTitle(`Cobros en Efectivo (${report.cashSalesRows.length})`);
    addTableRow(['Comprobante', 'Cliente', 'Hora', 'Efectivo'], [38, 76, 36, 32], ['left', 'left', 'left', 'right'], true);
    for (const r of report.cashSalesRows) {
      addTableRow(
        [r.fullNumber, r.customerName, r.createdAtLabel, formatPEN(r.cashAmount)],
        [38, 76, 36, 32],
        ['left', 'left', 'left', 'right']
      );
    }
  } else {
    addSectionTitle('Desglose por Medio de Pago');
    addTableRow(['Medio de pago', 'Total'], [130, 52], ['left', 'right'], true);
    for (const pr of report.paymentRows) {
      addTableRow([pr.label, formatPEN(pr.amount)], [130, 52], ['left', 'right']);
    }
    renderMovementsRows(true);
    y += 4;
    addSectionTitle(`Detalle de Ventas (${report.sessionSales.length})`);
    addTableRow(['Comprobante', 'Cliente', 'Estado', 'Total'], [38, 86, 26, 32], ['left', 'left', 'left', 'right'], true);
    for (const s of report.sessionSales) {
      addTableRow(
        [s.fullNumber, s.customerName, s.status === 'voided' ? 'Anulada' : 'Completada', formatPEN(s.total)],
        [38, 86, 26, 32],
        ['left', 'left', 'left', 'right']
      );
    }
  }

  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generado el ${report.generatedAtLabel}`, margin, Math.min(288, y + 6));
  void maxW;

  doc.save(safePdfFilename(`reporte-${session.registerCode}-${format}.pdf`));
}

export function downloadRankingReportPdf(params: {
  headerSubtitle: string;
  branchLabel: string;
  periodLabel: string;
  cashierLabel: string;
  totalRevenueAll: number;
  totalSalesCountAll: number;
  avgTicketGlobal: number;
  rows: Array<{
    name: string;
    salesCount: number;
    sessionsCount: number;
    salesTotal: number;
    sharePct: number;
    avgTicket: number;
    cashTotal: number;
    digitalTotal: number;
    cardTotal: number;
  }>;
}): void {
  const topCashier = params.rows[0];
  const generatedAtLabel = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date());

  downloadManagerialReportPdf({
    headerSubtitle: params.headerSubtitle,
    title: 'Informe Gerencial · Ranking de Cajeros',
    subtitle: 'Clasificación por volumen de ventas completadas y desglose por medio de pago',
    metaLines: [
      `Sede: ${params.branchLabel} · Periodo: ${params.periodLabel} · Cajero: ${params.cashierLabel}`,
    ],
    kpis: [
      { label: 'Total Vendido', value: formatPEN(params.totalRevenueAll) },
      { label: 'Operaciones', value: String(params.totalSalesCountAll) },
      { label: 'Ticket Promedio', value: formatPEN(params.avgTicketGlobal) },
      { label: 'Cajeros Evaluados', value: String(params.rows.length) },
    ],
    highlights:
      topCashier && topCashier.salesTotal > 0
        ? [
            {
              title: 'Cajero con Mayor Venta (#01)',
              primary: topCashier.name,
              detail: `${formatPEN(topCashier.salesTotal)} · ${topCashier.salesCount} ventas (${topCashier.sharePct.toFixed(1)}% del total)`,
            },
          ]
        : undefined,
    columns: [
      { header: '#', width: 10 },
      { header: 'Cajero', width: 48 },
      { header: 'Comp.', width: 14, align: 'right' },
      { header: 'Efectivo', width: 24, align: 'right' },
      { header: 'Digital', width: 24, align: 'right' },
      { header: 'Tarjeta', width: 24, align: 'right' },
      { header: 'Total', width: 24, align: 'right' },
      { header: '%', width: 14, align: 'right' },
    ],
    rows: params.rows.map((r, idx) => [
      String(idx + 1).padStart(2, '0'),
      r.name,
      String(r.salesCount),
      formatPEN(r.cashTotal),
      formatPEN(r.digitalTotal),
      formatPEN(r.cardTotal),
      formatPEN(r.salesTotal),
      `${r.sharePct.toFixed(1)}%`,
    ]),
    totalsRow:
      params.rows.length > 0
        ? [
            'TOT',
            `${params.rows.length} cajeros`,
            String(params.totalSalesCountAll),
            formatPEN(params.rows.reduce((a, r) => a + r.cashTotal, 0)),
            formatPEN(params.rows.reduce((a, r) => a + r.digitalTotal, 0)),
            formatPEN(params.rows.reduce((a, r) => a + r.cardTotal, 0)),
            formatPEN(params.totalRevenueAll),
            '100%',
          ]
        : undefined,
    generatedAtLabel,
    filename: 'ranking-cajeros.pdf',
  });
}

export interface ManagerialReportKpi {
  label: string;
  value: string;
}

export interface ManagerialReportHighlight {
  title: string;
  primary: string;
  detail: string;
}

export interface ManagerialReportColumn {
  header: string;
  width: number;
  align?: 'left' | 'right';
}

export interface ManagerialReportPdfParams {
  headerSubtitle: string;
  title: string;
  subtitle?: string;
  metaLines: string[];
  kpis?: ManagerialReportKpi[];
  highlights?: ManagerialReportHighlight[];
  columns: ManagerialReportColumn[];
  rows: string[][];
  totalsRow?: string[];
  emptyMessage?: string;
  generatedAtLabel: string;
  filename: string;
}

export function downloadManagerialReportPdf(params: ManagerialReportPdfParams): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 14;
  const pageW = 210;
  const contentW = pageW - margin * 2; // 182mm
  const bottomLimit = 281;
  let y = 15;

  // Normalizar anchos para que siempre sumen exactamente contentW (182mm)
  const rawColSum = params.columns.reduce((acc, c) => acc + c.width, 0);
  const normalizedColumns =
    rawColSum > 0 && Math.abs(rawColSum - contentW) > 0.25
      ? params.columns.map((c) => ({ ...c, width: (c.width / rawColSum) * contentW }))
      : params.columns;

  const ensureSpace = (needed: number) => {
    if (y + needed > bottomLimit) {
      doc.addPage();
      y = 15;
      return true;
    }
    return false;
  };

  // Cabecera corporativa con ajuste de línea automático
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  for (const line of doc.splitTextToSize(params.headerSubtitle, contentW) as string[]) {
    doc.text(line, margin, y);
    y += 4;
  }
  y += 1;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  for (const line of doc.splitTextToSize(params.title, contentW) as string[]) {
    doc.text(line, margin, y);
    y += 5.4;
  }

  if (params.subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.4);
    doc.setTextColor(71, 85, 105);
    for (const line of doc.splitTextToSize(params.subtitle, contentW) as string[]) {
      doc.text(line, margin, y);
      y += 4;
    }
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  for (const rawLine of params.metaLines) {
    for (const wrapped of doc.splitTextToSize(rawLine, contentW) as string[]) {
      doc.text(wrapped, margin, y);
      y += 3.8;
    }
  }

  y += 1.2;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageW - margin, y);
  y += 5;

  // KPIs
  if (params.kpis && params.kpis.length > 0) {
    const kpiCount = Math.min(4, params.kpis.length);
    const gap = 3;
    const boxW = (contentW - gap * (kpiCount - 1)) / kpiCount;
    const boxH = 14.5;

    for (let i = 0; i < params.kpis.length; i += kpiCount) {
      ensureSpace(boxH + 3);
      const slice = params.kpis.slice(i, i + kpiCount);
      slice.forEach((kpi, idx) => {
        const bx = margin + idx * (boxW + gap);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(bx, y, boxW, boxH, 1.5, 1.5, 'FD');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.1);
        doc.setTextColor(100, 116, 139);
        const labelTxt = (doc.splitTextToSize(kpi.label, boxW - 4.5) as string[])[0] || '';
        doc.text(labelTxt, bx + 2.4, y + 4.9);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        const valTxt = (doc.splitTextToSize(kpi.value, boxW - 4.5) as string[])[0] || '';
        doc.text(valTxt, bx + 2.4, y + 11.1);
      });
      y += boxH + 3.5;
    }
  }

  // Highlights
  if (params.highlights && params.highlights.length > 0) {
    const count = Math.min(2, params.highlights.length);
    const gap = 3.5;
    const boxW = (contentW - gap * (count - 1)) / count;
    const boxH = 17.5;

    for (let i = 0; i < params.highlights.length; i += count) {
      ensureSpace(boxH + 3);
      const slice = params.highlights.slice(i, i + count);
      slice.forEach((hl, idx) => {
        const bx = margin + idx * (boxW + gap);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(bx, y, boxW, boxH, 1.5, 1.5, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.0);
        doc.setTextColor(71, 85, 105);
        doc.text(
          (doc.splitTextToSize(hl.title.toUpperCase(), boxW - 5.5) as string[])[0] || '',
          bx + 2.8,
          y + 4.8
        );

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.9);
        doc.setTextColor(15, 23, 42);
        doc.text(
          (doc.splitTextToSize(hl.primary, boxW - 5.5) as string[])[0] || '',
          bx + 2.8,
          y + 9.8
        );

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(51, 65, 85);
        doc.text(
          (doc.splitTextToSize(hl.detail, boxW - 5.5) as string[])[0] || '',
          bx + 2.8,
          y + 14.4
        );
      });
      y += boxH + 4;
    }
  }

  const baseFontSize = 7.4;
  const lineH = 3.5;
  const cellPadX = 1.5;

  const drawTableHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(baseFontSize);
    const wrappedHeaders = normalizedColumns.map((col) => {
      const avail = Math.max(4, col.width - cellPadX * 2);
      const lines = doc.splitTextToSize(col.header, avail) as string[];
      return lines.slice(0, 2);
    });
    const maxLines = Math.max(1, ...wrappedHeaders.map((l) => l.length));
    const headerH = Math.max(7.6, maxLines * lineH + 3.2);

    doc.setFillColor(15, 23, 42);
    doc.rect(margin, y, contentW, headerH, 'F');
    doc.setTextColor(255, 255, 255);

    let x = margin;
    normalizedColumns.forEach((col, idx) => {
      const lines = wrappedHeaders[idx];
      lines.forEach((line, li) => {
        const baselineY = y + 4.7 + li * lineH;
        if (col.align === 'right') {
          doc.text(line, x + col.width - cellPadX, baselineY, { align: 'right' });
        } else {
          doc.text(line, x + cellPadX, baselineY);
        }
      });
      x += col.width;
    });

    // Avanzar estrictamente por debajo de la cabecera oscura
    y += headerH + 0.6;
  };

  const drawRow = (vals: string[], bold = false, isZebra = false, isTotals = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(baseFontSize);

    const preparedCells = normalizedColumns.map((col, i) => {
      const raw = String(vals[i] ?? '').trim();
      const avail = Math.max(4, col.width - cellPadX * 2);

      // Mantener cifras numéricas alineadas a la derecha en una sola línea sin partir montos
      if (col.align === 'right') {
        const txtW = doc.getTextWidth(raw);
        const fontSize =
          txtW > avail && raw.length > 0
            ? Math.max(5.8, (avail / txtW) * baseFontSize * 0.96)
            : baseFontSize;
        return { lines: [raw], fontSize };
      }

      const lines = (doc.splitTextToSize(raw, avail) as string[]).slice(0, 3);
      if (lines.length === 0) lines.push('');
      return { lines, fontSize: baseFontSize };
    });

    const maxLines = Math.max(1, ...preparedCells.map((c) => c.lines.length));
    const rowH = Math.max(6.2, maxLines * lineH + 2.6);

    if (ensureSpace(rowH + 0.5)) {
      drawTableHeader();
    }

    if (isTotals) {
      doc.setFillColor(226, 232, 240);
      doc.rect(margin, y, contentW, rowH, 'F');
    } else if (isZebra) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentW, rowH, 'F');
    }

    doc.setTextColor(15, 23, 42);
    let x = margin;
    normalizedColumns.forEach((col, i) => {
      const cell = preparedCells[i];
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(cell.fontSize);

      cell.lines.forEach((line, li) => {
        const baselineY = y + 4.3 + li * lineH;
        if (col.align === 'right') {
          doc.text(line, x + col.width - cellPadX, baselineY, { align: 'right' });
        } else {
          doc.text(line, x + cellPadX, baselineY);
        }
      });
      x += col.width;
    });

    doc.setDrawColor(isTotals ? 148 : 226, isTotals ? 163 : 232, isTotals ? 184 : 240);
    doc.line(margin, y + rowH, pageW - margin, y + rowH);
    y += rowH;
  };

  if (params.rows.length === 0) {
    ensureSpace(12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(params.emptyMessage || 'Sin registros para los filtros seleccionados.', margin, y + 4);
    y += 10;
  } else {
    ensureSpace(15);
    drawTableHeader();
    params.rows.forEach((rowVals, idx) => {
      drawRow(rowVals, false, idx % 2 === 1, false);
    });
    if (params.totalsRow) {
      y += 0.4;
      drawRow(params.totalsRow, true, false, true);
    }
  }

  // Numeración de páginas
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Generado el ${params.generatedAtLabel}`, margin, 290);
    doc.text(`Página ${p} de ${totalPages}`, pageW - margin, 290, { align: 'right' });
  }

  doc.save(safePdfFilename(params.filename));
}


