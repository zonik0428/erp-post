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
    buildRow('yape', 'Yape / Digitales', params.yapeSystem, params.yapeReal),
    buildRow('tarjeta', 'Tarjeta Déb./Créd.', params.tarjetaSystem, params.tarjetaReal),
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

  if (isTicket) {
    const widthMm = format === 'ticket58' ? 58 : 80;
    const is58 = format === 'ticket58';
    const margin = is58 ? 2.5 : 3.5;
    const contentWidth = widthMm - margin * 2;
    const measureDoc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [widthMm, 260] });

    const render = (doc: jsPDF, draw: boolean): number => {
      let y = 6;
      const gap = is58 ? 3.2 : 3.6;
      const base = is58 ? 7.0 : 7.8;
      const rightW = is58 ? 16 : 22;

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
        doc.rect(margin, y - 3.1, contentWidth, 5.0, 'F');
        doc.setTextColor(255, 255, 255);
      }
      center('COMPROBANTE DE CUADRE DE CAJA', base + 0.1, true);
      if (draw) doc.setTextColor(0, 0, 0);
      y += 1.0;

      left(`Sede: ${record.branchName || record.branchCode}`);
      left(`Caja: ${record.registerCode} (${record.registerName})`);
      left(`Cajero: ${record.cashierName}`);
      left(`Apertura: ${record.openedAtLabel}`);
      left(`Cuadre: ${record.savedAtLabel}`);
      if (record.posBatchNumber) left(`Lote POS: ${record.posBatchNumber}`);

      div();
      left('SISTEMA VS REAL', base, true);
      for (const r of record.rows) {
        const tag =
          r.status === 'ok' ? 'OK' : r.status === 'sobra' ? 'SOBRA' : 'FALTA';
        const diffSign = r.difference > 0 ? '+' : '';
        left(r.label.toUpperCase(), base - 0.2, true);
        row('  Sistema:', formatPEN(r.systemAmount), base - 0.3);
        row('  Real:', formatPEN(r.realAmount), base - 0.3);
        row(`  Dif (${tag}):`, `${diffSign}${formatPEN(r.difference)}`, base - 0.2, true);
      }

      div(true);
      row('TOTAL SISTEMA:', formatPEN(record.totalSystem), base, true);
      row('TOTAL REAL:', formatPEN(record.totalReal), base, true);
      const netTag =
        Math.abs(record.netDifference) < 0.01
          ? 'CUADRADO'
          : record.netDifference > 0
            ? 'SOBRANTE'
            : 'FALTANTE';
      row(
        `DIF. NETA (${netTag}):`,
        `${record.netDifference > 0 ? '+' : ''}${formatPEN(record.netDifference)}`,
        base + 0.2,
        true
      );

      if (record.crossAlerts.length > 0) {
        div();
        left('ALERTAS DE CRUCE DETECTADAS', base - 0.2, true);
        for (const c of record.crossAlerts) {
          left(
            `- ${formatPEN(c.amount)}: sobra en ${c.overLabel} y falta en ${c.shortLabel}`,
            base - 0.5
          );
        }
      }

      div();
      left('RESUMEN EFECTIVO Y MOVIMIENTOS', base - 0.2, true);
      row('Fondo inicial:', formatPEN(record.openingAmount), base - 0.3);
      row('Ventas efectivo:', formatPEN(record.cashSalesSystem), base - 0.3);
      row('Ingresos manuales (+):', formatPEN(record.cashInSystem), base - 0.3);
      row('Gastos / retiros (-):', formatPEN(record.cashOutSystem), base - 0.3);

      if (record.movements.length > 0) {
        y += 0.8;
        left(`DETALLE MOVIMIENTOS (${record.movements.length})`, base - 0.3, true);
        for (const m of record.movements) {
          const sign = m.type === 'income' ? '+' : '-';
          const tag = m.type === 'income' ? 'Ing(+)' : 'Ret(-)';
          row(`${tag} ${m.reason}`, `${sign}${formatPEN(m.amount)}`, base - 0.4, true);
          left(`  ${m.createdAtLabel} · ${m.actorName}`, base - 0.9, false);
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

    const h = Math.max(105, Math.ceil(render(measureDoc, false)));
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

  const cols = [62, 32, 32, 30, 26];
  const drawRow = (vals: string[], aligns: ('left' | 'right')[], bold = false) => {
    ensureSpace(6.5);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(8.6);
    let x = margin;
    vals.forEach((v, i) => {
      const w = cols[i];
      if (aligns[i] === 'right') doc.text(v, x + w - 1, y, { align: 'right' });
      else doc.text(v, x + 1, y);
      x += w;
    });
    y += 5.4;
  };

  drawRow(['Medio de pago', 'Sistema', 'Real', 'Diferencia', 'Estado'], ['left', 'right', 'right', 'right', 'right'], true);
  for (const r of record.rows) {
    const tag = r.status === 'ok' ? 'Cuadrado' : r.status === 'sobra' ? 'Sobra' : 'Falta';
    drawRow(
      [
        r.label,
        formatPEN(r.systemAmount),
        formatPEN(r.realAmount),
        `${r.difference > 0 ? '+' : ''}${formatPEN(r.difference)}`,
        tag,
      ],
      ['left', 'right', 'right', 'right', 'right']
    );
  }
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
      'TOTAL GENERAL',
      formatPEN(record.totalSystem),
      formatPEN(record.totalReal),
      `${record.netDifference > 0 ? '+' : ''}${formatPEN(record.netDifference)}`,
      netTag,
    ],
    ['left', 'right', 'right', 'right', 'right'],
    true
  );

  if (record.crossAlerts.length > 0) {
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('Posibles cruces detectados', margin, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    for (const c of record.crossAlerts) {
      ensureSpace(6);
      doc.text(
        `• Posible cruce de ${formatPEN(c.amount)}: sobra en ${c.overLabel} y falta en ${c.shortLabel}.`,
        margin + 1,
        y
      );
      y += 4.8;
    }
  }

  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Composición de Efectivo y Movimientos', margin, y);
  y += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.6);
  const cashLines: [string, string][] = [
    ['Fondo inicial', formatPEN(record.openingAmount)],
    ['Ventas en efectivo', formatPEN(record.cashSalesSystem)],
    ['Ingresos manuales (+)', `+${formatPEN(record.cashInSystem)}`],
    ['Gastos / retiros manuales (-)', `-${formatPEN(record.cashOutSystem)}`],
    ['Efectivo esperado (sistema)', formatPEN(record.efectivoSystem)],
  ];
  for (const [k, v] of cashLines) {
    ensureSpace(5.5);
    doc.text(k, margin + 1, y);
    doc.text(v, margin + 92, y, { align: 'right' });
    y += 4.8;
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
