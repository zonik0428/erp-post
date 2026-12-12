import { jsPDF } from 'jspdf';
import { formatPEN } from './firestoreErrors.ts';

export type BarcodeLabelFormat = 'thermal_50x25' | 'thermal_58' | 'a4_24';

export interface BarcodeLabelItem {
  productId: string;
  sku: string;
  barcodeValue: string;
  name: string;
  price: number;
  copies: number;
}

// Code 128 Subset B encoding table (values 0..106)
// Each entry represents 6 alternating bar/space widths (3 bars, 3 spaces), except STOP (106) which has 7.
const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

export function sanitizeCode128Value(raw: string): string {
  const normalized = (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
  return normalized.slice(0, 32) || 'SIN-CODIGO';
}

export interface EncodedCode128Bar {
  isBar: boolean;
  modules: number;
}

export function encodeCode128B(rawValue: string): {
  value: string;
  runs: EncodedCode128Bar[];
  totalModules: number;
} {
  const value = sanitizeCode128Value(rawValue);
  const START_B = 104;
  const STOP = 106;

  const codes: number[] = [START_B];
  let checksum = START_B;

  for (let i = 0; i < value.length; i += 1) {
    const charCode = value.charCodeAt(i);
    const val = Math.min(94, Math.max(0, charCode - 32));
    codes.push(val);
    checksum += val * (i + 1);
  }

  codes.push(checksum % 103);
  codes.push(STOP);

  const runs: EncodedCode128Bar[] = [];
  let totalModules = 0;

  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code] || CODE128_PATTERNS[0];
    for (let j = 0; j < pattern.length; j += 1) {
      const modules = Number(pattern[j]);
      const isBar = j % 2 === 0;
      runs.push({ isBar, modules });
      totalModules += modules;
    }
  }

  return { value, runs, totalModules };
}

function drawCode128OnPdf(
  doc: jsPDF,
  value: string,
  x: number,
  y: number,
  maxWidth: number,
  barHeight: number
): string {
  const encoded = encodeCode128B(value);
  const quietModules = 6;
  const fullModules = encoded.totalModules + quietModules * 2;
  const unitWidth = maxWidth / fullModules;
  const actualBarcodeWidth = encoded.totalModules * unitWidth;
  let cursorX = x + (maxWidth - actualBarcodeWidth) / 2;

  doc.setFillColor(15, 23, 42);
  for (const run of encoded.runs) {
    const w = run.modules * unitWidth;
    if (run.isBar) {
      doc.rect(cursorX, y, w, barHeight, 'F');
    }
    cursorX += w;
  }

  return encoded.value;
}

function expandLabelQueue(items: BarcodeLabelItem[]): BarcodeLabelItem[] {
  const queue: BarcodeLabelItem[] = [];
  for (const item of items) {
    const copies = Math.max(1, Math.min(500, Math.trunc(Number(item.copies) || 1)));
    for (let i = 0; i < copies; i += 1) {
      queue.push(item);
    }
  }
  return queue;
}

function renderSingleThermalLabel(
  doc: jsPDF,
  item: BarcodeLabelItem,
  opts: {
    pageW: number;
    pageH: number;
    showPrice: boolean;
    companyTradeName: string;
  }
) {
  const padX = 2.4;
  const innerW = opts.pageW - padX * 2;
  const isLarger = opts.pageW >= 55;

  // Marca / Tienda + SKU arriba
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isLarger ? 6.2 : 5.4);
  const headerBrand = (opts.companyTradeName || 'ERP').slice(0, 22).toUpperCase();
  doc.text(headerBrand, padX, 3.2);
  doc.setFont('courier', 'bold');
  doc.text(item.sku.slice(0, 14), opts.pageW - padX, 3.2, { align: 'right' });

  // Nombre del producto (máximo 2 líneas compactas o 1 línea + precio)
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isLarger ? 7.4 : 6.4);
  const cleanName = (item.name || item.sku).trim();
  const maxChars = isLarger ? 32 : 27;
  const truncatedName = cleanName.length > maxChars ? `${cleanName.slice(0, maxChars - 1)}…` : cleanName;
  doc.text(truncatedName, opts.pageW / 2, isLarger ? 6.8 : 6.0, { align: 'center' });

  // Barras Code128 vectoriales
  const barTop = isLarger ? 8.2 : 7.2;
  const barH = opts.showPrice ? (isLarger ? 12.0 : 8.8) : (isLarger ? 15.0 : 11.2);
  const printedCode = drawCode128OnPdf(doc, item.barcodeValue || item.sku, padX, barTop, innerW, barH);

  // Texto del código bajo barras
  const codeY = barTop + barH + (isLarger ? 3.2 : 2.7);
  doc.setFont('courier', 'bold');
  doc.setFontSize(isLarger ? 7.5 : 6.5);
  doc.setTextColor(15, 23, 42);
  doc.text(printedCode, opts.pageW / 2, codeY, { align: 'center' });

  // Precio (opcional)
  if (opts.showPrice) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isLarger ? 10.5 : 8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(formatPEN(item.price), opts.pageW / 2, opts.pageH - 2.0, { align: 'center' });
  }
}

export function downloadBarcodeLabelsPdf(params: {
  items: BarcodeLabelItem[];
  format: BarcodeLabelFormat;
  showPrice: boolean;
  companyTradeName: string;
}): number {
  const queue = expandLabelQueue(params.items);
  if (queue.length === 0) {
    throw new Error('Agrega al menos una etiqueta con cantidad mayor a cero.');
  }

  const stamp = new Date().toISOString().slice(0, 10);

  if (params.format === 'thermal_50x25' || params.format === 'thermal_58') {
    const pageW = params.format === 'thermal_58' ? 58 : 50;
    const pageH = params.format === 'thermal_58' ? 34 : 25;
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: [pageW, pageH],
    });

    queue.forEach((item, idx) => {
      if (idx > 0) doc.addPage([pageW, pageH], 'landscape');
      renderSingleThermalLabel(doc, item, {
        pageW,
        pageH,
        showPrice: params.showPrice,
        companyTradeName: params.companyTradeName,
      });
    });

    doc.save(`etiquetas_${params.format}_${stamp}.pdf`);
    return queue.length;
  }

  // Formato Hoja A4: 3 columnas x 8 filas = 24 etiquetas por página (210 x 297 mm)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cols = 3;
  const rows = 8;
  const perPage = cols * rows;
  const marginX = 8;
  const marginY = 10;
  const gapX = 3;
  const gapY = 2.5;
  const cellW = (210 - marginX * 2 - gapX * (cols - 1)) / cols; // ~62.67 mm
  const cellH = (297 - marginY * 2 - gapY * (rows - 1)) / rows; // ~32.4 mm

  queue.forEach((item, idx) => {
    if (idx > 0 && idx % perPage === 0) {
      doc.addPage('a4', 'portrait');
    }
    const posInPage = idx % perPage;
    const col = posInPage % cols;
    const row = Math.floor(posInPage / cols);
    const x = marginX + col * (cellW + gapX);
    const y = marginY + row * (cellH + gapY);

    // Guía sutil de corte
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.roundedRect(x, y, cellW, cellH, 1.5, 1.5, 'S');

    const padX = 3;
    const innerW = cellW - padX * 2;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    doc.setTextColor(100, 116, 139);
    doc.text((params.companyTradeName || 'ERP').slice(0, 22).toUpperCase(), x + padX, y + 3.8);
    doc.setFont('courier', 'bold');
    doc.text(item.sku.slice(0, 14), x + cellW - padX, y + 3.8, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(15, 23, 42);
    const rawName = (item.name || item.sku).trim();
    const shortName = rawName.length > 34 ? `${rawName.slice(0, 33)}…` : rawName;
    doc.text(shortName, x + cellW / 2, y + 7.8, { align: 'center' });

    const barTop = y + 9.2;
    const barH = params.showPrice ? 11.2 : 14.5;
    const printedCode = drawCode128OnPdf(doc, item.barcodeValue || item.sku, x + padX, barTop, innerW, barH);

    doc.setFont('courier', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(15, 23, 42);
    doc.text(printedCode, x + cellW / 2, barTop + barH + 3.3, { align: 'center' });

    if (params.showPrice) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(formatPEN(item.price), x + cellW / 2, y + cellH - 2.3, { align: 'center' });
    }
  });

  doc.save(`etiquetas_a4_24_${stamp}.pdf`);
  return queue.length;
}
