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

  // Tabla de productos dentro de un card blanco con bordes redondeados (sin Código ni Prorrat.)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(15, 23, 42);
  doc.text(`Detalle de Productos (${fin.rows.length} ítems · ${fin.totalQty} und.)`, margin, y);
  y += 3.5;

  // Suma = 186mm
  const cols: { key: string; label: string; w: number; align: 'left' | 'right' }[] = [
    { key: 'name', label: 'Producto', w: 84, align: 'left' },
    { key: 'qty', label: 'Cant.', w: 16, align: 'right' },
    { key: 'cost', label: 'C. Compra', w: 22, align: 'right' },
    { key: 'sale', label: 'P. Venta', w: 20, align: 'right' },
    { key: 'inv', label: 'Inversión', w: 22, align: 'right' },
    { key: 'prof', label: 'Ganancia', w: 22, align: 'right' },
  ];

  const headerH = 7.4;
  const totalsH = 7.8;
  const cardRadius = 2.4;

  // Pre-medir filas y dividir en segmentos por página para dibujar bordes redondeados limpios
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  const measuredRows = fin.rows.map((row) => {
    const nameLines = doc.splitTextToSize(row.item.productName || '—', cols[0].w - 5) as string[];
    const rowH = Math.max(6.8, nameLines.length * 3.5 + 3.1);
    return { row, nameLines, rowH };
  });

  type MeasuredRow = (typeof measuredRows)[number];
  const segments: MeasuredRow[][] = [];
  let currentSeg: MeasuredRow[] = [];
  let simY = y;
  const maxContentY = pageH - 18;

  measuredRows.forEach((mr, idx) => {
    const isLast = idx === measuredRows.length - 1;
    const neededHeader = currentSeg.length === 0 ? headerH : 0;
    const neededFooter = isLast ? totalsH : 0;
    if (currentSeg.length > 0 && simY + neededHeader + mr.rowH + neededFooter > maxContentY) {
      segments.push(currentSeg);
      currentSeg = [mr];
      simY = 14 + headerH + mr.rowH;
    } else {
      if (currentSeg.length === 0 && simY + headerH + mr.rowH + neededFooter > maxContentY) {
        doc.addPage();
        simY = 14;
      }
      currentSeg.push(mr);
      simY += neededHeader + mr.rowH;
    }
  });
  if (currentSeg.length > 0) segments.push(currentSeg);

  segments.forEach((seg, segIdx) => {
    const isLastSeg = segIdx === segments.length - 1;
    if (segIdx > 0) {
      doc.addPage();
      y = 14;
    }
    const segRowsH = seg.reduce((acc, r) => acc + r.rowH, 0);
    const cardH = headerH + segRowsH + (isLastSeg ? totalsH : 0);
    const cardTopY = y;

    // Fondo blanco con bordes redondeados
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, cardTopY, contentW, cardH, cardRadius, cardRadius, 'F');

    // Cabecera oscura con esquinas superiores redondeadas
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(margin, cardTopY, contentW, headerH, cardRadius, cardRadius, 'F');
    doc.rect(margin, cardTopY + headerH - cardRadius, contentW, cardRadius, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    let cx = margin;
    cols.forEach((col, cIdx) => {
      const padL = cIdx === 0 ? 3 : 1.8;
      const padR = cIdx === cols.length - 1 ? 3 : 1.8;
      if (col.align === 'right') {
        doc.text(col.label, cx + col.w - padR, cardTopY + 4.8, { align: 'right' });
      } else {
        doc.text(col.label, cx + padL, cardTopY + 4.8);
      }
      cx += col.w;
    });

    y = cardTopY + headerH;

    seg.forEach((mr, rIdx) => {
      const { row, nameLines, rowH } = mr;
      const { item } = row;
      const isLastRow = rIdx === seg.length - 1;

      if (rIdx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin + 0.2, y, contentW - 0.4, rowH, 'F');
      }

      if (!isLastRow || isLastSeg) {
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.2);
        doc.line(margin + 0.4, y + rowH, margin + contentW - 0.4, y + rowH);
      }

      const vals = [
        nameLines,
        String(item.quantity),
        item.unitInvoiceCostPen.toFixed(2),
        row.salePricePen > 0
          ? `${row.salePricePen.toFixed(2)}${row.usedFallbackPrice ? '*' : ''}`
          : '0.00',
        item.lineTotalPen.toFixed(2),
        `${row.lineProfitPen > 0 ? '+' : ''}${row.lineProfitPen.toFixed(2)}`,
      ];

      let colX = margin;
      doc.setFontSize(7.4);
      cols.forEach((col, cIdx) => {
        const val = vals[cIdx];
        const padL = cIdx === 0 ? 3 : 1.8;
        const padR = cIdx === cols.length - 1 ? 3 : 1.8;
        doc.setFont('helvetica', cIdx === 4 || cIdx === 5 ? 'bold' : 'normal');
        if (cIdx === 5) {
          if (row.lineProfitPen >= 0) doc.setTextColor(4, 120, 87);
          else doc.setTextColor(185, 28, 28);
        } else {
          doc.setTextColor(cIdx === 0 ? 15 : 51, cIdx === 0 ? 23 : 65, cIdx === 0 ? 42 : 85);
        }
        if (Array.isArray(val)) {
          val.forEach((ln, li) => {
            doc.text(ln, colX + padL, y + 4.4 + li * 3.4);
          });
        } else if (col.align === 'right') {
          doc.text(val, colX + col.w - padR, y + 4.4, { align: 'right' });
        } else {
          doc.text(val, colX + padL, y + 4.4);
        }
        colX += col.w;
      });
      y += rowH;
    });

    if (isLastSeg) {
      // Fila de totales dentro del card con esquinas inferiores redondeadas
      doc.setFillColor(241, 245, 249);
      doc.roundedRect(margin, y, contentW, totalsH, cardRadius, cardRadius, 'F');
      doc.rect(margin, y, contentW, cardRadius, 'F');

      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.3);
      doc.line(margin, y, margin + contentW, y);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(15, 23, 42);
      doc.text('TOTALES', margin + 3, y + 5.0);

      const qtyX = margin + cols[0].w + cols[1].w - 1.8;
      doc.text(String(fin.totalQty), qtyX, y + 5.0, { align: 'right' });

      const invX = margin + cols[0].w + cols[1].w + cols[2].w + cols[3].w + cols[4].w - 1.8;
      doc.text(fin.inversionPen.toFixed(2), invX, y + 5.0, { align: 'right' });

      doc.setTextColor(
        fin.gananciaEstimadaPen >= 0 ? 4 : 185,
        fin.gananciaEstimadaPen >= 0 ? 120 : 28,
        fin.gananciaEstimadaPen >= 0 ? 87 : 28
      );
      doc.text(
        `${fin.gananciaEstimadaPen > 0 ? '+' : ''}${fin.gananciaEstimadaPen.toFixed(2)}`,
        pageW - margin - 3,
        y + 5.0,
        { align: 'right' }
      );
      doc.setTextColor(15, 23, 42);
      y += totalsH;
    }

    // Borde exterior redondeado nítido del card
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, cardTopY, contentW, cardH, cardRadius, cardRadius, 'S');
  });

  y += 5;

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

  // Observaciones en card propio encima del resumen de gastos / totales finales (sin sobreponerse)
  if (purchase.notes && purchase.notes.trim()) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    const nLines = doc.splitTextToSize(purchase.notes.trim(), contentW - 8) as string[];
    const obsH = Math.max(13, 7.5 + nLines.length * 4.0 + 2.5);
    ensureSpace(obsH + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, y, contentW, obsH, 1.8, 1.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    doc.text('Observaciones', margin + 3.5, y + 4.8);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(15, 23, 42);
    nLines.forEach((l, li) => {
      doc.text(l, margin + 3.5, y + 9.0 + li * 4.0);
    });
    y += obsH + 4.5;
  }

  // Desglose de gastos adicionales (si existen)
  if (purchase.extraCosts.length > 0) {
    const gastosH = 12 + purchase.extraCosts.length * 4.4;
    ensureSpace(gastosH + 4);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, y, contentW, gastosH, 1.8, 1.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.0);
    doc.setTextColor(15, 23, 42);
    doc.text('Desglose de Gastos Adicionales', margin + 3.5, y + 5.0);

    let gy = y + 9.2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    purchase.extraCosts.forEach((c) => {
      doc.setTextColor(51, 65, 85);
      doc.text(`• ${c.label}`, margin + 4, gy);
      doc.setTextColor(15, 23, 42);
      doc.text(formatPEN(c.amountPen), margin + contentW - 4, gy, { align: 'right' });
      gy += 4.3;
    });
    y += gastosH + 5;
  }

  // Pie de firma único: Administración Sistema + nombre del usuario
  y += 14;
  ensureSpace(16);
  const sigCenter = pageW / 2;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  doc.line(sigCenter - 40, y, sigCenter + 40, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  doc.setTextColor(15, 23, 42);
  doc.text('Administración Sistema', sigCenter, y + 4.4, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(71, 85, 105);
  doc.text(purchase.actorName || '—', sigCenter, y + 8.4, { align: 'center' });

  doc.save(safePdfName(`compra-${purchase.code}.pdf`));
}
