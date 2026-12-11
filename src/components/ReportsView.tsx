import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Boxes,
  CheckCircle2,
  Download,
  FileCheck2,
  PackageSearch,
  Printer,
  ShoppingBag,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import writeXlsxFile, { type SheetData } from 'write-excel-file/browser';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import { formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import { downloadRankingReportPdf } from '../lib/pdfDownloads.ts';
import {
  INVENTORY_MOVEMENT_LABELS,
  resolveBranchFiscalCompany,
  type Branch,
  type CashSession,
  type DocumentSeries,
  type InventoryBalance,
  type InventoryMovement,
  type PurchaseRecord,
  type SaleRecord,
  type SunatDocumentRecord,
  type Warehouse,
} from '../types/erp.ts';

interface ReportsViewProps {
  branches: Branch[];
  warehouses: Warehouse[];
  sales: SaleRecord[];
  purchases: PurchaseRecord[];
  cashSessions: CashSession[];
  balances: InventoryBalance[];
  movements: InventoryMovement[];
  sunatDocuments: SunatDocumentRecord[];
  seriesList: DocumentSeries[];
}

type ReportTab = 'profit' | 'kardex' | 'items' | 'purchases_cash' | 'sunat_audit';

function toLimaDateKey(ts?: { toDate?: () => Date } | null): string {
  if (!ts?.toDate) return '';
  const d = ts.toDate();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  return parts;
}

function getShareBarWidthClass(pct: number): string {
  if (pct >= 92) return 'w-full';
  if (pct >= 80) return 'w-11/12';
  if (pct >= 70) return 'w-3/4';
  if (pct >= 60) return 'w-2/3';
  if (pct >= 45) return 'w-1/2';
  if (pct >= 30) return 'w-1/3';
  if (pct >= 20) return 'w-1/4';
  if (pct >= 12) return 'w-1/5';
  if (pct >= 6) return 'w-1/6';
  return 'w-2';
}

export function ReportsView({
  branches,
  warehouses,
  sales,
  purchases,
  cashSessions,
  balances,
  movements,
  sunatDocuments,
  seriesList,
}: ReportsViewProps) {
  const { profile, can } = useAuth();
  const { companySettings, accent, radiusClass } = useUiSettings();
  const isAdmin = Boolean(profile?.isSuperAdmin);
  const canExport = isAdmin || can('reportes', 'exportar');

  const [tab, setTab] = useState<ReportTab>('profit');
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [warehouseFilter, setWarehouseFilter] = useState<string>('ALL');
  const [docTypeFilter, setDocTypeFilter] = useState<'ALL' | 'factura' | 'boleta' | 'ticket'>('ALL');
  const [cashierFilter, setCashierFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [itemSortBy, setItemSortBy] = useState<'revenue' | 'units' | 'profit'>('revenue');
  const [exporting, setExporting] = useState(false);
  const [rankingPdfOpen, setRankingPdfOpen] = useState(false);

  const authorizedBranches = useMemo(() => {
    const active = branches.filter((b) => b.isActive);
    if (!profile || isAdmin || profile.branchScope.includes('ALL')) return active;
    return active.filter((b) => profile.branchScope.includes(b.code));
  }, [branches, profile, isAdmin]);

  const selectedBranchFiscal = useMemo(() => {
    if (branchFilter === 'ALL') return null;
    const match = branches.find((b) => b.code === branchFilter) ?? null;
    if (!match) return null;
    return resolveBranchFiscalCompany(match, {
      ...companySettings,
      updatedByUid: profile?.uid || '',
    });
  }, [branchFilter, branches, companySettings, profile?.uid]);

  const inDateRange = (ts?: { toDate?: () => Date } | null) => {
    if (!fromDate && !toDate) return true;
    const key = toLimaDateKey(ts);
    if (!key) return true;
    if (fromDate && key < fromDate) return false;
    if (toDate && key > toDate) return false;
    return true;
  };

  // 1. UTILIDAD REAL POR VENTA
  const completedSalesFiltered = useMemo(() => {
    return sales.filter((s) => {
      if (s.status !== 'completed') return false;
      if (branchFilter !== 'ALL' && s.branchCode !== branchFilter) return false;
      if (tab === 'profit' && docTypeFilter !== 'ALL' && s.documentType !== docTypeFilter) return false;
      if (!inDateRange(s.createdAt)) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        return (
          s.fullNumber.toLowerCase().includes(q) ||
          s.customerName.toLowerCase().includes(q) ||
          s.cashierName.toLowerCase().includes(q) ||
          s.documentType.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [sales, branchFilter, docTypeFilter, tab, fromDate, toDate, searchTerm]);

  const profitRows = useMemo(() => {
    return completedSalesFiltered.map((sale) => {
      const realCost = Math.round(
        sale.items.reduce((acc, it) => acc + it.quantity * (it.unitCostSnapshot || 0), 0) * 100
      ) / 100;
      const grossProfit = Math.round((sale.total - realCost) * 100) / 100;
      const marginPct = sale.total > 0 ? Math.round((grossProfit / sale.total) * 1000) / 10 : 0;
      return { sale, realCost, grossProfit, marginPct };
    });
  }, [completedSalesFiltered]);

  const profitTotals = useMemo(() => {
    const revenue = Math.round(profitRows.reduce((a, r) => a + r.sale.total, 0) * 100) / 100;
    const cost = Math.round(profitRows.reduce((a, r) => a + r.realCost, 0) * 100) / 100;
    const profit = Math.round((revenue - cost) * 100) / 100;
    const margin = revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0;
    return { revenue, cost, profit, margin };
  }, [profitRows]);

  // 2. KÁRDEX VALORIZADO
  const filteredBalances = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return balances.filter((b) => {
      if (branchFilter !== 'ALL' && b.branchCode !== branchFilter) return false;
      if (warehouseFilter !== 'ALL' && b.warehouseId !== warehouseFilter) return false;
      if (!q) return true;
      return (
        b.productCode.toLowerCase().includes(q) ||
        b.productName.toLowerCase().includes(q) ||
        b.barcode.toLowerCase().includes(q)
      );
    });
  }, [balances, branchFilter, warehouseFilter, searchTerm]);

  const totalInventoryValuation = useMemo(
    () =>
      Math.round(
        filteredBalances.reduce((acc, b) => acc + b.quantity * b.averageCost, 0) * 100
      ) / 100,
    [filteredBalances]
  );

  const filteredMovements = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return movements.filter((m) => {
      if (branchFilter !== 'ALL' && m.branchCode !== branchFilter) return false;
      if (warehouseFilter !== 'ALL' && m.warehouseId !== warehouseFilter) return false;
      if (!inDateRange(m.createdAt)) return false;
      if (!q) return true;
      return (
        m.productCode.toLowerCase().includes(q) ||
        m.productName.toLowerCase().includes(q) ||
        m.notes.toLowerCase().includes(q)
      );
    });
  }, [movements, branchFilter, warehouseFilter, fromDate, toDate, searchTerm]);

  // 3. CONSOLIDADO DE ÍTEMS
  const consolidatedItems = useMemo(() => {
    const map = new Map<
      string,
      {
        productId: string;
        productCode: string;
        productName: string;
        unitsSold: number;
        revenue: number;
        discounts: number;
        realCost: number;
        profit: number;
        marginPct: number;
      }
    >();

    for (const sale of completedSalesFiltered) {
      for (const it of sale.items) {
        const prev = map.get(it.productId) ?? {
          productId: it.productId,
          productCode: it.productCode,
          productName: it.productName,
          unitsSold: 0,
          revenue: 0,
          discounts: 0,
          realCost: 0,
          profit: 0,
          marginPct: 0,
        };
        const itemCost = it.quantity * (it.unitCostSnapshot || 0);
        prev.unitsSold = Math.round((prev.unitsSold + it.quantity) * 1000) / 1000;
        prev.revenue = Math.round((prev.revenue + it.lineTotal) * 100) / 100;
        prev.discounts = Math.round((prev.discounts + it.discountAmount) * 100) / 100;
        prev.realCost = Math.round((prev.realCost + itemCost) * 100) / 100;
        prev.profit = Math.round((prev.revenue - prev.realCost) * 100) / 100;
        prev.marginPct = prev.revenue > 0 ? Math.round((prev.profit / prev.revenue) * 1000) / 10 : 0;
        map.set(it.productId, prev);
      }
    }

    const q = searchTerm.trim().toLowerCase();
    const arr = Array.from(map.values()).filter(
      (r) =>
        !q ||
        r.productCode.toLowerCase().includes(q) ||
        r.productName.toLowerCase().includes(q)
    );

    arr.sort((a, b) =>
      itemSortBy === 'units'
        ? b.unitsSold - a.unitsSold
        : itemSortBy === 'profit'
          ? b.profit - a.profit
          : b.revenue - a.revenue
    );
    return arr;
  }, [completedSalesFiltered, searchTerm, itemSortBy]);

  // 4. COMPRAS Y CIERRES DE CAJA
  const filteredPurchases = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return purchases.filter((p) => {
      if (branchFilter !== 'ALL' && p.branchCode !== branchFilter) return false;
      if (!inDateRange(p.createdAt)) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.documentNumber.toLowerCase().includes(q)
      );
    });
  }, [purchases, branchFilter, fromDate, toDate, searchTerm]);

  const distinctCashiers = useMemo(() => {
    const map = new Map<string, string>();
    for (const cs of cashSessions) {
      if (cs.openedByUid && cs.openedByName && !map.has(cs.openedByUid)) {
        map.set(cs.openedByUid, cs.openedByName);
      }
    }
    for (const s of sales) {
      if (s.cashierUid && s.cashierName && !map.has(s.cashierUid)) {
        map.set(s.cashierUid, s.cashierName);
      }
    }
    return Array.from(map.entries())
      .map(([uid, name]) => ({ uid, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [cashSessions, sales]);

  const filteredSessions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return cashSessions.filter((c) => {
      if (branchFilter !== 'ALL' && c.branchCode !== branchFilter) return false;
      if (cashierFilter !== 'ALL' && c.openedByUid !== cashierFilter) return false;
      if (!inDateRange(c.openedAt)) return false;
      if (!q) return true;
      return (
        c.registerCode.toLowerCase().includes(q) ||
        c.openedByName.toLowerCase().includes(q) ||
        c.branchCode.toLowerCase().includes(q)
      );
    });
  }, [cashSessions, branchFilter, cashierFilter, fromDate, toDate, searchTerm]);

  const cashierRanking = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const map = new Map<
      string,
      {
        uid: string;
        name: string;
        salesCount: number;
        salesTotal: number;
        cashTotal: number;
        digitalTotal: number;
        cardTotal: number;
        sessionsCount: number;
        closedDiffNet: number;
      }
    >();

    for (const s of sales) {
      if (s.status !== 'completed') continue;
      if (branchFilter !== 'ALL' && s.branchCode !== branchFilter) continue;
      if (cashierFilter !== 'ALL' && s.cashierUid !== cashierFilter) continue;
      if (!inDateRange(s.createdAt)) continue;
      if (
        q &&
        !s.cashierName.toLowerCase().includes(q) &&
        !s.registerCode.toLowerCase().includes(q) &&
        !s.branchCode.toLowerCase().includes(q) &&
        !s.fullNumber.toLowerCase().includes(q)
      ) {
        continue;
      }

      const key = s.cashierUid || s.cashierName;
      const prev = map.get(key) ?? {
        uid: key,
        name: s.cashierName || 'Cajero',
        salesCount: 0,
        salesTotal: 0,
        cashTotal: 0,
        digitalTotal: 0,
        cardTotal: 0,
        sessionsCount: 0,
        closedDiffNet: 0,
      };

      prev.salesCount += 1;
      prev.salesTotal = Math.round((prev.salesTotal + s.total) * 100) / 100;
      for (const p of s.payments) {
        if (p.method === 'efectivo') {
          prev.cashTotal = Math.round((prev.cashTotal + p.amount) * 100) / 100;
        } else if (p.method === 'tarjeta_debito' || p.method === 'tarjeta_credito') {
          prev.cardTotal = Math.round((prev.cardTotal + p.amount) * 100) / 100;
        } else {
          prev.digitalTotal = Math.round((prev.digitalTotal + p.amount) * 100) / 100;
        }
      }
      map.set(key, prev);
    }

    for (const cs of filteredSessions) {
      const key = cs.openedByUid || cs.openedByName;
      const prev = map.get(key) ?? {
        uid: key,
        name: cs.openedByName || 'Cajero',
        salesCount: 0,
        salesTotal: 0,
        cashTotal: 0,
        digitalTotal: 0,
        cardTotal: 0,
        sessionsCount: 0,
        closedDiffNet: 0,
      };
      prev.sessionsCount += 1;
      if (cs.status === 'closed') {
        prev.closedDiffNet = Math.round((prev.closedDiffNet + cs.differenceAmount) * 100) / 100;
      }
      map.set(key, prev);
    }

    const totalRevenueAll = Array.from(map.values()).reduce((acc, r) => acc + r.salesTotal, 0);
    const totalSalesCountAll = Array.from(map.values()).reduce((acc, r) => acc + r.salesCount, 0);

    const rows = Array.from(map.values())
      .map((r) => ({
        ...r,
        avgTicket: r.salesCount > 0 ? Math.round((r.salesTotal / r.salesCount) * 100) / 100 : 0,
        sharePct: totalRevenueAll > 0 ? Math.round((r.salesTotal / totalRevenueAll) * 1000) / 10 : 0,
      }))
      .sort((a, b) =>
        b.salesTotal !== a.salesTotal
          ? b.salesTotal - a.salesTotal
          : b.salesCount !== a.salesCount
            ? b.salesCount - a.salesCount
            : a.name.localeCompare(b.name, 'es')
      );

    return {
      rows,
      totalRevenueAll: Math.round(totalRevenueAll * 100) / 100,
      totalSalesCountAll,
      avgTicketGlobal:
        totalSalesCountAll > 0 ? Math.round((totalRevenueAll / totalSalesCountAll) * 100) / 100 : 0,
    };
  }, [sales, filteredSessions, branchFilter, cashierFilter, fromDate, toDate, searchTerm]);

  const purchasesTotals = useMemo(() => {
    const goods = Math.round(filteredPurchases.reduce((a, p) => a + p.subtotalGoodsPen, 0) * 100) / 100;
    const extra = Math.round(filteredPurchases.reduce((a, p) => a + p.extraCostsTotalPen, 0) * 100) / 100;
    const total = Math.round(filteredPurchases.reduce((a, p) => a + p.totalLandedPen, 0) * 100) / 100;
    return { goods, extra, total };
  }, [filteredPurchases]);

  // 5. VALIDADOR DE CONSISTENCIA SUNAT Y CORRELATIVOS
  const sunatValidation = useMemo(() => {
    const sunatBySaleId = new Map<string, SunatDocumentRecord>();
    sunatDocuments
      .filter((d) => d.documentType !== 'nota_credito')
      .forEach((d) => sunatBySaleId.set(d.saleId, d));

    const fiscalSales = sales.filter(
      (s) =>
        s.documentType !== 'ticket' &&
        (branchFilter === 'ALL' || s.branchCode === branchFilter) &&
        inDateRange(s.createdAt)
    );

    const missingPse: SaleRecord[] = [];
    const pendingOrObserved: { sale: SaleRecord; doc: SunatDocumentRecord }[] = [];

    for (const s of fiscalSales) {
      const doc = sunatBySaleId.get(s.id);
      if (!doc) {
        missingPse.push(s);
      } else if (doc.pseStatus === 'pending_send' || doc.pseStatus === 'observed' || doc.pseStatus === 'rejected') {
        pendingOrObserved.push({ sale: s, doc });
      }
    }

    // Revisar huecos de correlativos dentro de cada serie registrada en ventas
    const seriesBuckets = new Map<string, number[]>();
    for (const s of sales) {
      if (branchFilter !== 'ALL' && s.branchCode !== branchFilter) continue;
      const list = seriesBuckets.get(s.series) ?? [];
      list.push(s.correlative);
      seriesBuckets.set(s.series, list);
    }

    const correlativeGaps: { series: string; missingCorrelative: number; branchCode: string }[] = [];
    for (const [seriesCode, nums] of seriesBuckets.entries()) {
      const uniqueSorted = Array.from(new Set(nums)).sort((a, b) => a - b);
      const seriesMeta = seriesList.find((sr) => sr.series === seriesCode);
      for (let i = 1; i < uniqueSorted.length; i++) {
        if (uniqueSorted[i] - uniqueSorted[i - 1] > 1) {
          for (let g = uniqueSorted[i - 1] + 1; g < uniqueSorted[i]; g++) {
            correlativeGaps.push({
              series: seriesCode,
              missingCorrelative: g,
              branchCode: seriesMeta?.branchCode ?? '—',
            });
          }
        }
      }
    }

    return {
      fiscalCount: fiscalSales.length,
      missingPse,
      pendingOrObserved,
      correlativeGaps,
      totalAlerts: missingPse.length + pendingOrObserved.length + correlativeGaps.length,
    };
  }, [sales, sunatDocuments, seriesList, branchFilter, fromDate, toDate]);

  const handleExportActiveReport = async () => {
    setExporting(true);
    const today = new Date().toISOString().slice(0, 10);
    try {
      if (tab === 'profit') {
        const rows: SheetData = [
          [
            { value: 'Comprobante', fontWeight: 'bold' },
            { value: 'Tipo', fontWeight: 'bold' },
            { value: 'Fecha (Lima)', fontWeight: 'bold' },
            { value: 'Sede', fontWeight: 'bold' },
            { value: 'Cliente', fontWeight: 'bold' },
            { value: 'Venta Total (S/)', fontWeight: 'bold' },
            { value: 'Costo Real (S/)', fontWeight: 'bold' },
            { value: 'Utilidad Bruta (S/)', fontWeight: 'bold' },
            { value: 'Margen (%)', fontWeight: 'bold' },
          ],
          ...profitRows.map((r) => [
            r.sale.fullNumber,
            r.sale.documentType.toUpperCase(),
            formatLimaDateTime(r.sale.createdAt),
            r.sale.branchCode,
            r.sale.customerName,
            r.sale.total,
            r.realCost,
            r.grossProfit,
            r.marginPct,
          ]),
        ];
        await writeXlsxFile(rows, { sheet: 'Utilidad_Real' }).toFile(`utilidad_real_${today}.xlsx`);
      } else if (tab === 'kardex') {
        const rows: SheetData = [
          [
            { value: 'Fecha', fontWeight: 'bold' },
            { value: 'Sede', fontWeight: 'bold' },
            { value: 'Almacén', fontWeight: 'bold' },
            { value: 'SKU', fontWeight: 'bold' },
            { value: 'Producto', fontWeight: 'bold' },
            { value: 'Tipo Movimiento', fontWeight: 'bold' },
            { value: 'Delta', fontWeight: 'bold' },
            { value: 'Nuevo Saldo', fontWeight: 'bold' },
            { value: 'Costo Unit. (S/)', fontWeight: 'bold' },
            { value: 'Valor Mov. (S/)', fontWeight: 'bold' },
            { value: 'Detalle', fontWeight: 'bold' },
          ],
          ...filteredMovements.map((m) => [
            formatLimaDateTime(m.createdAt),
            m.branchCode,
            m.warehouseCode,
            m.productCode,
            m.productName,
            INVENTORY_MOVEMENT_LABELS[m.movementType] ?? m.movementType,
            m.quantityDelta,
            m.newQuantity,
            m.unitCost,
            Math.round(Math.abs(m.quantityDelta) * m.unitCost * 100) / 100,
            m.notes,
          ]),
        ];
        await writeXlsxFile(rows, { sheet: 'Kardex_Valorizado' }).toFile(`kardex_valorizado_${today}.xlsx`);
      } else if (tab === 'items') {
        const rows: SheetData = [
          [
            { value: 'SKU', fontWeight: 'bold' },
            { value: 'Producto', fontWeight: 'bold' },
            { value: 'Unidades Vendidas', fontWeight: 'bold' },
            { value: 'Ingreso Neto (S/)', fontWeight: 'bold' },
            { value: 'Descuentos (S/)', fontWeight: 'bold' },
            { value: 'Costo Real (S/)', fontWeight: 'bold' },
            { value: 'Utilidad Bruta (S/)', fontWeight: 'bold' },
            { value: 'Margen (%)', fontWeight: 'bold' },
          ],
          ...consolidatedItems.map((it) => [
            it.productCode,
            it.productName,
            it.unitsSold,
            it.revenue,
            it.discounts,
            it.realCost,
            it.profit,
            it.marginPct,
          ]),
        ];
        await writeXlsxFile(rows, { sheet: 'Consolidado_Items' }).toFile(`consolidado_items_${today}.xlsx`);
      } else if (tab === 'purchases_cash') {
        const rows: SheetData = [
          [
            { value: 'Código Compra', fontWeight: 'bold' },
            { value: 'Fecha', fontWeight: 'bold' },
            { value: 'Sede', fontWeight: 'bold' },
            { value: 'Tipo', fontWeight: 'bold' },
            { value: 'Proveedor', fontWeight: 'bold' },
            { value: 'Comprobante', fontWeight: 'bold' },
            { value: 'Mercadería (S/)', fontWeight: 'bold' },
            { value: 'Gastos Prorrateados (S/)', fontWeight: 'bold' },
            { value: 'Total Aterrizado (S/)', fontWeight: 'bold' },
          ],
          ...filteredPurchases.map((p) => [
            p.code,
            formatLimaDateTime(p.createdAt),
            p.branchCode,
            p.purchaseType,
            p.supplierName,
            p.documentNumber,
            p.subtotalGoodsPen,
            p.extraCostsTotalPen,
            p.totalLandedPen,
          ]),
        ];
        await writeXlsxFile(rows, { sheet: 'Compras_Prorrateo' }).toFile(`compras_prorrateadas_${today}.xlsx`);
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className={rankingPdfOpen ? 'space-y-6 print:hidden' : 'space-y-6'}>
      {/* Encabezado */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Reportes Gerenciales y Auditoría Contable</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            Utilidad Real, Kárdex Valorizado y Consistencia SUNAT
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canExport && tab === 'purchases_cash' && (
            <button
              type="button"
              disabled={cashierRanking.rows.length === 0}
              onClick={() => setRankingPdfOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Exportar Ranking PDF
            </button>
          )}
          {canExport && tab !== 'sunat_audit' && (
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportActiveReport()}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg cursor-pointer ${accent.primaryBtn}`}
            >
              <Download className="w-4 h-4" />
              {exporting ? 'Exportando...' : 'Exportar reporte (.xlsx)'}
            </button>
          )}
        </div>
      </div>

      {/* Pestañas de reportes */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'profit', label: 'Utilidad Real', icon: <TrendingUp className="w-3.5 h-3.5" /> },
          { id: 'kardex', label: 'Kárdex Valorizado', icon: <Boxes className="w-3.5 h-3.5" /> },
          { id: 'items', label: 'Consolidado de Ítems', icon: <PackageSearch className="w-3.5 h-3.5" /> },
          { id: 'purchases_cash', label: 'Compras y Cajas', icon: <ShoppingBag className="w-3.5 h-3.5" /> },
          { id: 'sunat_audit', label: `Validador SUNAT (${sunatValidation.totalAlerts})`, icon: <FileCheck2 className="w-3.5 h-3.5" /> },
        ].map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as ReportTab)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                active
                  ? `${accent.navActive} border-transparent`
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Barra de filtros globales */}
      <div className={`bg-white border border-slate-200 ${radiusClass} p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs`}>
        <div>
          <label className="block font-medium text-slate-600 mb-1">Sede</label>
          <select
            value={branchFilter}
            onChange={(e) => {
              setBranchFilter(e.target.value);
              setWarehouseFilter('ALL');
            }}
            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">Todas las sedes autorizadas</option>
            {authorizedBranches.map((b) => (
              <option key={b.id} value={b.code}>
                {b.code} — {b.name}{b.ruc ? ` (RUC ${b.ruc})` : ''}
              </option>
            ))}
          </select>
        </div>
        {tab === 'kardex' ? (
          <div>
            <label className="block font-medium text-slate-600 mb-1">Almacén</label>
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">Todos los almacenes</option>
              {warehouses
                .filter((w) => branchFilter === 'ALL' || w.branchCode === branchFilter)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
            </select>
          </div>
        ) : (
          <div>
            <label className="block font-medium text-slate-600 mb-1">Buscar</label>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                tab === 'purchases_cash'
                  ? 'Cajero, caja, proveedor...'
                  : 'SKU, comprobante, cliente...'
              }
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
            />
          </div>
        )}
        {tab === 'profit' && (
          <div>
            <label className="block font-medium text-slate-600 mb-1">Tipo comprobante</label>
            <select
              value={docTypeFilter}
              onChange={(e) => setDocTypeFilter(e.target.value as 'ALL' | 'factura' | 'boleta' | 'ticket')}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">Todos los tipos</option>
              <option value="factura">Factura</option>
              <option value="boleta">Boleta</option>
              <option value="ticket">Ticket de venta</option>
            </select>
          </div>
        )}
        {tab === 'purchases_cash' && (
          <div>
            <label className="block font-medium text-slate-600 mb-1">Cajero</label>
            <select
              value={cashierFilter}
              onChange={(e) => setCashierFilter(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">Todos los cajeros</option>
              {distinctCashiers.map((c) => (
                <option key={c.uid} value={c.uid}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block font-medium text-slate-600 mb-1">Desde (Lima)</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-600 mb-1">Hasta (Lima)</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono"
          />
        </div>
        {tab === 'kardex' ? (
          <div className="sm:col-span-2">
            <label className="block font-medium text-slate-600 mb-1">Buscar SKU / Producto</label>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Código, nombre o nota..."
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
            />
          </div>
        ) : (
          <div className={`flex items-end ${tab !== 'profit' && tab !== 'purchases_cash' ? 'lg:col-span-2' : ''}`}>
            <button
              type="button"
              onClick={() => {
                setBranchFilter('ALL');
                setWarehouseFilter('ALL');
                setDocTypeFilter('ALL');
                setCashierFilter('ALL');
                setFromDate('');
                setToDate('');
                setSearchTerm('');
              }}
              className="w-full px-3 py-2 text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              Limpiar filtros
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: UTILIDAD REAL */}
      {tab === 'profit' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Ingresos Netos (Ventas)</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {formatPEN(profitTotals.revenue)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">{profitRows.length} comprobantes válidos</p>
            </div>
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Costo Real de Mercadería</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-700">
                {formatPEN(profitTotals.cost)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Calculado con unitCostSnapshot</p>
            </div>
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Utilidad Bruta Real</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {formatPEN(profitTotals.profit)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Antes de gastos operativos</p>
            </div>
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Margen Bruto Promedio</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {profitTotals.margin.toFixed(1)}%
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Sobre ventas completadas</p>
            </div>
          </div>

          <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Comprobante</th>
                  <th className="px-4 py-3 font-semibold">Fecha</th>
                  <th className="px-4 py-3 font-semibold">Sede</th>
                  <th className="px-4 py-3 font-semibold">Cliente</th>
                  <th className="px-4 py-3 font-semibold text-right">Venta Total</th>
                  <th className="px-4 py-3 font-semibold text-right">Costo Real</th>
                  <th className="px-4 py-3 font-semibold text-right">Utilidad</th>
                  <th className="px-4 py-3 font-semibold text-right">Margen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {profitRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      No hay ventas completadas para los filtros seleccionados.
                    </td>
                  </tr>
                ) : (
                  profitRows.slice(0, 150).map(({ sale, realCost, grossProfit, marginPct }) => (
                    <tr key={sale.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <p className="font-mono font-semibold text-slate-900">{sale.fullNumber}</p>
                        <p className="text-[11px] text-slate-500 uppercase">{sale.documentType}</p>
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 font-mono">{formatLimaDateTime(sale.createdAt)}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">{sale.branchCode}</td>
                      <td className="px-4 py-2.5 text-slate-800 truncate max-w-[200px]">{sale.customerName}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatPEN(sale.total)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">{formatPEN(realCost)}</td>
                      <td className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${grossProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                        {formatPEN(grossProfit)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">{marginPct.toFixed(1)}%</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: KÁRDEX VALORIZADO */}
      {tab === 'kardex' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Valorización Total en Almacenes</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {formatPEN(totalInventoryValuation)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">{filteredBalances.length} registros de saldo activos</p>
            </div>
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Movimientos Kárdex Filtrados</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {filteredMovements.length}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Entradas, salidas, compras y traslados</p>
            </div>
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Unidades Totales en Existencia</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {Math.round(filteredBalances.reduce((a, b) => a + b.quantity, 0) * 100) / 100}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Suma de stock físico actual</p>
            </div>
          </div>

          <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900">Historial Kárdex Valorizado</h2>
              <span className="text-[11px] text-slate-500">Mostrando hasta 150 movimientos recientes</span>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Fecha</th>
                  <th className="px-4 py-2.5 font-semibold">Almacén</th>
                  <th className="px-4 py-2.5 font-semibold">SKU · Producto</th>
                  <th className="px-4 py-2.5 font-semibold">Tipo</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Cantidad</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Saldo</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Costo Unit.</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Valor Mov.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredMovements.slice(0, 150).map((m) => {
                  const movValue = Math.round(Math.abs(m.quantityDelta) * m.unitCost * 100) / 100;
                  return (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono text-slate-500">{formatLimaDateTime(m.createdAt)}</td>
                      <td className="px-4 py-2 font-mono text-slate-700">{m.warehouseCode}</td>
                      <td className="px-4 py-2">
                        <p className="font-medium text-slate-900 truncate max-w-[220px]">{m.productName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{m.productCode} · {m.notes}</p>
                      </td>
                      <td className="px-4 py-2 text-slate-700">{INVENTORY_MOVEMENT_LABELS[m.movementType] ?? m.movementType}</td>
                      <td className={`px-4 py-2 text-right font-mono font-semibold ${m.quantityDelta >= 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-800">{m.newQuantity}</td>
                      <td className="px-4 py-2 text-right font-mono text-slate-600">{formatPEN(m.unitCost)}</td>
                      <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">{formatPEN(movValue)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CONSOLIDADO DE ÍTEMS */}
      {tab === 'items' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-600">
              Ranking consolidado de {consolidatedItems.length} SKUs vendidos en el periodo.
            </p>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">Ordenar por:</span>
              <select
                value={itemSortBy}
                onChange={(e) => setItemSortBy(e.target.value as 'revenue' | 'units' | 'profit')}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="revenue">Mayor Ingreso (S/)</option>
                <option value="units">Mayor Cantidad Vendida</option>
                <option value="profit">Mayor Utilidad Bruta</option>
              </select>
            </div>
          </div>

          <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">#</th>
                  <th className="px-4 py-3 font-semibold">SKU</th>
                  <th className="px-4 py-3 font-semibold">Producto</th>
                  <th className="px-4 py-3 font-semibold text-right">Unidades</th>
                  <th className="px-4 py-3 font-semibold text-right">Ingreso Neto</th>
                  <th className="px-4 py-3 font-semibold text-right">Costo Real</th>
                  <th className="px-4 py-3 font-semibold text-right">Utilidad</th>
                  <th className="px-4 py-3 font-semibold text-right">Margen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {consolidatedItems.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      Sin ventas registradas para consolidar ítems.
                    </td>
                  </tr>
                ) : (
                  consolidatedItems.slice(0, 150).map((it, idx) => (
                    <tr key={it.productId} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-slate-400">{idx + 1}</td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">{it.productCode}</td>
                      <td className="px-4 py-2.5 text-slate-900">{it.productName}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">{it.unitsSold}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatPEN(it.revenue)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">{formatPEN(it.realCost)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">{formatPEN(it.profit)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">{it.marginPct.toFixed(1)}%</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: COMPRAS Y CIERRES DE CAJA */}
      {tab === 'purchases_cash' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Total Compras Aterrizadas</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {formatPEN(purchasesTotals.total)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">{filteredPurchases.length} ingresos confirmados</p>
            </div>
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Mercadería Base + Gastos Prorrateados</p>
              <p className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-800">
                {formatPEN(purchasesTotals.goods)} + {formatPEN(purchasesTotals.extra)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Flete, aduanas, estiba y desaduanaje</p>
            </div>
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
              <p className="text-xs text-slate-500">Turnos de Caja Auditados</p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {filteredSessions.length}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {filteredSessions.filter((s) => s.status === 'closed' && Math.abs(s.differenceAmount) >= 0.01).length} con descuadre
              </p>
            </div>
          </div>

          {/* Ranking de Cajeros por Ventas (Cards modernas) */}
          <div className={`bg-white border border-slate-200 ${radiusClass} p-5 space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <Award className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Ranking de Cajeros por Ventas
                  </h2>
                  <p className="text-xs text-slate-500">
                    {cashierRanking.rows.length} cajeros · {cashierRanking.totalSalesCountAll} ventas · Total {formatPEN(cashierRanking.totalRevenueAll)}
                  </p>
                </div>
              </div>
              {canExport && (
                <button
                  type="button"
                  disabled={cashierRanking.rows.length === 0}
                  onClick={() => setRankingPdfOpen(true)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg cursor-pointer shrink-0 disabled:opacity-45 ${accent.primaryBtn}`}
                >
                  <Printer className="w-3.5 h-3.5" />
                  Exportar Ranking PDF
                </button>
              )}
            </div>

            {cashierRanking.rows.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No hay registros de ventas o turnos para el cajero y filtros seleccionados.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {cashierRanking.rows.map((row, idx) => {
                  const rankNum = idx + 1;
                  const isTop = rankNum === 1 && row.salesTotal > 0;
                  return (
                    <div
                      key={row.uid}
                      className={`rounded-xl border p-4 space-y-3 transition-colors ${
                        isTop
                          ? 'bg-slate-50/70 border-slate-900/30'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-lg font-mono text-xs font-bold flex items-center justify-center shrink-0 ${
                              rankNum === 1
                                ? 'bg-slate-900 text-white'
                                : rankNum === 2
                                  ? 'bg-slate-700 text-white'
                                  : rankNum === 3
                                    ? 'bg-slate-200 text-slate-900'
                                    : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            #{String(rankNum).padStart(2, '0')}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">{row.name}</p>
                            <p className="text-[11px] font-mono text-slate-500">
                              {row.salesCount} ventas · {row.sessionsCount} {row.sessionsCount === 1 ? 'turno' : 'turnos'}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                            {formatPEN(row.salesTotal)}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-emerald-700 font-semibold">
                            {row.sharePct.toFixed(1)}%
                          </p>
                        </div>
                      </div>

                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${getShareBarWidthClass(row.sharePct)} ${rankNum === 1 ? 'bg-slate-900' : 'bg-emerald-600'}`}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                          <p className="text-slate-500">Ticket promedio</p>
                          <p className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatPEN(row.avgTicket)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                          <p className="text-slate-500">Efectivo</p>
                          <p className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatPEN(row.cashTotal)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                          <p className="text-slate-500">Yape / Digital</p>
                          <p className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatPEN(row.digitalTotal)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                          <p className="text-slate-500">Tarjetas</p>
                          <p className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatPEN(row.cardTotal)}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900">Arqueos y Cierres de Caja</h2>
              <span className="text-[11px] font-mono text-slate-500">{filteredSessions.length} turnos</span>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Caja / Sede</th>
                  <th className="px-4 py-2.5 font-semibold">Cajero</th>
                  <th className="px-4 py-2.5 font-semibold">Apertura</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Ventas Totales</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Efec. Esperado</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Efec. Declarado</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Diferencia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredSessions.slice(0, 80).map((cs) => (
                  <tr key={cs.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                      {cs.registerCode} · {cs.branchCode}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{cs.openedByName}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-500">{formatLimaDateTime(cs.openedAt)}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{formatPEN(cs.salesTotal)}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{formatPEN(cs.expectedCash)}</td>
                    <td className="px-4 py-2.5 text-right font-mono">
                      {cs.status === 'closed' ? formatPEN(cs.declaredCash) : 'Turno abierto'}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono font-semibold ${
                        cs.status !== 'closed'
                          ? 'text-slate-400'
                          : Math.abs(cs.differenceAmount) < 0.01
                            ? 'text-emerald-700'
                            : 'text-red-700'
                      }`}
                    >
                      {cs.status === 'closed' ? formatPEN(cs.differenceAmount) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: VALIDADOR DE CONSISTENCIA SUNAT */}
      {tab === 'sunat_audit' && (
        <div className="space-y-4">
          <div
            className={`p-4 rounded-xl border flex items-center gap-3 text-xs ${
              sunatValidation.totalAlerts === 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {sunatValidation.totalAlerts === 0 ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
            )}
            <div>
              <p className="font-semibold">
                {sunatValidation.totalAlerts === 0
                  ? `Consistencia tributaria al 100% (${sunatValidation.fiscalCount} boletas/facturas revisadas)`
                  : `Se detectaron ${sunatValidation.totalAlerts} observaciones de consistencia sobre ${sunatValidation.fiscalCount} comprobantes fiscales`}
              </p>
              <p className="text-[11px] opacity-80 mt-0.5">
                Verifica que todas las Boletas y Facturas tengan registro electrónico PSE y correlativos continuos por serie.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4 space-y-2`}>
              <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4 text-slate-500" />
                Ventas sin registro PSE ({sunatValidation.missingPse.length})
              </h3>
              {sunatValidation.missingPse.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">Todas las ventas fiscales tienen documento PSE.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
                  {sunatValidation.missingPse.map((s) => (
                    <li key={s.id} className="py-2 flex justify-between">
                      <span className="font-mono font-semibold text-slate-900">{s.fullNumber}</span>
                      <span className="font-mono text-slate-600">{formatPEN(s.total)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className={`bg-white border border-slate-200 ${radiusClass} p-4 space-y-2`}>
              <h3 className="text-xs font-semibold text-slate-900">
                Pendientes u Observados PSE ({sunatValidation.pendingOrObserved.length})
              </h3>
              {sunatValidation.pendingOrObserved.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">Sin comprobantes pendientes de transmisión.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
                  {sunatValidation.pendingOrObserved.map(({ sale, doc }) => (
                    <li key={sale.id} className="py-2">
                      <div className="flex justify-between">
                        <span className="font-mono font-semibold">{sale.fullNumber}</span>
                        <span className="text-amber-700 font-medium">{doc.pseStatus}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">{doc.pseMessage}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className={`bg-white border border-slate-200 ${radiusClass} p-4 space-y-2`}>
              <h3 className="text-xs font-semibold text-slate-900">
                Saltos de Correlativo ({sunatValidation.correlativeGaps.length})
              </h3>
              {sunatValidation.correlativeGaps.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">Secuencia numérica continua sin huecos.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
                  {sunatValidation.correlativeGaps.map((g, i) => (
                    <li key={i} className="py-2 flex justify-between font-mono">
                      <span>{g.series}-{String(g.missingCorrelative).padStart(8, '0')}</span>
                      <span className="text-slate-500">{g.branchCode}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
      </div>

      {/* MODAL / INFORME PDF A4 DE RANKING DE CAJEROS */}
      {rankingPdfOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 print:static print:inset-auto print:bg-transparent print:p-0 print:block">
          <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full max-h-[92vh] overflow-y-auto p-6 sm:p-8 space-y-6 print:border-0 print:rounded-none print:max-h-none print:max-w-none print:p-0">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200 print:hidden">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Users className="w-4 h-4 text-slate-700" />
                Vista previa de Informe PDF · Ranking de Cajeros
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const headerSubtitle = selectedBranchFiscal
                      ? `${selectedBranchFiscal.tradeName} · RUC ${selectedBranchFiscal.ruc}`
                      : `Consolidado Multi-RUC · ${
                          Array.from(
                            new Set(
                              authorizedBranches
                                .map((b) => (b.ruc || '').replace(/\D/g, ''))
                                .filter((r) => /^\d{11}$/.test(r))
                            )
                          ).join(' / ') || companySettings.ruc
                        }`;
                    downloadRankingReportPdf({
                      headerSubtitle,
                      branchLabel: branchFilter === 'ALL' ? 'Todas las sedes' : branchFilter,
                      periodLabel: `${fromDate || 'Inicio'} al ${toDate || 'Hoy'}`,
                      cashierLabel:
                        cashierFilter === 'ALL'
                          ? 'Todos'
                          : distinctCashiers.find((c) => c.uid === cashierFilter)?.name ?? cashierFilter,
                      totalRevenueAll: cashierRanking.totalRevenueAll,
                      totalSalesCountAll: cashierRanking.totalSalesCountAll,
                      avgTicketGlobal: cashierRanking.avgTicketGlobal,
                      rows: cashierRanking.rows,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Descargar PDF
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg cursor-pointer ${accent.primaryBtn}`}
                >
                  <Printer className="w-4 h-4" />
                  Imprimir
                </button>
                <button
                  type="button"
                  onClick={() => setRankingPdfOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Cerrar vista previa"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Cuerpo A4 */}
            <div className="space-y-6 text-slate-900">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pb-5 border-b border-slate-200">
                <div>
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    {selectedBranchFiscal
                      ? `${selectedBranchFiscal.tradeName} · RUC ${selectedBranchFiscal.ruc}`
                      : `Consolidado Multi-RUC · ${
                          Array.from(
                            new Set(
                              authorizedBranches
                                .map((b) => (b.ruc || '').replace(/\D/g, ''))
                                .filter((r) => /^\d{11}$/.test(r))
                            )
                          ).join(' / ') || companySettings.ruc
                        }`}
                  </p>
                  <h2 className="mt-1 text-xl font-bold text-slate-900">
                    Informe Gerencial · Ranking de Cajeros
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Clasificación por volumen de ventas completadas y desglose de cobranza
                  </p>
                </div>
                <div className="text-left sm:text-right text-xs font-mono text-slate-600 space-y-0.5">
                  <p>Sede: {branchFilter === 'ALL' ? 'Todas las sedes' : branchFilter}</p>
                  <p>
                    Periodo: {fromDate || 'Inicio'} al {toDate || 'Hoy'}
                  </p>
                  <p>
                    Cajero: {cashierFilter === 'ALL' ? 'Todos' : distinctCashiers.find((c) => c.uid === cashierFilter)?.name ?? cashierFilter}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-[11px] text-slate-500">Total Vendido</p>
                  <p className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {formatPEN(cashierRanking.totalRevenueAll)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-[11px] text-slate-500">Cajeros Evaluados</p>
                  <p className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {cashierRanking.rows.length}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-[11px] text-slate-500">Operaciones Totales</p>
                  <p className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {cashierRanking.totalSalesCountAll}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-[11px] text-slate-500">Ticket Promedio</p>
                  <p className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                    {formatPEN(cashierRanking.avgTicketGlobal)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {cashierRanking.rows.map((row, idx) => {
                  const rankNum = idx + 1;
                  return (
                    <div
                      key={row.uid}
                      className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 break-inside-avoid"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-lg font-mono text-xs font-bold flex items-center justify-center shrink-0 ${
                              rankNum === 1
                                ? 'bg-slate-900 text-white'
                                : rankNum === 2
                                  ? 'bg-slate-700 text-white'
                                  : 'bg-slate-100 text-slate-800 border border-slate-200'
                            }`}
                          >
                            #{String(rankNum).padStart(2, '0')}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">{row.name}</p>
                            <p className="text-[11px] font-mono text-slate-500">
                              {row.salesCount} comprobantes · {row.sessionsCount} turnos
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                            {formatPEN(row.salesTotal)}
                          </p>
                          <p className="text-[11px] font-mono font-semibold text-emerald-700">
                            {row.sharePct.toFixed(1)}% del total
                          </p>
                        </div>
                      </div>

                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${getShareBarWidthClass(row.sharePct)} ${rankNum === 1 ? 'bg-slate-900' : 'bg-emerald-600'}`}
                        />
                      </div>

                      <div className="grid grid-cols-4 gap-2 text-[11px] pt-1 border-t border-slate-100">
                        <div>
                          <p className="text-slate-500">Ticket</p>
                          <p className="font-mono font-semibold text-slate-900">{formatPEN(row.avgTicket)}</p>
                        </div>
                        <div>
                          <p className="text-slate-500">Efectivo</p>
                          <p className="font-mono font-semibold text-slate-900">{formatPEN(row.cashTotal)}</p>
                        </div>
                        <div>
                          <p className="text-slate-500">Digital</p>
                          <p className="font-mono font-semibold text-slate-900">{formatPEN(row.digitalTotal)}</p>
                        </div>
                        <div>
                          <p className="text-slate-500">Tarjeta</p>
                          <p className="font-mono font-semibold text-slate-900">{formatPEN(row.cardTotal)}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
