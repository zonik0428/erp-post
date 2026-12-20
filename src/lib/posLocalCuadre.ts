import { jsPDF } from 'jspdf';
import { formatPEN } from './firestoreErrors.ts';

export type CuadrePrintFormat = 'ticket80' | 'ticket58' | 'a4';

export interface PosCuadreMovementItem {
  id: string;
  type: 'income' | 'withdrawal';
  amount: number;
  reason: string;
  actorName: string;
  createdAtLabel: string;
}

export interface PosCuadreChannelRow {
  key: 'efectivo' | 'yape' | 'tarjeta';
  label: string;
  systemAmount: number;
  realAmount: number;
  difference: number;
  status: 'ok' | 'sobra' | 'falta';
}

export interface PosCuadreCrossAlert {
  overKey: 'efectivo' | 'yape' | 'tarjeta';
  overLabel: string;
  shortKey: 'efectivo' | 'yape' | 'tarjeta';
  shortLabel: string;
  amount: number;
  isExact: boolean;
}

export interface PosLocalCuadreRecord {
  id: string;
  savedAtIso: string;
  savedAtLabel: string;
  sessionId: string;
  branchCode: string;
  branchName: string;
  registerCode: string;
  registerName: string;
  cashierUid: string;
  cashierName: string;
  companyBusinessName: string;
  companyTradeName: string;
  companyRuc: string;
  companyAddress: string;
  companyPhone: string;
  openedAtLabel: string;
  salesCount: number;
  // Valores del sistema (autorrellenados)
  openingAmount: number;
  cashSalesSystem: number;
  cashInSystem: number;
  cashOutSystem: number;
  efectivoSystem: number;
  yapeOnlySystem: number;
  otherDigitalSystem: number; // plin + transferencia + otros
  yapeSystem: number; // yape + otros digitales (o solo yape si no hay otros)
  tarjetaDebitoSystem: number;
  tarjetaCreditoSystem: number;
  tarjetaSystem: number;
  // Valores reales ingresados por el cajero
  efectivoReal: number;
  yapeReal: number;
  tarjetaReal: number;
  // Resultado
  rows: PosCuadreChannelRow[];
  totalSystem: number;
  totalReal: number;
  netDifference: number;
  crossAlerts: PosCuadreCrossAlert[];
  posBatchNumber: string;
  notes: string;
  movements: PosCuadreMovementItem[];
}

const CUADRE_STORAGE_PREFIX = 'erp_pos_local_cuadres_v1_';
const MAX_STORED_CUADRES = 100;

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function safePdfName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, '_');
}

export function shortCuadreChannelLabel(key: PosCuadreChannelRow['key']): string {
  if (key === 'yape') return 'Yape';
  if (key === 'tarjeta') return 'Tarjeta';
  return 'Efectivo';
}

export function formatCuadreSigned(amount: number): string {
  const n = round2(amount);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}`;
}

export function computeTotalSalesGross(
  record: Pick<PosLocalCuadreRecord, 'cashSalesSystem' | 'yapeSystem' | 'tarjetaSystem'>
): number {
  return round2(record.cashSalesSystem + record.yapeSystem + record.tarjetaSystem);
}

export function computePosCuadreAnalysis(params: {
  efectivoSystem: number;
  yapeSystem: number;
  tarjetaSystem: number;
  efectivoReal: number;
  yapeReal: number;
  tarjetaReal: number;
}): {
  rows: PosCuadreChannelRow[];
  totalSystem: number;
  totalReal: number;
  netDifference: number;
  crossAlerts: PosCuadreCrossAlert[];
} {
  const buildRow = (
    key: PosCuadreChannelRow['key'],
    label: string,
    sys: number,
    real: number
  ): PosCuadreChannelRow => {
    const s = round2(sys);
    const r = round2(real);
    const diff = round2(r - s);
    const status: PosCuadreChannelRow['status'] =
      Math.abs(diff) < 0.01 ? 'ok' : diff > 0 ? 'sobra' : 'falta';
    return { key, label, systemAmount: s, realAmount: r, difference: diff, status };
  };

  const rows: PosCuadreChannelRow[] = [
    buildRow('efectivo', 'Efectivo', params.efectivoSystem, params.efectivoReal),
    buildRow('yape', 'Yape', params.yapeSystem, params.yapeReal),
    buildRow('tarjeta', 'Tarjeta', params.tarjetaSystem, params.tarjetaReal),
  ];

  const totalSystem = round2(rows.reduce((a, r) => a + r.systemAmount, 0));
  const totalReal = round2(rows.reduce((a, r) => a + r.realAmount, 0));
  const netDifference = round2(totalReal - totalSystem);

  // Detectar cruces entre medios con diferencias de signo opuesto
  const overs = rows
    .filter((r) => r.difference >= 0.01)
    .map((r) => ({ ...r, remaining: r.difference }));
  const shorts = rows
    .filter((r) => r.difference <= -0.01)
    .map((r) => ({ ...r, remaining: Math.abs(r.difference) }));

  const crossAlerts: PosCuadreCrossAlert[] = [];
  for (const ov of overs) {
    for (const sh of shorts) {
      if (ov.remaining < 0.01 || sh.remaining < 0.01) continue;
      const matchAmount = round2(Math.min(ov.remaining, sh.remaining));
      if (matchAmount >= 0.01) {
        const isExact = Math.abs(ov.difference - Math.abs(sh.difference)) < 0.01;
        crossAlerts.push({
          overKey: ov.key,
          overLabel: ov.label,
          shortKey: sh.key,
          shortLabel: sh.label,
          amount: matchAmount,
          isExact,
        });
        ov.remaining = round2(ov.remaining - matchAmount);
        sh.remaining = round2(sh.remaining - matchAmount);
      }
    }
  }

  return { rows, totalSystem, totalReal, netDifference, crossAlerts };
}

export function loadPosLocalCuadres(uid: string | undefined): PosLocalCuadreRecord[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = window.localStorage.getItem(`${CUADRE_STORAGE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PosLocalCuadreRecord[]) : [];
  } catch {
    return [];
  }
}

export function savePosLocalCuadre(
  uid: string | undefined,
  record: PosLocalCuadreRecord
): PosLocalCuadreRecord[] {
  if (typeof window === 'undefined' || !uid) return [record];
  const existing = loadPosLocalCuadres(uid);
  const next = [record, ...existing.filter((r) => r.id !== record.id)].slice(0, MAX_STORED_CUADRES);
  try {
    window.localStorage.setItem(`${CUADRE_STORAGE_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // ignorar si localStorage está lleno o bloqueado
  }
  return next;
}

export function deletePosLocalCuadre(
  uid: string | undefined,
  recordId: string
): PosLocalCuadreRecord[] {
  if (typeof window === 'undefined' || !uid) return [];
  const next = loadPosLocalCuadres(uid).filter((r) => r.id !== recordId);
  try {
    window.localStorage.setItem(`${CUADRE_STORAGE_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // ignorar
  }
  return next;
}

export function downloadPosCuadrePdf(
  record: PosLocalCuadreRecord,
  format: CuadrePrintFormat
): void {
  const isTicket = format === 'ticket80' || format === 'ticket58';
  const netMov = round2(record.cashInSystem - record.cashOutSystem);
  const netMovStr = formatCuadreSigned(netMov);
  const totalSalesGross = computeTotalSalesGross(record);
  const maxAmtLen = Math.max(
    ...[
      ...record.rows.flatMap((r) => [
        r.systemAmount.toFixed(2),
        r.realAmount.toFixed(2),
        formatCuadreSigned(r.difference),
      ]),
      record.totalSystem.toFixed(2),
      record.totalReal.toFixed(2),
      formatCuadreSigned(record.netDifference),
      netMovStr,
    ].map((s) => s.length)
  );

  if (isTicket) {
    const widthMm = format === 'ticket58' ? 58 : 80;
    const is58 = format === 'ticket58';
    const margin = is58 ? 3.2 : 4.2;
    const contentWidth = widthMm - margin * 2;
    const measureDoc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [widthMm, 260] });

    const render = (doc: jsPDF, draw: boolean): number => {
      let y = 6;
      const gap = is58 ? 3.1 : 3.5;
      const base = is58 ? 6.6 : 7.4;
      const rightW = is58 ? 16 : 21;

      if (draw) doc.setTextColor(0, 0, 0);

      const center = (txt: string, size = base, bold = false) => {
        if (!txt.trim()) return;
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(size);
        const lines = doc.splitTextToSize(txt.trim(), contentWidth) as string[];
        for (const l of lines) {
          if (draw) doc.text(l, widthMm / 2, y, { align: 'center' });
          y += gap + 0.2;
        }
      };

      const left = (txt: string, size = base, bold = false) => {
        if (!txt.trim()) return;
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(size);
        const lines = doc.splitTextToSize(txt.trim(), contentWidth) as string[];
        for (const l of lines) {
          if (draw) doc.text(l, margin, y);
          y += gap;
        }
      };

      const row = (lText: string, rText: string, size = base, bold = false) => {
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(size);
        const lines = doc.splitTextToSize(lText, contentWidth - rightW) as string[];
        if (draw) {
          doc.text(lines[0] || '', margin, y);
          doc.text(rText, widthMm - margin, y, { align: 'right' });
        }
        y += gap;
        for (let i = 1; i < lines.length; i += 1) {
          if (draw) doc.text(lines[i], margin, y);
          y += gap - 0.3;
        }
      };

      const div = (solid = false) => {
        y += 0.8;
        if (draw) {
          doc.setDrawColor(0, 0, 0);
          doc.setLineWidth(solid ? 0.38 : 0.28);
          if (!solid) doc.setLineDashPattern([1, 1], 0);
          doc.line(margin, y, widthMm - margin, y);
          doc.setLineDashPattern([], 0);
        }
        y += 2.6;
      };

      center((record.companyTradeName || record.companyBusinessName).toUpperCase(), base + 1, true);
      if (record.companyRuc) center(`RUC: ${record.companyRuc}`, base + 0.2, true);
      if (record.companyAddress) center(record.companyAddress, base - 0.8, false);

      y += 0.6;
      if (draw) {
        doc.setFillColor(0, 0, 0);
        doc.rect(margin, y - 3.0, contentWidth, 4.8, 'F');
        doc.setTextColor(255, 255, 255);
      }
      center('COMPROBANTE DE CUADRE DE CAJA', base, true);
      if (draw) doc.setTextColor(0, 0, 0);
      y += 1.0;

      left(`Sede: ${record.branchName || record.branchCode}`);
      left(`Caja: ${record.registerCode} (${record.registerName})`);
      left(`Cajero: ${record.cashierName}`);
      left(`Apertura: ${record.openedAtLabel}`);
      left(`Cuadre: ${record.savedAtLabel}`);
      if (record.posBatchNumber) left(`Lote POS: ${record.posBatchNumber}`);

      y += 1.2;

      // Tabla con bordes: Medio | Sist. | Real | Dif. + autoajuste de anchos/fuente
      const numFrac = maxAmtLen >= 10 ? 0.265 : maxAmtLen >= 8 ? 0.25 : 0.23;
      const lblFrac = 1 - numFrac * 3;
      const colWidths = [
        contentWidth * lblFrac,
        contentWidth * numFrac,
        contentWidth * numFrac,
        contentWidth * numFrac,
      ];
      const tblFontSize = (() => {
        if (is58) return maxAmtLen >= 10 ? 5.2 : maxAmtLen >= 8 ? 5.7 : 6.1;
        return maxAmtLen >= 10 ? 6.0 : maxAmtLen >= 8 ? 6.6 : 7.0;
      })();
      const cellPad = is58 ? 0.8 : 1.1;

      const fitCellText = (txt: string, maxW: number, fSize: number, bold: boolean): string => {
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(fSize);
        if (doc.getTextWidth(txt) <= maxW) return txt;
        let out = txt;
        while (out.length > 1 && doc.getTextWidth(`${out}.`) > maxW) {
          out = out.slice(0, -1);
        }
        return `${out}.`;
      };

      const drawTableRow = (
        cells: [string, string, string, string],
        opts?: { header?: boolean; bold?: boolean; subLeft?: string; rowH?: number }
      ) => {
        const isHdr = Boolean(opts?.header);
        const isBold = isHdr || Boolean(opts?.bold);
        const rowH = opts?.rowH ?? (is58 ? 4.4 : 4.9);
        if (draw) {
          doc.setLineWidth(0.32);
          doc.setDrawColor(0, 0, 0);
          if (isHdr) {
            doc.setFillColor(0, 0, 0);
            doc.rect(margin, y, contentWidth, rowH, 'FD');
          } else {
            doc.rect(margin, y, contentWidth, rowH, 'D');
          }
          let cx = margin;
          for (let i = 0; i < 4; i += 1) {
            if (i > 0) doc.line(cx, y, cx, y + rowH);
            const cw = colWidths[i];
            const innerW = Math.max(2, cw - cellPad * 2);
            doc.setTextColor(isHdr ? 255 : 0, isHdr ? 255 : 0, isHdr ? 255 : 0);
            doc.setFont('helvetica', isBold ? 'bold' : 'normal');
            doc.setFontSize(tblFontSize);
            const textY = y + rowH / 2 + tblFontSize * 0.13;
            const textToDraw = fitCellText(cells[i], innerW, tblFontSize, isBold);
            if (i === 0) {
              doc.text(textToDraw, cx + cellPad, textY);
            } else {
              doc.text(textToDraw, cx + cw - cellPad, textY, { align: 'right' });
            }
            cx += cw;
          }
          doc.setTextColor(0, 0, 0);
        }
        y += rowH;
      };

      drawTableRow(['Medio', 'Sist.', 'Real', 'Dif.'], { header: true });
      for (const r of record.rows) {
        drawTableRow(
          [
            shortCuadreChannelLabel(r.key),
            r.systemAmount.toFixed(2),
            r.realAmount.toFixed(2),
            formatCuadreSigned(r.difference),
          ],
          { bold: true }
        );
      }
      drawTableRow(['Mov.', netMovStr, '-', '-'], { bold: true });
      drawTableRow(
        [
          'TOTAL',
          record.totalSystem.toFixed(2),
          record.totalReal.toFixed(2),
          formatCuadreSigned(record.netDifference),
        ],
        { bold: true, rowH: is58 ? 4.9 : 5.5 }
      );
      {
        const totalGenH = is58 ? 5.1 : 5.7;
        const totalGenFont = is58 ? tblFontSize + 0.3 : tblFontSize + 0.4;
        if (draw) {
          doc.setLineWidth(0.4);
          doc.setDrawColor(0, 0, 0);
          doc.rect(margin, y, contentWidth, totalGenH, 'D');
          doc.setTextColor(0, 0, 0);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(totalGenFont);
          const textY = y + totalGenH / 2 + totalGenFont * 0.13;
          doc.text('TOTAL GENERAL', margin + cellPad, textY);
          doc.text(formatPEN(totalSalesGross), widthMm - margin - cellPad, textY, { align: 'right' });
        }
        y += totalGenH;
      }

      y += 1.6;
      const netTag =
        Math.abs(record.netDifference) < 0.01
          ? 'CUADRADO'
          : record.netDifference > 0
            ? 'SOBRANTE'
            : 'FALTANTE';
      row(`RESULTADO (${netTag}):`, formatCuadreSigned(record.netDifference), base - 0.1, true);

      if (record.crossAlerts.length > 0) {
        y += 0.8;
        const alertLines: string[] = [];
        for (const c of record.crossAlerts) {
          const ov = shortCuadreChannelLabel(c.overKey);
          const sh = shortCuadreChannelLabel(c.shortKey);
          const lines = doc.splitTextToSize(
            `- ${formatPEN(c.amount)}: sobra en ${ov}, falta en ${sh}`,
            contentWidth - 3
          ) as string[];
          alertLines.push(...lines);
        }
        const boxH = 4.2 + alertLines.length * (gap - 0.2) + 1.5;
        if (draw) {
          doc.setLineWidth(0.35);
          doc.setDrawColor(0, 0, 0);
          doc.rect(margin, y, contentWidth, boxH, 'D');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(base - 0.2);
          doc.text('CRUCES DETECTADOS:', margin + 1.5, y + 3.2);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(base - 0.45);
          let ay = y + 6.2;
          for (const al of alertLines) {
            doc.text(al, margin + 1.5, ay);
            ay += gap - 0.2;
          }
        }
        y += boxH + 1.6;
      }

      div();
      left('CALCULO DEL EFECTIVO', base - 0.1, true);
      row('Fondo inicial (+):', formatPEN(record.openingAmount), base - 0.25, true);
      row('Ventas efectivo (+):', formatPEN(record.cashSalesSystem), base - 0.25, true);
      row('Ingresos a caja (+):', formatPEN(record.cashInSystem), base - 0.25, true);
      row('Retiros / gastos (-):', formatPEN(record.cashOutSystem), base - 0.25, true);
      y += 0.4;
      if (draw) {
        doc.setLineWidth(0.32);
        doc.setDrawColor(0, 0, 0);
        doc.line(margin, y - 1.5, widthMm - margin, y - 1.5);
      }
      y += 0.6;
      row('= Efectivo Sistema:', formatPEN(record.efectivoSystem), base - 0.05, true);

      if (record.movements.length > 0) {
        div();
        left(`DETALLE MOVIMIENTOS (${record.movements.length})`, base - 0.2, true);
        for (const m of record.movements) {
          const sign = m.type === 'income' ? '+' : '-';
          const tag = m.type === 'income' ? 'Ing(+)' : 'Ret(-)';
          row(`${tag} ${m.reason}`, `${sign}${formatPEN(m.amount)}`, base - 0.3, true);
          left(`  ${m.createdAtLabel} · ${m.actorName}`, base - 0.55, false);
        }
      }

      if (record.notes.trim()) {
        div();
        left('OBSERVACIONES', base - 0.2, true);
        left(record.notes.trim(), base - 0.3);
      }

      y += 7;
      div(true);
      center(`Firma Cajero: ${record.cashierName}`, base - 0.5, true);
      return y + 4;
    };

    const h = Math.max(108, Math.ceil(render(measureDoc, false)));
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [widthMm, h] });
    render(pdf, true);
    pdf.save(safePdfName(`cuadre-${record.registerCode}-${format}.pdf`));
    return;
  }

  // A4
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 14;
  const pageW = 210;
  let y = 16;

  const ensureSpace = (needed = 10) => {
    if (y + needed > 280) {
      doc.addPage();
      y = 16;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(record.companyTradeName || record.companyBusinessName, margin, y);
  doc.setFontSize(10);
  doc.text('Comprobante de Cuadre de Caja', pageW - margin, y, { align: 'right' });
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `RUC ${record.companyRuc} · Sede ${record.branchName || record.branchCode} · Caja ${record.registerCode} · Cajero: ${record.cashierName}`,
    margin,
    y
  );
  y += 4.5;
  doc.text(
    `Apertura: ${record.openedAtLabel} · Cuadre: ${record.savedAtLabel}${record.posBatchNumber ? ` · Lote POS: ${record.posBatchNumber}` : ''}`,
    margin,
    y
  );
  y += 4;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageW - margin, y);
  y += 7;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Comparativo Sistema vs. Real', margin, y);
  y += 6;

  const cols = maxAmtLen >= 10 ? [50, 36, 36, 34, 26] : [60, 32, 32, 30, 28];
  const a4RowSize = maxAmtLen >= 11 ? 7.8 : 8.6;
  const drawRow = (vals: string[], aligns: ('left' | 'right')[], bold = false, subNote?: string) => {
    ensureSpace(subNote ? 9.5 : 6.5);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(a4RowSize);
    let x = margin;
    vals.forEach((v, i) => {
      const w = cols[i];
      if (aligns[i] === 'right') doc.text(v, x + w - 1, y, { align: 'right' });
      else doc.text(v, x + 1, y);
      x += w;
    });
    if (subNote) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(71, 85, 105);
      doc.text(subNote, margin + 1, y + 3.4);
      doc.setTextColor(15, 23, 42);
      y += 8.0;
    } else {
      y += 5.4;
    }
  };

  drawRow(['Medio', 'Sistema', 'Real', 'Diferencia', 'Estado'], ['left', 'right', 'right', 'right', 'right'], true);
  for (const r of record.rows) {
    const tag = r.status === 'ok' ? 'Cuadrado' : r.status === 'sobra' ? 'Sobra' : 'Falta';
    drawRow(
      [
        shortCuadreChannelLabel(r.key),
        formatPEN(r.systemAmount),
        formatPEN(r.realAmount),
        `${r.difference > 0 ? '+' : ''}${formatPEN(r.difference)}`,
        tag,
      ],
      ['left', 'right', 'right', 'right', 'right']
    );
  }
  drawRow(
    ['Movimientos', `${netMov > 0 ? '+' : ''}${formatPEN(netMov)}`, '—', '—', '—'],
    ['left', 'right', 'right', 'right', 'right'],
    false
  );
  doc.setDrawColor(148, 163, 184);
  doc.line(margin, y - 2, pageW - margin, y - 2);
  const netTag =
    Math.abs(record.netDifference) < 0.01
      ? 'Cuadrado'
      : record.netDifference > 0
        ? 'Sobrante'
        : 'Faltante';
  drawRow(
    [
      'TOTAL',
      formatPEN(record.totalSystem),
      formatPEN(record.totalReal),
      `${record.netDifference > 0 ? '+' : ''}${formatPEN(record.netDifference)}`,
      netTag,
    ],
    ['left', 'right', 'right', 'right', 'right'],
    true
  );
  ensureSpace(6.5);
  doc.setDrawColor(15, 23, 42);
  doc.line(margin, y - 2, pageW - margin, y - 2);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(a4RowSize + 0.4);
  doc.text('TOTAL GENERAL (Ventas)', margin + 1, y + 1);
  doc.text(formatPEN(totalSalesGross), pageW - margin - 1, y + 1, { align: 'right' });
  y += 6.4;

  if (record.crossAlerts.length > 0) {
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('Cruces detectados', margin, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    for (const c of record.crossAlerts) {
      ensureSpace(6);
      doc.text(
        `• Posible cruce de ${formatPEN(c.amount)}: sobra en ${shortCuadreChannelLabel(c.overKey)} y falta en ${shortCuadreChannelLabel(c.shortKey)}.`,
        margin + 1,
        y
      );
      y += 4.8;
    }
  }

  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Cómo se calculó el Efectivo del Sistema', margin, y);
  y += 5.5;
  doc.setFontSize(8.6);
  const cashLines: [string, string, boolean][] = [
    ['Fondo inicial (+)', formatPEN(record.openingAmount), false],
    ['Ventas en efectivo (+)', formatPEN(record.cashSalesSystem), false],
    ['Ingresos a caja (+)', formatPEN(record.cashInSystem), false],
    ['Retiros / gastos (-)', formatPEN(record.cashOutSystem), false],
    ['= Efectivo Sistema', formatPEN(record.efectivoSystem), true],
  ];
  for (const [k, v, isTotal] of cashLines) {
    ensureSpace(6);
    if (isTotal) {
      doc.setDrawColor(15, 23, 42);
      doc.line(margin, y - 3.4, margin + 94, y - 3.4);
    }
    doc.setFont('helvetica', isTotal ? 'bold' : 'normal');
    doc.text(k, margin + 1, y);
    doc.text(v, margin + 92, y, { align: 'right' });
    y += 5.0;
  }

  if (record.movements.length > 0) {
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(`Detalle de Ingresos / Retiros (${record.movements.length})`, margin, y);
    y += 5.5;
    const mCols = [34, 22, 68, 32, 26];
    let mx = margin;
    doc.setFontSize(8.3);
    ['Fecha/Hora', 'Tipo', 'Motivo / Detalle', 'Responsable', 'Monto'].forEach((h, i) => {
      if (i === 4) doc.text(h, mx + mCols[i] - 1, y, { align: 'right' });
      else doc.text(h, mx + 1, y);
      mx += mCols[i];
    });
    y += 5;
    doc.setFont('helvetica', 'normal');
    for (const m of record.movements) {
      const rLines = doc.splitTextToSize(m.reason || '—', mCols[2] - 2) as string[];
      ensureSpace(rLines.length * 4.4 + 2);
      doc.text((doc.splitTextToSize(m.createdAtLabel, mCols[0] - 2) as string[])[0] || '', margin + 1, y);
      doc.text(m.type === 'income' ? 'Ingreso (+)' : 'Retiro (-)', margin + mCols[0] + 1, y);
      rLines.forEach((rl, idx) => doc.text(rl, margin + mCols[0] + mCols[1] + 1, y + idx * 4.3));
      doc.text((doc.splitTextToSize(m.actorName, mCols[3] - 2) as string[])[0] || '', margin + mCols[0] + mCols[1] + mCols[2] + 1, y);
      doc.setFont('helvetica', 'bold');
      doc.text(`${m.type === 'income' ? '+' : '-'}${formatPEN(m.amount)}`, margin + 181, y, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      y += Math.max(5.2, rLines.length * 4.3 + 1.2);
    }
  }

  if (record.notes.trim()) {
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('Observaciones', margin, y);
    y += 4.8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const nLines = doc.splitTextToSize(record.notes.trim(), 180) as string[];
    ensureSpace(nLines.length * 4.5 + 4);
    nLines.forEach((l) => {
      doc.text(l, margin + 1, y);
      y += 4.4;
    });
  }

  y += 18;
  ensureSpace(16);
  doc.setDrawColor(148, 163, 184);
  doc.line(margin + 10, y, margin + 76, y);
  doc.line(pageW - margin - 76, y, pageW - margin - 10, y);
  doc.setFontSize(8.3);
  doc.text(`Firma Cajero (${record.cashierName})`, margin + 43, y + 4.5, { align: 'center' });
  doc.text('Firma Administrador / Supervisor', pageW - margin - 43, y + 4.5, { align: 'center' });

  doc.save(safePdfName(`cuadre-${record.registerCode}-a4.pdf`));
}
