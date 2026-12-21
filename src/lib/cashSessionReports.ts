import writeXlsxFile, { type SheetData } from 'write-excel-file/browser';
import { formatLimaDateTime } from './firestoreErrors.ts';
import {
  PAYMENT_METHOD_OPTIONS,
  resolveBranchFiscalCompany,
  type Branch,
  type CashMovement,
  type CashSession,
  type CompanySettings,
  type PaymentMethodType,
  type SaleRecord,
  type SunatDocumentRecord,
} from '../types/erp.ts';

export type CashReportFormat = 'ticket80' | 'ticket58' | 'a4' | 'efectivo' | 'productos';

export interface PaymentMethodSummaryRow {
  method: PaymentMethodType;
  label: string;
  amount: number;
}

export interface ProductSoldSummaryRow {
  productId: string;
  productCode: string;
  productName: string;
  unitOfMeasure: string;
  quantitySum: number;
  totalPen: number;
}

export interface CashSaleSummaryRow {
  saleId: string;
  fullNumber: string;
  documentType: string;
  customerName: string;
  cashAmount: number;
  saleTotal: number;
  createdAtLabel: string;
}

export interface CashSessionReportData {
  session: CashSession;
  branch: Branch | null;
  company: Omit<CompanySettings, 'updatedByUid' | 'updatedAt'>;
  sessionSales: SaleRecord[];
  completedSales: SaleRecord[];
  voidedSales: SaleRecord[];
  voidedTotal: number;
  sessionMovements: CashMovement[];
  paymentRows: PaymentMethodSummaryRow[];
  cpeCount: number;
  cpeTotal: number;
  cpeCashTotal: number;
  ticketCount: number;
  ticketTotal: number;
  ticketCashTotal: number;
  creditNotesCount: number;
  creditNotesTotal: number;
  productsSummary: ProductSoldSummaryRow[];
  totalUnitsSold: number;
  cashSalesRows: CashSaleSummaryRow[];
  generatedAtLabel: string;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function round3(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 1000) / 1000;
}

function tsMillis(ts?: { toMillis?: () => number } | null): number {
  if (!ts || !ts.toMillis) return 0;
  try {
    return ts.toMillis();
  } catch {
    return 0;
  }
}

export function buildCashSessionReportData(params: {
  session: CashSession;
  sales: SaleRecord[];
  movements: CashMovement[];
  sunatDocuments: SunatDocumentRecord[];
  branch: Branch | null;
  company: Omit<CompanySettings, 'updatedByUid' | 'updatedAt'>;
}): CashSessionReportData {
  const { session, sales, movements, sunatDocuments, branch, company } = params;
  const effectiveCompany = resolveBranchFiscalCompany(branch, {
    ...company,
    updatedByUid: '',
  });

  const sessionSales = sales
    .filter((s) => s.sessionId === session.id)
    .slice()
    .sort((a, b) => tsMillis(a.createdAt) - tsMillis(b.createdAt));

  const completedSales = sessionSales.filter((s) => s.status === 'completed');
  const voidedSales = sessionSales.filter((s) => s.status === 'voided');
  const voidedTotal = round2(voidedSales.reduce((acc, s) => acc + s.total, 0));

  const sessionMovements = movements
    .filter((m) => m.sessionId === session.id)
    .slice()
    .sort((a, b) => tsMillis(a.createdAt) - tsMillis(b.createdAt));

  const methodTotals = new Map<PaymentMethodType, number>();
  PAYMENT_METHOD_OPTIONS.forEach((opt) => methodTotals.set(opt.id, 0));

  let cpeCount = 0;
  let cpeTotal = 0;
  let cpeCashTotal = 0;
  let ticketCount = 0;
  let ticketTotal = 0;
  let ticketCashTotal = 0;

  const prodMap = new Map<string, ProductSoldSummaryRow>();
  const cashSalesRows: CashSaleSummaryRow[] = [];

  const saleIdsSet = new Set(sessionSales.map((s) => s.id));

  for (const sale of completedSales) {
    let saleCash = 0;
    for (const p of sale.payments) {
      methodTotals.set(p.method, round2((methodTotals.get(p.method) ?? 0) + p.amount));
      if (p.method === 'efectivo') {
        saleCash = round2(saleCash + p.amount);
      }
    }

    if (saleCash > 0) {
      cashSalesRows.push({
        saleId: sale.id,
        fullNumber: sale.fullNumber,
        documentType: sale.documentType,
        customerName: sale.customerName,
        cashAmount: saleCash,
        saleTotal: sale.total,
        createdAtLabel: formatLimaDateTime(sale.createdAt),
      });
    }

    if (sale.documentType === 'boleta' || sale.documentType === 'factura') {
      cpeCount += 1;
      cpeTotal = round2(cpeTotal + sale.total);
      cpeCashTotal = round2(cpeCashTotal + saleCash);
    } else {
      ticketCount += 1;
      ticketTotal = round2(ticketTotal + sale.total);
      ticketCashTotal = round2(ticketCashTotal + saleCash);
    }

    for (const item of sale.items) {
      const key = `${item.productId}_${item.productCode}`;
      const prev = prodMap.get(key);
      if (prev) {
        prev.quantitySum = round3(prev.quantitySum + item.quantity);
        prev.totalPen = round2(prev.totalPen + item.lineTotal);
      } else {
        prodMap.set(key, {
          productId: item.productId,
          productCode: item.productCode,
          productName: item.productName,
          unitOfMeasure: item.unitOfMeasure || 'UND',
          quantitySum: round3(item.quantity),
          totalPen: round2(item.lineTotal),
        });
      }
    }
  }

  const relatedCreditNotes = sunatDocuments.filter(
    (d) => d.documentType === 'nota_credito' && saleIdsSet.has(d.saleId)
  );
  const creditNotesCount = relatedCreditNotes.length;
  const creditNotesTotal = round2(relatedCreditNotes.reduce((acc, d) => acc + d.total, 0));

  const paymentRows: PaymentMethodSummaryRow[] = PAYMENT_METHOD_OPTIONS.map((opt) => ({
    method: opt.id,
    label: opt.label,
    amount: methodTotals.get(opt.id) ?? 0,
  }));

  const productsSummary = Array.from(prodMap.values()).sort(
    (a, b) => b.totalPen - a.totalPen || b.quantitySum - a.quantitySum
  );
  const totalUnitsSold = round3(productsSummary.reduce((acc, p) => acc + p.quantitySum, 0));

  const generatedAtLabel = new Date().toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    dateStyle: 'short',
    timeStyle: 'short',
  });

  return {
    session,
    branch,
    company: effectiveCompany,
    sessionSales,
    completedSales,
    voidedSales,
    voidedTotal,
    sessionMovements,
    paymentRows,
    cpeCount,
    cpeTotal,
    cpeCashTotal,
    ticketCount,
    ticketTotal,
    ticketCashTotal,
    creditNotesCount,
    creditNotesTotal,
    productsSummary,
    totalUnitsSold,
    cashSalesRows,
    generatedAtLabel,
  };
}

export async function exportCashSessionExcel(report: CashSessionReportData): Promise<void> {
  const { session } = report;

  const summarySheet: SheetData = [
    [{ value: 'REPORTE DE CAJA Y TURNO POS', fontWeight: 'bold' }, { value: '' }],
    [{ value: 'Empresa', fontWeight: 'bold' }, { value: report.company.businessName }],
    [{ value: 'RUC', fontWeight: 'bold' }, { value: report.company.ruc }],
    [
      { value: 'Sede / Establecimiento', fontWeight: 'bold' },
      { value: `${session.branchCode}${report.branch ? ` — ${report.branch.name}` : ''}` },
    ],
    [{ value: 'Caja', fontWeight: 'bold' }, { value: `${session.registerCode} — ${session.registerName}` }],
    [{ value: 'Cajero / Vendedor', fontWeight: 'bold' }, { value: session.openedByName }],
    [{ value: 'Estado de caja', fontWeight: 'bold' }, { value: session.status === 'open' ? 'Aperturada' : 'Cerrada' }],
    [{ value: 'Fecha apertura', fontWeight: 'bold' }, { value: formatLimaDateTime(session.openedAt) }],
    [
      { value: 'Fecha cierre', fontWeight: 'bold' },
      { value: session.status === 'closed' ? formatLimaDateTime(session.closedAt) : 'En curso' },
    ],
    [{ value: '' }, { value: '' }],
    [{ value: 'MONTOS DE OPERACIÓN (S/)', fontWeight: 'bold' }, { value: 'Importe (S/)', fontWeight: 'bold' }],
    [{ value: 'Saldo inicial' }, { value: session.openingAmount }],
    [{ value: 'Ventas en efectivo' }, { value: session.cashSalesTotal }],
    [{ value: 'Ventas digitales (Yape/Plin/Transf.)' }, { value: session.digitalSalesTotal }],
    [{ value: 'Ventas con tarjeta' }, { value: session.cardSalesTotal }],
    [{ value: 'Total vendido turno' }, { value: session.salesTotal }],
    [{ value: 'Ingresos manuales (+)' }, { value: session.cashInTotal }],
    [{ value: 'Retiros manuales (-)' }, { value: session.cashOutTotal }],
    [{ value: 'Efectivo esperado en caja' }, { value: session.expectedCash }],
    [
      { value: 'Efectivo declarado al cierre' },
      { value: session.status === 'closed' ? session.declaredCash : 0 },
    ],
    [
      { value: 'Diferencia (Faltante / Sobrante)' },
      { value: session.status === 'closed' ? session.differenceAmount : 0 },
    ],
    [{ value: '' }, { value: '' }],
    [{ value: 'DESGLOSE POR MÉTODO DE PAGO', fontWeight: 'bold' }, { value: 'Suma (S/)', fontWeight: 'bold' }],
    ...report.paymentRows.map((row) => [{ value: row.label }, { value: row.amount }]),
    [{ value: '' }, { value: '' }],
    [{ value: 'DESGLOSE POR TIPO DE COMPROBANTE', fontWeight: 'bold' }, { value: 'Suma (S/)', fontWeight: 'bold' }],
    [{ value: `Efectivo CPE Boleta/Factura (${report.cpeCount})` }, { value: report.cpeCashTotal }],
    [{ value: `Total CPE Boleta/Factura (${report.cpeCount})` }, { value: report.cpeTotal }],
    [{ value: `Efectivo Nota Venta / Ticket (${report.ticketCount})` }, { value: report.ticketCashTotal }],
    [{ value: `Total Nota Venta / Ticket (${report.ticketCount})` }, { value: report.ticketTotal }],
    [{ value: `Anuladas (${report.voidedSales.length})` }, { value: report.voidedTotal }],
  ];

  const salesSheet: SheetData = [
    [
      { value: '#', fontWeight: 'bold' },
      { value: 'Fecha / Hora', fontWeight: 'bold' },
      { value: 'Tipo', fontWeight: 'bold' },
      { value: 'Documento', fontWeight: 'bold' },
      { value: 'Cliente', fontWeight: 'bold' },
      { value: 'Doc. Cliente', fontWeight: 'bold' },
      { value: 'Medios de Pago', fontWeight: 'bold' },
      { value: 'Estado', fontWeight: 'bold' },
      { value: 'Total (S/)', fontWeight: 'bold' },
    ],
    ...report.sessionSales.map((s, idx) => [
      idx + 1,
      formatLimaDateTime(s.createdAt),
      s.documentType === 'ticket' ? 'NOTA VENTA' : s.documentType.toUpperCase(),
      s.fullNumber,
      s.customerName,
      s.customerDocNumber,
      s.payments
        .map((p) => `${PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method}: ${p.amount.toFixed(2)}`)
        .join(' | '),
      s.status === 'completed' ? 'Completada' : 'Anulada',
      s.total,
    ]),
  ];

  const productsSheet: SheetData = [
    [
      { value: '#', fontWeight: 'bold' },
      { value: 'SKU / Código', fontWeight: 'bold' },
      { value: 'Producto', fontWeight: 'bold' },
      { value: 'Unidad', fontWeight: 'bold' },
      { value: 'Cant. Vendida', fontWeight: 'bold' },
      { value: 'Total (S/)', fontWeight: 'bold' },
    ],
    ...report.productsSummary.map((p, idx) => [
      idx + 1,
      p.productCode,
      p.productName,
      p.unitOfMeasure,
      p.quantitySum,
      p.totalPen,
    ]),
  ];

  const movementsSheet: SheetData = [
    [
      { value: '#', fontWeight: 'bold' },
      { value: 'Fecha / Hora', fontWeight: 'bold' },
      { value: 'Tipo', fontWeight: 'bold' },
      { value: 'Motivo', fontWeight: 'bold' },
      { value: 'Responsable', fontWeight: 'bold' },
      { value: 'Estado', fontWeight: 'bold' },
      { value: 'Monto (S/)', fontWeight: 'bold' },
    ],
    ...report.sessionMovements.map((m, idx) => [
      idx + 1,
      formatLimaDateTime(m.createdAt),
      m.type === 'income' ? 'Ingreso (+)' : 'Retiro (-)',
      m.status === 'voided' && m.voidReason ? `${m.reason} (Anulado: ${m.voidReason})` : m.reason,
      m.actorName,
      m.status === 'voided' ? 'Anulado' : 'Vigente',
      m.status === 'voided' ? 0 : m.type === 'income' ? m.amount : -m.amount,
    ]),
  ];

  const dateTag = new Date().toISOString().slice(0, 10);
  const safeReg = session.registerCode.replace(/[^A-Za-z0-9_-]/g, '_');

  await writeXlsxFile([
    { sheet: 'Resumen_Caja', data: summarySheet },
    { sheet: 'Ventas_Turno', data: salesSheet },
    { sheet: 'Productos_Turno', data: productsSheet },
    { sheet: 'Movimientos_Efectivo', data: movementsSheet },
  ]).toFile(`reporte_caja_${safeReg}_${dateTag}.xlsx`);
}
