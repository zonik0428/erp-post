import { jsPDF } from 'jspdf';
import { formatLimaDateTime, formatPEN } from './firestoreErrors.ts';
import type { CompanySettings, Product, PurchaseItem, PurchaseRecord } from '../types/erp.ts';

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function safePdfName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, '_');
}

export interface PurchaseItemFinancialRow {
  item: PurchaseItem;
  salePricePen: number;
  usedFallbackPrice: boolean;
  lineRevenuePen: number;
  lineProfitPen: number;
  unitProfitPen: number;
  marginPct: number;
}

export interface PurchaseFinancialSummary {
  totalQty: number;
  inversionPen: number;
  ventaProyectadaPen: number;
  gananciaEstimadaPen: number;
  margenPct: number;
  roiPct: number;
  hasFallbackPrices: boolean;
  rows: PurchaseItemFinancialRow[];
}

export function computePurchaseFinancials(
  purchase: PurchaseRecord,
  productsById?: Map<string, Product>
): PurchaseFinancialSummary {
  let hasFallbackPrices = false;
  let totalQty = 0;
  let ventaProyectadaPen = 0;

  const rows: PurchaseItemFinancialRow[] = purchase.items.map((item) => {
    const savedSale =
      typeof item.salePricePen === 'number' && Number.isFinite(item.salePricePen) && item.salePricePen >= 0
        ? round2(item.salePricePen)
        : null;
    const fallbackProduct = productsById?.get(item.productId);
    const usedFallbackPrice = savedSale === null;
    if (usedFallbackPrice) hasFallbackPrices = true;
    const salePricePen = savedSale !== null ? savedSale : round2(fallbackProduct?.salePrice ?? 0);

    const lineRevenuePen = round2(item.quantity * salePricePen);
    const lineProfitPen = round2(lineRevenuePen - item.lineTotalPen);
    const unitProfitPen = round2(salePricePen - item.landedUnitCostPen);
    const marginPct = lineRevenuePen > 0 ? round2((lineProfitPen / lineRevenuePen) * 100) : 0;

    totalQty = Math.round((totalQty + item.quantity) * 1000) / 1000;
    ventaProyectadaPen = round2(ventaProyectadaPen + lineRevenuePen);

    return {
      item,
      salePricePen,
      usedFallbackPrice,
      lineRevenuePen,
      lineProfitPen,
      unitProfitPen,
      marginPct,
    };
  });

  const inversionPen = round2(purchase.totalLandedPen);
  const gananciaEstimadaPen = round2(ventaProyectadaPen - inversionPen);
  const margenPct = ventaProyectadaPen > 0 ? round2((gananciaEstimadaPen / ventaProyectadaPen) * 100) : 0;
  const roiPct = inversionPen > 0 ? round2((gananciaEstimadaPen / inversionPen) * 100) : 0;

  return {
    totalQty,
    inversionPen,
    ventaProyectadaPen,
    gananciaEstimadaPen,
    margenPct,
    roiPct,
    hasFallbackPrices,
    rows,
  };
}

export function downloadPurchasePdf(
  purchase: PurchaseRecord,
  options: {
    company?: Pick<CompanySettings, 'businessName' | 'tradeName' | 'ruc' | 'fiscalAddress' | 'phone'>;
    branchName?: string;
    warehouseName?: string;
    productsById?: Map<string, Product>;
  } = {}
): void {
  const fin = computePurchaseFinancials(purchase, options.productsById);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const margin = 12;
  const contentW = pageW - margin * 2;
  let y = 14;

  const ensureSpace = (needed = 10) => {
    if (y + needed > pageH - 14) {
      doc.addPage();
      y = 14;
    }
  };

  // Header empresa + código de compra
  const tradeName =
    options.company?.tradeName || options.company?.businessName || 'REPORTE DE COMPRA';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(tradeName.toUpperCase(), margin, y);

  doc.setFontSize(10);
  doc.text(`COMPRA ${purchase.code}`, pageW - margin, y, { align: 'right' });
  y += 4.6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  const companySub = [
    options.company?.ruc ? `RUC: ${options.company.ruc}` : '',
    options.company?.fiscalAddress || '',
    options.company?.phone ? `Tel: ${options.company.phone}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (companySub) {
    const subLines = doc.splitTextToSize(companySub, contentW - 45) as string[];
    doc.text(subLines[0] || '', margin, y);
  }

  const statusLabel = purchase.status === 'anulada' ? 'ANULADA' : 'CONFIRMADA';
  if (purchase.status === 'anulada') {
    doc.setFillColor(254, 226, 226);
    doc.setTextColor(185, 28, 28);
  } else {
    doc.setFillColor(209, 250, 229);
    doc.setTextColor(4, 120, 87);
  }
  doc.roundedRect(pageW - margin - 26, y - 3.2, 26, 5, 1, 1, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.text(statusLabel, pageW - margin - 13, y + 0.2, { align: 'center' });
  y += 4.5;

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(margin, y, pageW - margin, y);
  y += 5.5;

  // Bloque de datos del proveedor y documento
  doc.setTextColor(15, 23, 42);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y - 1, contentW, 20.5, 1.5, 1.5, 'FD');

  const colMid = margin + contentW * 0.54;
  doc.setFontSize(7.8);
  const drawMeta = (label: string, value: string, x: number, rowY: number, maxW: number) => {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text(label, x, rowY);
    const offset = doc.getTextWidth(label) + 1.5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const lines = doc.splitTextToSize(value || '—', Math.max(10, maxW - offset)) as string[];
    doc.text(lines[0] || '—', x + offset, rowY);
  };

  drawMeta('Proveedor:', purchase.supplierName, margin + 3, y + 4, contentW * 0.51);
  drawMeta('Doc. Prov.:', purchase.supplierDocNumber, margin + 3, y + 9.2, contentW * 0.51);
  drawMeta(
    'Comprobante:',
    `${purchase.documentType.toUpperCase()} ${purchase.documentNumber} (S/ PEN)`,
    margin + 3,
    y + 14.4,
    contentW * 0.51
  );

  drawMeta('Fecha:', formatLimaDateTime(purchase.createdAt), colMid, y + 4, contentW * 0.44);
  drawMeta(
    'Destino:',
    `${options.branchName || purchase.branchCode} · ${options.warehouseName || purchase.warehouseCode}`,
    colMid,
    y + 9.2,
    contentW * 0.44
  );
  drawMeta('Registrado por:', purchase.actorName, colMid, y + 14.4, contentW * 0.44);

  y += 24.5;

  // Aviso si fue anulada
  if (purchase.status === 'anulada') {
    doc.setFillColor(254, 242, 242);
    doc.setDrawColor(252, 165, 165);
    doc.roundedRect(margin, y - 1, contentW, 10, 1.2, 1.2, 'FD');
    doc.setTextColor(153, 27, 27);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('COMPRA ANULADA — Stock y costo promedio revertidos', margin + 3, y + 3);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    const reasonTxt = `Motivo: ${purchase.voidReason || 'Sin detalle'}${purchase.voidedByName ? ` · Por: ${purchase.voidedByName}` : ''}`;
    doc.text((doc.splitTextToSize(reasonTxt, contentW - 6) as string[])[0] || '', margin + 3, y + 6.9);
    y += 13;
  }

  // 4 tarjetas de resumen financiero: Inversión, Venta Proyectada, Ganancia Estimada, Margen / ROI
  const cardGap = 3;
  const cardW = (contentW - cardGap * 3) / 4;
  const cardH = 18;
  const cards = [
    {
      label: 'INVERSIÓN TOTAL',
      value: formatPEN(fin.inversionPen),
      sub: `Merc. ${formatPEN(purchase.subtotalGoodsPen)} + G. ${formatPEN(purchase.extraCostsTotalPen)}`,
      accent: [15, 23, 42] as [number, number, number],
      bg: [248, 250, 252] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
    },
    {
      label: 'VENTA PROYECTADA',
      value: formatPEN(fin.ventaProyectadaPen),
      sub: `${fin.totalQty} und. × precio de venta`,
      accent: [15, 23, 42] as [number, number, number],
      bg: [248, 250, 252] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
    },
    {
      label: 'GANANCIA ESTIMADA',
      value: `${fin.gananciaEstimadaPen > 0 ? '+' : ''}${formatPEN(fin.gananciaEstimadaPen)}`,
      sub: fin.gananciaEstimadaPen >= 0 ? 'Utilidad bruta estimada' : 'Pérdida estimada',
      accent:
        fin.gananciaEstimadaPen >= 0
          ? ([4, 120, 87] as [number, number, number])
          : ([185, 28, 28] as [number, number, number]),
      bg:
        fin.gananciaEstimadaPen >= 0
          ? ([236, 253, 245] as [number, number, number])
          : ([254, 242, 242] as [number, number, number]),
      border:
        fin.gananciaEstimadaPen >= 0
          ? ([167, 243, 208] as [number, number, number])
          : ([252, 165, 165] as [number, number, number]),
    },
    {
      label: 'MARGEN / RETORNO',
      value: `${fin.margenPct.toFixed(1)}%`,
      sub: `ROI s/ inversión: ${fin.roiPct.toFixed(1)}%`,
      accent: [30, 64, 175] as [number, number, number],
      bg: [239, 246, 255] as [number, number, number],
      border: [191, 219, 254] as [number, number, number],
    },
  ];

  cards.forEach((c, idx) => {
    const cx = margin + idx * (cardW + cardGap);
    doc.setFillColor(...c.bg);
    doc.setDrawColor(...c.border);
    doc.roundedRect(cx, y, cardW, cardH, 1.4, 1.4, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(c.label, cx + 2.5, y + 4.4);
    doc.setFontSize(10.5);
    doc.setTextColor(...c.accent);
    doc.text(c.value, cx + 2.5, y + 10.6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.1);
    doc.setTextColor(71, 85, 105);
    const subLine = doc.splitTextToSize(c.sub, cardW - 5) as string[];
    doc.text(subLine[0] || '', cx + 2.5, y + 15.2);
  });

  y += cardH + 6;

  // Tabla de productos
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(`Detalle de Productos (${fin.rows.length} ítems · ${fin.totalQty} und.)`, margin, y);
  y += 4;

  // Suma = 186mm
  const cols: { key: string; label: string; w: number; align: 'left' | 'right' }[] = [
    { key: 'code', label: 'Código', w: 19, align: 'left' },
    { key: 'name', label: 'Producto', w: 61, align: 'left' },
    { key: 'qty', label: 'Cant.', w: 14, align: 'right' },
    { key: 'cost', label: 'C. Compra', w: 18, align: 'right' },
    { key: 'extra', label: 'Prorrat.', w: 16, align: 'right' },
    { key: 'sale', label: 'P. Venta', w: 18, align: 'right' },
    { key: 'inv', label: 'Inversión', w: 20, align: 'right' },
    { key: 'prof', label: 'Ganancia', w: 20, align: 'right' },
  ];

  const drawTableHeader = () => {
    doc.setFillColor(15, 23, 42);
    doc.rect(margin, y, contentW, 6.2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    let cx = margin;
    for (const col of cols) {
      if (col.align === 'right') doc.text(col.label, cx + col.w - 1.2, y + 4.1, { align: 'right' });
      else doc.text(col.label, cx + 1.2, y + 4.1);
      cx += col.w;
    }
    y += 6.2;
    doc.setTextColor(15, 23, 42);
  };

  drawTableHeader();

  fin.rows.forEach((row, idx) => {
    const { item } = row;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.9);
    const nameLines = doc.splitTextToSize(item.productName || '—', cols[1].w - 2.4) as string[];
    const rowH = Math.max(5.8, nameLines.length * 3.2 + 2.4);

    if (y + rowH > pageH - 18) {
      doc.addPage();
      y = 14;
      drawTableHeader();
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentW, rowH, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(margin, y + rowH, margin + contentW, y + rowH);

    const vals = [
      (doc.splitTextToSize(item.productCode || '—', cols[0].w - 2) as string[])[0] || '—',
      nameLines,
      String(item.quantity),
      item.unitInvoiceCostPen.toFixed(2),
      item.proratedExtraPerUnitPen > 0 ? `+${item.proratedExtraPerUnitPen.toFixed(2)}` : '0.00',
      row.salePricePen > 0 ? `${row.salePricePen.toFixed(2)}${row.usedFallbackPrice ? '*' : ''}` : '0.00',
      item.lineTotalPen.toFixed(2),
      `${row.lineProfitPen > 0 ? '+' : ''}${row.lineProfitPen.toFixed(2)}`,
    ];

    let cx = margin;
    cols.forEach((col, cIdx) => {
      const val = vals[cIdx];
      doc.setFont('helvetica', cIdx === 6 || cIdx === 7 ? 'bold' : 'normal');
      if (cIdx === 7) {
        if (row.lineProfitPen >= 0) doc.setTextColor(4, 120, 87);
        else doc.setTextColor(185, 28, 28);
      } else {
        doc.setTextColor(15, 23, 42);
      }
      if (Array.isArray(val)) {
        val.forEach((ln, li) => {
          doc.text(ln, cx + 1.2, y + 3.8 + li * 3.1);
        });
      } else if (col.align === 'right') {
        doc.text(val, cx + col.w - 1.2, y + 3.8, { align: 'right' });
      } else {
        doc.text(val, cx + 1.2, y + 3.8);
      }
      cx += col.w;
    });
    doc.setTextColor(15, 23, 42);
    y += rowH;
  });

  // Fila de totales
  ensureSpace(8);
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, contentW, 6.8, 'F');
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.line(margin, y, margin + contentW, y);
  doc.line(margin, y + 6.8, margin + contentW, y + 6.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(15, 23, 42);
  doc.text('TOTALES', margin + 1.2, y + 4.4);
  const qtyX = margin + cols[0].w + cols[1].w + cols[2].w - 1.2;
  doc.text(String(fin.totalQty), qtyX, y + 4.4, { align: 'right' });
  const invX = pageW - margin - cols[7].w - 1.2;
  doc.text(fin.inversionPen.toFixed(2), invX, y + 4.4, { align: 'right' });
  doc.setTextColor(fin.gananciaEstimadaPen >= 0 ? 4 : 185, fin.gananciaEstimadaPen >= 0 ? 120 : 28, fin.gananciaEstimadaPen >= 0 ? 87 : 28);
  doc.text(`${fin.gananciaEstimadaPen > 0 ? '+' : ''}${fin.gananciaEstimadaPen.toFixed(2)}`, pageW - margin - 1.2, y + 4.4, { align: 'right' });
  doc.setTextColor(15, 23, 42);
  y += 9;

  if (fin.hasFallbackPrices) {
    ensureSpace(5);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.6);
    doc.setTextColor(100, 116, 139);
    doc.text(
      '* Compra registrada antes de guardar P. Venta por línea; se usó el precio de venta actual del catálogo.',
      margin,
      y
    );
    doc.setTextColor(15, 23, 42);
    y += 5;
  }

  // Desglose de gastos prorrateados
  if (purchase.extraCosts.length > 0) {
    ensureSpace(12 + purchase.extraCosts.length * 4.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.text('Desglose de Gastos Adicionales Prorrateados', margin, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    purchase.extraCosts.forEach((c) => {
      doc.text(`• ${c.label}`, margin + 2, y);
      doc.text(formatPEN(c.amountPen), margin + 92, y, { align: 'right' });
      y += 4.2;
    });
    doc.setFont('helvetica', 'bold');
    doc.text('Criterio de prorrateo:', margin + 2, y + 0.5);
    doc.setFont('helvetica', 'normal');
    doc.text(
      purchase.prorationMethod === 'valor' ? 'Proporcional al valor' : 'Proporcional a cantidad',
      margin + 32,
      y + 0.5
    );
    y += 6;
  }

  // Notas / observaciones
  if (purchase.notes && purchase.notes.trim()) {
    ensureSpace(12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.text('Observaciones', margin, y);
    y += 4.2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    const nLines = doc.splitTextToSize(purchase.notes.trim(), contentW - 2) as string[];
    nLines.forEach((l) => {
      ensureSpace(4.2);
      doc.text(l, margin + 1, y);
      y += 4.0;
    });
    y += 3;
  }

  // Firmas
  y += 16;
  ensureSpace(14);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.line(margin + 12, y, margin + 78, y);
  doc.line(pageW - margin - 78, y, pageW - margin - 12, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(71, 85, 105);
  doc.text(`Registrado por (${purchase.actorName})`, margin + 45, y + 4.2, { align: 'center' });
  doc.text('Recibido / Almacén', pageW - margin - 45, y + 4.2, { align: 'center' });

  doc.save(safePdfName(`compra-${purchase.code}.pdf`));
}
