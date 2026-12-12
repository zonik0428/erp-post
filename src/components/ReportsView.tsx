import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Boxes,
  Calendar,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Loader2,
  PackageSearch,
  PiggyBank,
  Printer,
  RefreshCw,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import writeXlsxFile, { type SheetData } from 'write-excel-file/browser';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import { extractReadableError, formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import {
  downloadManagerialReportPdf,
  downloadRankingReportPdf,
} from '../lib/pdfDownloads.ts';
import {
  fetchAllCatalogAndBalancesForReport,
  type ReportCatalogSnapshot,
} from '../services/erpStage3Service.ts';
import {
  fetchReportPeriodData,
  type ReportPeriodFetchResult,
} from '../services/erpStage4Service.ts';
import {
  INVENTORY_MOVEMENT_LABELS,
  resolveBranchFiscalCompany,
  type Branch,
  type CashSession,
  type DocumentSeries,
  type InventoryBalance,
  type InventoryMovement,
  type Product,
  type PurchaseRecord,
  type SaleRecord,
  type SunatDocumentRecord,
  type Warehouse,
} from '../types/erp.ts';

interface ReportsViewProps {
  branches: Branch[];
  warehouses: Warehouse[];
  products?: Product[];
  sales: SaleRecord[];
  purchases: PurchaseRecord[];
  cashSessions: CashSession[];
  balances: InventoryBalance[];
  movements: InventoryMovement[];
  sunatDocuments: SunatDocumentRecord[];
  seriesList: DocumentSeries[];
}

type ReportTab =
  | 'profit'
  | 'items'
  | 'investment'
  | 'purchases_cash'
  | 'stock_alerts'
  | 'kardex'
  | 'sunat_audit';

type DatePreset = 'all' | 'today' | 'week' | 'month' | 'specific_date' | 'custom';

function getLimaTodayKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  utc.setUTCDate(utc.getUTCDate() + deltaDays);
  return utc.toISOString().slice(0, 10);
}

function getLimaWeekRange(): { from: string; to: string } {
  const today = getLimaTodayKey();
  const [y, m, d] = today.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const day = utc.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return {
    from: addDaysToDateKey(today, diffToMonday),
    to: today,
  };
}

function getLimaMonthRange(): { from: string; to: string } {
  const today = getLimaTodayKey();
  return {
    from: `${today.slice(0, 7)}-01`,
    to: today,
  };
}

function toLimaDateKey(ts?: { toDate?: () => Date } | null): string {
  if (!ts?.toDate) return '';
  const d = ts.toDate();
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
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
  products = [],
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
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [specificDate, setSpecificDate] = useState<string>(() => getLimaTodayKey());
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [itemSortBy, setItemSortBy] = useState<'units_desc' | 'units_asc' | 'revenue' | 'profit'>('units_desc');
  const [itemStockView, setItemStockView] = useState<'sold' | 'zero_sales'>('sold');
  const [stockAlertMode, setStockAlertMode] = useState<'all_critical' | 'zero' | 'low'>('all_critical');
  const [exportingExcel, setExportingExcel] = useState(false);
  const [rankingPdfOpen, setRankingPdfOpen] = useState(false);
  const [periodData, setPeriodData] = useState<ReportPeriodFetchResult | null>(null);
  const [loadingPeriod, setLoadingPeriod] = useState(false);
  const [periodError, setPeriodError] = useState<string | null>(null);
  const [reloadPeriodTick, setReloadPeriodTick] = useState(0);

  const [catalogSnapshot, setCatalogSnapshot] = useState<ReportCatalogSnapshot | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [reloadCatalogTick, setReloadCatalogTick] = useState(0);

  const hasDateRangeFilter = Boolean(fromDate || toDate);
  const needsFullCatalog =
    tab === 'items' || tab === 'investment' || tab === 'stock_alerts' || tab === 'kardex';

  useEffect(() => {
    if (!hasDateRangeFilter) {
      setPeriodData(null);
      setLoadingPeriod(false);
      setPeriodError(null);
      return;
    }
    if (fromDate && toDate && fromDate > toDate) {
      setPeriodData(null);
      setLoadingPeriod(false);
      setPeriodError('La fecha "Desde" no puede ser mayor que "Hasta".');
      return;
    }

    let cancelled = false;
    setLoadingPeriod(true);
    setPeriodError(null);

    fetchReportPeriodData({
      isAdminUser: isAdmin,
      branchScope: profile?.branchScope ?? [],
      branchFilter,
      fromDate,
      toDate,
    })
      .then((res) => {
        if (cancelled) return;
        setPeriodData(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setPeriodError(extractReadableError(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingPeriod(false);
      });

    return () => {
      cancelled = true;
    };
  }, [hasDateRangeFilter, isAdmin, profile?.branchScope, branchFilter, fromDate, toDate, reloadPeriodTick]);

  useEffect(() => {
    if (!needsFullCatalog) return;
    let cancelled = false;
    setLoadingCatalog(true);
    setCatalogError(null);

    fetchAllCatalogAndBalancesForReport({
      isAdminUser: isAdmin,
      branchScope: profile?.branchScope ?? [],
      branchFilter,
    })
      .then((res) => {
        if (cancelled) return;
        setCatalogSnapshot(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setCatalogError(extractReadableError(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingCatalog(false);
      });

    return () => {
      cancelled = true;
    };
  }, [needsFullCatalog, isAdmin, profile?.branchScope, branchFilter, reloadCatalogTick]);

  const activeSales = hasDateRangeFilter && periodData ? periodData.sales : sales;
  const activePurchases = hasDateRangeFilter && periodData ? periodData.purchases : purchases;
  const activeCashSessions = hasDateRangeFilter && periodData ? periodData.cashSessions : cashSessions;
  const activeMovements = hasDateRangeFilter && periodData ? periodData.movements : movements;
  const activeProducts = catalogSnapshot ? catalogSnapshot.products : products;
  const activeBalances = catalogSnapshot ? catalogSnapshot.balances : balances;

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

  const headerSubtitle = useMemo(() => {
    if (selectedBranchFiscal) {
      return `${selectedBranchFiscal.tradeName} · RUC ${selectedBranchFiscal.ruc}`;
    }
    const rucs = Array.from(
      new Set(
        authorizedBranches
          .map((b) => (b.ruc || '').replace(/\D/g, ''))
          .filter((r) => /^\d{11}$/.test(r))
      )
    ).join(' / ');
    return `Consolidado Multi-RUC · ${rucs || companySettings.ruc}`;
  }, [selectedBranchFiscal, authorizedBranches, companySettings.ruc]);

  const applyDatePreset = (preset: DatePreset) => {
    setDatePreset(preset);
    const today = getLimaTodayKey();
    if (preset === 'all') {
      setFromDate('');
      setToDate('');
    } else if (preset === 'today') {
      setFromDate(today);
      setToDate(today);
    } else if (preset === 'week') {
      const wk = getLimaWeekRange();
      setFromDate(wk.from);
      setToDate(wk.to);
    } else if (preset === 'month') {
      const mo = getLimaMonthRange();
      setFromDate(mo.from);
      setToDate(mo.to);
    } else if (preset === 'specific_date') {
      const target = specificDate || today;
      setSpecificDate(target);
      setFromDate(target);
      setToDate(target);
    }
  };

  const periodLabel = useMemo(() => {
    if (datePreset === 'all' && !fromDate && !toDate) return 'Todo el historial';
    if (datePreset === 'today') return `Hoy (${fromDate})`;
    if (datePreset === 'week') return `Esta semana (${fromDate} al ${toDate})`;
    if (datePreset === 'month') return `Este mes (${fromDate} al ${toDate})`;
    if (datePreset === 'specific_date') return `Fecha específica (${fromDate || specificDate})`;
    return `${fromDate || 'Inicio'} al ${toDate || 'Hoy'}`;
  }, [datePreset, fromDate, toDate, specificDate]);

  const branchLabel = branchFilter === 'ALL' ? 'Todas las sedes autorizadas' : branchFilter;

  const generatedAtLabel = useMemo(
    () =>
      new Intl.DateTimeFormat('es-PE', {
        timeZone: 'America/Lima',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date()),
    [tab, branchFilter, warehouseFilter, fromDate, toDate, searchTerm, stockAlertMode]
  );

  const productsById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of activeProducts) map.set(p.id, p);
    return map;
  }, [activeProducts]);

  const inDateRange = (ts?: { toDate?: () => Date } | null) => {
    if (!fromDate && !toDate) return true;
    const key = toLimaDateKey(ts);
    if (!key) return true;
    if (fromDate && key < fromDate) return false;
    if (toDate && key > toDate) return false;
    return true;
  };

  // 1. VENTAS Y GANANCIA DEL DÍA / PERIODO
  const completedSalesFiltered = useMemo(() => {
    return activeSales.filter((s) => {
      if (s.status !== 'completed') return false;
      if (branchFilter !== 'ALL' && s.branchCode !== branchFilter) return false;
      if (tab === 'profit' && docTypeFilter !== 'ALL' && s.documentType !== docTypeFilter) return false;
      if (tab === 'profit' && cashierFilter !== 'ALL' && s.cashierUid !== cashierFilter) return false;
      if (!inDateRange(s.createdAt)) return false;
      if (searchTerm.trim() && tab === 'profit') {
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
  }, [activeSales, branchFilter, docTypeFilter, cashierFilter, tab, fromDate, toDate, searchTerm]);

  const profitRows = useMemo(() => {
    return completedSalesFiltered.map((sale) => {
      const realCost =
        Math.round(
          sale.items.reduce((acc, it) => acc + it.quantity * (it.unitCostSnapshot || 0), 0) * 100
        ) / 100;
      const grossProfit = Math.round((sale.total - realCost) * 100) / 100;
      const marginPct = sale.total > 0 ? Math.round((grossProfit / sale.total) * 1000) / 10 : 0;
      return { sale, realCost, grossProfit, marginPct };
    });
  }, [completedSalesFiltered]);

  const dailyProfitSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        dateKey: string;
        salesCount: number;
        revenue: number;
        cost: number;
        profit: number;
        marginPct: number;
      }
    >();
    for (const r of profitRows) {
      const dateKey = toLimaDateKey(r.sale.createdAt) || 'Sin fecha';
      const prev = map.get(dateKey) ?? {
        dateKey,
        salesCount: 0,
        revenue: 0,
        cost: 0,
        profit: 0,
        marginPct: 0,
      };
      prev.salesCount += 1;
      prev.revenue = Math.round((prev.revenue + r.sale.total) * 100) / 100;
      prev.cost = Math.round((prev.cost + r.realCost) * 100) / 100;
      prev.profit = Math.round((prev.revenue - prev.cost) * 100) / 100;
      prev.marginPct = prev.revenue > 0 ? Math.round((prev.profit / prev.revenue) * 1000) / 10 : 0;
      map.set(dateKey, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  }, [profitRows]);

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
    return activeBalances.filter((b) => {
      if (branchFilter !== 'ALL' && b.branchCode !== branchFilter) return false;
      if (warehouseFilter !== 'ALL' && b.warehouseId !== warehouseFilter) return false;
      if (!q) return true;
      return (
        b.productCode.toLowerCase().includes(q) ||
        b.productName.toLowerCase().includes(q) ||
        b.barcode.toLowerCase().includes(q)
      );
    });
  }, [activeBalances, branchFilter, warehouseFilter, searchTerm]);

  const totalInventoryValuation = useMemo(
    () =>
      Math.round(filteredBalances.reduce((acc, b) => acc + b.quantity * b.averageCost, 0) * 100) /
      100,
    [filteredBalances]
  );

  const filteredMovements = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activeMovements.filter((m) => {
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
  }, [activeMovements, branchFilter, warehouseFilter, fromDate, toDate, searchTerm]);

  // 3. PRODUCTOS MÁS Y MENOS VENDIDOS
  const consolidatedItemsAll = useMemo(() => {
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

    return Array.from(map.values());
  }, [completedSalesFiltered]);

  const bestAndLeastSold = useMemo(() => {
    if (consolidatedItemsAll.length === 0) {
      return { best: null, least: null };
    }
    const byUnitsDesc = [...consolidatedItemsAll].sort((a, b) =>
      b.unitsSold !== a.unitsSold ? b.unitsSold - a.unitsSold : b.revenue - a.revenue
    );
    const positiveOnly = byUnitsDesc.filter((r) => r.unitsSold > 0);
    const best = positiveOnly[0] ?? byUnitsDesc[0];
    const least = positiveOnly.length > 0 ? positiveOnly[positiveOnly.length - 1] : null;
    return { best, least };
  }, [consolidatedItemsAll]);

  const zeroSaleProducts = useMemo(() => {
    const soldIds = new Set(consolidatedItemsAll.map((r) => r.productId));
    const q = searchTerm.trim().toLowerCase();
    return activeProducts
      .filter((p) => {
        if (!p.isActive) return false;
        if (!p.isGlobal && branchFilter !== 'ALL' && p.exclusiveBranchCode !== branchFilter) {
          return false;
        }
        if (soldIds.has(p.id)) return false;
        if (!q) return true;
        return (
          p.internalCode.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [activeProducts, consolidatedItemsAll, branchFilter, searchTerm]);

  const consolidatedItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const arr = consolidatedItemsAll.filter(
      (r) =>
        !q ||
        r.productCode.toLowerCase().includes(q) ||
        r.productName.toLowerCase().includes(q)
    );

    arr.sort((a, b) => {
      if (itemSortBy === 'units_desc') {
        return b.unitsSold !== a.unitsSold ? b.unitsSold - a.unitsSold : b.revenue - a.revenue;
      }
      if (itemSortBy === 'units_asc') {
        return a.unitsSold !== b.unitsSold ? a.unitsSold - b.unitsSold : a.revenue - b.revenue;
      }
      if (itemSortBy === 'profit') return b.profit - a.profit;
      return b.revenue - a.revenue;
    });
    return arr;
  }, [consolidatedItemsAll, searchTerm, itemSortBy]);

  // 4. COMPRAS, RANKING DE CAJEROS Y ARQUEOS DE CAJA
  const filteredPurchases = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activePurchases.filter((p) => {
      if (p.status === 'anulada') return false;
      if (branchFilter !== 'ALL' && p.branchCode !== branchFilter) return false;
      if (!inDateRange(p.createdAt)) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.documentNumber.toLowerCase().includes(q)
      );
    });
  }, [activePurchases, branchFilter, fromDate, toDate, searchTerm]);

  const purchasesTotals = useMemo(() => {
    const goods =
      Math.round(filteredPurchases.reduce((a, p) => a + p.subtotalGoodsPen, 0) * 100) / 100;
    const extra =
      Math.round(filteredPurchases.reduce((a, p) => a + p.extraCostsTotalPen, 0) * 100) / 100;
    const total =
      Math.round(filteredPurchases.reduce((a, p) => a + p.totalLandedPen, 0) * 100) / 100;
    return { goods, extra, total };
  }, [filteredPurchases]);

  const distinctCashiers = useMemo(() => {
    const map = new Map<string, string>();
    for (const cs of activeCashSessions) {
      if (cs.openedByUid && cs.openedByName && !map.has(cs.openedByUid)) {
        map.set(cs.openedByUid, cs.openedByName);
      }
    }
    for (const s of activeSales) {
      if (s.cashierUid && s.cashierName && !map.has(s.cashierUid)) {
        map.set(s.cashierUid, s.cashierName);
      }
    }
    return Array.from(map.entries())
      .map(([uid, name]) => ({ uid, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [activeCashSessions, activeSales]);

  const filteredSessions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activeCashSessions.filter((c) => {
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
  }, [activeCashSessions, branchFilter, cashierFilter, fromDate, toDate, searchTerm]);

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

    for (const s of activeSales) {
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
  }, [activeSales, filteredSessions, branchFilter, cashierFilter, fromDate, toDate, searchTerm]);

  // 5. INVERSIÓN Y GANANCIA CONSOLIDADA
  const investmentAnalysis = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const map = new Map<
      string,
      {
        productId: string;
        productCode: string;
        productName: string;
        currentStock: number;
        avgUnitCost: number;
        stockCapitalInvested: number;
        stockRetailPotential: number;
        unitsSold: number;
        salesRevenue: number;
        cogsInvested: number;
        grossProfit: number;
        marginPct: number;
      }
    >();

    for (const b of filteredBalances) {
      const prod = productsById.get(b.productId);
      const unitCost = b.averageCost || prod?.averageCost || prod?.purchasePrice || 0;
      const salePrice = prod?.salePrice || 0;
      const prev = map.get(b.productId) ?? {
        productId: b.productId,
        productCode: b.productCode,
        productName: b.productName,
        currentStock: 0,
        avgUnitCost: unitCost,
        stockCapitalInvested: 0,
        stockRetailPotential: 0,
        unitsSold: 0,
        salesRevenue: 0,
        cogsInvested: 0,
        grossProfit: 0,
        marginPct: 0,
      };
      prev.currentStock = Math.round((prev.currentStock + b.quantity) * 1000) / 1000;
      prev.stockCapitalInvested =
        Math.round((prev.stockCapitalInvested + Math.max(0, b.quantity) * unitCost) * 100) / 100;
      prev.stockRetailPotential =
        Math.round((prev.stockRetailPotential + Math.max(0, b.quantity) * salePrice) * 100) / 100;
      if (unitCost > 0) prev.avgUnitCost = unitCost;
      map.set(b.productId, prev);
    }

    for (const it of consolidatedItemsAll) {
      const prod = productsById.get(it.productId);
      const prev = map.get(it.productId) ?? {
        productId: it.productId,
        productCode: it.productCode,
        productName: it.productName,
        currentStock: 0,
        avgUnitCost: prod?.averageCost || prod?.purchasePrice || 0,
        stockCapitalInvested: 0,
        stockRetailPotential: 0,
        unitsSold: 0,
        salesRevenue: 0,
        cogsInvested: 0,
        grossProfit: 0,
        marginPct: 0,
      };
      prev.unitsSold = it.unitsSold;
      prev.salesRevenue = it.revenue;
      prev.cogsInvested = it.realCost;
      prev.grossProfit = it.profit;
      prev.marginPct = it.marginPct;
      map.set(it.productId, prev);
    }

    const rows = Array.from(map.values())
      .filter(
        (r) =>
          !q ||
          r.productCode.toLowerCase().includes(q) ||
          r.productName.toLowerCase().includes(q)
      )
      .sort((a, b) =>
        b.grossProfit !== a.grossProfit
          ? b.grossProfit - a.grossProfit
          : b.stockCapitalInvested - a.stockCapitalInvested
      );

    const stockInvestedTotal =
      Math.round(rows.reduce((acc, r) => acc + r.stockCapitalInvested, 0) * 100) / 100;
    const stockRetailTotal =
      Math.round(rows.reduce((acc, r) => acc + r.stockRetailPotential, 0) * 100) / 100;
    const stockPotentialProfit =
      Math.round((stockRetailTotal - stockInvestedTotal) * 100) / 100;
    const periodRevenue =
      Math.round(rows.reduce((acc, r) => acc + r.salesRevenue, 0) * 100) / 100;
    const periodCogs =
      Math.round(rows.reduce((acc, r) => acc + r.cogsInvested, 0) * 100) / 100;
    const periodProfit = Math.round((periodRevenue - periodCogs) * 100) / 100;
    const periodMarginPct =
      periodRevenue > 0 ? Math.round((periodProfit / periodRevenue) * 1000) / 10 : 0;
    const roiPct =
      periodCogs > 0
        ? Math.round((periodProfit / periodCogs) * 1000) / 10
        : stockInvestedTotal > 0
          ? Math.round((periodProfit / stockInvestedTotal) * 1000) / 10
          : 0;

    return {
      rows,
      stockInvestedTotal,
      stockRetailTotal,
      stockPotentialProfit,
      purchasesLandedTotal: purchasesTotals.total,
      periodRevenue,
      periodCogs,
      periodProfit,
      periodMarginPct,
      roiPct,
    };
  }, [filteredBalances, consolidatedItemsAll, productsById, purchasesTotals.total, searchTerm]);

  // 6. PRODUCTOS CON STOCK MÍNIMO Y 0
  const stockAlertsData = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const rows: Array<{
      key: string;
      branchCode: string;
      warehouseLabel: string;
      productId: string;
      productCode: string;
      productName: string;
      quantity: number;
      minStock: number;
      unitCost: number;
      suggestedUnits: number;
      restockCost: number;
      severity: 'zero' | 'low';
    }> = [];

    const seenProductsInScope = new Set<string>();

    for (const b of activeBalances) {
      if (branchFilter !== 'ALL' && b.branchCode !== branchFilter) continue;
      if (warehouseFilter !== 'ALL' && b.warehouseId !== warehouseFilter) continue;
      seenProductsInScope.add(b.productId);

      const prod = productsById.get(b.productId);
      const effectiveMin = b.minStock > 0 ? b.minStock : (prod?.minStockDefault ?? 0);
      const severity: 'zero' | 'low' | null =
        b.quantity <= 0 ? 'zero' : effectiveMin > 0 && b.quantity <= effectiveMin ? 'low' : null;
      if (!severity) continue;

      if (
        q &&
        !b.productCode.toLowerCase().includes(q) &&
        !b.productName.toLowerCase().includes(q) &&
        !b.barcode.toLowerCase().includes(q)
      ) {
        continue;
      }

      const unitCost = b.averageCost || prod?.averageCost || prod?.purchasePrice || 0;
      const target = effectiveMin > 0 ? effectiveMin : 1;
      const suggestedUnits = Math.max(1, Math.ceil(target - b.quantity));
      rows.push({
        key: b.id,
        branchCode: b.branchCode,
        warehouseLabel: `${b.warehouseCode} · ${b.warehouseName}`,
        productId: b.productId,
        productCode: b.productCode,
        productName: b.productName,
        quantity: b.quantity,
        minStock: effectiveMin,
        unitCost,
        suggestedUnits,
        restockCost: Math.round(suggestedUnits * unitCost * 100) / 100,
        severity,
      });
    }

    // Productos activos sin registro de saldo aún en el ámbito actual -> Stock 0
    if (warehouseFilter === 'ALL') {
      for (const p of activeProducts) {
        if (!p.isActive) continue;
        if (!p.isGlobal && branchFilter !== 'ALL' && p.exclusiveBranchCode !== branchFilter) {
          continue;
        }
        if (seenProductsInScope.has(p.id)) continue;
        if (
          q &&
          !p.internalCode.toLowerCase().includes(q) &&
          !p.name.toLowerCase().includes(q) &&
          !p.barcode.toLowerCase().includes(q)
        ) {
          continue;
        }
        const unitCost = p.averageCost || p.purchasePrice || 0;
        const target = p.minStockDefault > 0 ? p.minStockDefault : 1;
        const suggestedUnits = Math.max(1, Math.ceil(target));
        rows.push({
          key: `no_bal_${p.id}`,
          branchCode: branchFilter === 'ALL' ? (p.isGlobal ? 'GLOBAL' : p.exclusiveBranchCode) : branchFilter,
          warehouseLabel: 'Sin ingreso registrado',
          productId: p.id,
          productCode: p.internalCode,
          productName: p.name,
          quantity: 0,
          minStock: p.minStockDefault,
          unitCost,
          suggestedUnits,
          restockCost: Math.round(suggestedUnits * unitCost * 100) / 100,
          severity: 'zero',
        });
      }
    }

    rows.sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === 'zero' ? -1 : 1;
      if (a.quantity !== b.quantity) return a.quantity - b.quantity;
      return a.productName.localeCompare(b.productName, 'es');
    });

    const filteredRows = rows.filter((r) =>
      stockAlertMode === 'all_critical' ? true : r.severity === stockAlertMode
    );

    const zeroCount = rows.filter((r) => r.severity === 'zero').length;
    const lowCount = rows.filter((r) => r.severity === 'low').length;
    const restockEstimatedTotal =
      Math.round(filteredRows.reduce((acc, r) => acc + r.restockCost, 0) * 100) / 100;

    return {
      rows: filteredRows,
      allCriticalCount: rows.length,
      zeroCount,
      lowCount,
      restockEstimatedTotal,
    };
  }, [activeBalances, activeProducts, productsById, branchFilter, warehouseFilter, searchTerm, stockAlertMode]);

  // 7. VALIDADOR DE CONSISTENCIA SUNAT Y CORRELATIVOS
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
      } else if (
        doc.pseStatus === 'pending_send' ||
        doc.pseStatus === 'observed' ||
        doc.pseStatus === 'rejected'
      ) {
        pendingOrObserved.push({ sale: s, doc });
      }
    }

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

  // EXPORTAR EXCEL (.xlsx) SEGÚN PESTAÑA ACTIVA
  const handleExportActiveExcel = async () => {
    setExportingExcel(true);
    const today = getLimaTodayKey();
    try {
      if (tab === 'profit') {
        const rows: SheetData = [
          [
            { value: 'Comprobante', fontWeight: 'bold' },
            { value: 'Tipo', fontWeight: 'bold' },
            { value: 'Fecha (Lima)', fontWeight: 'bold' },
            { value: 'Sede', fontWeight: 'bold' },
            { value: 'Cajero', fontWeight: 'bold' },
            { value: 'Cliente', fontWeight: 'bold' },
            { value: 'Venta Total (S/)', fontWeight: 'bold' },
            { value: 'Costo Real (S/)', fontWeight: 'bold' },
            { value: 'Ganancia Bruta (S/)', fontWeight: 'bold' },
            { value: 'Margen (%)', fontWeight: 'bold' },
          ],
          ...profitRows.map((r) => [
            r.sale.fullNumber,
            r.sale.documentType.toUpperCase(),
            formatLimaDateTime(r.sale.createdAt),
            r.sale.branchCode,
            r.sale.cashierName,
            r.sale.customerName,
            r.sale.total,
            r.realCost,
            r.grossProfit,
            r.marginPct,
          ]),
          [
            { value: 'TOTAL PERIODO', fontWeight: 'bold' },
            '',
            periodLabel,
            branchFilter,
            '',
            `${profitRows.length} comprobantes`,
            { value: profitTotals.revenue, fontWeight: 'bold' },
            { value: profitTotals.cost, fontWeight: 'bold' },
            { value: profitTotals.profit, fontWeight: 'bold' },
            { value: profitTotals.margin, fontWeight: 'bold' },
          ],
        ];
        await writeXlsxFile(rows, { sheet: 'Ventas_y_Ganancia' }).toFile(
          `ventas_y_ganancia_${today}.xlsx`
        );
      } else if (tab === 'items') {
        if (itemStockView === 'zero_sales') {
          const rows: SheetData = [
            [
              { value: 'SKU', fontWeight: 'bold' },
              { value: 'Producto', fontWeight: 'bold' },
              { value: 'Categoría', fontWeight: 'bold' },
              { value: 'Precio Venta (S/)', fontWeight: 'bold' },
              { value: 'Unidades Vendidas', fontWeight: 'bold' },
            ],
            ...zeroSaleProducts.map((p) => [
              p.internalCode,
              p.name,
              p.categoryName || '—',
              p.salePrice,
              0,
            ]),
          ];
          await writeXlsxFile(rows, { sheet: 'Productos_Sin_Rotacion' }).toFile(
            `productos_sin_ventas_${today}.xlsx`
          );
        } else {
          const rows: SheetData = [
            [
              { value: '#', fontWeight: 'bold' },
              { value: 'SKU', fontWeight: 'bold' },
              { value: 'Producto', fontWeight: 'bold' },
              { value: 'Unidades Vendidas', fontWeight: 'bold' },
              { value: 'Ingreso Neto (S/)', fontWeight: 'bold' },
              { value: 'Descuentos (S/)', fontWeight: 'bold' },
              { value: 'Costo Real (S/)', fontWeight: 'bold' },
              { value: 'Ganancia Bruta (S/)', fontWeight: 'bold' },
              { value: 'Margen (%)', fontWeight: 'bold' },
            ],
            ...consolidatedItems.map((it, idx) => [
              idx + 1,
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
          await writeXlsxFile(rows, { sheet: 'Mas_y_Menos_Vendidos' }).toFile(
            `mas_y_menos_vendidos_${today}.xlsx`
          );
        }
      } else if (tab === 'investment') {
        const rows: SheetData = [
          [
            { value: 'SKU', fontWeight: 'bold' },
            { value: 'Producto', fontWeight: 'bold' },
            { value: 'Stock Actual', fontWeight: 'bold' },
            { value: 'Capital Invertido Stock (S/)', fontWeight: 'bold' },
            { value: 'Valor Venta Stock (S/)', fontWeight: 'bold' },
            { value: 'Unid. Vendidas', fontWeight: 'bold' },
            { value: 'Ingreso Ventas (S/)', fontWeight: 'bold' },
            { value: 'Costo Vendido (S/)', fontWeight: 'bold' },
            { value: 'Ganancia Bruta (S/)', fontWeight: 'bold' },
            { value: 'Margen (%)', fontWeight: 'bold' },
          ],
          ...investmentAnalysis.rows.map((r) => [
            r.productCode,
            r.productName,
            r.currentStock,
            r.stockCapitalInvested,
            r.stockRetailPotential,
            r.unitsSold,
            r.salesRevenue,
            r.cogsInvested,
            r.grossProfit,
            r.marginPct,
          ]),
          [
            { value: 'TOTALES', fontWeight: 'bold' },
            periodLabel,
            '',
            { value: investmentAnalysis.stockInvestedTotal, fontWeight: 'bold' },
            { value: investmentAnalysis.stockRetailTotal, fontWeight: 'bold' },
            '',
            { value: investmentAnalysis.periodRevenue, fontWeight: 'bold' },
            { value: investmentAnalysis.periodCogs, fontWeight: 'bold' },
            { value: investmentAnalysis.periodProfit, fontWeight: 'bold' },
            { value: investmentAnalysis.periodMarginPct, fontWeight: 'bold' },
          ],
        ];
        await writeXlsxFile(rows, { sheet: 'Inversion_y_Ganancia' }).toFile(
          `inversion_y_ganancia_${today}.xlsx`
        );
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
        await writeXlsxFile(rows, { sheet: 'Compras_Prorrateo' }).toFile(
          `compras_prorrateadas_${today}.xlsx`
        );
      } else if (tab === 'stock_alerts') {
        const rows: SheetData = [
          [
            { value: 'Estado', fontWeight: 'bold' },
            { value: 'Sede', fontWeight: 'bold' },
            { value: 'Almacén', fontWeight: 'bold' },
            { value: 'SKU', fontWeight: 'bold' },
            { value: 'Producto', fontWeight: 'bold' },
            { value: 'Stock Actual', fontWeight: 'bold' },
            { value: 'Stock Mínimo', fontWeight: 'bold' },
            { value: 'Sugerido Reponer', fontWeight: 'bold' },
            { value: 'Costo Reposición Est. (S/)', fontWeight: 'bold' },
          ],
          ...stockAlertsData.rows.map((r) => [
            r.severity === 'zero' ? 'STOCK 0 (AGOTADO)' : 'STOCK MÍNIMO',
            r.branchCode,
            r.warehouseLabel,
            r.productCode,
            r.productName,
            r.quantity,
            r.minStock,
            r.suggestedUnits,
            r.restockCost,
          ]),
        ];
        await writeXlsxFile(rows, { sheet: 'Stock_Minimo_y_Cero' }).toFile(
          `stock_minimo_y_cero_${today}.xlsx`
        );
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
        await writeXlsxFile(rows, { sheet: 'Kardex_Valorizado' }).toFile(
          `kardex_valorizado_${today}.xlsx`
        );
      }
    } finally {
      setExportingExcel(false);
    }
  };

  // EXPORTAR RANKING DE CAJEROS EXCEL (.xlsx)
  const handleExportCashierRankingExcel = async () => {
    setExportingExcel(true);
    const today = getLimaTodayKey();
    try {
      const rows: SheetData = [
        [
          { value: 'Puesto', fontWeight: 'bold' },
          { value: 'Cajero', fontWeight: 'bold' },
          { value: 'Comprobantes', fontWeight: 'bold' },
          { value: 'Turnos', fontWeight: 'bold' },
          { value: 'Efectivo (S/)', fontWeight: 'bold' },
          { value: 'Yape / Digital (S/)', fontWeight: 'bold' },
          { value: 'Tarjetas (S/)', fontWeight: 'bold' },
          { value: 'Total Vendido (S/)', fontWeight: 'bold' },
          { value: 'Ticket Promedio (S/)', fontWeight: 'bold' },
          { value: 'Participación (%)', fontWeight: 'bold' },
        ],
        ...cashierRanking.rows.map((r, idx) => [
          idx + 1,
          r.name,
          r.salesCount,
          r.sessionsCount,
          r.cashTotal,
          r.digitalTotal,
          r.cardTotal,
          r.salesTotal,
          r.avgTicket,
          r.sharePct,
        ]),
        [
          { value: 'TOTAL', fontWeight: 'bold' },
          periodLabel,
          { value: cashierRanking.totalSalesCountAll, fontWeight: 'bold' },
          '',
          '',
          '',
          '',
          { value: cashierRanking.totalRevenueAll, fontWeight: 'bold' },
          { value: cashierRanking.avgTicketGlobal, fontWeight: 'bold' },
          100,
        ],
      ];
      await writeXlsxFile(rows, { sheet: 'Ranking_Cajeros' }).toFile(
        `ranking_cajeros_${today}.xlsx`
      );
    } finally {
      setExportingExcel(false);
    }
  };

  // EXPORTAR PDF SEGÚN PESTAÑA ACTIVA
  const handleExportActivePdf = () => {
    const PDF_DETAIL_ROW_LIMIT = 1500;
    const today = getLimaTodayKey();
    const cashierLabel =
      cashierFilter === 'ALL'
        ? 'Todos los cajeros'
        : distinctCashiers.find((c) => c.uid === cashierFilter)?.name ?? cashierFilter;

    if (tab === 'profit') {
      const pdfRows = profitRows.slice(0, PDF_DETAIL_ROW_LIMIT);
      const isDetailCapped = profitRows.length > PDF_DETAIL_ROW_LIMIT;
      downloadManagerialReportPdf({
        headerSubtitle,
        title: 'Informe Gerencial · Ventas y Ganancia Real',
        subtitle: isDetailCapped
          ? `Totales al 100% sobre ${profitRows.length} ventas (${periodLabel}). Se listan los primeros ${PDF_DETAIL_ROW_LIMIT} comprobantes; usa Excel (.xlsx) para el detalle completo.`
          : `Detalle de comprobantes completados y utilidad bruta (${periodLabel})`,
        metaLines: [
          `Sede: ${branchLabel} · Periodo: ${periodLabel} · Cajero: ${cashierLabel} · Tipo: ${docTypeFilter === 'ALL' ? 'Todos' : docTypeFilter.toUpperCase()}`,
        ],
        kpis: [
          { label: 'Ventas Netas', value: formatPEN(profitTotals.revenue) },
          { label: 'Costo Real (Mercadería)', value: formatPEN(profitTotals.cost) },
          { label: 'Ganancia Bruta Real', value: formatPEN(profitTotals.profit) },
          { label: 'Margen Bruto', value: `${profitTotals.margin.toFixed(1)}%` },
        ],
        highlights:
          dailyProfitSummary.length > 0
            ? [
                {
                  title: 'Día con Mayor Venta / Ganancia',
                  primary: [...dailyProfitSummary].sort((a, b) => b.revenue - a.revenue)[0].dateKey,
                  detail: `Ventas: ${formatPEN([...dailyProfitSummary].sort((a, b) => b.revenue - a.revenue)[0].revenue)} · Ganancia: ${formatPEN([...dailyProfitSummary].sort((a, b) => b.revenue - a.revenue)[0].profit)}`,
                },
                {
                  title: 'Comprobantes Válidos',
                  primary: `${profitRows.length} operaciones`,
                  detail: `Ticket promedio: ${formatPEN(profitRows.length > 0 ? profitTotals.revenue / profitRows.length : 0)}`,
                },
              ]
            : undefined,
        columns: [
          { header: 'Comprobante', width: 27 },
          { header: 'Fecha (Lima)', width: 32 },
          { header: 'Sede', width: 15 },
          { header: 'Cliente', width: 39 },
          { header: 'Venta', width: 23, align: 'right' },
          { header: 'Costo', width: 23, align: 'right' },
          { header: 'Ganancia', width: 23, align: 'right' },
        ],
        rows: pdfRows.map((r) => [
          r.sale.fullNumber,
          formatLimaDateTime(r.sale.createdAt),
          r.sale.branchCode,
          r.sale.customerName,
          formatPEN(r.sale.total),
          formatPEN(r.realCost),
          formatPEN(r.grossProfit),
        ]),
        totalsRow: [
          'TOTAL',
          `${profitRows.length} doc.`,
          branchFilter,
          isDetailCapped ? `100% (${profitRows.length} ventas)` : '',
          formatPEN(profitTotals.revenue),
          formatPEN(profitTotals.cost),
          formatPEN(profitTotals.profit),
        ],
        generatedAtLabel,
        filename: `ventas_y_ganancia_${today}.pdf`,
      });
    } else if (tab === 'items') {
      if (itemStockView === 'zero_sales') {
        downloadManagerialReportPdf({
          headerSubtitle,
          title: 'Informe Gerencial · Productos sin Rotación (0 Ventas)',
          subtitle: `Productos activos del catálogo sin ventas registradas en ${periodLabel}`,
          metaLines: [`Sede: ${branchLabel} · Periodo: ${periodLabel}`],
          kpis: [
            { label: 'SKUs sin ventas', value: String(zeroSaleProducts.length) },
            { label: 'SKUs con movimiento', value: String(consolidatedItemsAll.length) },
          ],
          columns: [
            { header: '#', width: 10 },
            { header: 'SKU', width: 28 },
            { header: 'Producto', width: 80 },
            { header: 'Categoría', width: 38 },
            { header: 'Precio Venta', width: 26, align: 'right' },
          ],
          rows: zeroSaleProducts.map((p, idx) => [
            String(idx + 1),
            p.internalCode,
            p.name,
            p.categoryName || '—',
            formatPEN(p.salePrice),
          ]),
          generatedAtLabel,
          filename: `productos_sin_ventas_${today}.pdf`,
        });
      } else {
        downloadManagerialReportPdf({
          headerSubtitle,
          title: 'Informe Gerencial · Productos Más y Menos Vendidos',
          subtitle: `Ranking de rotación y rentabilidad de productos en ${periodLabel}`,
          metaLines: [`Sede: ${branchLabel} · Periodo: ${periodLabel}`],
          kpis: [
            { label: 'SKUs Vendidos', value: String(consolidatedItems.length) },
            {
              label: 'Unidades Totales',
              value: String(
                Math.round(consolidatedItems.reduce((a, r) => a + r.unitsSold, 0) * 100) / 100
              ),
            },
            {
              label: 'Ingreso Total',
              value: formatPEN(consolidatedItems.reduce((a, r) => a + r.revenue, 0)),
            },
            {
              label: 'SKUs con 0 Ventas',
              value: String(zeroSaleProducts.length),
            },
          ],
          highlights: [
            ...(bestAndLeastSold.best
              ? [
                  {
                    title: 'Producto Más Vendido (#1)',
                    primary: `${bestAndLeastSold.best.productCode} · ${bestAndLeastSold.best.productName}`,
                    detail: `${bestAndLeastSold.best.unitsSold} unid. · Venta ${formatPEN(bestAndLeastSold.best.revenue)} · Ganancia ${formatPEN(bestAndLeastSold.best.profit)}`,
                  },
                ]
              : []),
            ...(bestAndLeastSold.least
              ? [
                  {
                    title: 'Producto Menos Vendido (con rotación)',
                    primary: `${bestAndLeastSold.least.productCode} · ${bestAndLeastSold.least.productName}`,
                    detail: `${bestAndLeastSold.least.unitsSold} unid. · Venta ${formatPEN(bestAndLeastSold.least.revenue)} (+${zeroSaleProducts.length} con 0 ventas)`,
                  },
                ]
              : []),
          ],
          columns: [
            { header: '#', width: 10 },
            { header: 'SKU', width: 26 },
            { header: 'Producto', width: 58 },
            { header: 'Unid.', width: 16, align: 'right' },
            { header: 'Ingreso', width: 24, align: 'right' },
            { header: 'Costo', width: 24, align: 'right' },
            { header: 'Ganancia', width: 24, align: 'right' },
          ],
          rows: consolidatedItems.map((it, idx) => [
            String(idx + 1),
            it.productCode,
            it.productName,
            String(it.unitsSold),
            formatPEN(it.revenue),
            formatPEN(it.realCost),
            formatPEN(it.profit),
          ]),
          generatedAtLabel,
          filename: `mas_y_menos_vendidos_${today}.pdf`,
        });
      }
    } else if (tab === 'investment') {
      downloadManagerialReportPdf({
        headerSubtitle,
        title: 'Informe Gerencial · Inversión y Ganancia',
        subtitle: `Capital inmovilizado en stock, compras aterrizadas y rentabilidad en ${periodLabel}`,
        metaLines: [`Sede: ${branchLabel} · Periodo: ${periodLabel}`],
        kpis: [
          { label: 'Capital en Stock', value: formatPEN(investmentAnalysis.stockInvestedTotal) },
          { label: 'Compras Periodo', value: formatPEN(investmentAnalysis.purchasesLandedTotal) },
          { label: 'Ganancia Bruta Periodo', value: formatPEN(investmentAnalysis.periodProfit) },
          { label: 'Margen / ROI Costo', value: `${investmentAnalysis.periodMarginPct.toFixed(1)}% / ${investmentAnalysis.roiPct.toFixed(1)}%` },
        ],
        columns: [
          { header: 'SKU', width: 22 },
          { header: 'Producto', width: 50 },
          { header: 'Stock', width: 16, align: 'right' },
          { header: 'Inv. Stock', width: 24, align: 'right' },
          { header: 'Ventas', width: 24, align: 'right' },
          { header: 'Costo Vend.', width: 23, align: 'right' },
          { header: 'Ganancia', width: 23, align: 'right' },
        ],
        rows: investmentAnalysis.rows.map((r) => [
          r.productCode,
          r.productName,
          String(r.currentStock),
          formatPEN(r.stockCapitalInvested),
          formatPEN(r.salesRevenue),
          formatPEN(r.cogsInvested),
          formatPEN(r.grossProfit),
        ]),
        totalsRow: [
          'TOTAL',
          `${investmentAnalysis.rows.length} productos`,
          '',
          formatPEN(investmentAnalysis.stockInvestedTotal),
          formatPEN(investmentAnalysis.periodRevenue),
          formatPEN(investmentAnalysis.periodCogs),
          formatPEN(investmentAnalysis.periodProfit),
        ],
        generatedAtLabel,
        filename: `inversion_y_ganancia_${today}.pdf`,
      });
    } else if (tab === 'purchases_cash') {
      downloadManagerialReportPdf({
        headerSubtitle,
        title: 'Informe Gerencial · Compras Aterrizadas',
        subtitle: `Ingresos de mercadería y prorrateo de gastos en ${periodLabel}`,
        metaLines: [`Sede: ${branchLabel} · Periodo: ${periodLabel}`],
        kpis: [
          { label: 'Total Aterrizado', value: formatPEN(purchasesTotals.total) },
          { label: 'Mercadería Base', value: formatPEN(purchasesTotals.goods) },
          { label: 'Gastos Prorrateados', value: formatPEN(purchasesTotals.extra) },
          { label: 'Ingresos', value: String(filteredPurchases.length) },
        ],
        columns: [
          { header: 'Código', width: 24 },
          { header: 'Fecha', width: 30 },
          { header: 'Sede', width: 14 },
          { header: 'Proveedor', width: 46 },
          { header: 'Mercad.', width: 23, align: 'right' },
          { header: 'Gastos', width: 22, align: 'right' },
          { header: 'Total', width: 23, align: 'right' },
        ],
        rows: filteredPurchases.map((p) => [
          p.code,
          formatLimaDateTime(p.createdAt),
          p.branchCode,
          p.supplierName,
          formatPEN(p.subtotalGoodsPen),
          formatPEN(p.extraCostsTotalPen),
          formatPEN(p.totalLandedPen),
        ]),
        totalsRow: [
          'TOTAL',
          '',
          '',
          `${filteredPurchases.length} compras`,
          formatPEN(purchasesTotals.goods),
          formatPEN(purchasesTotals.extra),
          formatPEN(purchasesTotals.total),
        ],
        generatedAtLabel,
        filename: `compras_prorrateadas_${today}.pdf`,
      });
    } else if (tab === 'stock_alerts') {
      downloadManagerialReportPdf({
        headerSubtitle,
        title: 'Informe Gerencial · Stock Mínimo y Stock 0',
        subtitle: 'Productos agotados o por debajo del umbral mínimo de reposición',
        metaLines: [
          `Sede: ${branchLabel} · Filtro: ${
            stockAlertMode === 'zero'
              ? 'Solo Stock 0'
              : stockAlertMode === 'low'
                ? 'Solo Stock Mínimo'
                : 'Stock Mínimo y 0'
          }`,
        ],
        kpis: [
          { label: 'Total Alertas', value: String(stockAlertsData.rows.length) },
          { label: 'Stock 0 (Agotados)', value: String(stockAlertsData.zeroCount) },
          { label: 'En Stock Mínimo', value: String(stockAlertsData.lowCount) },
          { label: 'Reposición Est.', value: formatPEN(stockAlertsData.restockEstimatedTotal) },
        ],
        columns: [
          { header: 'Estado', width: 20 },
          { header: 'Sede / Alm.', width: 32 },
          { header: 'SKU', width: 23 },
          { header: 'Producto', width: 52 },
          { header: 'Actual', width: 16, align: 'right' },
          { header: 'Mín.', width: 16, align: 'right' },
          { header: 'Costo Rep.', width: 23, align: 'right' },
        ],
        rows: stockAlertsData.rows.map((r) => [
          r.severity === 'zero' ? 'STOCK 0' : 'MÍNIMO',
          `${r.branchCode} · ${r.warehouseLabel}`,
          r.productCode,
          r.productName,
          String(r.quantity),
          String(r.minStock),
          formatPEN(r.restockCost),
        ]),
        totalsRow: [
          'TOTAL',
          '',
          '',
          `${stockAlertsData.rows.length} alertas`,
          '',
          '',
          formatPEN(stockAlertsData.restockEstimatedTotal),
        ],
        generatedAtLabel,
        filename: `stock_minimo_y_cero_${today}.pdf`,
      });
    } else if (tab === 'kardex') {
      const isKardexCapped = filteredMovements.length > PDF_DETAIL_ROW_LIMIT;
      downloadManagerialReportPdf({
        headerSubtitle,
        title: 'Informe Gerencial · Kárdex Valorizado',
        subtitle: isKardexCapped
          ? `Mostrando los primeros ${PDF_DETAIL_ROW_LIMIT} de ${filteredMovements.length} movimientos (${periodLabel}). Exporta Excel (.xlsx) para el historial completo.`
          : `Movimientos y valorización de existencias (${periodLabel})`,
        metaLines: [`Sede: ${branchLabel} · Periodo: ${periodLabel}`],
        kpis: [
          { label: 'Valorización Stock', value: formatPEN(totalInventoryValuation) },
          { label: 'Movimientos Filtrados', value: String(filteredMovements.length) },
          {
            label: 'Unidades en Stock',
            value: String(Math.round(filteredBalances.reduce((a, b) => a + b.quantity, 0) * 100) / 100),
          },
        ],
        columns: [
          { header: 'Fecha', width: 30 },
          { header: 'Alm.', width: 16 },
          { header: 'SKU · Producto', width: 55 },
          { header: 'Tipo', width: 28 },
          { header: 'Delta', width: 15, align: 'right' },
          { header: 'Saldo', width: 15, align: 'right' },
          { header: 'Valor Mov.', width: 23, align: 'right' },
        ],
        rows: filteredMovements.slice(0, PDF_DETAIL_ROW_LIMIT).map((m) => [
          formatLimaDateTime(m.createdAt),
          m.warehouseCode,
          `${m.productCode} · ${m.productName}`,
          INVENTORY_MOVEMENT_LABELS[m.movementType] ?? m.movementType,
          m.quantityDelta > 0 ? `+${m.quantityDelta}` : String(m.quantityDelta),
          String(m.newQuantity),
          formatPEN(Math.round(Math.abs(m.quantityDelta) * m.unitCost * 100) / 100),
        ]),
        generatedAtLabel,
        filename: `kardex_valorizado_${today}.pdf`,
      });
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
              Ventas, Ganancia, Inversión, Cajeros y Stock Crítico
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canExport && tab !== 'sunat_audit' && (
              <>
                <button
                  type="button"
                  disabled={loadingPeriod}
                  onClick={handleExportActivePdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  <FileText className="w-4 h-4 text-rose-700" />
                  {loadingPeriod
                    ? 'Cargando periodo...'
                    : tab === 'purchases_cash'
                      ? 'Exportar Compras PDF'
                      : 'Exportar PDF'}
                </button>
                <button
                  type="button"
                  disabled={exportingExcel || loadingPeriod}
                  onClick={() => void handleExportActiveExcel()}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg cursor-pointer disabled:opacity-50 ${accent.primaryBtn}`}
                >
                  <Download className="w-4 h-4" />
                  {loadingPeriod
                    ? 'Cargando periodo...'
                    : exportingExcel
                      ? 'Exportando...'
                      : tab === 'purchases_cash'
                        ? 'Exportar Compras (.xlsx)'
                        : 'Exportar Excel (.xlsx)'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Pestañas de reportes */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'profit', label: 'Ventas y Ganancia', icon: <TrendingUp className="w-3.5 h-3.5" /> },
            { id: 'items', label: 'Más y Menos Vendidos', icon: <PackageSearch className="w-3.5 h-3.5" /> },
            { id: 'investment', label: 'Inversión y Ganancia', icon: <PiggyBank className="w-3.5 h-3.5" /> },
            { id: 'purchases_cash', label: 'Cajeros y Compras', icon: <ShoppingBag className="w-3.5 h-3.5" /> },
            {
              id: 'stock_alerts',
              label: `Stock Mínimo y 0 (${stockAlertsData.allCriticalCount})`,
              icon: <AlertTriangle className="w-3.5 h-3.5" />,
            },
            { id: 'kardex', label: 'Kárdex Valorizado', icon: <Boxes className="w-3.5 h-3.5" /> },
            {
              id: 'sunat_audit',
              label: `Validador SUNAT (${sunatValidation.totalAlerts})`,
              icon: <FileCheck2 className="w-3.5 h-3.5" />,
            },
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

        {/* Filtros de Periodo Rápido (Día / Semana / Mes / Fecha específica / Rango) */}
        <div className={`bg-white border border-slate-200 ${radiusClass} p-4 space-y-3 text-xs`}>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-slate-600 font-semibold mr-1">
                <Calendar className="w-3.5 h-3.5" />
                Periodo:
              </span>
              {[
                { id: 'all', label: 'Todo (Recientes)' },
                { id: 'today', label: 'Hoy (Día)' },
                { id: 'week', label: 'Esta semana' },
                { id: 'month', label: 'Este mes' },
                { id: 'specific_date', label: 'Fecha específica' },
              ].map((p) => {
                const active = datePreset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyDatePreset(p.id as DatePreset)}
                    className={`px-2.5 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              {needsFullCatalog && loadingCatalog && (
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Cargando catálogo y saldos completos...
                </span>
              )}
              {needsFullCatalog && !loadingCatalog && catalogSnapshot && (
                <button
                  type="button"
                  onClick={() => setReloadCatalogTick((n) => n + 1)}
                  className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800 cursor-pointer"
                  title="Actualizar catálogo y saldos completos desde servidor"
                >
                  <RefreshCw className="w-3 h-3" />
                  Catálogo 100%: {catalogSnapshot.products.length} SKUs · {catalogSnapshot.balances.length} saldos
                  {(catalogSnapshot.productsTruncated || catalogSnapshot.balancesTruncated)
                    ? ' (límite 15,000)'
                    : ''}
                </button>
              )}
              {needsFullCatalog && !loadingCatalog && catalogError && (
                <button
                  type="button"
                  onClick={() => setReloadCatalogTick((n) => n + 1)}
                  className="text-amber-700 underline cursor-pointer"
                >
                  Error catálogo · Reintentar
                </button>
              )}
              {loadingPeriod && (
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Consultando histórico completo...
                </span>
              )}
              {!loadingPeriod && hasDateRangeFilter && periodData && (
                <span className="text-emerald-700">
                  Histórico cargado: {periodData.sales.length} ventas
                  {periodData.truncated ? ' (máx. 10,000; divide el rango para más)' : ''}
                </span>
              )}
              {!loadingPeriod && periodError && (
                <button
                  type="button"
                  onClick={() => setReloadPeriodTick((n) => n + 1)}
                  className="text-amber-700 underline cursor-pointer"
                >
                  {periodError} · Reintentar
                </button>
              )}
              <span className="text-slate-500">
                Activo: <strong className="text-slate-800">{periodLabel}</strong>
              </span>
            </div>
          </div>

          {/* Barra de filtros globales */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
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
                    {b.code} — {b.name}
                    {b.ruc ? ` (RUC ${b.ruc})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {tab === 'kardex' || tab === 'stock_alerts' || tab === 'investment' ? (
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
                  onChange={(e) =>
                    setDocTypeFilter(e.target.value as 'ALL' | 'factura' | 'boleta' | 'ticket')
                  }
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                >
                  <option value="ALL">Todos los tipos</option>
                  <option value="factura">Factura</option>
                  <option value="boleta">Boleta</option>
                  <option value="ticket">Ticket de venta</option>
                </select>
              </div>
            )}

            {(tab === 'purchases_cash' || tab === 'profit') && (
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

            {datePreset === 'specific_date' ? (
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-600 mb-1">Fecha específica (Lima)</label>
                <input
                  type="date"
                  value={specificDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSpecificDate(val);
                    setFromDate(val);
                    setToDate(val);
                  }}
                  className="w-full px-3 py-2 bg-white border border-slate-900 rounded-lg font-mono"
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Desde (Lima)</label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => {
                      setDatePreset('custom');
                      setFromDate(e.target.value);
                    }}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Hasta (Lima)</label>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => {
                      setDatePreset('custom');
                      setToDate(e.target.value);
                    }}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </>
            )}

            {tab === 'kardex' || tab === 'stock_alerts' || tab === 'investment' ? (
              <div className="flex items-end gap-2 lg:col-span-2">
                <div className="flex-1">
                  <label className="block font-medium text-slate-600 mb-1">Buscar SKU / Producto</label>
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Código, nombre o nota..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setBranchFilter('ALL');
                    setWarehouseFilter('ALL');
                    setDocTypeFilter('ALL');
                    setCashierFilter('ALL');
                    applyDatePreset('all');
                    setSearchTerm('');
                  }}
                  className="px-3 py-2 text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  Limpiar
                </button>
              </div>
            ) : (
              <div
                className={`flex items-end ${
                  tab !== 'profit' && tab !== 'purchases_cash' ? 'lg:col-span-2' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setBranchFilter('ALL');
                    setWarehouseFilter('ALL');
                    setDocTypeFilter('ALL');
                    setCashierFilter('ALL');
                    applyDatePreset('all');
                    setSearchTerm('');
                  }}
                  className="w-full px-3 py-2 text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Limpiar filtros
                </button>
              </div>
            )}
          </div>
        </div>

        {/* TAB 1: VENTAS Y GANANCIA */}
        {tab === 'profit' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Ventas Netas ({periodLabel})</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {formatPEN(profitTotals.revenue)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {profitRows.length} comprobantes válidos
                </p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Costo Real de Mercadería</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-700">
                  {formatPEN(profitTotals.cost)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">Calculado con unitCostSnapshot</p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Ganancia del Periodo (Utilidad)</p>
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

            {/* Resumen diario */}
            {dailyProfitSummary.length > 0 && (
              <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-slate-900">
                    Resumen de Ventas y Ganancia por Día (Lima)
                  </h2>
                  <span className="text-[11px] font-mono text-slate-500">
                    {dailyProfitSummary.length} {dailyProfitSummary.length === 1 ? 'día' : 'días'}
                  </span>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Fecha (Lima)</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Comprobantes</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Total Ventas</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Costo Mercadería</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Ganancia del Día</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Margen</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {dailyProfitSummary.slice(0, 31).map((d) => (
                      <tr key={d.dateKey} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono font-semibold text-slate-900">
                          {d.dateKey}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-700">
                          {d.salesCount}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums font-medium">
                          {formatPEN(d.revenue)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600">
                          {formatPEN(d.cost)}
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-mono tabular-nums font-semibold ${
                            d.profit >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {formatPEN(d.profit)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-700">
                          {d.marginPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Comprobante</th>
                    <th className="px-4 py-3 font-semibold">Fecha</th>
                    <th className="px-4 py-3 font-semibold">Sede</th>
                    <th className="px-4 py-3 font-semibold">Cajero</th>
                    <th className="px-4 py-3 font-semibold">Cliente</th>
                    <th className="px-4 py-3 font-semibold text-right">Venta Total</th>
                    <th className="px-4 py-3 font-semibold text-right">Costo Real</th>
                    <th className="px-4 py-3 font-semibold text-right">Ganancia</th>
                    <th className="px-4 py-3 font-semibold text-right">Margen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {profitRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                        No hay ventas completadas para los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    profitRows.slice(0, 150).map(({ sale, realCost, grossProfit, marginPct }) => (
                      <tr key={sale.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <p className="font-mono font-semibold text-slate-900">
                            {sale.fullNumber}
                          </p>
                          <p className="text-[11px] text-slate-500 uppercase">
                            {sale.documentType}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 font-mono">
                          {formatLimaDateTime(sale.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">{sale.branchCode}</td>
                        <td className="px-4 py-2.5 text-slate-700 truncate max-w-[140px]">
                          {sale.cashierName}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800 truncate max-w-[180px]">
                          {sale.customerName}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatPEN(sale.total)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {formatPEN(realCost)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${
                            grossProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {formatPEN(grossProfit)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {marginPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: PRODUCTOS MÁS Y MENOS VENDIDOS */}
        {tab === 'items' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className={`bg-emerald-50/60 border border-emerald-200 ${radiusClass} p-4 flex items-start gap-3`}>
                <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                    Producto Más Vendido (#1)
                  </p>
                  {bestAndLeastSold.best ? (
                    <>
                      <p className="mt-1 text-sm font-bold text-slate-900 truncate">
                        {bestAndLeastSold.best.productName}
                      </p>
                      <p className="text-xs font-mono text-slate-600 mt-0.5">
                        {bestAndLeastSold.best.productCode} ·{' '}
                        <strong className="text-emerald-800">
                          {bestAndLeastSold.best.unitsSold} unidades
                        </strong>{' '}
                        · {formatPEN(bestAndLeastSold.best.revenue)} · Ganancia{' '}
                        {formatPEN(bestAndLeastSold.best.profit)}
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500">Sin ventas en el periodo.</p>
                  )}
                </div>
              </div>

              <div className={`bg-amber-50/60 border border-amber-200 ${radiusClass} p-4 flex items-start gap-3`}>
                <div className="w-10 h-10 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
                  <TrendingDown className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                    Producto Menos Vendido (con movimiento)
                  </p>
                  {bestAndLeastSold.least ? (
                    <>
                      <p className="mt-1 text-sm font-bold text-slate-900 truncate">
                        {bestAndLeastSold.least.productName}
                      </p>
                      <p className="text-xs font-mono text-slate-600 mt-0.5">
                        {bestAndLeastSold.least.productCode} ·{' '}
                        <strong className="text-amber-800">
                          {bestAndLeastSold.least.unitsSold} unidades
                        </strong>{' '}
                        · {formatPEN(bestAndLeastSold.least.revenue)} (+{zeroSaleProducts.length} SKUs con 0 ventas)
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500">Sin ventas en el periodo.</p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setItemStockView('sold')}
                  className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                    itemStockView === 'sold'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Vendidos ({consolidatedItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setItemStockView('zero_sales')}
                  className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                    itemStockView === 'zero_sales'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Sin rotación / 0 ventas ({zeroSaleProducts.length})
                </button>
              </div>
              {itemStockView === 'sold' && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500">Ordenar por:</span>
                  <select
                    value={itemSortBy}
                    onChange={(e) =>
                      setItemSortBy(
                        e.target.value as 'units_desc' | 'units_asc' | 'revenue' | 'profit'
                      )
                    }
                    className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="units_desc">Más Vendido (Unidades)</option>
                    <option value="units_asc">Menos Vendido (Unidades)</option>
                    <option value="revenue">Mayor Ingreso (S/)</option>
                    <option value="profit">Mayor Ganancia Bruta</option>
                  </select>
                </div>
              )}
            </div>

            {itemStockView === 'zero_sales' ? (
              <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-semibold">#</th>
                      <th className="px-4 py-3 font-semibold">SKU</th>
                      <th className="px-4 py-3 font-semibold">Producto</th>
                      <th className="px-4 py-3 font-semibold">Categoría</th>
                      <th className="px-4 py-3 font-semibold text-right">Precio Venta</th>
                      <th className="px-4 py-3 font-semibold text-right">Unidades Vendidas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {zeroSaleProducts.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                          Todos los productos activos tuvieron ventas en el periodo.
                        </td>
                      </tr>
                    ) : (
                      zeroSaleProducts.slice(0, 150).map((p, idx) => (
                        <tr key={p.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-mono text-slate-400">{idx + 1}</td>
                          <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                            {p.internalCode}
                          </td>
                          <td className="px-4 py-2.5 text-slate-900">{p.name}</td>
                          <td className="px-4 py-2.5 text-slate-600">{p.categoryName || '—'}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {formatPEN(p.salePrice)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-amber-700 font-semibold">
                            0
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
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
                      <th className="px-4 py-3 font-semibold text-right">Ganancia</th>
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
                          <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                            {it.productCode}
                          </td>
                          <td className="px-4 py-2.5 text-slate-900">{it.productName}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                            {it.unitsSold}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {formatPEN(it.revenue)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                            {formatPEN(it.realCost)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {formatPEN(it.profit)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {it.marginPct.toFixed(1)}%
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: INVERSIÓN Y GANANCIA */}
        {tab === 'investment' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Capital Invertido en Stock Actual</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {formatPEN(investmentAnalysis.stockInvestedTotal)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Potencial venta: {formatPEN(investmentAnalysis.stockRetailTotal)} (
                  +{formatPEN(investmentAnalysis.stockPotentialProfit)})
                </p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Inversión en Compras ({periodLabel})</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-800">
                  {formatPEN(investmentAnalysis.purchasesLandedTotal)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {filteredPurchases.length} ingresos con gastos aterrizados
                </p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Ingresos y Costo Vendido</p>
                <p className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900">
                  {formatPEN(investmentAnalysis.periodRevenue)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Costo recuperado: {formatPEN(investmentAnalysis.periodCogs)}
                </p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Ganancia Bruta Real / ROI</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  {formatPEN(investmentAnalysis.periodProfit)}
                </p>
                <p className="text-[11px] text-slate-600 mt-1 font-mono">
                  Margen {investmentAnalysis.periodMarginPct.toFixed(1)}% · ROI{' '}
                  {investmentAnalysis.roiPct.toFixed(1)}%
                </p>
              </div>
            </div>

            <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900">
                  Análisis de Capital Invertido y Rentabilidad por Producto
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  {investmentAnalysis.rows.length} productos
                </span>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">SKU</th>
                    <th className="px-4 py-3 font-semibold">Producto</th>
                    <th className="px-4 py-3 font-semibold text-right">Stock</th>
                    <th className="px-4 py-3 font-semibold text-right">Inv. en Stock</th>
                    <th className="px-4 py-3 font-semibold text-right">Unid. Vend.</th>
                    <th className="px-4 py-3 font-semibold text-right">Ingresos</th>
                    <th className="px-4 py-3 font-semibold text-right">Costo Vendido</th>
                    <th className="px-4 py-3 font-semibold text-right">Ganancia</th>
                    <th className="px-4 py-3 font-semibold text-right">Margen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {investmentAnalysis.rows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                        No hay registros de inversión o ventas para los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    investmentAnalysis.rows.slice(0, 150).map((r) => (
                      <tr key={r.productId} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                          {r.productCode}
                        </td>
                        <td className="px-4 py-2.5 text-slate-900 truncate max-w-[220px]">
                          {r.productName}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">{r.currentStock}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                          {formatPEN(r.stockCapitalInvested)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">{r.unitsSold}</td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {formatPEN(r.salesRevenue)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                          {formatPEN(r.cogsInvested)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono font-semibold ${
                            r.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {formatPEN(r.grossProfit)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                          {r.marginPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: CAJEROS Y COMPRAS */}
        {tab === 'purchases_cash' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Total Compras Aterrizadas</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {formatPEN(purchasesTotals.total)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {filteredPurchases.length} ingresos confirmados
                </p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Mercadería Base + Gastos Prorrateados</p>
                <p className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-800">
                  {formatPEN(purchasesTotals.goods)} + {formatPEN(purchasesTotals.extra)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Flete, aduanas, estiba y desaduanaje
                </p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Turnos de Caja Auditados</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {filteredSessions.length}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {
                    filteredSessions.filter(
                      (s) => s.status === 'closed' && Math.abs(s.differenceAmount) >= 0.01
                    ).length
                  }{' '}
                  con descuadre
                </p>
              </div>
            </div>

            {/* Ranking de Cajeros por Ventas */}
            <div className={`bg-white border border-slate-200 ${radiusClass} p-5 space-y-4`}>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                    <Award className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Ranking de Cajeros por Ventas ({periodLabel})
                    </h2>
                    <p className="text-xs text-slate-500">
                      {cashierRanking.rows.length} cajeros · {cashierRanking.totalSalesCountAll}{' '}
                      ventas · Total {formatPEN(cashierRanking.totalRevenueAll)}
                      {cashierRanking.rows[0] && cashierRanking.rows[0].salesTotal > 0
                        ? ` · Líder: ${cashierRanking.rows[0].name} (${formatPEN(
                            cashierRanking.rows[0].salesTotal
                          )})`
                        : ''}
                    </p>
                  </div>
                </div>
                {canExport && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={cashierRanking.rows.length === 0 || exportingExcel || loadingPeriod}
                      onClick={() => void handleExportCashierRankingExcel()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-45"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Ranking Excel (.xlsx)
                    </button>
                    <button
                      type="button"
                      disabled={cashierRanking.rows.length === 0 || loadingPeriod}
                      onClick={() => setRankingPdfOpen(true)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg cursor-pointer disabled:opacity-45 ${accent.primaryBtn}`}
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Exportar Ranking PDF
                    </button>
                  </div>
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
                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {row.name}
                                {isTop ? ' · Mayor venta' : ''}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500">
                                {row.salesCount} ventas · {row.sessionsCount}{' '}
                                {row.sessionsCount === 1 ? 'turno' : 'turnos'}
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
                            className={`h-full rounded-full ${getShareBarWidthClass(row.sharePct)} ${
                              rankNum === 1 ? 'bg-slate-900' : 'bg-emerald-600'
                            }`}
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
                <span className="text-[11px] font-mono text-slate-500">
                  {filteredSessions.length} turnos
                </span>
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
                      <td className="px-4 py-2.5 font-mono text-slate-500">
                        {formatLimaDateTime(cs.openedAt)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {formatPEN(cs.salesTotal)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {formatPEN(cs.expectedCash)}
                      </td>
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

        {/* TAB 5: STOCK MÍNIMO Y STOCK 0 */}
        {tab === 'stock_alerts' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Total Alertas Críticas</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {stockAlertsData.allCriticalCount}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">Stock agotado + stock mínimo</p>
              </div>
              <div className={`bg-white border border-red-200 ${radiusClass} p-4`}>
                <p className="text-xs text-red-700 font-medium">Productos con Stock 0</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-red-700">
                  {stockAlertsData.zeroCount}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">Agotados / sin saldo</p>
              </div>
              <div className={`bg-white border border-amber-200 ${radiusClass} p-4`}>
                <p className="text-xs text-amber-800 font-medium">Productos en Stock Mínimo</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-700">
                  {stockAlertsData.lowCount}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">Con saldo ≤ umbral mínimo</p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Inversión Estimada Reposición</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {formatPEN(stockAlertsData.restockEstimatedTotal)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">Para cubrir el stock mínimo</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[
                { id: 'all_critical', label: `Todos (${stockAlertsData.allCriticalCount})` },
                { id: 'zero', label: `Solo Stock 0 (${stockAlertsData.zeroCount})` },
                { id: 'low', label: `Solo Stock Mínimo (${stockAlertsData.lowCount})` },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStockAlertMode(opt.id as 'all_critical' | 'zero' | 'low')}
                  className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                    stockAlertMode === opt.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Estado</th>
                    <th className="px-4 py-3 font-semibold">Sede / Almacén</th>
                    <th className="px-4 py-3 font-semibold">SKU</th>
                    <th className="px-4 py-3 font-semibold">Producto</th>
                    <th className="px-4 py-3 font-semibold text-right">Stock Actual</th>
                    <th className="px-4 py-3 font-semibold text-right">Mínimo</th>
                    <th className="px-4 py-3 font-semibold text-right">Sugerido Rep.</th>
                    <th className="px-4 py-3 font-semibold text-right">Costo Est.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {stockAlertsData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        Sin alertas de stock mínimo o 0 para los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    stockAlertsData.rows.slice(0, 200).map((r) => (
                      <tr key={r.key} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded font-semibold text-[11px] ${
                              r.severity === 'zero'
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {r.severity === 'zero' ? 'STOCK 0' : 'MÍNIMO'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">
                          {r.branchCode} · {r.warehouseLabel}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                          {r.productCode}
                        </td>
                        <td className="px-4 py-2.5 text-slate-900">{r.productName}</td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono font-bold ${
                            r.quantity <= 0 ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          {r.quantity}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                          {r.minStock}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-800">
                          +{r.suggestedUnits}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                          {formatPEN(r.restockCost)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 6: KÁRDEX VALORIZADO */}
        {tab === 'kardex' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Valorización Total en Almacenes</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  {formatPEN(totalInventoryValuation)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {filteredBalances.length} registros de saldo activos
                </p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Movimientos Kárdex Filtrados</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {filteredMovements.length}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Entradas, salidas, compras y traslados
                </p>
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
                <h2 className="text-xs font-semibold text-slate-900">
                  Historial Kárdex Valorizado
                </h2>
                <span className="text-[11px] text-slate-500">
                  Mostrando hasta 150 movimientos recientes
                </span>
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
                        <td className="px-4 py-2 font-mono text-slate-500">
                          {formatLimaDateTime(m.createdAt)}
                        </td>
                        <td className="px-4 py-2 font-mono text-slate-700">{m.warehouseCode}</td>
                        <td className="px-4 py-2">
                          <p className="font-medium text-slate-900 truncate max-w-[220px]">
                            {m.productName}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {m.productCode} · {m.notes}
                          </p>
                        </td>
                        <td className="px-4 py-2 text-slate-700">
                          {INVENTORY_MOVEMENT_LABELS[m.movementType] ?? m.movementType}
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-mono font-semibold ${
                            m.quantityDelta >= 0 ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-800">
                          {m.newQuantity}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-600">
                          {formatPEN(m.unitCost)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900">
                          {formatPEN(movValue)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 7: VALIDADOR DE CONSISTENCIA SUNAT */}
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
                  Verifica que todas las Boletas y Facturas tengan registro electrónico PSE y
                  correlativos continuos por serie.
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
                  <p className="text-xs text-slate-500 py-3">
                    Todas las ventas fiscales tienen documento PSE.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
                    {sunatValidation.missingPse.map((s) => (
                      <li key={s.id} className="py-2 flex justify-between">
                        <span className="font-mono font-semibold text-slate-900">
                          {s.fullNumber}
                        </span>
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
                  <p className="text-xs text-slate-500 py-3">
                    Sin comprobantes pendientes de transmisión.
                  </p>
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
                  <p className="text-xs text-slate-500 py-3">
                    Secuencia numérica continua sin huecos.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
                    {sunatValidation.correlativeGaps.map((g, i) => (
                      <li key={i} className="py-2 flex justify-between font-mono">
                        <span>
                          {g.series}-{String(g.missingCorrelative).padStart(8, '0')}
                        </span>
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
                    downloadRankingReportPdf({
                      headerSubtitle,
                      branchLabel: branchFilter === 'ALL' ? 'Todas las sedes' : branchFilter,
                      periodLabel,
                      cashierLabel:
                        cashierFilter === 'ALL'
                          ? 'Todos'
                          : distinctCashiers.find((c) => c.uid === cashierFilter)?.name ??
                            cashierFilter,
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

            <div className="space-y-6 text-slate-900">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pb-5 border-b border-slate-200">
                <div>
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    {headerSubtitle}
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
                  <p>Periodo: {periodLabel}</p>
                  <p>
                    Cajero:{' '}
                    {cashierFilter === 'ALL'
                      ? 'Todos'
                      : distinctCashiers.find((c) => c.uid === cashierFilter)?.name ??
                        cashierFilter}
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
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {row.name}
                            </p>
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
                          className={`h-full rounded-full ${getShareBarWidthClass(row.sharePct)} ${
                            rankNum === 1 ? 'bg-slate-900' : 'bg-emerald-600'
                          }`}
                        />
                      </div>

                      <div className="grid grid-cols-4 gap-2 text-[11px] pt-1 border-t border-slate-100">
                        <div>
                          <p className="text-slate-500">Ticket</p>
                          <p className="font-mono font-semibold text-slate-900">
                            {formatPEN(row.avgTicket)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Efectivo</p>
                          <p className="font-mono font-semibold text-slate-900">
                            {formatPEN(row.cashTotal)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Digital</p>
                          <p className="font-mono font-semibold text-slate-900">
                            {formatPEN(row.digitalTotal)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Tarjeta</p>
                          <p className="font-mono font-semibold text-slate-900">
                            {formatPEN(row.cardTotal)}
                          </p>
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
