import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Boxes,
  Calculator,
  Calendar,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Landmark,
  Loader2,
  PackageSearch,
  PiggyBank,
  Printer,
  ReceiptText,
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
import { buildCatalogScopeKey, loadPosCatalogCache } from '../lib/posCatalogCache.ts';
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
  MULTI_RUC_BRANCH_PRESETS,
  PAYMENT_METHOD_OPTIONS,
  SUNAT_DOC_STATUS_LABELS,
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
  | 'accounting'
  | 'sunat_audit';

type AccountingSubTab = 'ventas_ple' | 'compras_ple' | 'igv_resumen' | 'pagos';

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
  const { profile, can, canViewSection } = useAuth();
  const { companySettings, accent, radiusClass } = useUiSettings();
  const isAdmin = Boolean(profile?.isSuperAdmin);
  const canExport = isAdmin || can('reportes', 'exportar');

  const visibleReportTabIds = useMemo<ReportTab[]>(() => {
    const all: ReportTab[] = [
      'profit',
      'items',
      'investment',
      'purchases_cash',
      'stock_alerts',
      'kardex',
      'accounting',
      'sunat_audit',
    ];
    return all.filter((id) => canViewSection('reports', id));
  }, [canViewSection]);

  const [tab, setTab] = useState<ReportTab>(() => visibleReportTabIds[0] ?? 'profit');

  useEffect(() => {
    if (visibleReportTabIds.length > 0 && !visibleReportTabIds.includes(tab)) {
      setTab(visibleReportTabIds[0]);
    }
  }, [visibleReportTabIds, tab]);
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
  const [accountingSubTab, setAccountingSubTab] = useState<AccountingSubTab>('ventas_ple');
  const [accountingSalesScope, setAccountingSalesScope] = useState<'sunat_only' | 'all'>('sunat_only');
  const [exportingExcel, setExportingExcel] = useState(false);
  const [rankingPdfOpen, setRankingPdfOpen] = useState(false);
  const [periodData, setPeriodData] = useState<ReportPeriodFetchResult | null>(null);
  const [loadingPeriod, setLoadingPeriod] = useState(false);
  const [periodError, setPeriodError] = useState<string | null>(null);

  const [catalogSnapshot, setCatalogSnapshot] = useState<ReportCatalogSnapshot | null>(null);
  const [cachedCatalogProducts, setCachedCatalogProducts] = useState<Product[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const hasDateRangeFilter = Boolean(fromDate || toDate);
  const needsFullCatalog =
    tab === 'items' || tab === 'investment' || tab === 'stock_alerts' || tab === 'kardex';

  // Hidratación gratuita desde caché local (0 lecturas a Firestore)
  useEffect(() => {
    if (!profile) return;
    const scopeKey = buildCatalogScopeKey(isAdmin, profile.branchScope ?? []);
    let cancelled = false;
    void loadPosCatalogCache(scopeKey)
      .then((rec) => {
        if (!cancelled && rec?.products?.length) {
          setCachedCatalogProducts(rec.products);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [profile?.uid, isAdmin, profile?.branchScope]);

  const runReportPeriodQuery = async () => {
    if (fromDate && toDate && fromDate > toDate) {
      setPeriodData(null);
      setPeriodError('La fecha "Desde" no puede ser mayor que "Hasta".');
      return;
    }
    const today = getLimaTodayKey();
    const effectiveFrom = fromDate || toDate || today;
    const effectiveTo = toDate || fromDate || today;
    if (!fromDate && !toDate) {
      setDatePreset('today');
      setFromDate(effectiveFrom);
      setToDate(effectiveTo);
    }
    setLoadingPeriod(true);
    setPeriodError(null);
    try {
      const res = await fetchReportPeriodData({
        isAdminUser: isAdmin,
        branchScope: profile?.branchScope ?? [],
        branchFilter,
        fromDate: effectiveFrom,
        toDate: effectiveTo,
      });
      setPeriodData(res);
    } catch (err) {
      setPeriodError(extractReadableError(err));
    } finally {
      setLoadingPeriod(false);
    }
  };

  const runFullCatalogQuery = async () => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      const res = await fetchAllCatalogAndBalancesForReport({
        isAdminUser: isAdmin,
        branchScope: profile?.branchScope ?? [],
        branchFilter,
      });
      setCatalogSnapshot(res);
    } catch (err) {
      setCatalogError(extractReadableError(err));
    } finally {
      setLoadingCatalog(false);
    }
  };

  const activeSales = periodData ? periodData.sales : sales;
  const activePurchases = periodData ? periodData.purchases : purchases;
  const activeCashSessions = periodData ? periodData.cashSessions : cashSessions;
  const activeMovements = periodData ? periodData.movements : movements;
  const activeSunatDocuments = periodData ? periodData.sunatDocuments : sunatDocuments;
  const activeProducts = catalogSnapshot
    ? catalogSnapshot.products
    : products.length > 0
      ? products
      : cachedCatalogProducts;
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

  const branchMetaByCode = useMemo(() => {
    const map = new Map<
      string,
      { code: string; businessName: string; tradeName: string; ruc: string }
    >();
    for (const preset of MULTI_RUC_BRANCH_PRESETS) {
      map.set(preset.code, {
        code: preset.code,
        businessName: preset.businessName,
        tradeName: preset.tradeName,
        ruc: preset.ruc,
      });
    }
    for (const b of branches) {
      const preset = map.get(b.code);
      const resolved = resolveBranchFiscalCompany(b, {
        ...companySettings,
        updatedByUid: profile?.uid || '',
      });
      const cleanRuc = (b.ruc || '').replace(/\D/g, '');
      map.set(b.code, {
        code: b.code,
        businessName:
          (b.businessName || '').trim() ||
          preset?.businessName ||
          resolved.businessName,
        tradeName:
          (b.tradeName || '').trim() ||
          preset?.tradeName ||
          (b.name || '').trim() ||
          resolved.tradeName,
        ruc: /^\d{11}$/.test(cleanRuc) ? cleanRuc : preset?.ruc || resolved.ruc,
      });
    }
    return map;
  }, [branches, companySettings, profile?.uid]);

  const getBranchBusinessLabel = (code?: string | null): string => {
    const clean = (code || '').trim();
    if (!clean) return '—';
    if (clean === 'ALL') return 'Todas las empresas / sedes';
    if (clean === 'GLOBAL') return 'Catálogo Global';
    const meta = branchMetaByCode.get(clean);
    return meta?.businessName || meta?.tradeName || clean;
  };

  const getBranchWithCode = (code?: string | null): string => {
    const clean = (code || '').trim();
    if (!clean) return '—';
    if (clean === 'ALL') return 'Todas las empresas / sedes';
    if (clean === 'GLOBAL') return 'Catálogo Global';
    const meta = branchMetaByCode.get(clean);
    const label = meta?.businessName || meta?.tradeName;
    return label ? `${label} (${clean})` : clean;
  };

  const getBranchRuc = (code?: string | null, fallbackRuc?: string | null): string => {
    const direct = (fallbackRuc || '').replace(/\D/g, '');
    if (/^\d{11}$/.test(direct)) return direct;
    const clean = (code || '').trim();
    return branchMetaByCode.get(clean)?.ruc || companySettings.ruc;
  };

  const branchLabel =
    branchFilter === 'ALL'
      ? 'Todas las empresas / sedes autorizadas'
      : getBranchWithCode(branchFilter);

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

  // 1. VENTAS DEL DÍA / PERIODO (Solo Ventas; las utilidades se revisan en Inversión y Ganancia)
  const completedSalesFiltered = useMemo(() => {
    return activeSales.filter((s) => {
      if (s.status !== 'completed') return false;
      if (branchFilter !== 'ALL' && s.branchCode !== branchFilter) return false;
      if (tab === 'profit' && docTypeFilter !== 'ALL' && s.documentType !== docTypeFilter) return false;
      if (tab === 'profit' && cashierFilter !== 'ALL' && s.cashierUid !== cashierFilter) return false;
      if (!inDateRange(s.createdAt)) return false;
      if (searchTerm.trim() && tab === 'profit') {
        const q = searchTerm.trim().toLowerCase();
        const branchName = getBranchBusinessLabel(s.branchCode).toLowerCase();
        return (
          s.fullNumber.toLowerCase().includes(q) ||
          s.customerName.toLowerCase().includes(q) ||
          s.cashierName.toLowerCase().includes(q) ||
          s.documentType.toLowerCase().includes(q) ||
          s.branchCode.toLowerCase().includes(q) ||
          branchName.includes(q)
        );
      }
      return true;
    });
  }, [activeSales, branchFilter, docTypeFilter, cashierFilter, tab, fromDate, toDate, searchTerm, branchMetaByCode]);

  const formatSalePaymentsSummary = (sale: SaleRecord): string => {
    if (!sale.payments || sale.payments.length === 0) return '—';
    return sale.payments
      .map((p) => {
        const opt = PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method);
        return `${opt?.label ?? p.method}: S/ ${Number(p.amount || 0).toFixed(2)}`;
      })
      .join(' · ');
  };

  const dailySalesSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        dateKey: string;
        salesCount: number;
        fiscalCount: number;
        ticketCount: number;
        revenue: number;
      }
    >();
    for (const sale of completedSalesFiltered) {
      const dateKey = toLimaDateKey(sale.createdAt) || 'Sin fecha';
      const prev = map.get(dateKey) ?? {
        dateKey,
        salesCount: 0,
        fiscalCount: 0,
        ticketCount: 0,
        revenue: 0,
      };
      prev.salesCount += 1;
      if (sale.documentType === 'ticket') {
        prev.ticketCount += 1;
      } else {
        prev.fiscalCount += 1;
      }
      prev.revenue = Math.round((prev.revenue + sale.total) * 100) / 100;
      map.set(dateKey, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  }, [completedSalesFiltered]);

  const salesOnlyTotals = useMemo(() => {
    let revenue = 0;
    let fiscalRevenue = 0;
    let ticketRevenue = 0;
    let facturasCount = 0;
    let boletasCount = 0;
    let ticketsCount = 0;

    for (const s of completedSalesFiltered) {
      revenue += s.total;
      if (s.documentType === 'factura') {
        facturasCount += 1;
        fiscalRevenue += s.total;
      } else if (s.documentType === 'boleta') {
        boletasCount += 1;
        fiscalRevenue += s.total;
      } else {
        ticketsCount += 1;
        ticketRevenue += s.total;
      }
    }

    const r2 = (n: number) => Math.round(n * 100) / 100;
    const count = completedSalesFiltered.length;
    return {
      revenue: r2(revenue),
      avgTicket: count > 0 ? r2(revenue / count) : 0,
      fiscalRevenue: r2(fiscalRevenue),
      ticketRevenue: r2(ticketRevenue),
      facturasCount,
      boletasCount,
      ticketsCount,
    };
  }, [completedSalesFiltered]);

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

  // 7. CONTABILIDAD / CONTADOR (SUNAT 14.1, 8.1, IGV MENSUAL Y CONCILIACIÓN DE PAGOS)
  const accountingData = useMemo(() => {
    const q = tab === 'accounting' ? searchTerm.trim().toLowerCase() : '';
    const sunatDocBySaleId = new Map<string, SunatDocumentRecord>();
    for (const d of activeSunatDocuments) {
      if (d.documentType !== 'nota_credito') {
        sunatDocBySaleId.set(d.saleId, d);
      }
    }

    const r2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
    const toSunatDocCode = (docType: 'factura' | 'boleta' | 'ticket' | 'nota_credito') =>
      docType === 'factura' ? '01' : docType === 'boleta' ? '03' : docType === 'nota_credito' ? '07' : '00';
    const toIdentityCode = (docType: string, docNumber: string) => {
      if (docType === 'ruc' || /^\d{11}$/.test(docNumber)) return '6';
      if (docType === 'dni' || /^\d{8}$/.test(docNumber)) return '1';
      return '-';
    };

    type AccountingSaleRow = {
      id: string;
      sortMs: number;
      dateKey: string;
      monthKey: string;
      dateTimeLabel: string;
      branchCode: string;
      emitterBusinessName: string;
      emitterRuc: string;
      sunatTypeCode: string;
      docLabel: string;
      series: string;
      correlative: string;
      fullNumber: string;
      customerDocCode: string;
      customerDocNumber: string;
      customerName: string;
      baseImponible: number;
      igv: number;
      cardSurcharge: number;
      total: number;
      statusLabel: string;
      isVoided: boolean;
      isCreditNote: boolean;
      isTicket: boolean;
      pseStatusLabel: string;
      referenceDoc: string;
      paymentSummary: string;
    };

    const salesLedgerAll: AccountingSaleRow[] = [];

    for (const s of activeSales) {
      if (branchFilter !== 'ALL' && s.branchCode !== branchFilter) continue;
      if (!inDateRange(s.createdAt)) continue;
      const isTicket = s.documentType === 'ticket';
      if (accountingSalesScope === 'sunat_only' && isTicket) continue;

      if (
        q &&
        !s.fullNumber.toLowerCase().includes(q) &&
        !s.customerName.toLowerCase().includes(q) &&
        !s.customerDocNumber.toLowerCase().includes(q) &&
        !s.branchCode.toLowerCase().includes(q)
      ) {
        continue;
      }

      const sunatDoc = sunatDocBySaleId.get(s.id);
      const isVoided = s.status === 'voided';
      const total = isVoided ? 0 : r2(s.total);
      const igv = isVoided ? 0 : r2(s.taxTotal || total - total / 1.18);
      const baseImponible = isVoided ? 0 : r2(total - igv);
      const cardSurcharge = isVoided ? 0 : r2(s.cardSurcharge ?? 0);
      const dateKey = toLimaDateKey(s.createdAt) || 'Sin fecha';
      const paySummary = s.payments
        .map((p) => {
          const opt = PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method);
          return `${opt?.label ?? p.method}: S/ ${r2(p.amount).toFixed(2)}`;
        })
        .join(' | ');

      const emitterRuc = getBranchRuc(s.branchCode, s.emitterRuc);
      const emitterBusinessName =
        (s.emitterBusinessName || '').trim() || getBranchBusinessLabel(s.branchCode);

      salesLedgerAll.push({
        id: `sale_${s.id}`,
        sortMs: s.createdAt?.toMillis?.() ?? 0,
        dateKey,
        monthKey: dateKey.slice(0, 7),
        dateTimeLabel: formatLimaDateTime(s.createdAt),
        branchCode: s.branchCode,
        emitterBusinessName,
        emitterRuc,
        sunatTypeCode: toSunatDocCode(s.documentType),
        docLabel:
          s.documentType === 'factura'
            ? 'Factura'
            : s.documentType === 'boleta'
              ? 'Boleta'
              : 'Ticket Int.',
        series: s.series,
        correlative: String(s.correlative).padStart(8, '0'),
        fullNumber: s.fullNumber,
        customerDocCode: toIdentityCode(s.customerDocType, s.customerDocNumber),
        customerDocNumber: s.customerDocNumber || '00000000',
        customerName: s.customerName || 'Clientes Varios',
        baseImponible,
        igv,
        cardSurcharge,
        total,
        statusLabel: isVoided ? 'ANULADO' : 'EMITIDO',
        isVoided,
        isCreditNote: false,
        isTicket,
        pseStatusLabel: isTicket
          ? 'Interno'
          : sunatDoc
            ? SUNAT_DOC_STATUS_LABELS[sunatDoc.pseStatus] ?? sunatDoc.pseStatus
            : 'Sin registro PSE',
        referenceDoc: isVoided ? s.voidReason || 'Anulada' : '—',
        paymentSummary: paySummary || '—',
      });
    }

    for (const nc of activeSunatDocuments) {
      if (nc.documentType !== 'nota_credito') continue;
      if (branchFilter !== 'ALL' && nc.branchCode !== branchFilter) continue;
      if (!inDateRange(nc.createdAt)) continue;
      if (
        q &&
        !nc.fullNumber.toLowerCase().includes(q) &&
        !nc.customerName.toLowerCase().includes(q) &&
        !nc.customerDocNumber.toLowerCase().includes(q) &&
        !nc.relatedFullNumber.toLowerCase().includes(q)
      ) {
        continue;
      }

      const absTotal = r2(Math.abs(nc.total));
      const absIgv = r2(Math.abs(nc.taxTotal || absTotal - absTotal / 1.18));
      const absBase = r2(absTotal - absIgv);
      const dateKey = toLimaDateKey(nc.createdAt) || 'Sin fecha';
      const emitterRuc = getBranchRuc(nc.branchCode, nc.emitterRuc);
      const emitterBusinessName =
        (nc.emitterBusinessName || '').trim() || getBranchBusinessLabel(nc.branchCode);

      salesLedgerAll.push({
        id: `nc_${nc.id}`,
        sortMs: nc.createdAt?.toMillis?.() ?? 0,
        dateKey,
        monthKey: dateKey.slice(0, 7),
        dateTimeLabel: formatLimaDateTime(nc.createdAt),
        branchCode: nc.branchCode,
        emitterBusinessName,
        emitterRuc,
        sunatTypeCode: '07',
        docLabel: 'Nota Crédito',
        series: nc.series,
        correlative: String(nc.correlative).padStart(8, '0'),
        fullNumber: nc.fullNumber,
        customerDocCode: toIdentityCode(nc.customerDocType, nc.customerDocNumber),
        customerDocNumber: nc.customerDocNumber || '00000000',
        customerName: nc.customerName || 'Clientes Varios',
        baseImponible: -absBase,
        igv: -absIgv,
        cardSurcharge: 0,
        total: -absTotal,
        statusLabel: 'NOTA CRÉDITO',
        isVoided: false,
        isCreditNote: true,
        isTicket: false,
        pseStatusLabel: SUNAT_DOC_STATUS_LABELS[nc.pseStatus] ?? nc.pseStatus,
        referenceDoc: nc.relatedFullNumber
          ? `${nc.relatedFullNumber}${nc.creditNoteReason ? ` · ${nc.creditNoteReason}` : ''}`
          : nc.creditNoteReason || '—',
        paymentSummary: 'Nota de Crédito',
      });
    }

    salesLedgerAll.sort((a, b) => b.sortMs - a.sortMs);

    const salesSummary = {
      countTotal: salesLedgerAll.length,
      facturasCount: salesLedgerAll.filter((r) => r.sunatTypeCode === '01' && !r.isVoided).length,
      boletasCount: salesLedgerAll.filter((r) => r.sunatTypeCode === '03' && !r.isVoided).length,
      ticketsCount: salesLedgerAll.filter((r) => r.isTicket && !r.isVoided).length,
      creditNotesCount: salesLedgerAll.filter((r) => r.isCreditNote).length,
      voidedCount: salesLedgerAll.filter((r) => r.isVoided).length,
      netBase: r2(salesLedgerAll.reduce((a, r) => a + r.baseImponible, 0)),
      netIgv: r2(salesLedgerAll.reduce((a, r) => a + r.igv, 0)),
      netCardSurcharge: r2(salesLedgerAll.reduce((a, r) => a + r.cardSurcharge, 0)),
      netTotal: r2(salesLedgerAll.reduce((a, r) => a + r.total, 0)),
    };

    // Registro de Compras 8.1 (excluye anuladas)
    const purchaseLedger = filteredPurchases.map((p) => {
      const dateKey = toLimaDateKey(p.createdAt) || 'Sin fecha';
      const sunatTypeCode =
        p.documentType === 'factura'
          ? '01'
          : p.documentType === 'boleta'
            ? '03'
            : p.documentType === 'dua'
              ? '50'
              : '91';
      const docLabel =
        p.documentType === 'factura'
          ? 'Factura (IGV)'
          : p.documentType === 'boleta'
            ? 'Boleta (Sin CF)'
            : p.documentType === 'dua'
              ? 'DUA Importación'
              : 'Invoice Ext.';

      const invoicePen = r2(p.subtotalGoodsPen);
      const hasTaxCredit = p.documentType === 'factura';
      const baseImponible = hasTaxCredit ? r2(invoicePen / 1.18) : invoicePen;
      const igvCredito = hasTaxCredit ? r2(invoicePen - baseImponible) : 0;

      return {
        id: p.id,
        dateKey,
        monthKey: dateKey.slice(0, 7),
        dateTimeLabel: formatLimaDateTime(p.createdAt),
        code: p.code,
        branchCode: p.branchCode,
        buyerBusinessName: getBranchBusinessLabel(p.branchCode),
        buyerRuc: getBranchRuc(p.branchCode),
        purchaseType: p.purchaseType,
        sunatTypeCode,
        docLabel,
        documentNumber: p.documentNumber || p.code,
        supplierDocNumber: p.supplierDocNumber || '—',
        supplierName: p.supplierName,
        currency: p.currency,
        exchangeRate: p.exchangeRate,
        baseImponible,
        igvCredito,
        extraCostsPen: r2(p.extraCostsTotalPen),
        totalInvoicePen: invoicePen,
        totalLandedPen: r2(p.totalLandedPen),
        hasTaxCredit,
      };
    });

    const purchasesAccountingSummary = {
      count: purchaseLedger.length,
      facturaCount: purchaseLedger.filter((r) => r.hasTaxCredit).length,
      baseTotal: r2(purchaseLedger.reduce((a, r) => a + r.baseImponible, 0)),
      igvCreditoTotal: r2(purchaseLedger.reduce((a, r) => a + r.igvCredito, 0)),
      extraCostsTotal: r2(purchaseLedger.reduce((a, r) => a + r.extraCostsPen, 0)),
      totalLanded: r2(purchaseLedger.reduce((a, r) => a + r.totalLandedPen, 0)),
    };

    // Resumen Mensual IGV (Ventas Fiscales 01/03 - NC 07 vs Compras con Crédito Fiscal)
    const monthlyMap = new Map<
      string,
      {
        monthKey: string;
        fiscalDocsCount: number;
        voidedCount: number;
        ncCount: number;
        ventasGravadas: number;
        igvDebito: number;
        ventasTotalFiscal: number;
        comprasBase: number;
        igvCredito: number;
        igvNeto: number;
      }
    >();

    for (const s of activeSales) {
      if (branchFilter !== 'ALL' && s.branchCode !== branchFilter) continue;
      if (!inDateRange(s.createdAt)) continue;
      if (s.documentType === 'ticket') continue;
      const dateKey = toLimaDateKey(s.createdAt) || 'Sin fecha';
      const mKey = dateKey.slice(0, 7);
      const prev = monthlyMap.get(mKey) ?? {
        monthKey: mKey,
        fiscalDocsCount: 0,
        voidedCount: 0,
        ncCount: 0,
        ventasGravadas: 0,
        igvDebito: 0,
        ventasTotalFiscal: 0,
        comprasBase: 0,
        igvCredito: 0,
        igvNeto: 0,
      };
      if (s.status === 'voided') {
        prev.voidedCount += 1;
      } else {
        prev.fiscalDocsCount += 1;
        const tot = r2(s.total);
        const igv = r2(s.taxTotal || tot - tot / 1.18);
        const base = r2(tot - igv);
        prev.ventasGravadas = r2(prev.ventasGravadas + base);
        prev.igvDebito = r2(prev.igvDebito + igv);
        prev.ventasTotalFiscal = r2(prev.ventasTotalFiscal + tot);
      }
      monthlyMap.set(mKey, prev);
    }

    for (const nc of activeSunatDocuments) {
      if (nc.documentType !== 'nota_credito') continue;
      if (branchFilter !== 'ALL' && nc.branchCode !== branchFilter) continue;
      if (!inDateRange(nc.createdAt)) continue;
      const mKey = (toLimaDateKey(nc.createdAt) || 'Sin fecha').slice(0, 7);
      const prev = monthlyMap.get(mKey) ?? {
        monthKey: mKey,
        fiscalDocsCount: 0,
        voidedCount: 0,
        ncCount: 0,
        ventasGravadas: 0,
        igvDebito: 0,
        ventasTotalFiscal: 0,
        comprasBase: 0,
        igvCredito: 0,
        igvNeto: 0,
      };
      const absTot = r2(Math.abs(nc.total));
      const absIgv = r2(Math.abs(nc.taxTotal || absTot - absTot / 1.18));
      const absBase = r2(absTot - absIgv);
      prev.ncCount += 1;
      prev.ventasGravadas = r2(prev.ventasGravadas - absBase);
      prev.igvDebito = r2(prev.igvDebito - absIgv);
      prev.ventasTotalFiscal = r2(prev.ventasTotalFiscal - absTot);
      monthlyMap.set(mKey, prev);
    }

    for (const pr of purchaseLedger) {
      const mKey = pr.monthKey;
      const prev = monthlyMap.get(mKey) ?? {
        monthKey: mKey,
        fiscalDocsCount: 0,
        voidedCount: 0,
        ncCount: 0,
        ventasGravadas: 0,
        igvDebito: 0,
        ventasTotalFiscal: 0,
        comprasBase: 0,
        igvCredito: 0,
        igvNeto: 0,
      };
      if (pr.hasTaxCredit) {
        prev.comprasBase = r2(prev.comprasBase + pr.baseImponible);
        prev.igvCredito = r2(prev.igvCredito + pr.igvCredito);
      }
      monthlyMap.set(mKey, prev);
    }

    const monthlyIgvRows = Array.from(monthlyMap.values())
      .map((row) => ({
        ...row,
        igvNeto: r2(row.igvDebito - row.igvCredito),
      }))
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));

    const igvTotals = {
      ventasGravadas: r2(monthlyIgvRows.reduce((a, r) => a + r.ventasGravadas, 0)),
      igvDebito: r2(monthlyIgvRows.reduce((a, r) => a + r.igvDebito, 0)),
      comprasBase: r2(monthlyIgvRows.reduce((a, r) => a + r.comprasBase, 0)),
      igvCredito: r2(monthlyIgvRows.reduce((a, r) => a + r.igvCredito, 0)),
      igvNeto: r2(monthlyIgvRows.reduce((a, r) => a + r.igvNeto, 0)),
      voidedCount: monthlyIgvRows.reduce((a, r) => a + r.voidedCount, 0),
      ncCount: monthlyIgvRows.reduce((a, r) => a + r.ncCount, 0),
    };

    // Conciliación de Medios de Pago (Caja y Bancos)
    const payMap = new Map<
      string,
      {
        methodId: string;
        label: string;
        bucket: 'cash' | 'digital' | 'card';
        opsCount: number;
        grossAmount: number;
        cardSurchargeAllocated: number;
        sharePct: number;
      }
    >();
    for (const opt of PAYMENT_METHOD_OPTIONS) {
      payMap.set(opt.id, {
        methodId: opt.id,
        label: opt.label,
        bucket: opt.bucket,
        opsCount: 0,
        grossAmount: 0,
        cardSurchargeAllocated: 0,
        sharePct: 0,
      });
    }

    let totalCollected = 0;
    let totalCardSurchargeCollected = 0;
    for (const s of activeSales) {
      if (s.status !== 'completed') continue;
      if (branchFilter !== 'ALL' && s.branchCode !== branchFilter) continue;
      if (!inDateRange(s.createdAt)) continue;
      const saleCardTotal = s.payments
        .filter((p) => p.method === 'tarjeta_debito' || p.method === 'tarjeta_credito')
        .reduce((a, p) => a + p.amount, 0);
      const saleSurcharge = r2(s.cardSurcharge ?? 0);
      totalCardSurchargeCollected = r2(totalCardSurchargeCollected + saleSurcharge);

      for (const p of s.payments) {
        const entry = payMap.get(p.method) ?? {
          methodId: p.method,
          label: p.method,
          bucket: 'digital' as const,
          opsCount: 0,
          grossAmount: 0,
          cardSurchargeAllocated: 0,
          sharePct: 0,
        };
        entry.opsCount += 1;
        entry.grossAmount = r2(entry.grossAmount + p.amount);
        totalCollected = r2(totalCollected + p.amount);
        if (
          saleSurcharge > 0 &&
          saleCardTotal > 0 &&
          (p.method === 'tarjeta_debito' || p.method === 'tarjeta_credito')
        ) {
          entry.cardSurchargeAllocated = r2(
            entry.cardSurchargeAllocated + (saleSurcharge * p.amount) / saleCardTotal
          );
        }
        payMap.set(p.method, entry);
      }
    }

    const paymentReconciliationRows = Array.from(payMap.values())
      .filter((r) => r.opsCount > 0 || r.grossAmount > 0)
      .map((r) => ({
        ...r,
        sharePct: totalCollected > 0 ? Math.round((r.grossAmount / totalCollected) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.grossAmount - a.grossAmount);

    return {
      salesLedgerAll,
      salesSummary,
      purchaseLedger,
      purchasesAccountingSummary,
      monthlyIgvRows,
      igvTotals,
      paymentReconciliationRows,
      totalCollected,
      totalCardSurchargeCollected,
    };
  }, [
    activeSales,
    activeSunatDocuments,
    filteredPurchases,
    branchFilter,
    fromDate,
    toDate,
    tab,
    searchTerm,
    accountingSalesScope,
    companySettings.ruc,
    branchMetaByCode,
  ]);

  // 8. VALIDADOR DE CONSISTENCIA SUNAT Y CORRELATIVOS
  const sunatValidation = useMemo(() => {
    const sunatBySaleId = new Map<string, SunatDocumentRecord>();
    activeSunatDocuments
      .filter((d) => d.documentType !== 'nota_credito')
      .forEach((d) => sunatBySaleId.set(d.saleId, d));

    const fiscalSales = activeSales.filter(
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
    for (const s of activeSales) {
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
  }, [activeSales, activeSunatDocuments, seriesList, branchFilter, fromDate, toDate]);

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
            { value: 'Empresa / Razón Social', fontWeight: 'bold' },
            { value: 'Sede (Ref.)', fontWeight: 'bold' },
            { value: 'RUC Emisor', fontWeight: 'bold' },
            { value: 'Cajero', fontWeight: 'bold' },
            { value: 'Cliente', fontWeight: 'bold' },
            { value: 'Medios de Pago', fontWeight: 'bold' },
            { value: 'Venta Total (S/)', fontWeight: 'bold' },
          ],
          ...completedSalesFiltered.map((sale) => [
            sale.fullNumber,
            sale.documentType.toUpperCase(),
            formatLimaDateTime(sale.createdAt),
            getBranchBusinessLabel(sale.branchCode),
            sale.branchCode,
            getBranchRuc(sale.branchCode, sale.emitterRuc),
            sale.cashierName,
            sale.customerName,
            formatSalePaymentsSummary(sale),
            sale.total,
          ]),
          [
            { value: 'TOTAL PERIODO', fontWeight: 'bold' },
            '',
            periodLabel,
            branchLabel,
            branchFilter,
            '',
            '',
            `${completedSalesFiltered.length} comprobantes`,
            '',
            { value: salesOnlyTotals.revenue, fontWeight: 'bold' },
          ],
        ];
        await writeXlsxFile(rows, { sheet: 'Ventas' }).toFile(
          `ventas_${today}.xlsx`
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
            { value: 'Empresa / Sede', fontWeight: 'bold' },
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
            getBranchWithCode(p.branchCode),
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
            { value: 'Empresa / Sede', fontWeight: 'bold' },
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
            getBranchWithCode(r.branchCode),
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
            { value: 'Empresa / Sede', fontWeight: 'bold' },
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
            getBranchWithCode(m.branchCode),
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
      } else if (tab === 'accounting') {
        const ventasSheet: SheetData = [
          [
            { value: 'Fecha Emisión (Lima)', fontWeight: 'bold' },
            { value: 'RUC Emisor', fontWeight: 'bold' },
            { value: 'Razón Social Emisor', fontWeight: 'bold' },
            { value: 'Sede (Ref.)', fontWeight: 'bold' },
            { value: 'Cod. Tabla 10', fontWeight: 'bold' },
            { value: 'Tipo Comprobante', fontWeight: 'bold' },
            { value: 'Serie', fontWeight: 'bold' },
            { value: 'Número', fontWeight: 'bold' },
            { value: 'Comprobante', fontWeight: 'bold' },
            { value: 'Cod. Doc. Cliente', fontWeight: 'bold' },
            { value: 'N° Doc. Cliente', fontWeight: 'bold' },
            { value: 'Cliente / Razón Social', fontWeight: 'bold' },
            { value: 'Op. Gravada (S/)', fontWeight: 'bold' },
            { value: 'IGV 18% (S/)', fontWeight: 'bold' },
            { value: 'Recargo Tarjeta (S/)', fontWeight: 'bold' },
            { value: 'Importe Total (S/)', fontWeight: 'bold' },
            { value: 'Estado', fontWeight: 'bold' },
            { value: 'Estado SUNAT / PSE', fontWeight: 'bold' },
            { value: 'Medio de Pago', fontWeight: 'bold' },
            { value: 'Ref. / Motivo NC o Anulación', fontWeight: 'bold' },
          ],
          ...accountingData.salesLedgerAll.map((r) => [
            r.dateTimeLabel,
            r.emitterRuc,
            r.emitterBusinessName,
            r.branchCode,
            r.sunatTypeCode,
            r.docLabel,
            r.series,
            r.correlative,
            r.fullNumber,
            r.customerDocCode,
            r.customerDocNumber,
            r.customerName,
            r.baseImponible,
            r.igv,
            r.cardSurcharge,
            r.total,
            r.statusLabel,
            r.pseStatusLabel,
            r.paymentSummary,
            r.referenceDoc,
          ]),
          [
            { value: 'TOTALES REG. VENTAS', fontWeight: 'bold' },
            '',
            branchLabel,
            branchFilter,
            '',
            `${accountingData.salesSummary.countTotal} doc.`,
            '',
            '',
            '',
            '',
            '',
            periodLabel,
            { value: accountingData.salesSummary.netBase, fontWeight: 'bold' },
            { value: accountingData.salesSummary.netIgv, fontWeight: 'bold' },
            { value: accountingData.salesSummary.netCardSurcharge, fontWeight: 'bold' },
            { value: accountingData.salesSummary.netTotal, fontWeight: 'bold' },
            '',
            '',
            '',
            '',
          ],
        ];

        const comprasSheet: SheetData = [
          [
            { value: 'Fecha (Lima)', fontWeight: 'bold' },
            { value: 'Código Interno', fontWeight: 'bold' },
            { value: 'RUC Adquirente', fontWeight: 'bold' },
            { value: 'Razón Social Adquirente', fontWeight: 'bold' },
            { value: 'Sede (Ref.)', fontWeight: 'bold' },
            { value: 'Cod. Tabla 10', fontWeight: 'bold' },
            { value: 'Tipo Comprobante', fontWeight: 'bold' },
            { value: 'N° Comprobante', fontWeight: 'bold' },
            { value: 'RUC / Doc. Proveedor', fontWeight: 'bold' },
            { value: 'Proveedor', fontWeight: 'bold' },
            { value: 'Moneda', fontWeight: 'bold' },
            { value: 'T.C.', fontWeight: 'bold' },
            { value: 'Base Imponible (S/)', fontWeight: 'bold' },
            { value: 'IGV Crédito Fiscal (S/)', fontWeight: 'bold' },
            { value: 'Gastos Aduana/Flete (S/)', fontWeight: 'bold' },
            { value: 'Total Aterrizado (S/)', fontWeight: 'bold' },
          ],
          ...accountingData.purchaseLedger.map((r) => [
            r.dateTimeLabel,
            r.code,
            r.buyerRuc,
            r.buyerBusinessName,
            r.branchCode,
            r.sunatTypeCode,
            r.docLabel,
            r.documentNumber,
            r.supplierDocNumber,
            r.supplierName,
            r.currency,
            r.exchangeRate,
            r.baseImponible,
            r.igvCredito,
            r.extraCostsPen,
            r.totalLandedPen,
          ]),
          [
            { value: 'TOTALES REG. COMPRAS', fontWeight: 'bold' },
            `${accountingData.purchasesAccountingSummary.count} compras`,
            '',
            branchLabel,
            branchFilter,
            '',
            '',
            '',
            '',
            periodLabel,
            '',
            '',
            { value: accountingData.purchasesAccountingSummary.baseTotal, fontWeight: 'bold' },
            { value: accountingData.purchasesAccountingSummary.igvCreditoTotal, fontWeight: 'bold' },
            { value: accountingData.purchasesAccountingSummary.extraCostsTotal, fontWeight: 'bold' },
            { value: accountingData.purchasesAccountingSummary.totalLanded, fontWeight: 'bold' },
          ],
        ];

        const igvSheet: SheetData = [
          [
            { value: 'Periodo (Mes)', fontWeight: 'bold' },
            { value: 'Comprobantes Fiscales', fontWeight: 'bold' },
            { value: 'Anulados', fontWeight: 'bold' },
            { value: 'Notas de Crédito', fontWeight: 'bold' },
            { value: 'Base Ventas Gravadas (S/)', fontWeight: 'bold' },
            { value: 'IGV Débito Fiscal (S/)', fontWeight: 'bold' },
            { value: 'Total Ventas Fiscales (S/)', fontWeight: 'bold' },
            { value: 'Base Compras c/ Factura (S/)', fontWeight: 'bold' },
            { value: 'IGV Crédito Fiscal (S/)', fontWeight: 'bold' },
            { value: 'IGV Neto a Pagar / Saldo (S/)', fontWeight: 'bold' },
          ],
          ...accountingData.monthlyIgvRows.map((r) => [
            r.monthKey,
            r.fiscalDocsCount,
            r.voidedCount,
            r.ncCount,
            r.ventasGravadas,
            r.igvDebito,
            r.ventasTotalFiscal,
            r.comprasBase,
            r.igvCredito,
            r.igvNeto,
          ]),
          [
            { value: 'TOTAL PERIODO', fontWeight: 'bold' },
            '',
            accountingData.igvTotals.voidedCount,
            accountingData.igvTotals.ncCount,
            { value: accountingData.igvTotals.ventasGravadas, fontWeight: 'bold' },
            { value: accountingData.igvTotals.igvDebito, fontWeight: 'bold' },
            '',
            { value: accountingData.igvTotals.comprasBase, fontWeight: 'bold' },
            { value: accountingData.igvTotals.igvCredito, fontWeight: 'bold' },
            { value: accountingData.igvTotals.igvNeto, fontWeight: 'bold' },
          ],
        ];

        const pagosSheet: SheetData = [
          [
            { value: 'Medio de Pago', fontWeight: 'bold' },
            { value: 'Operaciones', fontWeight: 'bold' },
            { value: 'Total Cobrado (S/)', fontWeight: 'bold' },
            { value: 'Recargo Tarjeta Incl. (S/)', fontWeight: 'bold' },
            { value: 'Participación (%)', fontWeight: 'bold' },
          ],
          ...accountingData.paymentReconciliationRows.map((r) => [
            r.label,
            r.opsCount,
            r.grossAmount,
            r.cardSurchargeAllocated,
            r.sharePct,
          ]),
          [
            { value: 'TOTAL COBRADO', fontWeight: 'bold' },
            '',
            { value: accountingData.totalCollected, fontWeight: 'bold' },
            { value: accountingData.totalCardSurchargeCollected, fontWeight: 'bold' },
            100,
          ],
        ];

        await writeXlsxFile(
          [
            { sheet: 'Reg_Ventas_14_1', data: ventasSheet },
            { sheet: 'Reg_Compras_8_1', data: comprasSheet },
            { sheet: 'Resumen_IGV_Mensual', data: igvSheet },
            { sheet: 'Conciliacion_Pagos', data: pagosSheet },
          ],
          {}
        ).toFile(`paquete_contable_sunat_${today}.xlsx`);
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
      const pdfRows = completedSalesFiltered.slice(0, PDF_DETAIL_ROW_LIMIT);
      const isDetailCapped = completedSalesFiltered.length > PDF_DETAIL_ROW_LIMIT;
      const topDay =
        dailySalesSummary.length > 0
          ? [...dailySalesSummary].sort((a, b) => b.revenue - a.revenue)[0]
          : null;
      downloadManagerialReportPdf({
        headerSubtitle,
        title: 'Informe Gerencial · Reporte de Ventas',
        subtitle: isDetailCapped
          ? `Totales al 100% sobre ${completedSalesFiltered.length} ventas (${periodLabel}). Se listan los primeros ${PDF_DETAIL_ROW_LIMIT} comprobantes; usa Excel (.xlsx) para el detalle completo.`
          : `Detalle de comprobantes completados (${periodLabel})`,
        metaLines: [
          `Empresa / Sede: ${branchLabel} · Periodo: ${periodLabel} · Cajero: ${cashierLabel} · Tipo: ${docTypeFilter === 'ALL' ? 'Todos' : docTypeFilter.toUpperCase()}`,
        ],
        kpis: [
          { label: 'Ventas Netas', value: formatPEN(salesOnlyTotals.revenue) },
          { label: 'Ticket Promedio', value: formatPEN(salesOnlyTotals.avgTicket) },
          {
            label: `SUNAT (${salesOnlyTotals.facturasCount}F / ${salesOnlyTotals.boletasCount}B)`,
            value: formatPEN(salesOnlyTotals.fiscalRevenue),
          },
          {
            label: `Tickets Int. (${salesOnlyTotals.ticketsCount})`,
            value: formatPEN(salesOnlyTotals.ticketRevenue),
          },
        ],
        highlights: topDay
          ? [
              {
                title: 'Día con Mayor Venta',
                primary: topDay.dateKey,
                detail: `Total vendido: ${formatPEN(topDay.revenue)} en ${topDay.salesCount} comprobantes`,
              },
              {
                title: 'Comprobantes Válidos',
                primary: `${completedSalesFiltered.length} operaciones`,
                detail: `Ticket promedio: ${formatPEN(salesOnlyTotals.avgTicket)}`,
              },
            ]
          : undefined,
        columns: [
          { header: 'Comprobante', width: 26 },
          { header: 'Fecha (Lima)', width: 30 },
          { header: 'Empresa / Sede', width: 42 },
          { header: 'Cajero', width: 25 },
          { header: 'Cliente', width: 36 },
          { header: 'Venta Total', width: 23, align: 'right' },
        ],
        rows: pdfRows.map((sale) => [
          sale.fullNumber,
          formatLimaDateTime(sale.createdAt),
          getBranchWithCode(sale.branchCode),
          sale.cashierName,
          sale.customerName,
          formatPEN(sale.total),
        ]),
        totalsRow: [
          'TOTAL',
          `${completedSalesFiltered.length} doc.`,
          branchLabel,
          '',
          isDetailCapped ? `100% (${completedSalesFiltered.length} ventas)` : '',
          formatPEN(salesOnlyTotals.revenue),
        ],
        generatedAtLabel,
        filename: `ventas_${today}.pdf`,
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
        metaLines: [`Empresa / Sede: ${branchLabel} · Periodo: ${periodLabel}`],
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
        metaLines: [`Empresa / Sede: ${branchLabel} · Periodo: ${periodLabel}`],
        kpis: [
          { label: 'Total Aterrizado', value: formatPEN(purchasesTotals.total) },
          { label: 'Mercadería Base', value: formatPEN(purchasesTotals.goods) },
          { label: 'Gastos Prorrateados', value: formatPEN(purchasesTotals.extra) },
          { label: 'Ingresos', value: String(filteredPurchases.length) },
        ],
        columns: [
          { header: 'Código', width: 22 },
          { header: 'Fecha', width: 28 },
          { header: 'Empresa / Sede', width: 30 },
          { header: 'Proveedor', width: 36 },
          { header: 'Mercad.', width: 22, align: 'right' },
          { header: 'Gastos', width: 21, align: 'right' },
          { header: 'Total', width: 23, align: 'right' },
        ],
        rows: filteredPurchases.map((p) => [
          p.code,
          formatLimaDateTime(p.createdAt),
          getBranchWithCode(p.branchCode),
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
          `Empresa / Sede: ${branchLabel} · Filtro: ${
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
          { header: 'Empresa / Alm.', width: 36 },
          { header: 'SKU', width: 22 },
          { header: 'Producto', width: 49 },
          { header: 'Actual', width: 16, align: 'right' },
          { header: 'Mín.', width: 16, align: 'right' },
          { header: 'Costo Rep.', width: 23, align: 'right' },
        ],
        rows: stockAlertsData.rows.map((r) => [
          r.severity === 'zero' ? 'STOCK 0' : 'MÍNIMO',
          `${getBranchBusinessLabel(r.branchCode)} (${r.branchCode}) · ${r.warehouseLabel}`,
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
        metaLines: [`Empresa / Sede: ${branchLabel} · Periodo: ${periodLabel}`],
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
    } else if (tab === 'accounting') {
      if (accountingSubTab === 'compras_ple') {
        const pdfRows = accountingData.purchaseLedger.slice(0, PDF_DETAIL_ROW_LIMIT);
        downloadManagerialReportPdf({
          headerSubtitle,
          title: 'Contabilidad · Registro de Compras (Formato 8.1)',
          subtitle: `Compras confirmadas y crédito fiscal IGV (${periodLabel})`,
          metaLines: [`Empresa / Sede: ${branchLabel} · Periodo: ${periodLabel}`],
          kpis: [
            { label: 'Documentos', value: String(accountingData.purchasesAccountingSummary.count) },
            {
              label: 'Base Imponible',
              value: formatPEN(accountingData.purchasesAccountingSummary.baseTotal),
            },
            {
              label: 'IGV Crédito Fiscal',
              value: formatPEN(accountingData.purchasesAccountingSummary.igvCreditoTotal),
            },
            {
              label: 'Total Aterrizado',
              value: formatPEN(accountingData.purchasesAccountingSummary.totalLanded),
            },
          ],
          columns: [
            { header: 'Fecha', width: 21 },
            { header: 'RUC Adq.', width: 23 },
            { header: 'Tipo', width: 14 },
            { header: 'Comprobante', width: 24 },
            { header: 'RUC · Proveedor', width: 36 },
            { header: 'Base S/', width: 21, align: 'right' },
            { header: 'IGV CF', width: 20, align: 'right' },
            { header: 'Total S/', width: 23, align: 'right' },
          ],
          rows: pdfRows.map((r) => [
            r.dateKey,
            r.buyerRuc,
            `${r.sunatTypeCode} ${r.docLabel.split(' ')[0]}`,
            r.documentNumber,
            `${r.supplierDocNumber} · ${r.supplierName}`,
            formatPEN(r.baseImponible),
            formatPEN(r.igvCredito),
            formatPEN(r.totalLandedPen),
          ]),
          totalsRow: [
            'TOTAL',
            '',
            '',
            `${accountingData.purchasesAccountingSummary.count} doc.`,
            '',
            formatPEN(accountingData.purchasesAccountingSummary.baseTotal),
            formatPEN(accountingData.purchasesAccountingSummary.igvCreditoTotal),
            formatPEN(accountingData.purchasesAccountingSummary.totalLanded),
          ],
          generatedAtLabel,
          filename: `contabilidad_registro_compras_${today}.pdf`,
        });
      } else if (accountingSubTab === 'igv_resumen') {
        downloadManagerialReportPdf({
          headerSubtitle,
          title: 'Contabilidad · Liquidación Mensual IGV (Débito vs Crédito)',
          subtitle: `Resumen tributario de ventas fiscales (01/03 - NC 07) frente a facturas de compra (${periodLabel})`,
          metaLines: [`Empresa / Sede: ${branchLabel} · Periodo: ${periodLabel}`],
          kpis: [
            { label: 'IGV Débito (Ventas)', value: formatPEN(accountingData.igvTotals.igvDebito) },
            { label: 'IGV Crédito (Compras)', value: formatPEN(accountingData.igvTotals.igvCredito) },
            {
              label: accountingData.igvTotals.igvNeto >= 0 ? 'IGV Neto a Pagar' : 'Saldo a Favor',
              value: formatPEN(Math.abs(accountingData.igvTotals.igvNeto)),
            },
            {
              label: 'Anulados / NC',
              value: `${accountingData.igvTotals.voidedCount} / ${accountingData.igvTotals.ncCount}`,
            },
          ],
          columns: [
            { header: 'Mes', width: 20 },
            { header: 'Doc. Fisc.', width: 18, align: 'right' },
            { header: 'Anul/NC', width: 18, align: 'right' },
            { header: 'Base Ventas', width: 26, align: 'right' },
            { header: 'IGV Débito', width: 25, align: 'right' },
            { header: 'Base Compras', width: 26, align: 'right' },
            { header: 'IGV Crédito', width: 24, align: 'right' },
            { header: 'IGV Neto', width: 25, align: 'right' },
          ],
          rows: accountingData.monthlyIgvRows.map((r) => [
            r.monthKey,
            String(r.fiscalDocsCount),
            `${r.voidedCount}/${r.ncCount}`,
            formatPEN(r.ventasGravadas),
            formatPEN(r.igvDebito),
            formatPEN(r.comprasBase),
            formatPEN(r.igvCredito),
            formatPEN(r.igvNeto),
          ]),
          totalsRow: [
            'TOTAL',
            '',
            `${accountingData.igvTotals.voidedCount}/${accountingData.igvTotals.ncCount}`,
            formatPEN(accountingData.igvTotals.ventasGravadas),
            formatPEN(accountingData.igvTotals.igvDebito),
            formatPEN(accountingData.igvTotals.comprasBase),
            formatPEN(accountingData.igvTotals.igvCredito),
            formatPEN(accountingData.igvTotals.igvNeto),
          ],
          generatedAtLabel,
          filename: `contabilidad_resumen_igv_${today}.pdf`,
        });
      } else if (accountingSubTab === 'pagos') {
        downloadManagerialReportPdf({
          headerSubtitle,
          title: 'Contabilidad · Conciliación de Medios de Pago y Bancos',
          subtitle: `Ingresos conciliados por canal de cobro (${periodLabel})`,
          metaLines: [`Empresa / Sede: ${branchLabel} · Periodo: ${periodLabel}`],
          kpis: [
            { label: 'Total Recaudado', value: formatPEN(accountingData.totalCollected) },
            {
              label: 'Recargos Tarjeta',
              value: formatPEN(accountingData.totalCardSurchargeCollected),
            },
            {
              label: 'Canales Activos',
              value: String(accountingData.paymentReconciliationRows.length),
            },
          ],
          columns: [
            { header: 'Medio de Pago', width: 66 },
            { header: 'Operaciones', width: 26, align: 'right' },
            { header: 'Recargo Tarj.', width: 32, align: 'right' },
            { header: 'Total Cobrado S/', width: 34, align: 'right' },
            { header: '% Part.', width: 24, align: 'right' },
          ],
          rows: accountingData.paymentReconciliationRows.map((r) => [
            r.label,
            String(r.opsCount),
            formatPEN(r.cardSurchargeAllocated),
            formatPEN(r.grossAmount),
            `${r.sharePct.toFixed(1)}%`,
          ]),
          totalsRow: [
            'TOTAL RECAUDADO',
            String(accountingData.paymentReconciliationRows.reduce((a, r) => a + r.opsCount, 0)),
            formatPEN(accountingData.totalCardSurchargeCollected),
            formatPEN(accountingData.totalCollected),
            '100.0%',
          ],
          generatedAtLabel,
          filename: `contabilidad_conciliacion_pagos_${today}.pdf`,
        });
      } else {
        const pdfRows = accountingData.salesLedgerAll.slice(0, PDF_DETAIL_ROW_LIMIT);
        const isCapped = accountingData.salesLedgerAll.length > PDF_DETAIL_ROW_LIMIT;
        downloadManagerialReportPdf({
          headerSubtitle,
          title: 'Contabilidad · Registro de Ventas Electrónico (14.1)',
          subtitle: isCapped
            ? `Mostrando ${PDF_DETAIL_ROW_LIMIT} de ${accountingData.salesLedgerAll.length} comprobantes (${periodLabel}). Usa Excel Contable para el 100%.`
            : `Boletas, Facturas y Notas de Crédito emitidas (${periodLabel})`,
          metaLines: [
            `Empresa / Sede: ${branchLabel} · Periodo: ${periodLabel} · Alcance: ${
              accountingSalesScope === 'sunat_only' ? 'Solo Boletas, Facturas y NC SUNAT' : 'Incluye Tickets Internos'
            }`,
          ],
          kpis: [
            { label: 'Op. Gravada Neta', value: formatPEN(accountingData.salesSummary.netBase) },
            { label: 'IGV Débito 18%', value: formatPEN(accountingData.salesSummary.netIgv) },
            { label: 'Total Ventas Netas', value: formatPEN(accountingData.salesSummary.netTotal) },
            {
              label: 'Doc. / Anul / NC',
              value: `${accountingData.salesSummary.countTotal} (${accountingData.salesSummary.voidedCount}A · ${accountingData.salesSummary.creditNotesCount}NC)`,
            },
          ],
          columns: [
            { header: 'Fecha', width: 20 },
            { header: 'RUC Emis.', width: 22 },
            { header: 'Cod', width: 9 },
            { header: 'Comprobante', width: 25 },
            { header: 'Cliente (Doc.)', width: 48 },
            { header: 'Gravado', width: 20, align: 'right' },
            { header: 'IGV 18%', width: 18, align: 'right' },
            { header: 'Total S/', width: 20, align: 'right' },
          ],
          rows: pdfRows.map((r) => [
            r.dateKey,
            r.emitterRuc,
            r.sunatTypeCode,
            r.fullNumber,
            `${r.isVoided ? `${r.customerName} [ANULADO]` : r.customerName} (${r.customerDocNumber})`,
            formatPEN(r.baseImponible),
            formatPEN(r.igv),
            formatPEN(r.total),
          ]),
          totalsRow: [
            'TOTAL',
            '',
            '',
            `${accountingData.salesSummary.countTotal} doc.`,
            '',
            formatPEN(accountingData.salesSummary.netBase),
            formatPEN(accountingData.salesSummary.netIgv),
            formatPEN(accountingData.salesSummary.netTotal),
          ],
          generatedAtLabel,
          filename: `contabilidad_registro_ventas_${today}.pdf`,
        });
      }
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
              Ventas, Inversión, Cajeros y Stock Crítico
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
                      : tab === 'accounting'
                        ? 'Paquete Contable (.xlsx)'
                        : 'Exportar Excel (.xlsx)'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Pestañas de reportes */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'profit', label: 'Ventas', icon: <TrendingUp className="w-3.5 h-3.5" /> },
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
              id: 'accounting',
              label: 'Contabilidad / Contador',
              icon: <Calculator className="w-3.5 h-3.5" />,
            },
            {
              id: 'sunat_audit',
              label: `Validador SUNAT (${sunatValidation.totalAlerts})`,
              icon: <FileCheck2 className="w-3.5 h-3.5" />,
            },
          ]
            .filter((item) => canViewSection('reports', item.id))
            .map((item) => {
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
              <button
                type="button"
                disabled={loadingPeriod}
                onClick={() => void runReportPeriodQuery()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white font-sans font-medium text-xs hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                title="Consultar ventas, compras, caja, movimientos y SUNAT del periodo seleccionado"
              >
                {loadingPeriod ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Calendar className="w-3.5 h-3.5" />
                )}
                Consultar reporte
              </button>
              {needsFullCatalog && !loadingCatalog && (
                <button
                  type="button"
                  onClick={() => void runFullCatalogQuery()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 font-sans text-xs cursor-pointer"
                  title="Cargar catálogo y saldos completos desde Firestore (bajo demanda)"
                >
                  <RefreshCw className="w-3 h-3" />
                  {catalogSnapshot
                    ? `Catálogo: ${catalogSnapshot.products.length} SKUs · ${catalogSnapshot.balances.length} saldos`
                    : cachedCatalogProducts.length > 0
                      ? `Cargar stock completo (${cachedCatalogProducts.length} en caché)`
                      : 'Cargar catálogo y stock'}
                </button>
              )}
              {needsFullCatalog && loadingCatalog && (
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Cargando catálogo y saldos...
                </span>
              )}
              {needsFullCatalog && !loadingCatalog && catalogError && (
                <button
                  type="button"
                  onClick={() => void runFullCatalogQuery()}
                  className="text-amber-700 underline cursor-pointer"
                >
                  Error catálogo · Reintentar
                </button>
              )}
              {!loadingPeriod && periodData && (
                <span className="text-emerald-700">
                  Cargado: {periodData.sales.length} ventas
                  {periodData.truncated ? ' (máx. 10,000; divide el rango para más)' : ''}
                </span>
              )}
              {!loadingPeriod && periodError && (
                <button
                  type="button"
                  onClick={() => void runReportPeriodQuery()}
                  className="text-amber-700 underline cursor-pointer"
                >
                  {periodError} · Reintentar
                </button>
              )}
              {!loadingPeriod && !periodData && (
                <span className="text-slate-500 font-sans">
                  Sin consumo automático · elige rango y pulsa Consultar reporte
                </span>
              )}
              <span className="text-slate-500">
                Activo: <strong className="text-slate-800">{hasDateRangeFilter ? periodLabel : 'Sin consultar'}</strong>
              </span>
            </div>
          </div>

          {/* Barra de filtros globales */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block font-medium text-slate-600 mb-1">Empresa / Sede</label>
              <select
                value={branchFilter}
                onChange={(e) => {
                  setBranchFilter(e.target.value);
                  setWarehouseFilter('ALL');
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">Todas las empresas / sedes autorizadas</option>
                {authorizedBranches.map((b) => (
                  <option key={b.id} value={b.code}>
                    {getBranchBusinessLabel(b.code)} ({b.code})
                    {b.ruc ? ` · RUC ${b.ruc}` : ''}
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

        {/* TAB 1: SOLO VENTAS */}
        {tab === 'profit' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Ventas Netas ({periodLabel})</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {formatPEN(salesOnlyTotals.revenue)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {completedSalesFiltered.length} comprobantes válidos
                </p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Ticket Promedio</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {formatPEN(salesOnlyTotals.avgTicket)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">Promedio por operación completada</p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Facturas y Boletas (SUNAT)</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  {formatPEN(salesOnlyTotals.fiscalRevenue)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {salesOnlyTotals.facturasCount} facturas · {salesOnlyTotals.boletasCount} boletas
                </p>
              </div>
              <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                <p className="text-xs text-slate-500">Tickets / Notas de Venta</p>
                <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-800">
                  {formatPEN(salesOnlyTotals.ticketRevenue)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {salesOnlyTotals.ticketsCount} comprobantes internos
                </p>
              </div>
            </div>

            {/* Resumen diario */}
            {dailySalesSummary.length > 0 && (
              <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-slate-900">
                    Resumen de Ventas por Día (Lima)
                  </h2>
                  <span className="text-[11px] font-mono text-slate-500">
                    {dailySalesSummary.length} {dailySalesSummary.length === 1 ? 'día' : 'días'}
                  </span>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Fecha (Lima)</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Comprobantes</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Facturas / Boletas</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Tickets Int.</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Total Ventas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {dailySalesSummary.slice(0, 31).map((d) => (
                      <tr key={d.dateKey} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono font-semibold text-slate-900">
                          {d.dateKey}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-700">
                          {d.salesCount}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-600">
                          {d.fiscalCount}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-600">
                          {d.ticketCount}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatPEN(d.revenue)}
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
                    <th className="px-4 py-3 font-semibold">Empresa / Sede</th>
                    <th className="px-4 py-3 font-semibold">Cajero</th>
                    <th className="px-4 py-3 font-semibold">Cliente</th>
                    <th className="px-4 py-3 font-semibold">Medios de Pago</th>
                    <th className="px-4 py-3 font-semibold text-right">Venta Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {completedSalesFiltered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        No hay ventas completadas para los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    completedSalesFiltered.slice(0, 150).map((sale) => (
                      <tr key={sale.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <p className="font-mono font-semibold text-slate-900">
                            {sale.fullNumber}
                          </p>
                          <p className="text-[11px] text-slate-500 uppercase">
                            {sale.documentType}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 font-mono whitespace-nowrap">
                          {formatLimaDateTime(sale.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 max-w-[240px]">
                          <p className="font-medium text-slate-900 truncate">
                            {getBranchBusinessLabel(sale.branchCode)}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {sale.branchCode} · RUC {getBranchRuc(sale.branchCode, sale.emitterRuc)}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 truncate max-w-[140px]">
                          {sale.cashierName}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800 truncate max-w-[180px]">
                          {sale.customerName}
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-600 max-w-[180px] truncate">
                          {formatSalePaymentsSummary(sale)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatPEN(sale.total)}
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
                    <th className="px-4 py-2.5 font-semibold">Caja / Empresa</th>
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
                      <td className="px-4 py-2.5">
                        <p className="font-mono font-semibold text-slate-900">
                          {cs.registerCode} · {cs.branchCode}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate max-w-[220px]">
                          {getBranchBusinessLabel(cs.branchCode)}
                        </p>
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
                    <th className="px-4 py-3 font-semibold">Empresa / Almacén</th>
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
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-slate-800 truncate max-w-[220px]">
                            {getBranchBusinessLabel(r.branchCode)}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {r.branchCode} · {r.warehouseLabel}
                          </p>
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

        {/* TAB 7: CONTABILIDAD / CONTADOR */}
        {tab === 'accounting' && (
          <div className="space-y-4">
            <div className={`bg-white border border-slate-200 ${radiusClass} p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3`}>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {[
                  {
                    id: 'ventas_ple',
                    label: `Registro de Ventas 14.1 (${accountingData.salesSummary.countTotal})`,
                    icon: <ReceiptText className="w-3.5 h-3.5" />,
                  },
                  {
                    id: 'compras_ple',
                    label: `Registro de Compras 8.1 (${accountingData.purchasesAccountingSummary.count})`,
                    icon: <ShoppingBag className="w-3.5 h-3.5" />,
                  },
                  {
                    id: 'igv_resumen',
                    label: 'Resumen IGV y Anulados/NC',
                    icon: <Calculator className="w-3.5 h-3.5" />,
                  },
                  {
                    id: 'pagos',
                    label: 'Conciliación Bancos y Caja',
                    icon: <Landmark className="w-3.5 h-3.5" />,
                  },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setAccountingSubTab(sub.id as AccountingSubTab)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-colors ${
                      accountingSubTab === sub.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {sub.icon}
                    {sub.label}
                  </button>
                ))}
              </div>

              {accountingSubTab === 'ventas_ple' && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-slate-500 font-medium">Alcance:</span>
                  <button
                    type="button"
                    onClick={() => setAccountingSalesScope('sunat_only')}
                    className={`px-2.5 py-1 rounded-lg border font-medium cursor-pointer ${
                      accountingSalesScope === 'sunat_only'
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    Solo Boletas, Facturas y NC SUNAT
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccountingSalesScope('all')}
                    className={`px-2.5 py-1 rounded-lg border font-medium cursor-pointer ${
                      accountingSalesScope === 'all'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    Todos (incl. Tickets Internos)
                  </button>
                </div>
              )}
            </div>

            {accountingSubTab === 'ventas_ple' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Base Imponible (Op. Gravada)</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {formatPEN(accountingData.salesSummary.netBase)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Facturas: {accountingData.salesSummary.facturasCount} · Boletas: {accountingData.salesSummary.boletasCount}
                    </p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">IGV 18% (Débito Fiscal)</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-700">
                      {formatPEN(accountingData.salesSummary.netIgv)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Descontando {accountingData.salesSummary.creditNotesCount} Notas de Crédito
                    </p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Importe Total Neto Ventas</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                      {formatPEN(accountingData.salesSummary.netTotal)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Incluye recargo tarjeta: {formatPEN(accountingData.salesSummary.netCardSurcharge)}
                    </p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Trazabilidad Fiscal</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {accountingData.salesSummary.countTotal} doc.
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Anulados: {accountingData.salesSummary.voidedCount} · NC: {accountingData.salesSummary.creditNotesCount}
                    </p>
                  </div>
                </div>

                <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-xs font-semibold text-slate-900">
                        Registro de Ventas e Ingresos Electrónico (Formato SUNAT 14.1)
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        Los comprobantes anulados se muestran en S/ 0.00 sin perder correlatividad y las Notas de Crédito (07) restan base e IGV.
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500">
                      Mostrando {Math.min(150, accountingData.salesLedgerAll.length)} de {accountingData.salesLedgerAll.length} (Excel incluye el 100%)
                    </span>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Fecha</th>
                        <th className="px-3 py-2.5 font-semibold">Empresa Emisora / RUC</th>
                        <th className="px-3 py-2.5 font-semibold">Tabla 10</th>
                        <th className="px-3 py-2.5 font-semibold">Comprobante</th>
                        <th className="px-3 py-2.5 font-semibold">RUC / DNI Cliente</th>
                        <th className="px-3 py-2.5 font-semibold">Cliente / Razón Social</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Gravado S/</th>
                        <th className="px-3 py-2.5 font-semibold text-right">IGV 18%</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Total S/</th>
                        <th className="px-3 py-2.5 font-semibold">Estado / PSE</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {accountingData.salesLedgerAll.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                            No hay comprobantes fiscales en el periodo y filtros seleccionados.
                          </td>
                        </tr>
                      ) : (
                        accountingData.salesLedgerAll.slice(0, 150).map((r) => (
                          <tr
                            key={r.id}
                            className={
                              r.isVoided
                                ? 'bg-red-50/40 text-slate-500'
                                : r.isCreditNote
                                  ? 'bg-amber-50/40'
                                  : 'hover:bg-slate-50'
                            }
                          >
                            <td className="px-3 py-2 font-mono whitespace-nowrap">{r.dateTimeLabel}</td>
                            <td className="px-3 py-2 max-w-[210px]">
                              <p className="font-medium text-slate-800 truncate">
                                {r.emitterBusinessName}
                              </p>
                              <p className="font-mono text-[11px] text-slate-500">
                                RUC {r.emitterRuc} · {r.branchCode}
                              </p>
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold">
                              {r.sunatTypeCode} · {r.docLabel}
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                              {r.fullNumber}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-600">
                              ({r.customerDocCode}) {r.customerDocNumber}
                            </td>
                            <td className="px-3 py-2 max-w-[200px] truncate text-slate-800">
                              {r.customerName}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{formatPEN(r.baseImponible)}</td>
                            <td className="px-3 py-2 text-right font-mono">{formatPEN(r.igv)}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                              {formatPEN(r.total)}
                            </td>
                            <td className="px-3 py-2 text-[11px]">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded font-semibold ${
                                  r.isVoided
                                    ? 'bg-red-100 text-red-700'
                                    : r.isCreditNote
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {r.statusLabel}
                              </span>
                              <span className="ml-1.5 text-slate-500">{r.pseStatusLabel}</span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {accountingSubTab === 'compras_ple' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Compras Contabilizadas</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {accountingData.purchasesAccountingSummary.count}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      {accountingData.purchasesAccountingSummary.facturaCount} con Factura (Crédito Fiscal)
                    </p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Base Imponible Mercadería</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {formatPEN(accountingData.purchasesAccountingSummary.baseTotal)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">Excluye compras anuladas</p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">IGV Crédito Fiscal (Facturas)</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                      {formatPEN(accountingData.purchasesAccountingSummary.igvCreditoTotal)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">18% deducible de compras con Factura</p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Total Aterrizado (inc. flete/aduana)</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {formatPEN(accountingData.purchasesAccountingSummary.totalLanded)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Gastos adicionales: {formatPEN(accountingData.purchasesAccountingSummary.extraCostsTotal)}
                    </p>
                  </div>
                </div>

                <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                    <h2 className="text-xs font-semibold text-slate-900">
                      Registro de Compras Electrónico (Formato SUNAT 8.1)
                    </h2>
                    <span className="text-[11px] font-mono text-slate-500">
                      {accountingData.purchaseLedger.length} compras confirmadas
                    </span>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Fecha</th>
                        <th className="px-3 py-2.5 font-semibold">Empresa Adquirente</th>
                        <th className="px-3 py-2.5 font-semibold">Tipo (T10)</th>
                        <th className="px-3 py-2.5 font-semibold">N° Comprobante</th>
                        <th className="px-3 py-2.5 font-semibold">RUC / Doc. Proveedor</th>
                        <th className="px-3 py-2.5 font-semibold">Proveedor</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Base S/</th>
                        <th className="px-3 py-2.5 font-semibold text-right">IGV Créd. Fiscal</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Gastos Adic.</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Total Aterrizado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {accountingData.purchaseLedger.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                            Sin compras registradas para los filtros seleccionados.
                          </td>
                        </tr>
                      ) : (
                        accountingData.purchaseLedger.slice(0, 120).map((r) => (
                          <tr key={r.id} className="hover:bg-slate-50">
                            <td className="px-3 py-2 font-mono">{r.dateKey}</td>
                            <td className="px-3 py-2 max-w-[200px]">
                              <p className="font-medium text-slate-800 truncate">
                                {r.buyerBusinessName}
                              </p>
                              <p className="font-mono text-[11px] text-slate-500">
                                RUC {r.buyerRuc} · {r.branchCode}
                              </p>
                            </td>
                            <td className="px-3 py-2 font-mono">
                              {r.sunatTypeCode} · {r.docLabel}
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                              {r.documentNumber}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-600">{r.supplierDocNumber}</td>
                            <td className="px-3 py-2 text-slate-800 max-w-[200px] truncate">
                              {r.supplierName}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{formatPEN(r.baseImponible)}</td>
                            <td className="px-3 py-2 text-right font-mono text-emerald-700 font-semibold">
                              {formatPEN(r.igvCredito)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-600">
                              {formatPEN(r.extraCostsPen)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                              {formatPEN(r.totalLandedPen)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {accountingSubTab === 'igv_resumen' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">IGV Débito Fiscal (Boletas/Facturas - NC)</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-700">
                      {formatPEN(accountingData.igvTotals.igvDebito)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Base gravada: {formatPEN(accountingData.igvTotals.ventasGravadas)}
                    </p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">IGV Crédito Fiscal (Facturas Compra)</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                      {formatPEN(accountingData.igvTotals.igvCredito)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Base compras: {formatPEN(accountingData.igvTotals.comprasBase)}
                    </p>
                  </div>
                  <div
                    className={`bg-white border ${
                      accountingData.igvTotals.igvNeto >= 0 ? 'border-slate-300' : 'border-emerald-300'
                    } ${radiusClass} p-4`}
                  >
                    <p className="text-xs text-slate-500">
                      {accountingData.igvTotals.igvNeto >= 0
                        ? 'IGV Neto Estimado a Pagar'
                        : 'Crédito Fiscal a Favor'}
                    </p>
                    <p
                      className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                        accountingData.igvTotals.igvNeto >= 0 ? 'text-slate-900' : 'text-emerald-700'
                      }`}
                    >
                      {formatPEN(Math.abs(accountingData.igvTotals.igvNeto))}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">Débito Fiscal menos Crédito Fiscal</p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Anulados y Notas de Crédito</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {accountingData.igvTotals.voidedCount} / {accountingData.igvTotals.ncCount}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Bajas comunicadas y NC emitidas
                    </p>
                  </div>
                </div>

                <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                    <h2 className="text-xs font-semibold text-slate-900">
                      Resumen Mensual de IGV (Declaración PDT 621 / SIRE)
                    </h2>
                    <span className="text-[11px] text-slate-500">
                      Excluye tickets internos; aplica Notas de Crédito del periodo
                    </span>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Mes Tributario</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Comprobantes</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Anul. / NC</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Base Ventas</th>
                        <th className="px-4 py-2.5 font-semibold text-right">IGV Débito</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Base Compras</th>
                        <th className="px-4 py-2.5 font-semibold text-right">IGV Crédito</th>
                        <th className="px-4 py-2.5 font-semibold text-right">IGV Neto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {accountingData.monthlyIgvRows.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                            Sin movimientos tributarios en el periodo seleccionado.
                          </td>
                        </tr>
                      ) : (
                        accountingData.monthlyIgvRows.map((r) => (
                          <tr key={r.monthKey} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                              {r.monthKey}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">{r.fiscalDocsCount}</td>
                            <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                              {r.voidedCount} / {r.ncCount}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">{formatPEN(r.ventasGravadas)}</td>
                            <td className="px-4 py-2.5 text-right font-mono text-amber-700 font-semibold">
                              {formatPEN(r.igvDebito)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">{formatPEN(r.comprasBase)}</td>
                            <td className="px-4 py-2.5 text-right font-mono text-emerald-700 font-semibold">
                              {formatPEN(r.igvCredito)}
                            </td>
                            <td
                              className={`px-4 py-2.5 text-right font-mono font-bold ${
                                r.igvNeto >= 0 ? 'text-slate-900' : 'text-emerald-700'
                              }`}
                            >
                              {r.igvNeto >= 0
                                ? formatPEN(r.igvNeto)
                                : `-${formatPEN(Math.abs(r.igvNeto))} (Favor)`}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {accountingSubTab === 'pagos' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Total Recaudado en Ventas Válidas</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                      {formatPEN(accountingData.totalCollected)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">Suma de todos los medios de pago</p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Recargos por Tarjeta Cobrados</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {formatPEN(accountingData.totalCardSurchargeCollected)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">Incluido en POS Débito/Crédito</p>
                  </div>
                  <div className={`bg-white border border-slate-200 ${radiusClass} p-4`}>
                    <p className="text-xs text-slate-500">Canales de Pago Utilizados</p>
                    <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {accountingData.paymentReconciliationRows.length}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">Efectivo, Yape, Plin, Bancos y Tarjetas</p>
                  </div>
                </div>

                <div className={`bg-white border border-slate-200 ${radiusClass} overflow-x-auto`}>
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
                    <h2 className="text-xs font-semibold text-slate-900">
                      Conciliación Contable por Medio de Pago y Bancos
                    </h2>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Medio de Pago / Canal</th>
                        <th className="px-4 py-2.5 font-semibold">Clasificación</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Operaciones</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Recargo Tarjeta</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Total Cobrado S/</th>
                        <th className="px-4 py-2.5 font-semibold text-right">% Participación</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {accountingData.paymentReconciliationRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                            Sin cobros registrados en el periodo seleccionado.
                          </td>
                        </tr>
                      ) : (
                        accountingData.paymentReconciliationRows.map((r) => (
                          <tr key={r.methodId} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5 font-semibold text-slate-900">{r.label}</td>
                            <td className="px-4 py-2.5 text-slate-600">
                              {r.bucket === 'cash'
                                ? 'Efectivo en Caja'
                                : r.bucket === 'card'
                                  ? 'POS Tarjeta (Banco)'
                                  : 'Billetera / Transferencia'}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono">{r.opsCount}</td>
                            <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                              {formatPEN(r.cardSurchargeAllocated)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900">
                              {formatPEN(r.grossAmount)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono text-emerald-700 font-semibold">
                              {r.sharePct.toFixed(1)}%
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 8: VALIDADOR DE CONSISTENCIA SUNAT */}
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
                        <span className="text-slate-500">{getBranchWithCode(g.branchCode)}</span>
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
          <div className="print-modal-card bg-white rounded-xl border border-slate-200 max-w-4xl w-full max-h-[92vh] overflow-y-auto p-6 sm:p-8 space-y-6 print:bg-white print:border-0 print:shadow-none print:rounded-none print:max-h-none print:max-w-none print:p-0">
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
                      branchLabel,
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
                  <p>Empresa / Sede: {branchLabel}</p>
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
