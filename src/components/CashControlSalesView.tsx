import React, { useEffect, useMemo, useState } from 'react';
import writeXlsxFile, { type SheetData } from 'write-excel-file/browser';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Ban,
  ChevronDown,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  Monitor,
  Pencil,
  Printer,
  QrCode,
  ReceiptText,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Unlock,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import {
  buildCashSessionReportData,
  exportCashSessionExcel,
  type CashReportFormat,
} from '../lib/cashSessionReports.ts';
import { extractReadableError, formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import { normalizeSearchText, tokenizeSearchQuery } from '../lib/productSearch.ts';
import {
  buildFallbackSunatQrString,
  downloadStoredSunatFile,
  downloadTextAsJson,
  downloadXmlFromGzipBase64,
  downloadZipFromBase64,
  fetchStoredSunatPayloadText,
} from '../lib/sunatDownloads.ts';
import { downloadReceiptPdf } from '../lib/pdfDownloads.ts';
import { CashSessionReportModal } from './CashSessionReportModal.tsx';
import { PrintableReceiptDocument } from './PrintableReceiptDocument.tsx';
import { lookupPeruvianDocument } from '../services/documentLookupService.ts';
import {
  closeCashSession,
  downloadCustomersImportTemplateExcel,
  exportCustomersExcel,
  fetchAllCustomersForExport,
  fetchCashMovementsBySessionId,
  fetchCashMovementsPage,
  fetchCashSessionsByDateRange,
  fetchCustomersPage,
  fetchSaleById,
  fetchSalesBySessionId,
  fetchSalesPage,
  getCollectionCountScoped,
  importCustomersBatch,
  openCashSession,
  parseCustomersSpreadsheetFile,
  recordCashDrawerMovement,
  saveCustomer,
  searchCustomersServer,
  searchSalesServer,
  voidCashDrawerMovement,
  voidPosSale,
  type CustomerImportProgress,
  type ParsedImportCustomerRow,
} from '../services/erpStage4Service.ts';
import {
  countSunatDocumentsScoped,
  emitSunatDocumentForSale,
  fetchPendingSunatDocuments,
  fetchSunatDocumentsByFilter,
  fetchSunatDocumentsPage,
  issueSunatCreditNote,
  resendSunatDocument,
  searchSunatDocumentsServer,
} from '../services/erpStage5Service.ts';
import {
  PAYMENT_METHOD_OPTIONS,
  resolveBranchFiscalCompany,
  type Branch,
  type CashMovement,
  type CashMovementType,
  type CashRegister,
  type CashSession,
  type Customer,
  type CustomerDocType,
  type CustomerType,
  type DocumentSeries,
  type SaleRecord,
  type SunatDocumentRecord,
} from '../types/erp.ts';

interface CashControlSalesViewProps {
  branches: Branch[];
  registers: CashRegister[];
  seriesList?: DocumentSeries[];
  cashSessions: CashSession[];
  cashMovements: CashMovement[];
  sales: SaleRecord[];
  sunatDocuments?: SunatDocumentRecord[];
  customers: Customer[];
  onOpenPos: () => void;
}

type SubTab = 'turnos' | 'ventas' | 'sunat' | 'movimientos' | 'clientes';

function toLimaDateKey(ts?: { toDate?: () => Date } | null): string {
  if (!ts?.toDate) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ts.toDate());
}

function getLimaTodayDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftLimaDateKey(baseDateKey: string, deltaDays: number): string {
  const d = new Date(`${baseDateKey}T12:00:00-05:00`);
  if (Number.isNaN(d.getTime())) return baseDateKey;
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function isWithinLimaDateRange(
  ts: { toDate?: () => Date } | null | undefined,
  fromDate: string,
  toDate: string
): boolean {
  if (!fromDate && !toDate) return true;
  const key = toLimaDateKey(ts);
  if (!key) return true;
  if (fromDate && key < fromDate) return false;
  if (toDate && key > toDate) return false;
  return true;
}

function matchesCorrelativeFilter(
  fullNumber: string,
  series: string,
  correlative: number,
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const full = (fullNumber || '').toLowerCase();
  const plain = String(correlative);
  const padded = plain.padStart(8, '0');
  const shortCode = `${(series || '').toLowerCase()}-${plain}`;
  const stripped = q.replace(/^0+/, '');
  return (
    full.includes(q) ||
    shortCode.includes(q) ||
    padded.includes(q) ||
    plain === q ||
    (stripped ? plain.includes(stripped) : false)
  );
}

export function CashControlSalesView({
  branches,
  registers,
  seriesList = [],
  cashSessions,
  cashMovements,
  sales,
  sunatDocuments = [],
  customers,
  onOpenPos,
}: CashControlSalesViewProps) {
  const { profile, can, canViewSection } = useAuth();
  const { companySettings } = useUiSettings();
  const isAdmin = Boolean(profile?.isSuperAdmin);
  const canCreatePos = isAdmin || can('pos_ventas', 'crear');
  const canEditPos = isAdmin || can('pos_ventas', 'editar');
  const canVoidSale = isAdmin || can('pos_ventas', 'anular');
  const canSunatCreate = isAdmin || can('facturacion_sunat', 'crear');
  const canSunatVoid = isAdmin || can('facturacion_sunat', 'anular');
  const canExport = isAdmin || can('pos_ventas', 'exportar') || can('reportes', 'exportar');
  const canViewAllCash =
    isAdmin ||
    can('pos_ventas', 'autorizar') ||
    can('pos_ventas', 'reportes') ||
    can('reportes', 'ver');
  const canViewMargins =
    isAdmin || can('reportes', 'ver') || can('pos_ventas', 'reportes') || can('compras', 'ver');
  const canViewShiftReports =
    isAdmin ||
    can('pos_ventas', 'reportes') ||
    can('pos_ventas', 'exportar') ||
    can('reportes', 'ver') ||
    can('reportes', 'exportar');

  const canViewShiftsTab =
    (isAdmin ||
      can('pos_ventas', 'ver') ||
      can('pos_ventas', 'crear') ||
      can('pos_ventas', 'autorizar') ||
      can('pos_ventas', 'reportes')) &&
    canViewSection('sales_cash', 'turnos');
  const canViewSalesTab =
    (isAdmin ||
      can('pos_ventas', 'ver') ||
      can('pos_ventas', 'crear') ||
      can('pos_ventas', 'anular') ||
      can('pos_ventas', 'exportar') ||
      can('pos_ventas', 'reportes') ||
      can('reportes', 'ver')) &&
    canViewSection('sales_cash', 'ventas');
  const canViewSunatTab =
    (isAdmin ||
      can('facturacion_sunat', 'anular') ||
      can('facturacion_sunat', 'exportar') ||
      can('facturacion_sunat', 'reportes') ||
      can('facturacion_sunat', 'autorizar') ||
      can('facturacion_sunat', 'editar') ||
      (!canCreatePos && (can('facturacion_sunat', 'ver') || can('facturacion_sunat', 'crear')))) &&
    canViewSection('sales_cash', 'sunat');
  const canViewMovementsTab =
    (isAdmin ||
      canCreatePos ||
      can('pos_ventas', 'autorizar') ||
      can('pos_ventas', 'reportes') ||
      can('reportes', 'ver')) &&
    canViewSection('sales_cash', 'movimientos');
  const canViewCustomersTab =
    (isAdmin ||
      can('pos_ventas', 'editar') ||
      can('pos_ventas', 'autorizar') ||
      can('pos_ventas', 'reportes') ||
      can('reportes', 'ver')) &&
    canViewSection('sales_cash', 'clientes');

  const [subTab, setSubTab] = useState<SubTab>(() => {
    if (canViewShiftsTab) return 'turnos';
    if (canViewSalesTab) return 'ventas';
    if (canViewSunatTab) return 'sunat';
    if (canViewMovementsTab) return 'movimientos';
    return 'clientes';
  });
  const [inspectJsonDoc, setInspectJsonDoc] = useState<SunatDocumentRecord | null>(null);
  const [inspectJsonText, setInspectJsonText] = useState('');
  const [inspectJsonLoading, setInspectJsonLoading] = useState(false);
  const [inspectJsonError, setInspectJsonError] = useState<string | null>(null);
  const [previewSunatDoc, setPreviewSunatDoc] = useState<SunatDocumentRecord | null>(null);
  const [previewLinkedSale, setPreviewLinkedSale] = useState<SaleRecord | null>(null);
  const [ncSaleTarget, setNcSaleTarget] = useState<SaleRecord | null>(null);
  const [ncSeriesId, setNcSeriesId] = useState('');
  const [ncReason, setNcReason] = useState('');
  const [ncRestock, setNcRestock] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sunatBatchProgress, setSunatBatchProgress] = useState<{
    current: number;
    total: number;
    currentNumber: string;
    accepted: number;
    failed: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!inspectJsonDoc) {
      setInspectJsonText('');
      setInspectJsonLoading(false);
      setInspectJsonError(null);
      return;
    }
    if (inspectJsonDoc.psePayloadJson && inspectJsonDoc.psePayloadJson.trim()) {
      setInspectJsonText(inspectJsonDoc.psePayloadJson);
      setInspectJsonLoading(false);
      setInspectJsonError(null);
      return;
    }
    if (inspectJsonDoc.payloadUrl && inspectJsonDoc.payloadUrl.startsWith('/api/sunat/file?')) {
      setInspectJsonText('');
      setInspectJsonLoading(true);
      setInspectJsonError(null);
      void fetchStoredSunatPayloadText(inspectJsonDoc.payloadUrl)
        .then((text) => {
          if (!cancelled) {
            setInspectJsonText(text);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setInspectJsonError(extractReadableError(err));
          }
        })
        .finally(() => {
          if (!cancelled) {
            setInspectJsonLoading(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }
    setInspectJsonText('');
    setInspectJsonLoading(false);
    setInspectJsonError('Este comprobante no tiene archivo JSON asociado.');
  }, [inspectJsonDoc]);

  useEffect(() => {
    let cancelled = false;
    if (!previewSunatDoc) {
      setPreviewLinkedSale(null);
      return;
    }
    const existing = allSales.find((s) => s.id === previewSunatDoc.saleId) || null;
    if (existing) {
      setPreviewLinkedSale(existing);
      return;
    }
    if (!previewSunatDoc.saleId) {
      setPreviewLinkedSale(null);
      return;
    }
    setPreviewLinkedSale(null);
    void fetchSaleById(previewSunatDoc.saleId)
      .then((sale) => {
        if (!cancelled) {
          setPreviewLinkedSale(sale);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewLinkedSale(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [previewSunatDoc]);

  // Filtros de turnos (Hoy por defecto para ahorrar lecturas y enfocar el día)
  const [sessionSearch, setSessionSearch] = useState('');
  const [sessionBranchFilter, setSessionBranchFilter] = useState<string>('ALL');
  const [sessionCashierFilter, setSessionCashierFilter] = useState<string>('ALL');
  const [sessionStatusFilter, setSessionStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [sessionFromDate, setSessionFromDate] = useState(() => getLimaTodayDateKey());
  const [sessionToDate, setSessionToDate] = useState(() => getLimaTodayDateKey());
  const [extraSessions, setExtraSessions] = useState<CashSession[]>([]);
  const [sessionsQueryLoading, setSessionsQueryLoading] = useState(false);
  const [sessionsQueryActive, setSessionsQueryActive] = useState(false);

  // Reportes por turno (Ticket 80mm / 58mm, A4, Efectivo, Productos, Excel)
  const [reportMenuAnchor, setReportMenuAnchor] = useState<{
    session: CashSession;
    top: number;
    right: number;
    openUp: boolean;
  } | null>(null);
  const [reportModal, setReportModal] = useState<{
    session: CashSession;
    format: CashReportFormat;
  } | null>(null);
  const [reportSessionSales, setReportSessionSales] = useState<{
    sessionId: string;
    sales: SaleRecord[];
  } | null>(null);
  const [reportSessionMovements, setReportSessionMovements] = useState<{
    sessionId: string;
    movements: CashMovement[];
  } | null>(null);

  // Filtros de ventas
  const [saleSearch, setSaleSearch] = useState('');
  const [showSaleCustomerFilter, setShowSaleCustomerFilter] = useState(false);
  const [saleBranchFilter, setSaleBranchFilter] = useState<string>('ALL');
  const [saleRegisterFilter, setSaleRegisterFilter] = useState<string>('ALL');
  const [saleStatusFilter, setSaleStatusFilter] = useState<'all' | 'completed' | 'voided'>('all');
  const [saleDocTypeFilter, setSaleDocTypeFilter] = useState<'all' | 'factura' | 'boleta' | 'ticket'>('all');
  const [saleCorrelativeSearch, setSaleCorrelativeSearch] = useState('');
  const [saleFromDate, setSaleFromDate] = useState('');
  const [saleToDate, setSaleToDate] = useState('');
  const [saleQuickRange, setSaleQuickRange] = useState<'none' | 'recent50' | 'today' | 'yesterday' | '7d' | 'custom'>('none');
  const [salesQueryActive, setSalesQueryActive] = useState(false);
  const [salesQueryResults, setSalesQueryResults] = useState<SaleRecord[]>([]);
  const [salesQueryCursor, setSalesQueryCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [salesQueryHasMore, setSalesQueryHasMore] = useState(false);
  const [salesQueryLoading, setSalesQueryLoading] = useState(false);

  // Filtros de facturación SUNAT
  const [sunatCategoryView, setSunatCategoryView] = useState<'all' | 'cpe' | 'notas_credito' | 'anulados' | 'pendientes'>('all');
  const [sunatBranchFilter, setSunatBranchFilter] = useState<string>('ALL');
  const [sunatSearch, setSunatSearch] = useState('');
  const [showSunatCustomerFilter, setShowSunatCustomerFilter] = useState(false);
  const [sunatCorrelativeSearch, setSunatCorrelativeSearch] = useState('');
  const [sunatDocTypeFilter, setSunatDocTypeFilter] = useState<'all' | 'factura' | 'boleta' | 'nota_credito'>('all');
  const [sunatStatusFilter, setSunatStatusFilter] = useState<string>('all');
  const [sunatFromDate, setSunatFromDate] = useState('');
  const [sunatToDate, setSunatToDate] = useState('');
  const [sunatQuickRange, setSunatQuickRange] = useState<'none' | 'recent50' | 'today' | 'yesterday' | '7d' | 'pending' | 'custom'>('none');
  const [sunatQueryActive, setSunatQueryActive] = useState(false);
  const [sunatQueryResults, setSunatQueryResults] = useState<SunatDocumentRecord[]>([]);
  const [sunatQueryCursor, setSunatQueryCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [sunatQueryHasMore, setSunatQueryHasMore] = useState(false);
  const [sunatQueryLoading, setSunatQueryLoading] = useState(false);

  // Filtros de movimientos (consulta bajo demanda para ahorrar lecturas)
  const [movSearch, setMovSearch] = useState('');
  const [movBranchFilter, setMovBranchFilter] = useState<string>('ALL');
  const [movFromDate, setMovFromDate] = useState('');
  const [movToDate, setMovToDate] = useState('');
  const [movQuickRange, setMovQuickRange] = useState<'none' | 'recent50' | 'today' | '7d' | 'custom'>('none');
  const [loadedMovements, setLoadedMovements] = useState<CashMovement[]>([]);
  const [movQueryActive, setMovQueryActive] = useState(false);
  const [movQueryLoading, setMovQueryLoading] = useState(false);

  // Filtros de clientes
  const [customerSearch, setCustomerSearch] = useState('');

  // Modal: Abrir turno de caja
  const [openModal, setOpenModal] = useState(false);
  const [openBranchId, setOpenBranchId] = useState('');
  const [openRegisterId, setOpenRegisterId] = useState('');
  const [openingAmountStr, setOpeningAmountStr] = useState('0');

  // Modal: Movimiento de efectivo
  const [movModalSession, setMovModalSession] = useState<CashSession | null>(null);
  const [movType, setMovType] = useState<CashMovementType>('withdrawal');
  const [movAmountStr, setMovAmountStr] = useState('');
  const [movReason, setMovReason] = useState('');
  const [voidMovTarget, setVoidMovTarget] = useState<CashMovement | null>(null);
  const [voidMovReason, setVoidMovReason] = useState('');

  // Modal: Cerrar turno / Arqueo
  const [closeModalSession, setCloseModalSession] = useState<CashSession | null>(null);
  const [declaredCashStr, setDeclaredCashStr] = useState('');
  const [closingNotes, setClosingNotes] = useState('');

  // Modal: Detalle de turno
  const [inspectSession, setInspectSession] = useState<CashSession | null>(null);

  // Modal: Ver comprobante / Anular venta
  const [previewSale, setPreviewSale] = useState<SaleRecord | null>(null);
  const [voidModalSale, setVoidModalSale] = useState<SaleRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');

  // Modal: Cliente
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [custDocType, setCustDocType] = useState<CustomerDocType>('dni');
  const [custDocNumber, setCustDocNumber] = useState('');
  const [custName, setCustName] = useState('');
  const [custType, setCustType] = useState<CustomerType>('minorista');
  const [custAddress, setCustAddress] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [lookingUpCust, setLookingUpCust] = useState(false);
  const [custLookupMsg, setCustLookupMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Importación / Exportación Excel de clientes
  const [custExporting, setCustExporting] = useState(false);
  const [custImportModalOpen, setCustImportModalOpen] = useState(false);
  const [custImportFileName, setCustImportFileName] = useState('');
  const [custParsingImport, setCustParsingImport] = useState(false);
  const [custParsedRows, setCustParsedRows] = useState<ParsedImportCustomerRow[]>([]);
  const [custImporting, setCustImporting] = useState(false);
  const [custImportProgress, setCustImportProgress] = useState<CustomerImportProgress | null>(null);
  const [custImportErrorMsg, setCustImportErrorMsg] = useState<string | null>(null);

  // Paginación por cursor, conteo servidor y búsqueda en servidor (Ventas, SUNAT, Clientes)
  const [serverSalesCount, setServerSalesCount] = useState<number | null>(null);
  const [serverSunatCount, setServerSunatCount] = useState<number | null>(null);
  const [serverCustomersCount, setServerCustomersCount] = useState<number | null>(null);

  const [extraSales, setExtraSales] = useState<SaleRecord[]>([]);
  const [salesCursor, setSalesCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreSales, setHasMoreSales] = useState(true);
  const [loadingMoreSales, setLoadingMoreSales] = useState(false);
  const [serverSalesHits, setServerSalesHits] = useState<SaleRecord[]>([]);
  const [searchingServerSales, setSearchingServerSales] = useState(false);

  const [extraSunatDocs, setExtraSunatDocs] = useState<SunatDocumentRecord[]>([]);
  const [sunatCursor, setSunatCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreSunat, setHasMoreSunat] = useState(true);
  const [loadingMoreSunat, setLoadingMoreSunat] = useState(false);
  const [serverSunatHits, setServerSunatHits] = useState<SunatDocumentRecord[]>([]);
  const [searchingServerSunat, setSearchingServerSunat] = useState(false);

  const [extraCustomers, setExtraCustomers] = useState<Customer[]>([]);
  const [custCursor, setCustCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreCust, setHasMoreCust] = useState(true);
  const [loadingMoreCust, setLoadingMoreCust] = useState(false);
  const [serverCustomerHits, setServerCustomerHits] = useState<Customer[]>([]);
  const [searchingServerCustomers, setSearchingServerCustomers] = useState(false);

  // Consultas bajo demanda: solo se ejecutan al presionar Buscar o un botón de vista rápida (ahorro máximo de lecturas)
  const runCountsOnDemand = async () => {
    if (!profile || !canViewAllCash) return;
    try {
      const [sCount, sunCount, cCount] = await Promise.all([
        getCollectionCountScoped({
          collectionName: 'sales',
          isAdminUser: isAdmin,
          branchScope: profile.branchScope,
        }),
        canViewSunatTab
          ? countSunatDocumentsScoped({
              isAdminUser: isAdmin,
              branchScope: profile.branchScope,
            })
          : Promise.resolve(null),
        canViewCustomersTab
          ? getCollectionCountScoped({
              collectionName: 'customers',
              isAdminUser: isAdmin,
              branchScope: profile.branchScope,
            })
          : Promise.resolve(null),
      ]);
      setServerSalesCount(sCount);
      setServerSunatCount(sunCount);
      setServerCustomersCount(cCount);
    } catch {
      // Ignorar errores silenciosamente
    }
  };

  const runCustomersServerSearch = async () => {
    if (!profile || searchingServerCustomers) return;
    const term = customerSearch.trim();
    if (term.length < 2) {
      setServerCustomerHits([]);
      await handleLoadMoreCustomers();
      return;
    }
    setSearchingServerCustomers(true);
    try {
      const hits = await searchCustomersServer({
        term,
        isAdminUser: isAdmin,
        maxResults: 40,
      });
      setServerCustomerHits(hits);
    } catch {
      setServerCustomerHits([]);
    } finally {
      setSearchingServerCustomers(false);
    }
  };

  const runMovementsServerSearch = async (overrides?: {
    branch?: string;
    from?: string;
    to?: string;
  }) => {
    if (!profile || movQueryLoading) return;
    const branch = overrides?.branch ?? movBranchFilter;
    const from = overrides?.from ?? movFromDate;
    const to = overrides?.to ?? movToDate;
    setMovQueryLoading(true);
    try {
      const list = await fetchCashMovementsPage({
        isAdminUser: isAdmin,
        branchScope: profile.branchScope,
        branchFilter: branch,
        onlyActorUid: canViewAllCash ? undefined : profile.uid,
        fromDate: from || undefined,
        toDate: to || undefined,
        pageSize: 20,
      });
      setLoadedMovements(list);
      setMovQueryActive(true);
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setMovQueryLoading(false);
    }
  };

  const applyMovQuickRange = (range: 'none' | 'recent50' | 'today' | '7d') => {
    setMovQuickRange(range);
    if (range === 'none') {
      setMovFromDate('');
      setMovToDate('');
      setLoadedMovements([]);
      setMovQueryActive(false);
      return;
    }
    if (range === 'recent50') {
      setMovFromDate('');
      setMovToDate('');
      void runMovementsServerSearch({ from: '', to: '' });
      return;
    }
    const today = getLimaTodayDateKey();
    const from = range === 'today' ? today : shiftLimaDateKey(today, -6);
    setMovFromDate(from);
    setMovToDate(today);
    void runMovementsServerSearch({ from, to: today });
  };

  const runSalesServerSearch = async (overrides?: {
    branch?: string;
    from?: string;
    to?: string;
    correlative?: string;
    customer?: string;
    pageSize?: number;
    loadMore?: boolean;
  }) => {
    if (!profile || salesQueryLoading) return;
    const branch = overrides?.branch ?? saleBranchFilter;
    const from = overrides?.from ?? saleFromDate;
    const to = overrides?.to ?? saleToDate;
    const corr = (overrides?.correlative ?? saleCorrelativeSearch).trim();
    const cust = (overrides?.customer ?? saleSearch).trim();
    const isLoadMore = Boolean(overrides?.loadMore);
    const directTerms = Array.from(new Set([corr, cust].filter((v) => v.length >= 1)));

    setSalesQueryLoading(true);
    setSearchingServerSales(directTerms.length > 0 && !isLoadMore);
    try {
      const pageSize = overrides?.pageSize ?? 20;
      const shouldFetchPage = isLoadMore || directTerms.length === 0 || Boolean(from || to);
      const page = shouldFetchPage
        ? await fetchSalesPage({
            isAdminUser: isAdmin,
            branchScope: profile.branchScope,
            branchFilter: branch,
            fromDate: from || undefined,
            toDate: to || undefined,
            pageSize,
            cursor: isLoadMore ? salesQueryCursor : null,
          })
        : { items: [], nextCursor: null, hasMore: false };

      const directHits =
        !isLoadMore && directTerms.length > 0
          ? (
              await Promise.all(
                directTerms.map((t) =>
                  searchSalesServer({
                    term: t,
                    isAdminUser: isAdmin,
                    branchScope: profile.branchScope,
                    branchFilter: branch,
                    maxResults: 60,
                  })
                )
              )
            ).flat()
          : [];

      const map = new Map<string, SaleRecord>();
      if (isLoadMore) {
        salesQueryResults.forEach((s) => map.set(s.id, s));
      }
      page.items.forEach((s) => map.set(s.id, s));
      directHits.forEach((s) => {
        if (!map.has(s.id)) map.set(s.id, s);
      });

      setSalesQueryResults(Array.from(map.values()));
      setServerSalesHits([]);
      setSalesQueryCursor(page.nextCursor);
      setSalesQueryHasMore(page.hasMore);
      setSalesQueryActive(true);
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setSalesQueryLoading(false);
      setSearchingServerSales(false);
    }
  };

  const applySaleQuickRange = (range: 'none' | 'recent50' | 'today' | 'yesterday' | '7d') => {
    setSaleQuickRange(range);
    if (range === 'none') {
      setSaleFromDate('');
      setSaleToDate('');
      setSalesQueryActive(false);
      setSalesQueryResults([]);
      setServerSalesHits([]);
      setSalesQueryCursor(null);
      setSalesQueryHasMore(false);
      return;
    }
    if (range === 'recent50') {
      setSaleFromDate('');
      setSaleToDate('');
      void runSalesServerSearch({ from: '', to: '', pageSize: 20 });
      return;
    }
    const today = getLimaTodayDateKey();
    const from =
      range === 'today' ? today : range === 'yesterday' ? shiftLimaDateKey(today, -1) : shiftLimaDateKey(today, -6);
    const to = range === 'yesterday' ? from : today;
    setSaleFromDate(from);
    setSaleToDate(to);
    void runSalesServerSearch({ from, to, pageSize: 20 });
  };

  const runPendingSunatSearch = async () => {
    if (!profile || sunatQueryLoading) return;
    setSunatQueryLoading(true);
    try {
      const items = await fetchPendingSunatDocuments({
        isAdminUser: isAdmin,
        branchScope: profile.branchScope,
        branchFilter: sunatBranchFilter,
        maxResults: 150,
      });
      setSunatCategoryView('pendientes');
      setSunatFromDate('');
      setSunatToDate('');
      setSunatQueryResults(items);
      setServerSunatHits([]);
      setSunatQueryCursor(null);
      setSunatQueryHasMore(false);
      setSunatQueryActive(true);
      setSunatQuickRange('pending');
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setSunatQueryLoading(false);
    }
  };

  const runSunatServerSearch = async (overrides?: {
    branch?: string;
    from?: string;
    to?: string;
    correlative?: string;
    customer?: string;
    pageSize?: number;
    loadMore?: boolean;
  }) => {
    if (!profile || sunatQueryLoading) return;
    const branch = overrides?.branch ?? sunatBranchFilter;
    const from = overrides?.from ?? sunatFromDate;
    const to = overrides?.to ?? sunatToDate;
    const corr = (overrides?.correlative ?? sunatCorrelativeSearch).trim();
    const cust = (overrides?.customer ?? sunatSearch).trim();
    const isLoadMore = Boolean(overrides?.loadMore);
    const directTerms = Array.from(new Set([corr, cust].filter((v) => v.length >= 1)));

    setSunatQueryLoading(true);
    setSearchingServerSunat(directTerms.length > 0 && !isLoadMore);
    try {
      const pageSize = overrides?.pageSize ?? 20;
      const effectiveStatus =
        sunatStatusFilter !== 'all'
          ? sunatStatusFilter
          : sunatCategoryView === 'anulados'
            ? 'voided_communicated'
            : 'all';
      const effectiveDocType =
        sunatDocTypeFilter !== 'all'
          ? sunatDocTypeFilter
          : sunatCategoryView === 'notas_credito'
            ? 'nota_credito'
            : 'all';
      const isTargetedStatus =
        effectiveStatus === 'voided_communicated' ||
        effectiveStatus === 'pending_send' ||
        effectiveStatus === 'observed' ||
        effectiveStatus === 'rejected';
      const isPendingCategory =
        sunatCategoryView === 'pendientes' && effectiveStatus === 'all';
      const isCreditNoteSearch =
        effectiveDocType === 'nota_credito' && effectiveStatus === 'all';

      const useDirectStatusOrTypeQuery =
        !isLoadMore &&
        directTerms.length === 0 &&
        (isTargetedStatus || isPendingCategory || isCreditNoteSearch);

      if (useDirectStatusOrTypeQuery) {
        const directList = isPendingCategory
          ? await fetchPendingSunatDocuments({
              isAdminUser: isAdmin,
              branchScope: profile.branchScope,
              branchFilter: branch,
              maxResults: 150,
            })
          : await fetchSunatDocumentsByFilter({
              isAdminUser: isAdmin,
              branchScope: profile.branchScope,
              branchFilter: branch,
              statusFilter: isTargetedStatus ? effectiveStatus : undefined,
              docTypeFilter: effectiveDocType !== 'all' ? effectiveDocType : undefined,
              fromDate: from || undefined,
              toDate: to || undefined,
              maxResults: 120,
            });
        setSunatQueryResults(directList);
        setServerSunatHits([]);
        setSunatQueryCursor(null);
        setSunatQueryHasMore(false);
        setSunatQueryActive(true);
        return;
      }

      const shouldFetchPage = isLoadMore || directTerms.length === 0 || Boolean(from || to);
      const page = shouldFetchPage
        ? await fetchSunatDocumentsPage({
            isAdminUser: isAdmin,
            branchScope: profile.branchScope,
            branchFilter: branch,
            fromDate: from || undefined,
            toDate: to || undefined,
            pageSize,
            cursor: isLoadMore ? sunatQueryCursor : null,
          })
        : { items: [], nextCursor: null, hasMore: false };

      const directHits =
        !isLoadMore && directTerms.length > 0
          ? (
              await Promise.all(
                directTerms.map((t) =>
                  searchSunatDocumentsServer({
                    term: t,
                    isAdminUser: isAdmin,
                    branchScope: profile.branchScope,
                    branchFilter: branch,
                    maxResults: 60,
                  })
                )
              )
            ).flat()
          : [];

      const map = new Map<string, SunatDocumentRecord>();
      if (isLoadMore) {
        sunatQueryResults.forEach((d) => map.set(d.id, d));
      }
      page.items.forEach((d) => map.set(d.id, d));
      directHits.forEach((d) => {
        if (!map.has(d.id)) map.set(d.id, d);
      });

      setSunatQueryResults(Array.from(map.values()));
      setServerSunatHits([]);
      setSunatQueryCursor(page.nextCursor);
      setSunatQueryHasMore(page.hasMore);
      setSunatQueryActive(true);
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setSunatQueryLoading(false);
      setSearchingServerSunat(false);
    }
  };

  const applySunatQuickRange = (range: 'none' | 'recent50' | 'today' | 'yesterday' | '7d' | 'pending') => {
    setSunatQuickRange(range);
    if (range === 'none') {
      setSunatCategoryView('all');
      setSunatFromDate('');
      setSunatToDate('');
      setSunatQueryActive(false);
      setSunatQueryResults([]);
      setServerSunatHits([]);
      setSunatQueryCursor(null);
      setSunatQueryHasMore(false);
      return;
    }
    if (range === 'pending') {
      void runPendingSunatSearch();
      return;
    }
    setSunatCategoryView('all');
    if (range === 'recent50') {
      setSunatFromDate('');
      setSunatToDate('');
      void runSunatServerSearch({ from: '', to: '', pageSize: 20 });
      return;
    }
    const today = getLimaTodayDateKey();
    const from =
      range === 'today' ? today : range === 'yesterday' ? shiftLimaDateKey(today, -1) : shiftLimaDateKey(today, -6);
    const to = range === 'yesterday' ? from : today;
    setSunatFromDate(from);
    setSunatToDate(to);
    void runSunatServerSearch({ from, to, pageSize: 20 });
  };

  const handleLoadMoreSales = async () => {
    if (!profile || loadingMoreSales) return;
    if (salesQueryActive) {
      await runSalesServerSearch({ loadMore: true });
      return;
    }
    setLoadingMoreSales(true);
    try {
      const page = await fetchSalesPage({
        isAdminUser: isAdmin,
        branchScope: profile.branchScope,
        pageSize: 20,
        cursor: salesCursor,
      });
      setExtraSales((prev) => {
        const map = new Map(prev.map((s) => [s.id, s]));
        page.items.forEach((s) => map.set(s.id, s));
        return Array.from(map.values());
      });
      setSalesCursor(page.nextCursor);
      setHasMoreSales(page.hasMore);
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setLoadingMoreSales(false);
    }
  };

  const handleLoadMoreSunatDocs = async () => {
    if (!profile || loadingMoreSunat) return;
    if (sunatQueryActive) {
      await runSunatServerSearch({ loadMore: true });
      return;
    }
    setLoadingMoreSunat(true);
    try {
      const page = await fetchSunatDocumentsPage({
        isAdminUser: isAdmin,
        branchScope: profile.branchScope,
        pageSize: 20,
        cursor: sunatCursor,
      });
      setExtraSunatDocs((prev) => {
        const map = new Map(prev.map((d) => [d.id, d]));
        page.items.forEach((d) => map.set(d.id, d));
        return Array.from(map.values());
      });
      setSunatCursor(page.nextCursor);
      setHasMoreSunat(page.hasMore);
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setLoadingMoreSunat(false);
    }
  };

  const handleLoadMoreCustomers = async () => {
    if (!profile || loadingMoreCust) return;
    setLoadingMoreCust(true);
    try {
      const page = await fetchCustomersPage({
        isAdminUser: isAdmin,
        pageSize: 20,
        cursor: custCursor,
      });
      setExtraCustomers((prev) => {
        const map = new Map(prev.map((c) => [c.id, c]));
        page.items.forEach((c) => map.set(c.id, c));
        return Array.from(map.values());
      });
      setCustCursor(page.nextCursor);
      setHasMoreCust(page.hasMore);
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setLoadingMoreCust(false);
    }
  };

  const allSales = useMemo(() => {
    const map = new Map<string, SaleRecord>();
    sales.forEach((s) => map.set(s.id, s));
    extraSales.forEach((s) => {
      if (!map.has(s.id)) map.set(s.id, s);
    });
    salesQueryResults.forEach((s) => {
      if (!map.has(s.id)) map.set(s.id, s);
    });
    serverSalesHits.forEach((s) => {
      if (!map.has(s.id)) map.set(s.id, s);
    });
    return Array.from(map.values()).sort((a, b) => {
      const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return bm - am;
    });
  }, [sales, extraSales, salesQueryResults, serverSalesHits]);

  const salesById = useMemo(() => {
    const map = new Map<string, SaleRecord>();
    allSales.forEach((s) => map.set(s.id, s));
    return map;
  }, [allSales]);

  const allSunatDocuments = useMemo(() => {
    const map = new Map<string, SunatDocumentRecord>();
    sunatDocuments.forEach((d) => map.set(d.id, d));
    extraSunatDocs.forEach((d) => {
      if (!map.has(d.id)) map.set(d.id, d);
    });
    sunatQueryResults.forEach((d) => {
      if (!map.has(d.id)) map.set(d.id, d);
    });
    serverSunatHits.forEach((d) => {
      if (!map.has(d.id)) map.set(d.id, d);
    });
    return Array.from(map.values()).sort((a, b) => {
      const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return bm - am;
    });
  }, [sunatDocuments, extraSunatDocs, sunatQueryResults, serverSunatHits]);

  const allCustomers = useMemo(() => {
    const map = new Map<string, Customer>();
    customers.forEach((c) => map.set(c.id, c));
    extraCustomers.forEach((c) => {
      if (!map.has(c.id)) map.set(c.id, c);
    });
    serverCustomerHits.forEach((c) => {
      if (!map.has(c.id)) map.set(c.id, c);
    });
    return Array.from(map.values());
  }, [customers, extraCustomers, serverCustomerHits]);

  const authorizedBranches = useMemo(() => {
    const scope = profile?.branchScope ?? [];
    const hasAll = isAdmin || scope.includes('ALL');
    return branches.filter((b) => b.isActive && (hasAll || scope.includes(b.code)));
  }, [branches, isAdmin, profile?.branchScope]);

  const resolveCompanyForBranch = (branchId?: string, branchCode?: string) => {
    const branchObj =
      branches.find(
        (b) => (branchId && b.id === branchId) || (branchCode && b.code === branchCode)
      ) ?? null;
    return {
      branch: branchObj,
      company: resolveBranchFiscalCompany(branchObj, {
        ...companySettings,
        updatedByUid: profile?.uid || '',
      }),
    };
  };

  const getCompatibleNcSeries = (sale: SaleRecord): DocumentSeries[] => {
    const expectedPrefix = sale.documentType === 'factura' ? 'F' : 'B';
    return seriesList.filter(
      (sr) =>
        sr.isActive &&
        sr.branchId === sale.branchId &&
        sr.documentType === 'nota_credito' &&
        sr.series.toUpperCase().startsWith(expectedPrefix)
    );
  };

  const openCreditNoteModalForSale = (sale: SaleRecord) => {
    const compatible = getCompatibleNcSeries(sale);
    setNcSaleTarget(sale);
    setNcSeriesId(compatible[0]?.id || '');
    setNcReason('');
    setNcRestock(true);
  };

  const authorizedRegisters = useMemo(() => {
    const regScope = profile?.registerScope ?? [];
    const hasAllReg = isAdmin || regScope.includes('ALL');
    const branchCodes = new Set(authorizedBranches.map((b) => b.code));
    return registers.filter(
      (r) =>
        r.isActive &&
        branchCodes.has(r.branchCode) &&
        (hasAllReg || regScope.includes(r.code))
    );
  }, [registers, authorizedBranches, isAdmin, profile?.registerScope]);

  const authorizedRegisterCodeSet = useMemo(
    () => new Set(authorizedRegisters.map((r) => r.code)),
    [authorizedRegisters]
  );

  const closedRegistersForOpen = useMemo(() => {
    const uid = profile?.uid;
    return authorizedRegisters.filter(
      (r) =>
        r.status !== 'disconnected' &&
        (!openBranchId || r.branchId === openBranchId) &&
        !(uid && cashSessions.some((s) => s.registerId === r.id && s.status === 'open' && s.openedByUid === uid))
    );
  }, [authorizedRegisters, openBranchId, cashSessions, profile?.uid]);

  const myOpenSessions = useMemo(() => {
    const uid = profile?.uid;
    if (!uid) return [];
    return cashSessions.filter(
      (s) =>
        s.status === 'open' &&
        s.openedByUid === uid &&
        authorizedRegisterCodeSet.has(s.registerCode)
    );
  }, [cashSessions, profile?.uid, authorizedRegisterCodeSet]);

  const primaryMyOpenSession = myOpenSessions[0] ?? null;

  const runSessionsServerSearch = async (overrides?: {
    from?: string;
    to?: string;
    branch?: string;
  }) => {
    if (!profile || sessionsQueryLoading) return;
    const from = overrides?.from ?? sessionFromDate;
    const to = overrides?.to ?? sessionToDate;
    const branch = overrides?.branch ?? sessionBranchFilter;
    setSessionsQueryLoading(true);
    try {
      const fetched = await fetchCashSessionsByDateRange({
        isAdminUser: isAdmin,
        branchScope: profile.branchScope,
        branchFilter: branch,
        fromDate: from || undefined,
        toDate: to || undefined,
        pageSize: 40,
      });
      setExtraSessions(fetched);
      setSessionsQueryActive(true);
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setSessionsQueryLoading(false);
    }
  };

  const mergedCashSessions = useMemo(() => {
    const toMs = (t?: { toMillis?: () => number } | null) =>
      t && typeof t.toMillis === 'function' ? t.toMillis() : 0;
    const map = new Map<string, CashSession>();
    cashSessions.forEach((s) => map.set(s.id, s));
    extraSessions.forEach((s) => map.set(s.id, s));
    return Array.from(map.values()).sort(
      (a, b) => toMs(b.openedAt) - toMs(a.openedAt)
    );
  }, [cashSessions, extraSessions]);

  // Visibilidad por rol: Admin/Supervisor ve todas las cajas; Cajero solo ve las abiertas por él en sus cajas asignadas
  const scopedCashSessions = useMemo(() => {
    if (canViewAllCash) return mergedCashSessions;
    const uid = profile?.uid;
    if (!uid) return [];
    return mergedCashSessions.filter(
      (s) => s.openedByUid === uid && authorizedRegisterCodeSet.has(s.registerCode)
    );
  }, [mergedCashSessions, canViewAllCash, profile?.uid, authorizedRegisterCodeSet]);

  const mySessionIds = useMemo(
    () => new Set(scopedCashSessions.map((s) => s.id)),
    [scopedCashSessions]
  );

  const scopedSales = useMemo(() => {
    if (canViewAllCash) return allSales;
    const uid = profile?.uid;
    if (!uid) return [];
    return allSales.filter(
      (s) => s.cashierUid === uid && authorizedRegisterCodeSet.has(s.registerCode)
    );
  }, [allSales, canViewAllCash, profile?.uid, authorizedRegisterCodeSet]);

  const distinctSessionCashiers = useMemo(() => {
    const map = new Map<string, { key: string; label: string }>();
    scopedCashSessions.forEach((s) => {
      if (!s.openedByUid && !s.registerCode) return;
      const key = `${s.registerCode}::${s.openedByUid}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: `${s.registerCode} — ${s.openedByName}`,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, 'es'));
  }, [scopedCashSessions]);

  // Turnos filtrados
  const filteredSessions = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    const today = getLimaTodayDateKey();
    const isDefaultToday = sessionFromDate === today && sessionToDate === today;

    return scopedCashSessions.filter((s) => {
      if (sessionBranchFilter !== 'ALL' && s.branchCode !== sessionBranchFilter) return false;
      if (canViewAllCash && sessionCashierFilter !== 'ALL') {
        const key = `${s.registerCode}::${s.openedByUid}`;
        if (key !== sessionCashierFilter) return false;
      }
      if (sessionStatusFilter !== 'all' && s.status !== sessionStatusFilter) return false;
      const inRange = isWithinLimaDateRange(s.openedAt, sessionFromDate, sessionToDate);
      const keepOpenShiftVisible =
        isDefaultToday && !sessionsQueryActive && sessionStatusFilter !== 'closed' && s.status === 'open';
      if (!inRange && !keepOpenShiftVisible) return false;
      if (!q) return true;
      return (
        s.openedByName.toLowerCase().includes(q) ||
        s.registerCode.toLowerCase().includes(q) ||
        s.registerName.toLowerCase().includes(q) ||
        s.branchCode.toLowerCase().includes(q)
      );
    });
  }, [
    scopedCashSessions,
    sessionBranchFilter,
    canViewAllCash,
    sessionCashierFilter,
    sessionStatusFilter,
    sessionFromDate,
    sessionToDate,
    sessionsQueryActive,
    sessionSearch,
  ]);

  const sessionStats = useMemo(() => {
    let openCount = 0;
    let totalSales = 0;
    let netDiff = 0;
    for (const s of filteredSessions) {
      if (s.status === 'open') openCount += 1;
      totalSales += s.salesTotal;
      if (s.status === 'closed') netDiff += s.differenceAmount;
    }
    return { openCount, totalSales, netDiff };
  }, [filteredSessions]);

  const hasActiveSaleFilters =
    Boolean(saleSearch.trim()) ||
    Boolean(saleCorrelativeSearch.trim()) ||
    Boolean(saleFromDate) ||
    Boolean(saleToDate) ||
    saleBranchFilter !== 'ALL' ||
    saleRegisterFilter !== 'ALL' ||
    saleStatusFilter !== 'all' ||
    saleDocTypeFilter !== 'all' ||
    salesQueryActive;

  // Ventas filtradas
  const filteredSales = useMemo(() => {
    const tokens = tokenizeSearchQuery(saleSearch);
    const list = scopedSales.filter((s) => {
      if (saleBranchFilter !== 'ALL' && s.branchCode !== saleBranchFilter) return false;
      if (saleRegisterFilter !== 'ALL' && s.registerCode !== saleRegisterFilter) return false;
      if (saleStatusFilter !== 'all' && s.status !== saleStatusFilter) return false;
      if (saleDocTypeFilter !== 'all' && s.documentType !== saleDocTypeFilter) return false;
      if (!isWithinLimaDateRange(s.createdAt, saleFromDate, saleToDate)) return false;
      if (
        saleCorrelativeSearch.trim() &&
        !matchesCorrelativeFilter(s.fullNumber, s.series, s.correlative, saleCorrelativeSearch)
      ) {
        return false;
      }
      if (tokens.length === 0) return true;
      const hay = normalizeSearchText(
        `${s.fullNumber} ${s.customerName} ${s.customerDocNumber} ${s.cashierName} ${s.sellerName} ${s.notes || ''}`
      );
      return tokens.every((t) => hay.includes(t));
    });
    if (!hasActiveSaleFilters && saleQuickRange === 'recent50' && extraSales.length === 0) {
      return list.slice(0, 50);
    }
    return list;
  }, [
    scopedSales,
    saleSearch,
    saleBranchFilter,
    saleRegisterFilter,
    saleStatusFilter,
    saleDocTypeFilter,
    saleFromDate,
    saleToDate,
    saleCorrelativeSearch,
    hasActiveSaleFilters,
    saleQuickRange,
    extraSales.length,
  ]);

  const scopedSunatDocuments = useMemo(() => {
    if (canViewAllCash) return allSunatDocuments;
    const uid = profile?.uid;
    if (!uid) return [];
    const mySaleIdSet = new Set(scopedSales.map((s) => s.id));
    return allSunatDocuments.filter((d) => mySaleIdSet.has(d.saleId));
  }, [allSunatDocuments, canViewAllCash, profile?.uid, scopedSales]);

  const hasActiveSunatFilters =
    sunatCategoryView !== 'all' ||
    sunatBranchFilter !== 'ALL' ||
    Boolean(sunatSearch.trim()) ||
    Boolean(sunatCorrelativeSearch.trim()) ||
    sunatDocTypeFilter !== 'all' ||
    sunatStatusFilter !== 'all' ||
    Boolean(sunatFromDate) ||
    Boolean(sunatToDate) ||
    sunatQueryActive;

  const filteredSunatDocuments = useMemo(() => {
    const tokens = tokenizeSearchQuery(sunatSearch);
    const list = scopedSunatDocuments.filter((d) => {
      if (sunatCategoryView === 'cpe' && d.documentType === 'nota_credito') return false;
      if (sunatCategoryView === 'notas_credito' && d.documentType !== 'nota_credito') return false;
      if (sunatCategoryView === 'anulados' && d.pseStatus !== 'voided_communicated') return false;
      if (
        sunatCategoryView === 'pendientes' &&
        d.pseStatus !== 'pending_send' &&
        d.pseStatus !== 'observed' &&
        d.pseStatus !== 'rejected'
      ) {
        return false;
      }
      if (sunatBranchFilter !== 'ALL' && d.branchCode !== sunatBranchFilter) return false;
      if (sunatDocTypeFilter !== 'all' && d.documentType !== sunatDocTypeFilter) return false;
      if (sunatStatusFilter !== 'all' && d.pseStatus !== sunatStatusFilter) return false;
      if (!isWithinLimaDateRange(d.createdAt, sunatFromDate, sunatToDate)) return false;
      if (
        sunatCorrelativeSearch.trim() &&
        !matchesCorrelativeFilter(d.fullNumber, d.series, d.correlative, sunatCorrelativeSearch) &&
        !(
          d.relatedFullNumber &&
          matchesCorrelativeFilter(d.relatedFullNumber, d.series, d.correlative, sunatCorrelativeSearch)
        )
      ) {
        return false;
      }
      if (tokens.length === 0) return true;
      const hay = normalizeSearchText(
        `${d.fullNumber} ${d.customerName} ${d.customerDocNumber} ${d.branchCode} ${d.relatedFullNumber || ''} ${d.emitterRuc || ''}`
      );
      return tokens.every((t) => hay.includes(t));
    });
    if (!hasActiveSunatFilters && sunatQuickRange === 'recent50' && extraSunatDocs.length === 0) {
      return list.slice(0, 50);
    }
    return list;
  }, [
    scopedSunatDocuments,
    sunatCategoryView,
    sunatBranchFilter,
    sunatSearch,
    sunatCorrelativeSearch,
    sunatDocTypeFilter,
    sunatStatusFilter,
    sunatFromDate,
    sunatToDate,
    hasActiveSunatFilters,
    sunatQuickRange,
    extraSunatDocs.length,
  ]);

  const salesMetrics = useMemo(() => {
    let completedTotal = 0;
    let completedCount = 0;
    let grossMargin = 0;
    let voidedCount = 0;
    for (const s of filteredSales) {
      if (s.status === 'completed') {
        completedTotal += s.total;
        completedCount += 1;
        const cost = s.items.reduce((acc, item) => acc + item.quantity * item.unitCostSnapshot, 0);
        grossMargin += s.total - cost;
      } else {
        voidedCount += 1;
      }
    }
    return { completedTotal, completedCount, grossMargin, voidedCount };
  }, [filteredSales]);

  const scopedMovements = useMemo(() => {
    const map = new Map<string, CashMovement>();
    cashMovements.forEach((m) => map.set(m.id, m));
    loadedMovements.forEach((m) => map.set(m.id, m));
    const merged = Array.from(map.values()).sort((a, b) => {
      const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return bm - am;
    });
    if (canViewAllCash) return merged;
    const uid = profile?.uid;
    if (!uid) return [];
    return merged.filter((m) => m.actorUid === uid);
  }, [cashMovements, loadedMovements, canViewAllCash, profile?.uid]);

  // Movimientos de efectivo filtrados
  const filteredMovements = useMemo(() => {
    const q = movSearch.trim().toLowerCase();
    return scopedMovements.filter((m) => {
      if (movBranchFilter !== 'ALL' && m.branchCode !== movBranchFilter) return false;
      if (!q) return true;
      return (
        m.registerCode.toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q) ||
        m.actorName.toLowerCase().includes(q)
      );
    });
  }, [scopedMovements, movSearch, movBranchFilter]);

  // Clientes filtrados
  const filteredCustomers = useMemo(() => {
    const tokens = tokenizeSearchQuery(customerSearch);
    return allCustomers.filter((c) => {
      if (tokens.length === 0) return true;
      const hay = normalizeSearchText(`${c.documentNumber} ${c.fullName} ${c.phone || ''} ${c.email || ''}`);
      return tokens.every((t) => hay.includes(t));
    });
  }, [allCustomers, customerSearch]);

  const openNewShiftModal = () => {
    if (!canViewAllCash && primaryMyOpenSession) {
      setFeedback({
        type: 'err',
        text: `Ya tienes un turno abierto en ${primaryMyOpenSession.registerCode}. Ciérralo antes de abrir uno nuevo.`,
      });
      return;
    }
    const firstBranch = authorizedBranches[0];
    const uid = profile?.uid;
    const firstAvailableReg = authorizedRegisters.find(
      (r) =>
        r.status !== 'disconnected' &&
        (!firstBranch || r.branchId === firstBranch.id) &&
        !(uid && cashSessions.some((s) => s.registerId === r.id && s.status === 'open' && s.openedByUid === uid))
    );
    setOpenBranchId(firstBranch?.id ?? '');
    setOpenRegisterId(firstAvailableReg?.id ?? '');
    setOpeningAmountStr('0');
    setFeedback(null);
    setOpenModal(true);
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (!canViewAllCash && primaryMyOpenSession) {
      setFeedback({
        type: 'err',
        text: `Ya tienes un turno abierto en ${primaryMyOpenSession.registerCode}. Ciérralo antes de abrir uno nuevo.`,
      });
      setOpenModal(false);
      return;
    }
    const branch = authorizedBranches.find((b) => b.id === openBranchId);
    const register = authorizedRegisters.find((r) => r.id === openRegisterId);
    if (!branch || !register) {
      setFeedback({ type: 'err', text: 'Selecciona una sede y una caja cerrada disponible.' });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      await openCashSession({
        actorUid: profile.uid,
        actorName: profile.fullName,
        branch,
        register,
        openingAmount: Number(openingAmountStr) || 0,
      });
      setOpenModal(false);
      setFeedback({ type: 'ok', text: `Turno abierto correctamente en ${register.code} (${branch.code}).` });
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleCashMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !movModalSession) return;
    setBusy(true);
    setFeedback(null);
    try {
      await recordCashDrawerMovement({
        actorUid: profile.uid,
        actorName: profile.fullName,
        session: movModalSession,
        type: movType,
        amount: Number(movAmountStr),
        reason: movReason,
      });
      setMovModalSession(null);
      setMovAmountStr('');
      setMovReason('');
      setFeedback({ type: 'ok', text: 'Movimiento de efectivo registrado en la sesión de caja.' });
      if (movQueryActive) {
        void runMovementsServerSearch();
      }
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleVoidCashMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !voidMovTarget || !isAdmin) return;
    setBusy(true);
    setFeedback(null);
    try {
      const targetId = voidMovTarget.id;
      const cleanVoidReason = voidMovReason.trim();
      const res = await voidCashDrawerMovement({
        actorUid: profile.uid,
        actorName: profile.fullName,
        movement: voidMovTarget,
        voidReason: voidMovReason,
      });
      setLoadedMovements((prev) =>
        prev.map((m) =>
          m.id === targetId
            ? {
                ...m,
                status: 'voided' as const,
                voidReason: cleanVoidReason,
                voidedByUid: profile.uid,
                voidedByName: profile.fullName,
              }
            : m
        )
      );
      const movLabel = voidMovTarget.type === 'income' ? 'Ingreso' : 'Retiro';
      setVoidMovTarget(null);
      setVoidMovReason('');
      setFeedback({
        type: 'ok',
        text: `${movLabel} anulado en ${voidMovTarget.registerCode}. Efectivo esperado ${
          res.sessionStatus === 'open' ? 'actualizado' : 'y diferencia de cierre recalculados'
        }: ${formatPEN(res.newExpectedCash)}.`,
      });
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !closeModalSession) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await closeCashSession({
        actorUid: profile.uid,
        actorName: profile.fullName,
        session: closeModalSession,
        declaredCash: Number(declaredCashStr) || 0,
        closingNotes,
      });
      setCloseModalSession(null);
      setDeclaredCashStr('');
      setClosingNotes('');
      setFeedback({
        type: 'ok',
        text: `Caja ${closeModalSession.registerCode} cerrada. Diferencia: S/ ${res.differenceAmount.toFixed(2)}.`,
      });
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleVoidSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !voidModalSale) return;
    setBusy(true);
    setFeedback(null);
    try {
      const voidedId = voidModalSale.id;
      const cleanVoidSaleReason = voidReason.trim();
      await voidPosSale({
        actorUid: profile.uid,
        actorName: profile.fullName,
        sale: voidModalSale,
        voidReason,
      });
      const patchVoided = (prev: SaleRecord[]) =>
        prev.map((s) =>
          s.id === voidedId
            ? {
                ...s,
                status: 'voided' as const,
                voidReason: cleanVoidSaleReason,
                voidedByUid: profile.uid,
                voidedByName: profile.fullName,
              }
            : s
        );
      setSalesQueryResults(patchVoided);
      setExtraSales(patchVoided);
      setServerSalesHits(patchVoided);
      setVoidModalSale(null);
      setVoidReason('');
      setFeedback({
        type: 'ok',
        text: `Venta ${voidModalSale.fullNumber} anulada y stock repuesto en almacén ${voidModalSale.warehouseCode}.`,
      });
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setBusy(false);
    }
  };

  const openCustomerModal = (existing: Customer | null) => {
    setEditingCustomer(existing);
    setCustDocType(existing?.documentType ?? 'dni');
    setCustDocNumber(existing?.documentNumber ?? '');
    setCustName(existing?.fullName ?? '');
    setCustType(existing?.customerType ?? 'minorista');
    setCustAddress(existing?.address ?? '');
    setCustPhone(existing?.phone ?? '');
    setCustEmail(existing?.email ?? '');
    setLookingUpCust(false);
    setCustLookupMsg(null);
    setCustomerModalOpen(true);
  };

  const handleLookupCustomer = async () => {
    setCustLookupMsg(null);
    setLookingUpCust(true);
    try {
      const res = await lookupPeruvianDocument({
        docType: custDocType,
        docNumber: custDocNumber,
        existingCustomers: allCustomers,
      });
      setCustName(res.fullName);
      if (res.address) setCustAddress(res.address);
      if (res.phone) setCustPhone(res.phone);
      if (res.email) setCustEmail(res.email);
      const statusExtra = [res.status, res.condition].filter(Boolean).join(' · ');
      setCustLookupMsg({
        type: 'ok',
        text: `Datos obtenidos desde ${res.source}${statusExtra ? ` (${statusExtra})` : ''}.`,
      });
    } catch (error) {
      setCustLookupMsg({ type: 'err', text: extractReadableError(error) });
    } finally {
      setLookingUpCust(false);
    }
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setBusy(true);
    setFeedback(null);
    try {
      const savedCustomer = await saveCustomer({
        actorUid: profile.uid,
        actorName: profile.fullName,
        existing: editingCustomer,
        documentType: custDocType,
        documentNumber: custDocNumber,
        fullName: custName,
        customerType: custType,
        address: custAddress,
        phone: custPhone,
        email: custEmail,
      });
      if (savedCustomer) {
        setExtraCustomers((prev) => {
          const map = new Map(prev.map((c) => [c.id, c]));
          map.set(savedCustomer.id, savedCustomer);
          return Array.from(map.values());
        });
      }
      setCustomerModalOpen(false);
      setFeedback({ type: 'ok', text: 'Cliente guardado correctamente.' });
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleExportCustomersExcel = async () => {
    if (custExporting) return;
    setCustExporting(true);
    setFeedback(null);
    try {
      const hasSearch = customerSearch.trim().length > 0;
      let listToExport: Customer[];
      if (hasSearch) {
        listToExport = filteredCustomers;
      } else if (hasMoreCust) {
        const fetchedAll = await fetchAllCustomersForExport(isAdmin);
        const mergedMap = new Map<string, Customer>();
        allCustomers.forEach((c) => mergedMap.set(c.id, c));
        fetchedAll.forEach((c) => mergedMap.set(c.id, c));
        listToExport = Array.from(mergedMap.values()).sort((a, b) =>
          (a.fullName || '').localeCompare(b.fullName || '', 'es-PE')
        );
      } else {
        listToExport = allCustomers;
      }

      if (listToExport.length === 0) {
        setFeedback({ type: 'err', text: 'No hay clientes para exportar.' });
        return;
      }

      await exportCustomersExcel(listToExport);
      setFeedback({
        type: 'ok',
        text: `Excel de clientes exportado (${listToExport.length.toLocaleString('es-PE')} registros).`,
      });
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    } finally {
      setCustExporting(false);
    }
  };

  const openCustomerImportModal = () => {
    setCustImportFileName('');
    setCustParsedRows([]);
    setCustImportProgress(null);
    setCustImportErrorMsg(null);
    setCustParsingImport(false);
    setCustImporting(false);
    setCustImportModalOpen(true);
  };

  const handleCustomerImportFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCustImportFileName(file.name);
    setCustParsingImport(true);
    setCustImportProgress(null);
    setCustImportErrorMsg(null);
    setCustParsedRows([]);
    setFeedback(null);
    try {
      const rows = await parseCustomersSpreadsheetFile(file);
      setCustParsedRows(rows);
    } catch (error) {
      setCustImportErrorMsg(extractReadableError(error));
    } finally {
      setCustParsingImport(false);
    }
  };

  const validCustomerImportRows = useMemo(
    () => custParsedRows.filter((r) => !r.error),
    [custParsedRows]
  );
  const errorCustomerImportRows = useMemo(
    () => custParsedRows.filter((r) => Boolean(r.error)),
    [custParsedRows]
  );

  const handleConfirmCustomerImport = async () => {
    if (!profile || custImporting || validCustomerImportRows.length === 0) return;
    setCustImporting(true);
    setCustImportErrorMsg(null);
    setFeedback(null);
    try {
      const result = await importCustomersBatch({
        actorUid: profile.uid,
        actorName: profile.fullName,
        rows: custParsedRows,
        existingCustomers: allCustomers,
        onProgress: (p) => setCustImportProgress(p),
      });

      setExtraCustomers((prev) => {
        const map = new Map(prev.map((c) => [c.id, c]));
        result.savedCustomers.forEach((c) => map.set(c.id, c));
        return Array.from(map.values());
      });

      if (canViewAllCash && canViewCustomersTab) {
        void getCollectionCountScoped({
          collectionName: 'customers',
          isAdminUser: isAdmin,
          branchScope: profile.branchScope,
        })
          .then((cnt) => setServerCustomersCount(cnt))
          .catch(() => undefined);
      }

      setCustImportModalOpen(false);
      setFeedback({
        type: 'ok',
        text: `Clientes importados: ${result.createdCount.toLocaleString('es-PE')} nuevos, ${result.updatedCount.toLocaleString('es-PE')} actualizados${
          result.dedupedCount > 0 ? ` (${result.dedupedCount} filas duplicadas combinadas)` : ''
        }.`,
      });
    } catch (error) {
      setCustImportErrorMsg(extractReadableError(error));
    } finally {
      setCustImporting(false);
    }
  };

  const handleExportSalesExcel = async () => {
    if (filteredSales.length === 0) return;
    const header: SheetData[number] = [
      { value: 'Comprobante', fontWeight: 'bold' },
      { value: 'Tipo', fontWeight: 'bold' },
      { value: 'Fecha/Hora', fontWeight: 'bold' },
      { value: 'Sede', fontWeight: 'bold' },
      { value: 'Caja', fontWeight: 'bold' },
      { value: 'Cliente Doc', fontWeight: 'bold' },
      { value: 'Cliente Nombre', fontWeight: 'bold' },
      { value: 'Cajero', fontWeight: 'bold' },
      { value: 'Medios de Pago', fontWeight: 'bold' },
      { value: 'Subtotal (S/)', fontWeight: 'bold' },
      { value: 'Descuento (S/)', fontWeight: 'bold' },
      { value: 'IGV (S/)', fontWeight: 'bold' },
      { value: 'Total (S/)', fontWeight: 'bold' },
      { value: 'Estado', fontWeight: 'bold' },
    ];

    const rows: SheetData = [
      header,
      ...filteredSales.map((s) => [
        s.fullNumber,
        s.documentType.toUpperCase(),
        formatLimaDateTime(s.createdAt),
        s.branchCode,
        s.registerCode,
        s.customerDocNumber,
        s.customerName,
        s.cashierName,
        s.payments
          .map((p) => `${PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method}: ${p.amount.toFixed(2)}`)
          .join(' | '),
        s.subtotal,
        s.discountTotal,
        s.taxTotal,
        s.total,
        s.status === 'completed' ? 'Completada' : 'Anulada',
      ]),
    ];

    await writeXlsxFile(rows, { sheet: 'Ventas_POS' }).toFile(
      `ventas_pos_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  useEffect(() => {
    if (!reportModal || !profile) {
      setReportSessionSales(null);
      setReportSessionMovements(null);
      return;
    }
    const targetSession = reportModal.session;
    let cancelled = false;
    void Promise.allSettled([
      fetchSalesBySessionId({
        sessionId: targetSession.id,
        branchCode: targetSession.branchCode,
        isAdminUser: isAdmin,
        branchScope: profile.branchScope,
      }),
      fetchCashMovementsBySessionId({
        sessionId: targetSession.id,
        branchCode: targetSession.branchCode,
        isAdminUser: isAdmin,
        branchScope: profile.branchScope,
      }),
    ]).then(([salesRes, movRes]) => {
      if (cancelled) return;
      if (salesRes.status === 'fulfilled') {
        setReportSessionSales({ sessionId: targetSession.id, sales: salesRes.value });
      }
      if (movRes.status === 'fulfilled') {
        setReportSessionMovements({ sessionId: targetSession.id, movements: movRes.value });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [reportModal?.session.id, reportModal?.session.branchCode, profile?.uid, isAdmin, profile?.branchScope]);

  const activeReportData = useMemo(() => {
    if (!reportModal) return null;
    const branchObj = branches.find((b) => b.id === reportModal.session.branchId) ?? null;
    const mergedMap = new Map<string, SaleRecord>();
    allSales.forEach((s) => mergedMap.set(s.id, s));
    if (reportSessionSales?.sessionId === reportModal.session.id) {
      reportSessionSales.sales.forEach((s) => mergedMap.set(s.id, s));
    }
    const mergedMovMap = new Map<string, CashMovement>();
    scopedMovements.forEach((m) => mergedMovMap.set(m.id, m));
    if (reportSessionMovements?.sessionId === reportModal.session.id) {
      reportSessionMovements.movements.forEach((m) => mergedMovMap.set(m.id, m));
    }
    return buildCashSessionReportData({
      session: reportModal.session,
      sales: Array.from(mergedMap.values()),
      movements: Array.from(mergedMovMap.values()),
      sunatDocuments: allSunatDocuments,
      branch: branchObj,
      company: companySettings,
    });
  }, [
    reportModal,
    reportSessionSales,
    reportSessionMovements,
    branches,
    allSales,
    scopedMovements,
    allSunatDocuments,
    companySettings,
  ]);

  const handleOpenSessionReport = (session: CashSession, format: CashReportFormat) => {
    setReportMenuAnchor(null);
    setReportModal({ session, format });
  };

  const handleExportSessionExcel = async (session: CashSession) => {
    setReportMenuAnchor(null);
    const branchObj = branches.find((b) => b.id === session.branchId) ?? null;
    const mergedMap = new Map<string, SaleRecord>();
    allSales.forEach((s) => mergedMap.set(s.id, s));
    const mergedMovMap = new Map<string, CashMovement>();
    scopedMovements.forEach((m) => mergedMovMap.set(m.id, m));
    if (profile) {
      const [salesRes, movRes] = await Promise.allSettled([
        fetchSalesBySessionId({
          sessionId: session.id,
          branchCode: session.branchCode,
          isAdminUser: isAdmin,
          branchScope: profile.branchScope,
        }),
        fetchCashMovementsBySessionId({
          sessionId: session.id,
          branchCode: session.branchCode,
          isAdminUser: isAdmin,
          branchScope: profile.branchScope,
        }),
      ]);
      if (salesRes.status === 'fulfilled') {
        salesRes.value.forEach((s) => mergedMap.set(s.id, s));
      }
      if (movRes.status === 'fulfilled') {
        movRes.value.forEach((m) => mergedMovMap.set(m.id, m));
      }
    }
    const reportData = buildCashSessionReportData({
      session,
      sales: Array.from(mergedMap.values()),
      movements: Array.from(mergedMovMap.values()),
      sunatDocuments: allSunatDocuments,
      branch: branchObj,
      company: companySettings,
    });
    try {
      await exportCashSessionExcel(reportData);
      setFeedback({
        type: 'ok',
        text: `Excel de caja ${session.registerCode} descargado (Resumen, Ventas, Productos y Movimientos).`,
      });
    } catch (error) {
      setFeedback({ type: 'err', text: extractReadableError(error) });
    }
  };

  const visibleSubTabs: { id: SubTab; label: string }[] = useMemo(
    () =>
      [
        ...(canViewShiftsTab
          ? [{ id: 'turnos' as SubTab, label: `Turnos y Arqueos (${scopedCashSessions.length})` }]
          : []),
        ...(canViewSalesTab
          ? [
              {
                id: 'ventas' as SubTab,
                label: `Historial de Ventas (${canViewAllCash ? (serverSalesCount ?? allSales.length) : scopedSales.length})`,
              },
            ]
          : []),
        ...(canViewSunatTab
          ? [
              {
                id: 'sunat' as SubTab,
                label: `Facturación SUNAT (${canViewAllCash ? (serverSunatCount ?? allSunatDocuments.length) : scopedSunatDocuments.length})`,
              },
            ]
          : []),
        ...(canViewMovementsTab
          ? [
              {
                id: 'movimientos' as SubTab,
                label: canViewAllCash
                  ? `Movimientos de Efectivo (${scopedMovements.length})`
                  : `Mis Movimientos de Efectivo (${scopedMovements.length})`,
              },
            ]
          : []),
        ...(canViewCustomersTab
          ? [{ id: 'clientes' as SubTab, label: `Clientes (${serverCustomersCount ?? allCustomers.length})` }]
          : []),
      ],
    [
      canViewShiftsTab,
      canViewSalesTab,
      canViewSunatTab,
      canViewMovementsTab,
      canViewCustomersTab,
      canViewAllCash,
      scopedCashSessions.length,
      serverSalesCount,
      allSales.length,
      scopedSales.length,
      serverSunatCount,
      allSunatDocuments.length,
      scopedSunatDocuments.length,
      scopedMovements.length,
      serverCustomersCount,
      allCustomers.length,
    ]
  );

  useEffect(() => {
    if (visibleSubTabs.length > 0 && !visibleSubTabs.some((t) => t.id === subTab)) {
      setSubTab(visibleSubTabs[0].id);
    }
  }, [visibleSubTabs, subTab]);

  const liveCloseDiff = closeModalSession
    ? (Number(declaredCashStr) || 0) - closeModalSession.expectedCash
    : 0;

  return (
    <div className="space-y-6">
      <div className={reportModal || previewSale || previewSunatDoc ? 'space-y-6 print:hidden' : 'space-y-6'}>
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {canViewSunatTab || canViewCustomersTab
              ? 'Operaciones de Caja, Arqueos y Ventas'
              : 'Control de Tu Caja y Tus Ventas'}
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            {canViewSunatTab && canViewCustomersTab
              ? 'Control de Cajas, Ventas POS y Clientes'
              : canViewSunatTab
                ? 'Control de Cajas, Ventas y Facturación SUNAT'
                : 'Mis Turnos de Caja y Ventas POS'}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {(canCreatePos || canEditPos) && primaryMyOpenSession ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setCloseModalSession(primaryMyOpenSession);
                  setDeclaredCashStr(primaryMyOpenSession.expectedCash.toFixed(2));
                  setClosingNotes('');
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-4 h-4" />
                Cerrar turno · {primaryMyOpenSession.registerCode}
              </button>
              {canViewAllCash && canCreatePos && closedRegistersForOpen.length > 0 && (
                <button
                  type="button"
                  onClick={openNewShiftModal}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Unlock className="w-4 h-4" />
                  Abrir otra caja
                </button>
              )}
            </>
          ) : (
            canCreatePos && (
              <button
                type="button"
                onClick={openNewShiftModal}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Unlock className="w-4 h-4" />
                Abrir turno
              </button>
            )
          )}
          {canCreatePos && (
            <button
              type="button"
              onClick={onOpenPos}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Monitor className="w-4 h-4" />
              Ir al Punto de Venta
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-sm flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline cursor-pointer shrink-0"
          >
            Ocultar
          </button>
        </div>
      )}

      {/* Sub-navegación */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {visibleSubTabs.map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: TURNOS Y ARQUEOS DE CAJA */}
      {subTab === 'turnos' && canViewShiftsTab && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Turnos abiertos ahora</p>
              <p className="mt-1.5 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
                {sessionStats.openCount}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Ventas en turnos listados</p>
              <p className="mt-1.5 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
                {formatPEN(sessionStats.totalSales)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Diferencia acumulada (cierres)</p>
              <p
                className={`mt-1.5 text-2xl font-semibold tabular-nums font-mono ${
                  sessionStats.netDiff < -0.009
                    ? 'text-red-700'
                    : sessionStats.netDiff > 0.009
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                }`}
              >
                {sessionStats.netDiff > 0 ? `+${formatPEN(sessionStats.netDiff)}` : formatPEN(sessionStats.netDiff)}
              </p>
            </div>
          </div>

          {!canViewAllCash ? (
            <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                <strong>Vista personal de cajero:</strong> por privacidad y control, solo ves tus propias cajas y turnos abiertos o cerrados.
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
              <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0" />
              <span>
                <strong>Supervisión global:</strong> estás viendo todas las cajas de tus sedes autorizadas con acceso a reportes en Ticket, PDF A4 y Excel.
              </span>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={sessionSearch}
                  onChange={(e) => setSessionSearch(e.target.value)}
                  placeholder={
                    canViewAllCash
                      ? 'Buscar por nombre de cajero, caja o sede...'
                      : 'Buscar por caja o sede...'
                  }
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <select
                value={sessionBranchFilter}
                onChange={(e) => setSessionBranchFilter(e.target.value)}
                className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="ALL">Todas las sedes</option>
                {authorizedBranches.map((b) => (
                  <option key={b.id} value={b.code}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>

              {canViewAllCash && (
                <select
                  value={sessionCashierFilter}
                  onChange={(e) => setSessionCashierFilter(e.target.value)}
                  className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
                >
                  <option value="ALL">Todas las cajas / usuarios</option>
                  {distinctSessionCashiers.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={sessionStatusFilter}
                onChange={(e) => setSessionStatusFilter(e.target.value as 'all' | 'open' | 'closed')}
                className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="all">Todos los estados</option>
                <option value="open">Turnos abiertos</option>
                <option value="closed">Turnos cerrados</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Desde:</span>
                <input
                  type="date"
                  value={sessionFromDate}
                  onChange={(e) => setSessionFromDate(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Hasta:</span>
                <input
                  type="date"
                  value={sessionToDate}
                  onChange={(e) => setSessionToDate(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
                />
              </div>
              <button
                type="button"
                disabled={sessionsQueryLoading}
                onClick={() => void runSessionsServerSearch()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                {sessionsQueryLoading ? 'Buscando...' : 'Buscar'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const today = getLimaTodayDateKey();
                  setSessionFromDate(today);
                  setSessionToDate(today);
                  setExtraSessions([]);
                  setSessionsQueryActive(false);
                }}
                className="px-2.5 py-1.5 font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => {
                  setSessionFromDate('');
                  setSessionToDate('');
                  setExtraSessions([]);
                  setSessionsQueryActive(false);
                }}
                className="px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Ver recientes ({cashSessions.length})
              </button>
              {(sessionSearch ||
                sessionBranchFilter !== 'ALL' ||
                sessionCashierFilter !== 'ALL' ||
                sessionStatusFilter !== 'all' ||
                sessionsQueryActive ||
                sessionFromDate !== getLimaTodayDateKey() ||
                sessionToDate !== getLimaTodayDateKey()) && (
                <button
                  type="button"
                  onClick={() => {
                    const today = getLimaTodayDateKey();
                    setSessionSearch('');
                    setSessionBranchFilter('ALL');
                    setSessionCashierFilter('ALL');
                    setSessionStatusFilter('all');
                    setSessionFromDate(today);
                    setSessionToDate(today);
                    setExtraSessions([]);
                    setSessionsQueryActive(false);
                  }}
                  className="px-2.5 py-1.5 text-slate-600 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Sede / Caja</th>
                    <th className="px-4 py-3">Cajero / Apertura y Cierre</th>
                    <th className="px-4 py-3 text-right">Saldo Inicial</th>
                    <th className="px-4 py-3 text-right">Efectivo / Digital / Tarj.</th>
                    <th className="px-4 py-3 text-right">Ingr. / Ret.</th>
                    <th className="px-4 py-3 text-right">Esperado vs Declarado</th>
                    <th className="px-4 py-3 text-right">Diferencia</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSessions.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-500">
                        No hay turnos de caja registrados para los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    filteredSessions.map((s) => {
                      const diffLabel =
                        s.status === 'open'
                          ? 'En curso'
                          : Math.abs(s.differenceAmount) < 0.01
                            ? 'Cuadrado'
                            : s.differenceAmount < 0
                              ? 'Faltante'
                              : 'Sobrante';
                      const diffClass =
                        s.status === 'open'
                          ? 'text-slate-400'
                          : Math.abs(s.differenceAmount) < 0.01
                            ? 'text-emerald-700'
                            : s.differenceAmount < 0
                              ? 'text-red-700 font-semibold'
                              : 'text-amber-700 font-semibold';

                      const canOperateThisShift =
                        s.status === 'open' &&
                        (canCreatePos || canEditPos) &&
                        (canViewAllCash || s.openedByUid === profile?.uid);

                      return (
                        <tr key={s.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <p className="font-mono font-medium text-slate-900">
                              {s.registerCode} · {s.branchCode}
                            </p>
                            <p className="text-xs text-slate-500">{s.registerName}</p>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <p className="font-medium text-slate-900">{s.openedByName}</p>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                              Ap: {formatLimaDateTime(s.openedAt)}
                            </p>
                            {s.status === 'closed' && (
                              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                                Ci: {formatLimaDateTime(s.closedAt)}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {formatPEN(s.openingAmount)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                            <p>Ef: {formatPEN(s.cashSalesTotal)}</p>
                            <p className="text-slate-500">
                              Dig: {formatPEN(s.digitalSalesTotal)} · T: {formatPEN(s.cardSalesTotal)}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                            <p className="text-emerald-700">+{formatPEN(s.cashInTotal)}</p>
                            <p className="text-red-700">-{formatPEN(s.cashOutTotal)}</p>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                            <p className="text-slate-900 font-medium">Esp: {formatPEN(s.expectedCash)}</p>
                            <p className="text-slate-500">
                              {s.status === 'closed' ? `Dec: ${formatPEN(s.declaredCash)}` : 'Pendiente cierre'}
                            </p>
                          </td>
                          <td className={`px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap ${diffClass}`}>
                            {s.status === 'open' ? (
                              '—'
                            ) : (
                              <div>
                                <p>
                                  {s.differenceAmount > 0
                                    ? `+${formatPEN(s.differenceAmount)}`
                                    : formatPEN(s.differenceAmount)}
                                </p>
                                <p className="text-[11px] font-sans">{diffLabel}</p>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={`text-xs font-medium ${
                                s.status === 'open' ? 'text-emerald-700' : 'text-slate-500'
                              }`}
                            >
                              {s.status === 'open' ? 'Aperturada' : 'Cerrada'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  if (reportMenuAnchor?.session.id === s.id) {
                                    setReportMenuAnchor(null);
                                    return;
                                  }
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const openUp = window.innerHeight - rect.bottom < 250;
                                  setReportMenuAnchor({
                                    session: s,
                                    top: openUp ? rect.top - 6 : rect.bottom + 6,
                                    right: Math.max(12, window.innerWidth - rect.right),
                                    openUp,
                                  });
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100 cursor-pointer"
                                title="Reportes PDF, Ticket y Excel de esta caja"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                Reportes
                                <ChevronDown className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setInspectSession(s)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                                title="Ver detalle rápido del turno"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              {canOperateThisShift && (
                                <>
                                  {(canViewMovementsTab || canEditPos) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setMovModalSession(s);
                                        setMovType('withdrawal');
                                        setMovAmountStr('');
                                        setMovReason('');
                                      }}
                                      className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                                    >
                                      Mov. efectivo
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCloseModalSession(s);
                                      setDeclaredCashStr(s.expectedCash.toFixed(2));
                                      setClosingNotes('');
                                    }}
                                    className="px-2.5 py-1 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer"
                                  >
                                    Cerrar caja
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: HISTORIAL DE VENTAS Y ANULACIONES */}
      {subTab === 'ventas' && canViewSalesTab && (
        <div className="space-y-5">
          <div className={`grid grid-cols-1 ${canViewMargins ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-4`}>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Ventas completadas (filtro)</p>
              <p className="mt-1.5 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
                {formatPEN(salesMetrics.completedTotal)}
              </p>
              <p className="mt-1 text-xs text-slate-500 tabular-nums">
                {salesMetrics.completedCount} operaciones · {salesMetrics.voidedCount} anuladas
              </p>
            </div>
            {canViewMargins && (
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <p className="text-xs font-medium text-slate-500">Margen bruto estimado</p>
                <p className="mt-1.5 text-2xl font-semibold text-emerald-700 tabular-nums font-mono">
                  {formatPEN(salesMetrics.grossMargin)}
                </p>
                <p className="mt-1 text-xs text-slate-500">Calculado vs costo snapshot al vender</p>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Ticket promedio</p>
              <p className="mt-1.5 text-2xl font-semibold text-slate-900 tabular-nums font-mono">
                {salesMetrics.completedCount > 0
                  ? formatPEN(salesMetrics.completedTotal / salesMetrics.completedCount)
                  : 'S/ 0.00'}
              </p>
              <p className="mt-1 text-xs text-slate-500">Según comprobantes vigentes</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3 text-xs">
            {/* Atajos de fecha + acciones */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">Consultar:</span>
                {(
                  [
                    { id: 'recent50', label: 'Últimas 20' },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    disabled={salesQueryLoading}
                    onClick={() => applySaleQuickRange(chip.id)}
                    className={`px-2.5 py-1 rounded-md border font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      saleQuickRange === chip.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
                {canViewAllCash && (
                  <button
                    type="button"
                    onClick={() => void runCountsOnDemand()}
                    className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                    title="Contar total histórico en servidor"
                  >
                    {serverSalesCount !== null
                      ? `Total: ${serverSalesCount.toLocaleString('es-PE')}`
                      : 'Contar total'}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSaleCustomerFilter((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-md border font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    showSaleCustomerFilter || saleSearch
                      ? 'bg-slate-100 text-slate-900 border-slate-400'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {showSaleCustomerFilter || saleSearch ? 'Ocultar cliente / RUC' : '+ Cliente / RUC / DNI'}
                </button>
                {canExport && (
                  <button
                    type="button"
                    onClick={() => void handleExportSalesExcel()}
                    disabled={filteredSales.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Exportar Excel
                  </button>
                )}
              </div>
            </div>

            {/* Filtros principales: Sede / Comprobante / Correlativo / Fecha / Buscar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSaleQuickRange(saleFromDate || saleToDate ? 'custom' : 'recent50');
                void runSalesServerSearch();
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <select
                value={saleBranchFilter}
                onChange={(e) => setSaleBranchFilter(e.target.value)}
                className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="ALL">Todas las sedes</option>
                {authorizedBranches.map((b) => (
                  <option key={b.id} value={b.code}>
                    {b.code}
                  </option>
                ))}
              </select>
              <select
                value={saleDocTypeFilter}
                onChange={(e) => setSaleDocTypeFilter(e.target.value as 'all' | 'factura' | 'boleta' | 'ticket')}
                className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="all">Comprobante: Todos</option>
                <option value="boleta">Boleta</option>
                <option value="factura">Factura</option>
                <option value="ticket">Ticket de venta</option>
              </select>
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={saleCorrelativeSearch}
                  onChange={(e) => setSaleCorrelativeSearch(e.target.value)}
                  placeholder="Correlativo (ej. B001-5 o 12)"
                  className="w-full pl-8 pr-8 py-2 font-mono bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
                {(searchingServerSales || salesQueryLoading) && (
                  <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Desde:</span>
                <input
                  type="date"
                  value={saleFromDate}
                  onChange={(e) => {
                    setSaleFromDate(e.target.value);
                    setSaleQuickRange('custom');
                  }}
                  className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Hasta:</span>
                <input
                  type="date"
                  value={saleToDate}
                  onChange={(e) => {
                    setSaleToDate(e.target.value);
                    setSaleQuickRange('custom');
                  }}
                  className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
                />
              </div>
              <select
                value={saleRegisterFilter}
                onChange={(e) => setSaleRegisterFilter(e.target.value)}
                className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="ALL">Todas las cajas</option>
                {authorizedRegisters.map((r) => (
                  <option key={r.id} value={r.code}>
                    {r.code}
                  </option>
                ))}
              </select>
              <select
                value={saleStatusFilter}
                onChange={(e) => setSaleStatusFilter(e.target.value as 'all' | 'completed' | 'voided')}
                className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="all">Estado: Todos</option>
                <option value="completed">Completadas</option>
                <option value="voided">Anuladas</option>
              </select>
              <button
                type="submit"
                disabled={salesQueryLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {salesQueryLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                Buscar
              </button>
              {hasActiveSaleFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSaleSearch('');
                    setShowSaleCustomerFilter(false);
                    setSaleBranchFilter('ALL');
                    setSaleRegisterFilter('ALL');
                    setSaleStatusFilter('all');
                    setSaleDocTypeFilter('all');
                    setSaleCorrelativeSearch('');
                    applySaleQuickRange('none');
                  }}
                  className="px-2.5 py-2 text-slate-600 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </form>

            {/* Filtro secundario opcional: Cliente / RUC / DNI / Cajero */}
            {(showSaleCustomerFilter || saleSearch) && (
              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={saleSearch}
                    onChange={(e) => setSaleSearch(e.target.value)}
                    placeholder={
                      canViewAllCash
                        ? 'Opcional: RUC/DNI, nombre de cliente o cajero...'
                        : 'Opcional: RUC/DNI o nombre de cliente...'
                    }
                    className="w-full pl-8 pr-8 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-slate-900/15"
                  />
                  {searchingServerSales && (
                    <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
                  )}
                </div>
                <span className="text-[11px] text-slate-500">
                  Útil para facturas, devoluciones o reimpresiones sin el número de boleta.
                </span>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-2.5 py-2.5">Comprobante</th>
                    <th className="px-2.5 py-2.5">Fecha / Hora</th>
                    <th className="px-2.5 py-2.5">Sede / Caja</th>
                    <th className="px-2.5 py-2.5">Cliente</th>
                    <th className="px-2.5 py-2.5">Medios de Pago</th>
                    <th className="px-2.5 py-2.5 text-right">Total</th>
                    {canViewMargins && <th className="px-2.5 py-2.5 text-right">Margen</th>}
                    <th className="px-2.5 py-2.5">Estado</th>
                    <th className="px-2.5 py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSales.length === 0 ? (
                    <tr>
                      <td colSpan={canViewMargins ? 9 : 8} className="px-4 py-10 text-center text-sm text-slate-500">
                        {!salesQueryActive && allSales.length === 0
                          ? 'Ingresa el correlativo del comprobante o usa los filtros y presiona Buscar. También puedes pulsar "Últimas 20".'
                          : 'No se encontraron ventas registradas para los filtros actuales.'}
                      </td>
                    </tr>
                  ) : (
                    filteredSales.map((s) => {
                      const cost = s.items.reduce(
                        (acc, item) => acc + item.quantity * item.unitCostSnapshot,
                        0
                      );
                      const margin = s.total - cost;
                      const paymentsSummary = s.payments
                        .map(
                          (p) =>
                            `${PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method} (${formatPEN(p.amount)})`
                        )
                        .join(' · ');

                      return (
                        <tr key={s.id} className="hover:bg-slate-50/70">
                          <td className="px-2.5 py-2.5 whitespace-nowrap">
                            <p className="font-mono font-semibold text-slate-900">{s.fullNumber}</p>
                            <p className="text-xs text-slate-500 uppercase">
                              {s.documentType} · {s.items.length} ítem(s)
                            </p>
                          </td>
                          <td className="px-2.5 py-2.5 whitespace-nowrap font-mono text-xs text-slate-600 tabular-nums">
                            {formatLimaDateTime(s.createdAt)}
                          </td>
                          <td className="px-2.5 py-2.5 whitespace-nowrap">
                            <p className="font-mono text-xs font-medium text-slate-900">
                              {s.branchCode} · {s.registerCode}
                            </p>
                            <p className="text-xs text-slate-500">{s.cashierName}</p>
                          </td>
                          <td className="px-2.5 py-2.5">
                            <p className="font-medium text-slate-900 max-w-[155px] truncate">{s.customerName}</p>
                            <p className="text-xs font-mono text-slate-500">{s.customerDocNumber}</p>
                          </td>
                          <td className="px-2.5 py-2.5 text-xs text-slate-700 max-w-[175px]">
                            <span className="line-clamp-2">{paymentsSummary}</span>
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatPEN(s.total)}
                          </td>
                          {canViewMargins && (
                            <td className="px-2.5 py-2.5 text-right font-mono text-xs text-emerald-700 tabular-nums whitespace-nowrap">
                              {s.status === 'completed' ? formatPEN(margin) : '—'}
                            </td>
                          )}
                          <td className="px-2.5 py-2.5 whitespace-nowrap">
                            <span
                              className={`text-xs font-medium ${
                                s.status === 'completed' ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {s.status === 'completed' ? 'Completada' : 'Anulada'}
                            </span>
                          </td>
                          <td className="px-2.5 py-2.5 text-right align-middle">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5 min-w-[155px]">
                              <button
                                type="button"
                                onClick={() => setPreviewSale(s)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                                title="Ver comprobante"
                              >
                                <ReceiptText className="w-3.5 h-3.5" />
                                Ticket
                              </button>
                              {s.status === 'completed' &&
                                (() => {
                                  const isFiscalPse =
                                    s.documentType !== 'ticket' &&
                                    resolveCompanyForBranch(s.branchId, s.branchCode).company.pseProvider !== 'interno';
                                  const alreadyVoidedNc = allSunatDocuments.some(
                                    (sd) =>
                                      sd.saleId === s.id &&
                                      sd.documentType !== 'nota_credito' &&
                                      sd.pseStatus === 'voided_communicated'
                                  );
                                  if (isFiscalPse && !alreadyVoidedNc) {
                                    if (!canVoidSale && !canSunatVoid) return null;
                                    return (
                                      <button
                                        type="button"
                                        onClick={() => openCreditNoteModalForSale(s)}
                                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded hover:bg-rose-100 cursor-pointer whitespace-nowrap shrink-0"
                                        title="Emitir Nota de Crédito SUNAT, anular venta y reponer stock/caja"
                                      >
                                        <Ban className="w-3.5 h-3.5" />
                                        NC / Anular
                                      </button>
                                    );
                                  }
                                  if (!canVoidSale) return null;
                                  return (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setVoidModalSale(s);
                                        setVoidReason('');
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 cursor-pointer whitespace-nowrap shrink-0"
                                      title="Anular venta"
                                    >
                                      <Ban className="w-3.5 h-3.5" />
                                      Anular
                                    </button>
                                  );
                                })()}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 tabular-nums">
                {!hasActiveSaleFilters && saleQuickRange === 'recent50' && extraSales.length === 0
                  ? `Mostrando las últimas ${filteredSales.length} ventas${
                      serverSalesCount !== null ? ` de ${serverSalesCount.toLocaleString('es-PE')} en total` : ''
                    }`
                  : `Mostrando ${filteredSales.length.toLocaleString('es-PE')} ventas${
                      salesQueryActive
                        ? ' (consulta en servidor)'
                        : serverSalesCount !== null
                          ? ` · ${serverSalesCount.toLocaleString('es-PE')} en total`
                          : ''
                    }`}
              </span>
              {((salesQueryActive && salesQueryHasMore) ||
                (!salesQueryActive && canViewAllCash && hasMoreSales && (serverSalesCount === null || allSales.length < serverSalesCount))) && (
                <button
                  type="button"
                  disabled={loadingMoreSales || salesQueryLoading}
                  onClick={() => void handleLoadMoreSales()}
                  className="px-3.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  {loadingMoreSales || salesQueryLoading
                    ? 'Cargando...'
                    : salesQueryActive
                      ? 'Cargar más del rango (+20)'
                      : 'Cargar más ventas (+20)'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: MOVIMIENTOS DE EFECTIVO */}
      {subTab === 'movimientos' && canViewMovementsTab && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">Consultar:</span>
                {(
                  [
                    { id: 'recent50', label: 'Últimos 20' },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    disabled={movQueryLoading}
                    onClick={() => applyMovQuickRange(chip.id)}
                    className={`px-2.5 py-1 rounded-md border font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      movQuickRange === chip.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              {!canViewAllCash && (
                <span className="text-xs text-slate-500">
                  Mostrando únicamente tus ingresos y retiros registrados.
                </span>
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setMovQuickRange(movFromDate || movToDate ? 'custom' : 'recent50');
                void runMovementsServerSearch();
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={movSearch}
                  onChange={(e) => setMovSearch(e.target.value)}
                  placeholder="Filtrar motivo, caja o responsable..."
                  className="w-full pl-8 pr-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
              <select
                value={movBranchFilter}
                onChange={(e) => setMovBranchFilter(e.target.value)}
                className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="ALL">Todas las sedes</option>
                {authorizedBranches.map((b) => (
                  <option key={b.id} value={b.code}>
                    {b.code}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={movFromDate}
                onChange={(e) => {
                  setMovFromDate(e.target.value);
                  setMovQuickRange('custom');
                }}
                className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
              />
              <input
                type="date"
                value={movToDate}
                onChange={(e) => {
                  setMovToDate(e.target.value);
                  setMovQuickRange('custom');
                }}
                className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
              />
              <button
                type="submit"
                disabled={movQueryLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {movQueryLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                Buscar
              </button>
              {movQueryActive && (
                <button
                  type="button"
                  onClick={() => {
                    setMovSearch('');
                    setMovBranchFilter('ALL');
                    applyMovQuickRange('none');
                  }}
                  className="px-2.5 py-2 text-slate-600 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Fecha / Hora</th>
                    <th className="px-4 py-3">Sede / Caja</th>
                    <th className="px-4 py-3">Tipo</th>
                    <th className="px-4 py-3 text-right">Monto</th>
                    <th className="px-4 py-3">Motivo</th>
                    <th className="px-4 py-3">Registrado por</th>
                    <th className="px-4 py-3 text-right">{isAdmin ? 'Estado / Acción' : 'Estado'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMovements.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                        {!movQueryActive && cashMovements.length === 0
                          ? 'Filtra por fecha, caja o motivo y presiona Buscar para consultar movimientos de caja. También puedes pulsar "Últimos 20".'
                          : canViewAllCash
                            ? 'No hay ingresos o retiros de efectivo para los filtros actuales.'
                            : 'Aún no has registrado ingresos o retiros de efectivo en este rango.'}
                      </td>
                    </tr>
                  ) : (
                    filteredMovements.map((m) => {
                      const isVoided = m.status === 'voided';
                      return (
                        <tr
                          key={m.id}
                          className={isVoided ? 'bg-slate-50/80 text-slate-400' : 'hover:bg-slate-50/70'}
                        >
                          <td className="px-4 py-3 font-mono text-xs tabular-nums whitespace-nowrap">
                            {formatLimaDateTime(m.createdAt)}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs font-medium whitespace-nowrap">
                            <span className={isVoided ? 'text-slate-500' : 'text-slate-900'}>
                              {m.branchCode} · {m.registerCode}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                                isVoided
                                  ? 'text-slate-400 line-through'
                                  : m.type === 'income'
                                    ? 'text-emerald-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {m.type === 'income' ? (
                                <ArrowDownCircle className="w-3.5 h-3.5" />
                              ) : (
                                <ArrowUpCircle className="w-3.5 h-3.5" />
                              )}
                              {m.type === 'income' ? 'Ingreso' : 'Retiro'}
                            </span>
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                              isVoided
                                ? 'text-slate-400 line-through'
                                : m.type === 'income'
                                  ? 'text-emerald-700'
                                  : 'text-red-700'
                            }`}
                          >
                            {m.type === 'income' ? '+' : '-'}
                            {formatPEN(m.amount)}
                          </td>
                          <td className={`px-4 py-3 ${isVoided ? 'text-slate-500' : 'text-slate-800'}`}>
                            <p>{m.reason}</p>
                            {isVoided && m.voidReason && (
                              <p className="mt-0.5 text-[11px] text-rose-600">
                                Anulación: {m.voidReason}
                                {m.voidedByName ? ` · Por ${m.voidedByName}` : ''}
                                {m.voidedAt ? ` (${formatLimaDateTime(m.voidedAt)})` : ''}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {m.actorName}
                            {m.authorizedByName && m.authorizedByName !== m.actorName
                              ? ` (Aut: ${m.authorizedByName})`
                              : ''}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {isVoided ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-50 text-rose-700 border border-rose-200">
                                Anulado
                              </span>
                            ) : isAdmin ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setVoidMovTarget(m);
                                  setVoidMovReason('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50 cursor-pointer"
                                title="Anular este movimiento y restablecer el efectivo de la caja"
                              >
                                <Ban className="w-3 h-3" />
                                Anular
                              </button>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Vigente
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB: FACTURACIÓN ELECTRÓNICA SUNAT (PSE) */}
      {subTab === 'sunat' && canViewSunatTab && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Proveedor PSE configurado</p>
              <p className="mt-1 text-sm font-semibold text-slate-900 font-mono">
                {companySettings.pseProvider} ({companySettings.pseMode})
              </p>
              <p className="mt-1 text-[11px] text-slate-500 truncate">
                {(() => {
                  const branchRucs = Array.from(
                    new Set(
                      authorizedBranches
                        .map((b) => (b.ruc || '').replace(/\D/g, ''))
                        .filter((r) => /^\d{11}$/.test(r))
                    )
                  );
                  return branchRucs.length > 1
                    ? `Multi-RUC: ${branchRucs.join(' · ')}`
                    : `RUC Emisor: ${branchRucs[0] || companySettings.ruc}`;
                })()}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Aceptados / CDR OK</p>
              <p className="mt-1 text-2xl font-semibold text-emerald-700 font-mono tabular-nums">
                {scopedSunatDocuments.filter((d) => d.pseStatus === 'sent_accepted').length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Pendientes u observados</p>
              <p className="mt-1 text-2xl font-semibold text-amber-700 font-mono tabular-nums">
                {scopedSunatDocuments.filter((d) => d.pseStatus === 'pending_send' || d.pseStatus === 'observed').length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Notas de Crédito emitidas</p>
              <p className="mt-1 text-2xl font-semibold text-rose-700 font-mono tabular-nums">
                {scopedSunatDocuments.filter((d) => d.documentType === 'nota_credito').length}
              </p>
            </div>
          </div>

          {companySettings.pseProvider !== 'interno' &&
            companySettings.pseProvider !== 'sunat_prod' && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3.5 flex items-center justify-between gap-3 text-xs text-blue-900">
                <span>
                  {companySettings.pseProvider === 'sunat_beta' ? (
                    <>
                      <strong>SUNAT Directo — Pruebas Beta (GRATIS):</strong> tu servidor firma el XML UBL 2.1 con Greenter y lo envía directamente a SUNAT Beta. Cuando tengas tu CDT y Clave SOL, cambia a Producción en <strong>Configuración → Facturación SUNAT</strong>.
                    </>
                  ) : (
                    <>
                      Envío vía PSE NubeFact activo. Verifica tu Ruta en{' '}
                      <strong>Configuración → Facturación SUNAT</strong> y la variable <code>SUNAT_PSE_TOKEN</code> en Railway.
                    </>
                  )}
                </span>
              </div>
            )}

          {/* Envío masivo a SUNAT de documentos pendientes / observados */}
          {(() => {
            const retryableDocs = scopedSunatDocuments.filter(
              (d) =>
                (d.pseStatus === 'pending_send' || d.pseStatus === 'observed') &&
                d.documentType !== 'nota_credito'
            );
            const retryableWithNc = scopedSunatDocuments.filter(
              (d) => d.pseStatus === 'pending_send' || d.pseStatus === 'observed'
            );
            const docsToResend = retryableWithNc.length > 0 ? retryableWithNc : retryableDocs;
            if (!canSunatCreate && !sunatBatchProgress) return null;
            if (docsToResend.length === 0 && !sunatBatchProgress) return null;

            return (
              <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-amber-900">
                  <p className="font-semibold">
                    {sunatBatchProgress
                      ? `Reenviando a SUNAT (${sunatBatchProgress.current} de ${sunatBatchProgress.total}): ${sunatBatchProgress.currentNumber}`
                      : `Tienes ${docsToResend.length} comprobante(s) pendiente(s) u observado(s) listos para envío masivo`}
                  </p>
                  <p className="text-[11px] text-amber-800/80 mt-0.5">
                    {sunatBatchProgress
                      ? `Aceptados: ${sunatBatchProgress.accepted} · Con observación/error: ${sunatBatchProgress.failed}`
                      : 'Evita reenviar uno por uno tras cortes de red: reintenta todos en secuencia con un clic.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || Boolean(sunatBatchProgress) || docsToResend.length === 0}
                  onClick={async () => {
                    if (!profile || docsToResend.length === 0) return;
                    setBusy(true);
                    setFeedback(null);
                    let accepted = 0;
                    let failed = 0;
                    try {
                      for (let i = 0; i < docsToResend.length; i += 1) {
                        const docItem = docsToResend[i];
                        setSunatBatchProgress({
                          current: i + 1,
                          total: docsToResend.length,
                          currentNumber: docItem.fullNumber,
                          accepted,
                          failed,
                        });
                        try {
                          const resolved = resolveCompanyForBranch(docItem.branchId, docItem.branchCode);
                          const res = await resendSunatDocument({
                            docRecord: docItem,
                            company: { ...resolved.company, updatedByUid: profile.uid },
                            branch: resolved.branch,
                            actorUid: profile.uid,
                            actorName: profile.fullName,
                          });
                          if (res.pseStatus === 'sent_accepted') accepted += 1;
                          else failed += 1;
                          setSunatQueryResults((prev) =>
                            prev.map((x) =>
                              x.id === docItem.id
                                ? {
                                    ...x,
                                    pseStatus: res.pseStatus,
                                    pseMessage: res.pseMessage,
                                    ...(res.xmlUrl ? { xmlUrl: res.xmlUrl, xmlBase64: '' } : {}),
                                    ...(res.cdrUrl ? { cdrUrl: res.cdrUrl, cdrBase64: '' } : {}),
                                    ...(res.payloadUrl ? { payloadUrl: res.payloadUrl, psePayloadJson: '' } : {}),
                                  }
                                : x
                            )
                          );
                        } catch {
                          failed += 1;
                        }
                      }
                      setFeedback({
                        type: failed === 0 ? 'ok' : 'err',
                        text: `Envío masivo SUNAT completado: ${accepted} aceptados y ${failed} con observación/pendiente (de ${docsToResend.length}).`,
                      });
                    } finally {
                      setSunatBatchProgress(null);
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-600 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {sunatBatchProgress ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {sunatBatchProgress
                    ? `Enviando ${sunatBatchProgress.current}/${sunatBatchProgress.total}...`
                    : `Reenviar todos los pendientes/observados (${docsToResend.length})`}
                </button>
              </div>
            );
          })()}

          {/* Ventas Boleta/Factura pendientes de generar registro SUNAT */}
          {(() => {
            const linkedSaleIds = new Set(allSunatDocuments.map((d) => d.saleId));
            let oldestSunatMs = 0;
            if (allSunatDocuments.length >= 120) {
              const timestamps = allSunatDocuments
                .map((d) => (d.createdAt?.toMillis ? d.createdAt.toMillis() : 0))
                .filter((ms) => ms > 0);
              if (timestamps.length > 0) {
                oldestSunatMs = Math.min(...timestamps);
              }
            }
            const unlinkedFiscalSales = scopedSales.filter((s) => {
              if (
                s.status !== 'completed' ||
                (s.documentType !== 'boleta' && s.documentType !== 'factura') ||
                linkedSaleIds.has(s.id)
              ) {
                return false;
              }
              if (oldestSunatMs > 0) {
                const saleMs = s.createdAt?.toMillis ? s.createdAt.toMillis() : 0;
                if (saleMs > 0 && saleMs < oldestSunatMs) return false;
              }
              return true;
            });
            if (unlinkedFiscalSales.length === 0) return null;
            return (
              <div className="bg-white border border-amber-200 rounded-lg p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-amber-800">
                    Comprobantes fiscales pendientes de emisión inicial al PSE ({unlinkedFiscalSales.length})
                  </p>
                  {canSunatCreate && unlinkedFiscalSales.length > 1 && (
                    <button
                      type="button"
                      disabled={busy || Boolean(sunatBatchProgress)}
                      onClick={async () => {
                        if (!profile) return;
                        setBusy(true);
                        let ok = 0;
                        let errCount = 0;
                        try {
                          for (let i = 0; i < unlinkedFiscalSales.length; i += 1) {
                            const s = unlinkedFiscalSales[i];
                            setSunatBatchProgress({
                              current: i + 1,
                              total: unlinkedFiscalSales.length,
                              currentNumber: s.fullNumber,
                              accepted: ok,
                              failed: errCount,
                            });
                            try {
                              const resolved = resolveCompanyForBranch(s.branchId, s.branchCode);
                              const res = await emitSunatDocumentForSale({
                                sale: s,
                                company: { ...resolved.company, updatedByUid: profile.uid },
                                branch: resolved.branch,
                                actorUid: profile.uid,
                                actorName: profile.fullName,
                              });
                              if (res) {
                                setSunatQueryResults((prev) =>
                                  prev.some((x) => x.id === res.id)
                                    ? prev.map((x) => (x.id === res.id ? res : x))
                                    : [res, ...prev]
                                );
                              }
                              if (res?.pseStatus === 'sent_accepted') ok += 1;
                              else errCount += 1;
                            } catch {
                              errCount += 1;
                            }
                          }
                          setFeedback({
                            type: errCount === 0 ? 'ok' : 'err',
                            text: `Emisión masiva PSE completada: ${ok} aceptados, ${errCount} pendientes/error.`,
                          });
                        } finally {
                          setSunatBatchProgress(null);
                          setBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Emitir todos ({unlinkedFiscalSales.length})
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {unlinkedFiscalSales.slice(0, 8).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      disabled={busy || !canSunatCreate}
                      onClick={async () => {
                        if (!profile) return;
                        setBusy(true);
                        try {
                          const resolved = resolveCompanyForBranch(s.branchId, s.branchCode);
                          const docRes = await emitSunatDocumentForSale({
                            sale: s,
                            company: { ...resolved.company, updatedByUid: profile.uid },
                            branch: resolved.branch,
                            actorUid: profile.uid,
                            actorName: profile.fullName,
                          });
                          if (docRes) {
                            setSunatQueryResults((prev) =>
                              prev.some((x) => x.id === docRes.id)
                                ? prev.map((x) => (x.id === docRes.id ? docRes : x))
                                : [docRes, ...prev]
                            );
                          }
                          setFeedback({
                            type: docRes?.pseStatus === 'sent_accepted' ? 'ok' : 'err',
                            text: docRes
                              ? `${s.fullNumber}: ${docRes.pseMessage}`
                              : `${s.fullNumber} enviado al adaptador PSE.`,
                          });
                        } catch (err) {
                          setFeedback({ type: 'err', text: extractReadableError(err) });
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-3 py-1.5 text-xs font-mono bg-amber-50 border border-amber-300 rounded-md text-amber-900 hover:bg-amber-100 cursor-pointer"
                    >
                      Emitir PSE · {s.fullNumber} ({formatPEN(s.total)})
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2 text-xs">
            {[
              {
                id: 'all' as const,
                label: 'Todos los comprobantes',
                count: scopedSunatDocuments.length,
                activeClass: 'bg-slate-900 text-white border-slate-900',
              },
              {
                id: 'cpe' as const,
                label: 'Boletas y Facturas',
                count: scopedSunatDocuments.filter((d) => d.documentType !== 'nota_credito').length,
                activeClass: 'bg-emerald-700 text-white border-emerald-700',
              },
              {
                id: 'notas_credito' as const,
                label: 'Notas de Crédito',
                count: scopedSunatDocuments.filter((d) => d.documentType === 'nota_credito').length,
                activeClass: 'bg-rose-700 text-white border-rose-700',
              },
              {
                id: 'anulados' as const,
                label: 'Anulados con NC',
                count: scopedSunatDocuments.filter((d) => d.pseStatus === 'voided_communicated').length,
                activeClass: 'bg-red-700 text-white border-red-700',
              },
              {
                id: 'pendientes' as const,
                label: 'Pendientes / Error',
                count: scopedSunatDocuments.filter(
                  (d) => d.pseStatus === 'pending_send' || d.pseStatus === 'observed' || d.pseStatus === 'rejected'
                ).length,
                activeClass: 'bg-amber-600 text-white border-amber-600',
              },
            ].map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSunatCategoryView(cat.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer ${
                  sunatCategoryView === cat.id
                    ? cat.activeClass
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <span>{cat.label}</span>
                <span
                  className={`font-mono text-[11px] px-1.5 py-0.2 rounded ${
                    sunatCategoryView === cat.id ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {cat.count}
                </span>
              </button>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3 text-xs">
            {/* Atajos de fecha + toggle cliente/RUC */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">Consultar:</span>
                {(
                  [
                    { id: 'recent50', label: 'Últimos 20' },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    disabled={sunatQueryLoading}
                    onClick={() => applySunatQuickRange(chip.id)}
                    className={`px-2.5 py-1 rounded-md border font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      sunatQuickRange === chip.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
                {canViewAllCash && (
                  <button
                    type="button"
                    onClick={() => void runCountsOnDemand()}
                    className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                    title="Contar total histórico SUNAT en servidor"
                  >
                    {serverSunatCount !== null
                      ? `Total: ${serverSunatCount.toLocaleString('es-PE')}`
                      : 'Contar total'}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowSunatCustomerFilter((v) => !v)}
                className={`px-2.5 py-1.5 rounded-md border font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  showSunatCustomerFilter || sunatSearch
                    ? 'bg-slate-100 text-slate-900 border-slate-400'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {showSunatCustomerFilter || sunatSearch ? 'Ocultar cliente / RUC' : '+ Cliente / RUC / DNI'}
              </button>
            </div>

            {/* Filtros principales: Sede / Tipo / Correlativo / Estado / Fecha / Buscar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSunatQuickRange(sunatFromDate || sunatToDate ? 'custom' : 'recent50');
                void runSunatServerSearch();
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <select
                value={sunatBranchFilter}
                onChange={(e) => setSunatBranchFilter(e.target.value)}
                className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="ALL">Todas las sedes</option>
                {authorizedBranches.map((b) => (
                  <option key={b.id} value={b.code}>
                    {b.code}
                  </option>
                ))}
              </select>
              <select
                value={sunatDocTypeFilter}
                onChange={(e) =>
                  setSunatDocTypeFilter(e.target.value as 'all' | 'factura' | 'boleta' | 'nota_credito')
                }
                className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="all">Tipo: Todos</option>
                <option value="boleta">Boleta</option>
                <option value="factura">Factura</option>
                <option value="nota_credito">Nota de Crédito</option>
              </select>
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={sunatCorrelativeSearch}
                  onChange={(e) => setSunatCorrelativeSearch(e.target.value)}
                  placeholder="Correlativo (ej. F001-2 o 12)"
                  className="w-full pl-8 pr-8 py-2 font-mono bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
                {(searchingServerSunat || sunatQueryLoading) && (
                  <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
                )}
              </div>
              <select
                value={sunatStatusFilter}
                onChange={(e) => setSunatStatusFilter(e.target.value)}
                className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="all">Estado PSE: Todos</option>
                <option value="sent_accepted">Aceptado PSE</option>
                <option value="pending_send">Pendiente envío</option>
                <option value="observed">Observado</option>
                <option value="rejected">Rechazado</option>
                <option value="voided_communicated">Anulado con NC</option>
              </select>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Desde:</span>
                <input
                  type="date"
                  value={sunatFromDate}
                  onChange={(e) => {
                    setSunatFromDate(e.target.value);
                    setSunatQuickRange('custom');
                  }}
                  className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Hasta:</span>
                <input
                  type="date"
                  value={sunatToDate}
                  onChange={(e) => {
                    setSunatToDate(e.target.value);
                    setSunatQuickRange('custom');
                  }}
                  className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
                />
              </div>
              <button
                type="submit"
                disabled={sunatQueryLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {sunatQueryLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                Buscar
              </button>
              {hasActiveSunatFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSunatCategoryView('all');
                    setSunatBranchFilter('ALL');
                    setSunatSearch('');
                    setShowSunatCustomerFilter(false);
                    setSunatCorrelativeSearch('');
                    setSunatDocTypeFilter('all');
                    setSunatStatusFilter('all');
                    applySunatQuickRange('none');
                  }}
                  className="px-2.5 py-2 text-slate-600 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </form>

            {/* Filtro secundario opcional: Cliente / RUC / DNI */}
            {(showSunatCustomerFilter || sunatSearch) && (
              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={sunatSearch}
                    onChange={(e) => setSunatSearch(e.target.value)}
                    placeholder="Opcional: RUC/DNI o nombre de cliente..."
                    className="w-full pl-8 pr-8 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-slate-900/15"
                  />
                  {searchingServerSunat && (
                    <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
                  )}
                </div>
                <span className="text-[11px] text-slate-500">
                  Útil para ubicar facturas por RUC o reenviar comprobantes de un cliente específico.
                </span>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">Comprobante SUNAT</th>
                    <th className="px-3 py-2.5">Cliente</th>
                    <th className="px-3 py-2.5">Sede</th>
                    <th className="px-3 py-2.5 text-right">IGV · Total</th>
                    <th className="px-3 py-2.5">Estado PSE / Hash</th>
                    <th className="px-3 py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSunatDocuments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        {!sunatQueryActive && allSunatDocuments.length === 0
                          ? 'Ingresa el correlativo o DNI/RUC del comprobante y presiona Buscar. También puedes pulsar "Últimos 20".'
                          : 'No se encontraron comprobantes SUNAT con los filtros seleccionados.'}
                      </td>
                    </tr>
                  ) : (
                    filteredSunatDocuments.map((d) => {
                      const relatedSale = salesById.get(d.saleId) || null;
                      const resolvedDoc = resolveCompanyForBranch(d.branchId, d.branchCode);
                      const effectiveDocRuc = d.emitterRuc || resolvedDoc.company.ruc;
                      const isCreditNote = d.documentType === 'nota_credito';
                      const isVoidedDoc = d.pseStatus === 'voided_communicated';
                      const rowTone = isCreditNote
                        ? 'bg-rose-50/45 hover:bg-rose-50/80 border-l-4 border-l-rose-500'
                        : isVoidedDoc
                          ? 'bg-red-50/35 hover:bg-red-50/65 border-l-4 border-l-red-400'
                          : 'hover:bg-slate-50/70';

                      return (
                        <tr key={d.id} className={rowTone}>
                          <td className="px-3 py-2.5 whitespace-nowrap align-top">
                            <p
                              className={`font-mono font-semibold ${
                                isCreditNote
                                  ? 'text-rose-700'
                                  : isVoidedDoc
                                    ? 'text-red-700 line-through'
                                    : 'text-slate-900'
                              }`}
                            >
                              {d.fullNumber}
                            </p>
                            <p
                              className={`text-[11px] uppercase ${
                                isCreditNote ? 'text-rose-700 font-semibold' : 'text-slate-500'
                              }`}
                            >
                              {d.documentType.replace('_', ' ')}
                              {d.relatedFullNumber ? ` → Ref. ${d.relatedFullNumber}` : ''}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 align-top max-w-[170px]">
                            <p className="font-medium text-slate-900 truncate" title={d.customerName}>
                              {d.customerName}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">{d.customerDocNumber}</p>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap align-top">
                            <p>{d.branchCode}</p>
                            <p className="text-[11px] text-slate-500">RUC {effectiveDocRuc}</p>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap align-top">
                            <p
                              className={`font-semibold ${
                                isCreditNote
                                  ? 'text-rose-700'
                                  : isVoidedDoc
                                    ? 'text-red-700 line-through'
                                    : 'text-slate-900'
                              }`}
                            >
                              {isCreditNote ? `-${formatPEN(d.total)}` : formatPEN(d.total)}
                            </p>
                            <p className="text-[11px] text-slate-500">IGV {formatPEN(d.taxTotal)}</p>
                          </td>
                          <td className="px-3 py-2.5 align-top max-w-[230px]">
                            <p
                              className={`font-semibold ${
                                isVoidedDoc
                                  ? 'text-red-700'
                                  : isCreditNote && d.pseStatus === 'sent_accepted'
                                    ? 'text-rose-700'
                                    : d.pseStatus === 'sent_accepted'
                                      ? 'text-emerald-700'
                                      : 'text-amber-700'
                              }`}
                            >
                              {d.pseStatus === 'sent_accepted'
                                ? isCreditNote
                                  ? 'NC Aceptada PSE'
                                  : 'Aceptado PSE'
                                : d.pseStatus === 'voided_communicated'
                                  ? 'Anulado con NC'
                                  : d.pseStatus === 'pending_send'
                                    ? 'Pendiente envío'
                                    : d.pseStatus}
                            </p>
                            <p
                              className={`text-[11px] break-words leading-snug ${
                                isVoidedDoc ? 'text-red-600 font-medium' : 'text-slate-500'
                              }`}
                              title={d.pseMessage}
                            >
                              {d.pseMessage}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 text-right align-top">
                            <div className="inline-flex flex-wrap justify-end gap-1 max-w-[235px]">
                            {d.pdfUrl && d.pdfUrl.startsWith('https://') ? (
                              <a
                                href={d.pdfUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-block px-2 py-1 border border-emerald-200 bg-emerald-50 rounded text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                              >
                                PDF
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setPreviewSunatDoc(d)}
                                className="inline-flex items-center gap-1 px-2 py-1 border border-emerald-200 bg-emerald-50 rounded text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                                title="Ver representación impresa / PDF con código QR"
                              >
                                <QrCode className="w-3 h-3" />
                                PDF / QR
                              </button>
                            )}
                            {d.xmlUrl && d.xmlUrl.startsWith('https://') ? (
                              <a
                                href={d.xmlUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-block px-2 py-1 border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                XML
                              </a>
                            ) : d.xmlUrl && d.xmlUrl.startsWith('/api/sunat/file?') ? (
                              <button
                                type="button"
                                onClick={() => {
                                  void downloadStoredSunatFile(
                                    d.xmlUrl!,
                                    `${effectiveDocRuc}-${d.fullNumber}.xml`,
                                    'xml'
                                  ).catch((err) =>
                                    setFeedback({ type: 'err', text: extractReadableError(err) })
                                  );
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                title="Descargar XML firmado UBL 2.1"
                              >
                                <Download className="w-3 h-3" />
                                XML
                              </button>
                            ) : d.xmlBase64 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  void downloadXmlFromGzipBase64(
                                    d.xmlBase64!,
                                    `${effectiveDocRuc}-${d.fullNumber}.xml`
                                  ).catch((err) =>
                                    setFeedback({ type: 'err', text: extractReadableError(err) })
                                  );
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                title="Descargar XML firmado UBL 2.1"
                              >
                                <Download className="w-3 h-3" />
                                XML
                              </button>
                            ) : null}
                            {d.cdrUrl && d.cdrUrl.startsWith('https://') ? (
                              <a
                                href={d.cdrUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-block px-2 py-1 border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                CDR
                              </a>
                            ) : d.cdrUrl && d.cdrUrl.startsWith('/api/sunat/file?') ? (
                              <button
                                type="button"
                                onClick={() => {
                                  void downloadStoredSunatFile(
                                    d.cdrUrl!,
                                    `R-${effectiveDocRuc}-${d.fullNumber}.zip`,
                                    'cdr'
                                  ).catch((err) =>
                                    setFeedback({ type: 'err', text: extractReadableError(err) })
                                  );
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                title="Descargar Constancia de Recepción (CDR .zip)"
                              >
                                <Download className="w-3 h-3" />
                                CDR
                              </button>
                            ) : d.cdrBase64 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  try {
                                    downloadZipFromBase64(
                                      d.cdrBase64!,
                                      `R-${effectiveDocRuc}-${d.fullNumber}.zip`
                                    );
                                  } catch (err) {
                                    setFeedback({ type: 'err', text: extractReadableError(err) });
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                title="Descargar Constancia de Recepción (CDR .zip)"
                              >
                                <Download className="w-3 h-3" />
                                CDR
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => setInspectJsonDoc(d)}
                              className="px-2 py-1 border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              JSON
                            </button>
                            {canSunatCreate && d.pseStatus !== 'voided_communicated' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  if (!profile) return;
                                  setBusy(true);
                                  try {
                                    const res = await resendSunatDocument({
                                      docRecord: d,
                                      company: { ...resolvedDoc.company, updatedByUid: profile.uid },
                                      branch: resolvedDoc.branch,
                                      actorUid: profile.uid,
                                      actorName: profile.fullName,
                                    });
                                    setSunatQueryResults((prev) =>
                                      prev.map((x) =>
                                        x.id === d.id
                                          ? {
                                              ...x,
                                              pseStatus: res.pseStatus,
                                              pseMessage: res.pseMessage,
                                              ...(res.xmlUrl ? { xmlUrl: res.xmlUrl, xmlBase64: '' } : {}),
                                              ...(res.cdrUrl ? { cdrUrl: res.cdrUrl, cdrBase64: '' } : {}),
                                              ...(res.payloadUrl ? { payloadUrl: res.payloadUrl, psePayloadJson: '' } : {}),
                                            }
                                          : x
                                      )
                                    );
                                    setFeedback({
                                      type: res.pseStatus === 'sent_accepted' ? 'ok' : 'err',
                                      text: `${d.fullNumber}: ${res.pseMessage}`,
                                    });
                                  } catch (err) {
                                    setFeedback({ type: 'err', text: extractReadableError(err) });
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="px-2 py-1 border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                Reenviar
                              </button>
                            )}
                            {(canSunatVoid || canVoidSale) &&
                              d.documentType !== 'nota_credito' &&
                              d.pseStatus !== 'voided_communicated' &&
                              relatedSale && (
                                <button
                                  type="button"
                                  onClick={() => openCreditNoteModalForSale(relatedSale)}
                                  className="px-2 py-1 border border-rose-200 bg-rose-50 rounded text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                                >
                                  Nota Crédito
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 tabular-nums">
                {!hasActiveSunatFilters && sunatQuickRange === 'recent50' && extraSunatDocs.length === 0
                  ? `Mostrando los últimos ${filteredSunatDocuments.length} comprobantes${
                      serverSunatCount !== null ? ` de ${serverSunatCount.toLocaleString('es-PE')} en total` : ''
                    }`
                  : `Mostrando ${filteredSunatDocuments.length.toLocaleString('es-PE')} comprobantes${
                      sunatQueryActive
                        ? ' (consulta en servidor)'
                        : serverSunatCount !== null
                          ? ` · ${serverSunatCount.toLocaleString('es-PE')} en total`
                          : ''
                    }`}
              </span>
              {((sunatQueryActive && sunatQueryHasMore) ||
                (!sunatQueryActive &&
                  canViewAllCash &&
                  hasMoreSunat &&
                  (serverSunatCount === null || allSunatDocuments.length < serverSunatCount))) && (
                <button
                  type="button"
                  disabled={loadingMoreSunat || sunatQueryLoading}
                  onClick={() => void handleLoadMoreSunatDocs()}
                  className="px-3.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  {loadingMoreSunat || sunatQueryLoading
                    ? 'Cargando...'
                    : sunatQueryActive
                      ? 'Cargar más del rango (+20)'
                      : 'Cargar más comprobantes (+20)'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DIRECTORIO DE CLIENTES */}
      {subTab === 'clientes' && canViewCustomersTab && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runCustomersServerSearch();
              }}
              className="flex flex-wrap items-center gap-2 flex-1 max-w-xl"
            >
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="DNI, RUC, nombre o teléfono..."
                  className="w-full pl-9 pr-8 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
                {searchingServerCustomers && (
                  <Loader2 className="w-4 h-4 text-slate-400 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
                )}
              </div>
              <button
                type="submit"
                disabled={searchingServerCustomers || loadingMoreCust}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                Buscar
              </button>
              <button
                type="button"
                disabled={loadingMoreCust}
                onClick={() => void handleLoadMoreCustomers()}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {loadingMoreCust ? 'Cargando...' : 'Cargar directorio'}
              </button>
            </form>
            <div className="flex flex-wrap items-center gap-2">
              {canExport && (
                <button
                  type="button"
                  disabled={custExporting}
                  onClick={() => void handleExportCustomersExcel()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {custExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  {custExporting ? 'Exportando...' : 'Exportar Excel'}
                </button>
              )}
              {(canCreatePos || canEditPos) && (
                <button
                  type="button"
                  onClick={openCustomerImportModal}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  Importar Excel
                </button>
              )}
              {canCreatePos && (
                <button
                  type="button"
                  onClick={() => openCustomerModal(null)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="w-4 h-4" />
                  Nuevo cliente
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Documento</th>
                    <th className="px-4 py-3">Nombre / Razón Social</th>
                    <th className="px-4 py-3">Segmento / Tarifa</th>
                    <th className="px-4 py-3">Teléfono</th>
                    <th className="px-4 py-3">Correo / Dirección</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                        No hay clientes registrados aún en el directorio.
                      </td>
                    </tr>
                  ) : (
                    filteredCustomers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 whitespace-nowrap font-mono text-xs text-slate-900">
                          <span className="uppercase text-slate-500 mr-1.5">{c.documentType}</span>
                          {c.documentNumber}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">{c.fullName}</td>
                        <td className="px-4 py-3 text-xs">
                          <span className="capitalize font-medium text-slate-700">
                            {c.customerType || 'minorista'}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600">{c.phone || '—'}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <p>{c.email || '—'}</p>
                          {c.address && <p className="text-slate-400 truncate max-w-xs">{c.address}</p>}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {(canCreatePos || canEditPos) && (
                            <button
                              type="button"
                              onClick={() => openCustomerModal(c)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Editar
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {hasMoreCust && (serverCustomersCount === null || allCustomers.length < serverCustomersCount) && (
              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 tabular-nums">
                  Mostrando {allCustomers.length.toLocaleString('es-PE')}
                  {serverCustomersCount !== null ? ` de ${serverCustomersCount.toLocaleString('es-PE')} clientes` : ''}
                </span>
                <button
                  type="button"
                  disabled={loadingMoreCust}
                  onClick={() => void handleLoadMoreCustomers()}
                  className="px-3.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  {loadingMoreCust ? 'Cargando...' : 'Cargar más clientes (+20)'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: ABRIR TURNO DE CAJA */}
      {openModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">Abrir Turno de Caja</h2>
              <button type="button" onClick={() => setOpenModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleOpenShift} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Sede</label>
                <select
                  value={openBranchId}
                  onChange={(e) => {
                    const nextB = e.target.value;
                    setOpenBranchId(nextB);
                    const uid = profile?.uid;
                    const nextReg = authorizedRegisters.find(
                      (r) =>
                        r.status !== 'disconnected' &&
                        r.branchId === nextB &&
                        !(
                          uid &&
                          cashSessions.some(
                            (s) => s.registerId === r.id && s.status === 'open' && s.openedByUid === uid
                          )
                        )
                    );
                    setOpenRegisterId(nextReg?.id ?? '');
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Caja disponible para tu turno</label>
                <select
                  value={openRegisterId}
                  onChange={(e) => setOpenRegisterId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                >
                  {closedRegistersForOpen.length === 0 ? (
                    <option value="">Ya tienes turno abierto o no hay cajas disponibles en esta sede</option>
                  ) : (
                    closedRegistersForOpen.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} — {r.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Fondo inicial en efectivo (S/)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={openingAmountStr}
                  onChange={(e) => setOpeningAmountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOpenModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy || !openRegisterId}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Abriendo...' : 'Confirmar apertura'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: MOVIMIENTO DE EFECTIVO */}
      {movModalSession && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                Movimiento de Efectivo · {movModalSession.registerCode}
              </h2>
              <button
                type="button"
                onClick={() => setMovModalSession(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Efectivo esperado actual en gaveta:{' '}
              <span className="font-mono font-semibold text-slate-900">
                {formatPEN(movModalSession.expectedCash)}
              </span>
            </p>
            <form onSubmit={handleCashMovement} className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMovType('income')}
                  className={`py-2 px-3 text-sm font-medium rounded-lg border cursor-pointer ${
                    movType === 'income'
                      ? 'bg-emerald-50 border-emerald-600 text-emerald-800'
                      : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  Ingreso (+)
                </button>
                <button
                  type="button"
                  onClick={() => setMovType('withdrawal')}
                  className={`py-2 px-3 text-sm font-medium rounded-lg border cursor-pointer ${
                    movType === 'withdrawal'
                      ? 'bg-red-50 border-red-600 text-red-800'
                      : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  Retiro (-)
                </button>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Monto (S/)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={movAmountStr}
                  onChange={(e) => setMovAmountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Motivo / Sustento</label>
                <input
                  type="text"
                  value={movReason}
                  onChange={(e) => setMovReason(e.target.value)}
                  placeholder="Ej. Sencillo adicional, pago movilidad, entrega a bóveda..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMovModalSession(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Guardando...' : 'Registrar movimiento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CERRAR TURNO Y ARQUEO */}
      {closeModalSession && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                Arqueo y Cierre · {closeModalSession.registerCode}
              </h2>
              <button
                type="button"
                onClick={() => setCloseModalSession(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Fondo inicial:</span>
                <span className="font-mono text-slate-900">{formatPEN(closeModalSession.openingAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Ventas en efectivo:</span>
                <span className="font-mono text-slate-900">{formatPEN(closeModalSession.cashSalesTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Ingresos / Retiros manuales:</span>
                <span className="font-mono text-slate-900">
                  +{formatPEN(closeModalSession.cashInTotal)} / -{formatPEN(closeModalSession.cashOutTotal)}
                </span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-slate-200 font-semibold text-sm">
                <span className="text-slate-800">Efectivo esperado en caja:</span>
                <span className="font-mono text-slate-900">{formatPEN(closeModalSession.expectedCash)}</span>
              </div>
            </div>

            <form onSubmit={handleCloseShift} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Efectivo físico contado / declarado (S/)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={declaredCashStr}
                  onChange={(e) => setDeclaredCashStr(e.target.value)}
                  className="w-full px-3 py-2 text-base font-mono font-semibold border border-slate-300 rounded-lg"
                  required
                />
                <p
                  className={`mt-1.5 text-xs font-medium font-mono ${
                    Math.abs(liveCloseDiff) < 0.01
                      ? 'text-emerald-700'
                      : liveCloseDiff < 0
                        ? 'text-red-700'
                        : 'text-amber-700'
                  }`}
                >
                  Diferencia:{' '}
                  {liveCloseDiff > 0 ? `+${formatPEN(liveCloseDiff)}` : formatPEN(liveCloseDiff)} (
                  {Math.abs(liveCloseDiff) < 0.01
                    ? 'Cuadrado'
                    : liveCloseDiff < 0
                      ? 'Faltante'
                      : 'Sobrante'}
                  )
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Observaciones de cierre</label>
                <textarea
                  rows={2}
                  value={closingNotes}
                  onChange={(e) => setClosingNotes(e.target.value)}
                  placeholder="Opcional: detalle de billetes, sustento de diferencia..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCloseModalSession(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                  {busy ? 'Cerrando...' : 'Cerrar turno'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DETALLE DE TURNO */}
      {inspectSession && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Resumen de Turno · {inspectSession.registerCode}
                </h2>
                <p className="text-xs text-slate-500 font-mono">
                  {inspectSession.branchCode} · {inspectSession.salesCount} ventas registradas
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectSession(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-slate-500">Apertura</dt>
                <dd className="font-medium text-slate-900 mt-0.5">
                  {inspectSession.openedByName} · {formatLimaDateTime(inspectSession.openedAt)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Cierre</dt>
                <dd className="font-medium text-slate-900 mt-0.5">
                  {inspectSession.status === 'closed'
                    ? `${inspectSession.closedByName ?? '—'} · ${formatLimaDateTime(inspectSession.closedAt)}`
                    : 'Turno aún abierto'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Total ventas efectivo</dt>
                <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                  {formatPEN(inspectSession.cashSalesTotal)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Total Yape / Plin / Transf.</dt>
                <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                  {formatPEN(inspectSession.digitalSalesTotal)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Total tarjetas</dt>
                <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                  {formatPEN(inspectSession.cardSalesTotal)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Total vendido turno</dt>
                <dd className="font-mono font-semibold text-emerald-700 mt-0.5">
                  {formatPEN(inspectSession.salesTotal)}
                </dd>
              </div>
            </dl>
            {inspectSession.closingNotes && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700">
                <span className="font-medium text-slate-900">Notas de cierre: </span>
                {inspectSession.closingNotes}
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  const s = inspectSession;
                  setInspectSession(null);
                  handleOpenSessionReport(s, 'ticket80');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Reporte Ticket 80mm
              </button>
              {canViewShiftReports && (
                <button
                  type="button"
                  onClick={() => {
                    const s = inspectSession;
                    setInspectSession(null);
                    handleOpenSessionReport(s, 'a4');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Reporte Completo PDF / Excel
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ANULAR VENTA */}
      {voidModalSale && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-red-700">
                Anular Comprobante {voidModalSale.fullNumber}
              </h2>
              <button
                type="button"
                onClick={() => setVoidModalSale(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Esta operación marcará la venta por <strong className="font-mono">{formatPEN(voidModalSale.total)}</strong> como{' '}
              <strong>Anulada</strong>, repondrá automáticamente el stock en el almacén{' '}
              <strong className="font-mono">{voidModalSale.warehouseCode}</strong> y registrará el evento en auditoría.
            </p>
            <form onSubmit={handleVoidSale} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Motivo obligatorio de anulación</label>
                <textarea
                  rows={3}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="Ej. Error en selección de cliente, devolución inmediata en tienda..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVoidModalSale(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-sm font-medium text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Anulando...' : 'Confirmar anulación'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      </div>

      {/* MENÚ FLOTANTE DE REPORTES POR CAJA */}
      {reportMenuAnchor && (
        <>
          <div
            className="fixed inset-0 z-40 print:hidden"
            onClick={() => setReportMenuAnchor(null)}
          />
          <div
            style={{
              position: 'fixed',
              right: `${reportMenuAnchor.right}px`,
              ...(reportMenuAnchor.openUp
                ? { bottom: `${window.innerHeight - reportMenuAnchor.top}px` }
                : { top: `${reportMenuAnchor.top}px` }),
            }}
            className="z-50 w-56 rounded-lg border border-slate-200 bg-white py-1.5 shadow-xl text-xs print:hidden"
          >
            <div className="px-3 py-1.5 border-b border-slate-100 text-[11px] font-semibold text-slate-500">
              {reportMenuAnchor.session.registerCode} · {reportMenuAnchor.session.openedByName}
            </div>
            <button
              type="button"
              onClick={() => handleOpenSessionReport(reportMenuAnchor.session, 'ticket80')}
              className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              Ticket 80 mm (PDF / Imp.)
            </button>
            <button
              type="button"
              onClick={() => handleOpenSessionReport(reportMenuAnchor.session, 'ticket58')}
              className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              Ticket 58 mm (PDF / Imp.)
            </button>
            <button
              type="button"
              onClick={() => handleOpenSessionReport(reportMenuAnchor.session, 'efectivo')}
              className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
            >
              <ReceiptText className="w-3.5 h-3.5 text-slate-500" />
              Reporte solo Efectivo (PDF)
            </button>
            {canViewShiftReports && (
              <>
                <button
                  type="button"
                  onClick={() => handleOpenSessionReport(reportMenuAnchor.session, 'a4')}
                  className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-slate-500" />
                  Reporte General (PDF A4)
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenSessionReport(reportMenuAnchor.session, 'productos')}
                  className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-slate-500" />
                  Reporte de Productos (PDF)
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  onClick={() => void handleExportSessionExcel(reportMenuAnchor.session)}
                  className="w-full px-3 py-2 text-left font-medium text-emerald-700 hover:bg-emerald-50 flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Exportar Excel (.xlsx)
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* MODAL DE REPORTES MULTI-FORMATO POR TURNO */}
      {reportModal && activeReportData && (
        <CashSessionReportModal
          report={activeReportData}
          format={reportModal.format}
          allowFullReports={canViewShiftReports}
          onChangeFormat={(fmt) => setReportModal((prev) => (prev ? { ...prev, format: fmt } : prev))}
          onExportExcel={() => void handleExportSessionExcel(reportModal.session)}
          onClose={() => setReportModal(null)}
        />
      )}

      {/* MODAL: VISTA E IMPRESIÓN DE TICKET */}
      {previewSale && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 print:static print:inset-auto print:bg-transparent print:p-0 print:block">
          <div className="print-modal-card bg-white rounded-xl border border-slate-200 max-w-lg w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto print:bg-white print:border-0 print:shadow-none print:max-w-none print:max-h-none print:overflow-visible print:rounded-none print:p-0">
            <div className="flex items-center justify-between print:hidden">
              <h3 className="text-sm font-semibold text-slate-900">Vista de Comprobante</h3>
              <button
                type="button"
                onClick={() => setPreviewSale(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const resolvedSaleCompany = resolveCompanyForBranch(previewSale.branchId, previewSale.branchCode).company;
              const saleRuc = previewSale.emitterRuc || resolvedSaleCompany.ruc;
              const saleHeaderName =
                resolvedSaleCompany.tradeName || previewSale.emitterBusinessName || resolvedSaleCompany.businessName;
              const matchedSunat =
                previewSale.documentType !== 'ticket'
                  ? allSunatDocuments.find(
                      (sd) => sd.saleId === previewSale.id && sd.documentType !== 'nota_credito'
                    )
                  : undefined;
              const qrVal =
                previewSale.documentType !== 'ticket'
                  ? matchedSunat?.qrCodeString ||
                    buildFallbackSunatQrString({
                      ruc: saleRuc,
                      documentType: previewSale.documentType,
                      series: previewSale.series,
                      correlative: previewSale.correlative,
                      taxTotal: previewSale.taxTotal,
                      total: previewSale.total,
                      createdAt: previewSale.createdAt,
                      customerDocType: previewSale.customerDocType,
                      customerDocNumber: previewSale.customerDocNumber,
                      hash: matchedSunat?.pseHash,
                    })
                  : undefined;
              const docTitle =
                previewSale.documentType === 'factura'
                  ? 'Factura Electrónica'
                  : previewSale.documentType === 'boleta'
                    ? 'Boleta de Venta Electrónica'
                    : 'Ticket de Venta';

              return (
                <PrintableReceiptDocument
                  enablePrintPageRule
                  template={resolvedSaleCompany.ticketTemplate}
                  paperSize={resolvedSaleCompany.ticketPaperSize}
                  companyName={saleHeaderName}
                  legalBusinessName={previewSale.emitterBusinessName || resolvedSaleCompany.businessName}
                  logoUrl={resolvedSaleCompany.logoUrl}
                  ruc={saleRuc}
                  fiscalAddress={resolvedSaleCompany.fiscalAddress}
                  phone={resolvedSaleCompany.phone}
                  email={resolvedSaleCompany.email}
                  branchCode={previewSale.branchCode}
                  registerCode={previewSale.registerCode}
                  documentTitle={docTitle}
                  fullNumber={previewSale.fullNumber}
                  dateTimeLabel={formatLimaDateTime(previewSale.createdAt)}
                  customerName={previewSale.customerName}
                  customerDocNumber={previewSale.customerDocNumber}
                  cashierName={previewSale.cashierName}
                  notes={previewSale.notes}
                  isVoided={previewSale.status === 'voided'}
                  items={previewSale.items.map((item) => ({
                    name: item.productName,
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                    discountAmount: item.discountAmount,
                    lineTotal: item.lineTotal,
                  }))}
                  discountTotal={previewSale.discountTotal}
                  cardSurcharge={previewSale.cardSurcharge}
                  cardSurchargePercent={previewSale.cardSurchargePercent}
                  taxTotal={previewSale.taxTotal}
                  total={previewSale.total}
                  payments={previewSale.payments.map((p) => ({
                    label: `${PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method}${p.referenceCode ? ` (${p.referenceCode})` : ''}`,
                    amount: p.amount,
                  }))}
                  cashReceived={previewSale.cashReceived}
                  changeAmount={previewSale.changeAmount}
                  qrValue={qrVal}
                  hash={matchedSunat?.pseHash}
                  pseMessage={matchedSunat?.pseMessage}
                  footer={resolvedSaleCompany.ticketFooter}
                />
              );
            })()}

            <div className="flex flex-wrap justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => {
                  const resolvedSaleCompany = resolveCompanyForBranch(previewSale.branchId, previewSale.branchCode).company;
                  const saleRuc = previewSale.emitterRuc || resolvedSaleCompany.ruc;
                  const saleHeaderName =
                    resolvedSaleCompany.tradeName || previewSale.emitterBusinessName || resolvedSaleCompany.businessName;
                  const matchedSunat =
                    previewSale.documentType !== 'ticket'
                      ? allSunatDocuments.find(
                          (sd) => sd.saleId === previewSale.id && sd.documentType !== 'nota_credito'
                        )
                      : undefined;
                  const qrVal =
                    previewSale.documentType !== 'ticket'
                      ? matchedSunat?.qrCodeString ||
                        buildFallbackSunatQrString({
                          ruc: saleRuc,
                          documentType: previewSale.documentType,
                          series: previewSale.series,
                          correlative: previewSale.correlative,
                          taxTotal: previewSale.taxTotal,
                          total: previewSale.total,
                          createdAt: previewSale.createdAt,
                          customerDocType: previewSale.customerDocType,
                          customerDocNumber: previewSale.customerDocNumber,
                          hash: matchedSunat?.pseHash,
                        })
                      : undefined;
                  const docTitle =
                    previewSale.documentType === 'factura'
                      ? 'Factura Electrónica'
                      : previewSale.documentType === 'boleta'
                        ? 'Boleta de Venta Electrónica'
                        : 'Ticket de Venta';
                  void downloadReceiptPdf({
                    companyName: saleHeaderName,
                    legalBusinessName: previewSale.emitterBusinessName || resolvedSaleCompany.businessName,
                    logoUrl: resolvedSaleCompany.logoUrl,
                    ruc: saleRuc,
                    fiscalAddress: resolvedSaleCompany.fiscalAddress,
                    phone: resolvedSaleCompany.phone,
                    email: resolvedSaleCompany.email,
                    branchCode: previewSale.branchCode,
                    registerCode: previewSale.registerCode,
                    documentTitle: docTitle,
                    fullNumber: previewSale.fullNumber,
                    dateTimeLabel: formatLimaDateTime(previewSale.createdAt),
                    customerName: previewSale.customerName,
                    customerDocNumber: previewSale.customerDocNumber,
                    cashierName: previewSale.cashierName,
                    notes: previewSale.notes,
                    isVoided: previewSale.status === 'voided',
                    paperSize: resolvedSaleCompany.ticketPaperSize,
                    template: resolvedSaleCompany.ticketTemplate,
                    items: previewSale.items.map((item) => ({
                      name: item.productName,
                      quantity: item.quantity,
                      unitPrice: item.unitPrice,
                      lineTotal: item.lineTotal,
                    })),
                    discountTotal: previewSale.discountTotal,
                    cardSurcharge: previewSale.cardSurcharge,
                    cardSurchargePercent: previewSale.cardSurchargePercent,
                    taxTotal: previewSale.taxTotal,
                    total: previewSale.total,
                    payments: previewSale.payments.map((p) => ({
                      label: PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method,
                      amount: p.amount,
                    })),
                    cashReceived: previewSale.cashReceived,
                    changeAmount: previewSale.changeAmount,
                    qrValue: qrVal,
                    hash: matchedSunat?.pseHash,
                    pseMessage: matchedSunat?.pseMessage,
                    footer: resolvedSaleCompany.ticketFooter,
                    filename: `${saleRuc}-${previewSale.fullNumber}`,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Descargar PDF
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Imprimir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: REPRESENTACIÓN IMPRESA / PDF CON QR SUNAT */}
      {previewSunatDoc && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 print:static print:inset-auto print:bg-transparent print:p-0 print:block">
          <div className="print-modal-card bg-white rounded-xl border border-slate-200 max-w-lg w-full p-5 space-y-4 max-h-[92vh] overflow-y-auto print:bg-white print:border-0 print:shadow-none print:max-w-none print:max-h-none print:overflow-visible print:rounded-none print:p-0">
            <div className="flex items-center justify-between print:hidden">
              <h3 className="text-sm font-semibold text-slate-900">
                Representación Impresa SUNAT · {previewSunatDoc.fullNumber}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewSunatDoc(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const linkedSale =
                allSales.find((s) => s.id === previewSunatDoc.saleId) || previewLinkedSale || null;
              const resolvedDoc = resolveCompanyForBranch(previewSunatDoc.branchId, previewSunatDoc.branchCode).company;
              const docRuc = previewSunatDoc.emitterRuc || resolvedDoc.ruc;
              const docDisplayName =
                resolvedDoc.tradeName || previewSunatDoc.emitterBusinessName || resolvedDoc.businessName;
              const docLegalName = previewSunatDoc.emitterBusinessName || resolvedDoc.businessName;
              const qrVal =
                previewSunatDoc.qrCodeString ||
                buildFallbackSunatQrString({
                  ruc: docRuc,
                  documentType: previewSunatDoc.documentType,
                  series: previewSunatDoc.series,
                  correlative: previewSunatDoc.correlative,
                  taxTotal: previewSunatDoc.taxTotal,
                  total: previewSunatDoc.total,
                  createdAt: previewSunatDoc.createdAt,
                  customerDocType: previewSunatDoc.customerDocType,
                  customerDocNumber: previewSunatDoc.customerDocNumber,
                  hash: previewSunatDoc.pseHash,
                });
              const docTitle =
                previewSunatDoc.documentType === 'factura'
                  ? 'FACTURA ELECTRÓNICA'
                  : previewSunatDoc.documentType === 'nota_credito'
                    ? 'NOTA DE CRÉDITO ELECTRÓNICA'
                    : 'BOLETA DE VENTA ELECTRÓNICA';

              let itemsToRender: Array<{
                name: string;
                quantity: number;
                unitPrice?: number;
                discountAmount?: number;
                lineTotal: number;
              }> = [];
              if (linkedSale) {
                itemsToRender = linkedSale.items.map((item) => ({
                  name: item.productName,
                  quantity: item.quantity,
                  unitPrice: item.unitPrice,
                  discountAmount: item.discountAmount,
                  lineTotal: item.lineTotal,
                }));
              } else {
                try {
                  const parsed = JSON.parse(previewSunatDoc.psePayloadJson) as {
                    items?: Array<{ descripcion?: string; cantidad?: number; total?: number }>;
                  };
                  if (Array.isArray(parsed.items)) {
                    itemsToRender = parsed.items.map((it) => ({
                      name: String(it.descripcion || 'PRODUCTO'),
                      quantity: Number(it.cantidad || 1),
                      lineTotal: Number(it.total || 0),
                    }));
                  }
                } catch {
                  itemsToRender = [];
                }
              }

              return (
                <PrintableReceiptDocument
                  enablePrintPageRule
                  template={resolvedDoc.ticketTemplate}
                  paperSize={resolvedDoc.ticketPaperSize}
                  companyName={docDisplayName}
                  legalBusinessName={docLegalName}
                  logoUrl={resolvedDoc.logoUrl}
                  ruc={docRuc}
                  fiscalAddress={resolvedDoc.fiscalAddress}
                  phone={resolvedDoc.phone}
                  email={resolvedDoc.email}
                  branchCode={previewSunatDoc.branchCode}
                  registerCode={linkedSale?.registerCode}
                  documentTitle={docTitle}
                  fullNumber={previewSunatDoc.fullNumber}
                  dateTimeLabel={formatLimaDateTime(previewSunatDoc.createdAt)}
                  customerName={previewSunatDoc.customerName}
                  customerDocNumber={previewSunatDoc.customerDocNumber}
                  cashierName={linkedSale?.cashierName}
                  notes={linkedSale?.notes}
                  relatedFullNumber={previewSunatDoc.relatedFullNumber}
                  creditNoteReason={previewSunatDoc.creditNoteReason}
                  isVoided={previewSunatDoc.pseStatus === 'voided_communicated'}
                  items={itemsToRender}
                  discountTotal={linkedSale?.discountTotal}
                  cardSurcharge={linkedSale?.cardSurcharge}
                  cardSurchargePercent={linkedSale?.cardSurchargePercent}
                  taxTotal={previewSunatDoc.taxTotal}
                  total={previewSunatDoc.total}
                  payments={
                    linkedSale?.payments.map((p) => ({
                      label: `${PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method}${p.referenceCode ? ` (${p.referenceCode})` : ''}`,
                      amount: p.amount,
                    })) ?? []
                  }
                  cashReceived={linkedSale?.cashReceived}
                  changeAmount={linkedSale?.changeAmount}
                  qrValue={qrVal}
                  hash={previewSunatDoc.pseHash}
                  pseMessage={previewSunatDoc.pseMessage}
                  footer={resolvedDoc.ticketFooter}
                />
              );
            })()}

            <div className="flex flex-wrap justify-end gap-2 print:hidden">
              {(previewSunatDoc.xmlUrl?.startsWith('/api/sunat/file?') || previewSunatDoc.xmlBase64) && (
                <button
                  type="button"
                  onClick={() => {
                    const docRuc =
                      previewSunatDoc.emitterRuc ||
                      resolveCompanyForBranch(previewSunatDoc.branchId, previewSunatDoc.branchCode).company.ruc;
                    if (previewSunatDoc.xmlUrl?.startsWith('/api/sunat/file?')) {
                      void downloadStoredSunatFile(
                        previewSunatDoc.xmlUrl,
                        `${docRuc}-${previewSunatDoc.fullNumber}.xml`,
                        'xml'
                      ).catch((err) =>
                        setFeedback({ type: 'err', text: extractReadableError(err) })
                      );
                    } else if (previewSunatDoc.xmlBase64) {
                      void downloadXmlFromGzipBase64(
                        previewSunatDoc.xmlBase64,
                        `${docRuc}-${previewSunatDoc.fullNumber}.xml`
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  XML
                </button>
              )}
              {(previewSunatDoc.cdrUrl?.startsWith('/api/sunat/file?') || previewSunatDoc.cdrBase64) && (
                <button
                  type="button"
                  onClick={() => {
                    const docRuc =
                      previewSunatDoc.emitterRuc ||
                      resolveCompanyForBranch(previewSunatDoc.branchId, previewSunatDoc.branchCode).company.ruc;
                    if (previewSunatDoc.cdrUrl?.startsWith('/api/sunat/file?')) {
                      void downloadStoredSunatFile(
                        previewSunatDoc.cdrUrl,
                        `R-${docRuc}-${previewSunatDoc.fullNumber}.zip`,
                        'cdr'
                      ).catch((err) =>
                        setFeedback({ type: 'err', text: extractReadableError(err) })
                      );
                    } else if (previewSunatDoc.cdrBase64) {
                      downloadZipFromBase64(
                        previewSunatDoc.cdrBase64,
                        `R-${docRuc}-${previewSunatDoc.fullNumber}.zip`
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  CDR
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const linkedSale =
                    allSales.find((s) => s.id === previewSunatDoc.saleId) || previewLinkedSale || null;
                  const resolvedDoc = resolveCompanyForBranch(
                    previewSunatDoc.branchId,
                    previewSunatDoc.branchCode
                  ).company;
                  const docRuc = previewSunatDoc.emitterRuc || resolvedDoc.ruc;
                  const docBusinessName =
                    resolvedDoc.tradeName || previewSunatDoc.emitterBusinessName || resolvedDoc.businessName;
                  const qrVal =
                    previewSunatDoc.qrCodeString ||
                    buildFallbackSunatQrString({
                      ruc: docRuc,
                      documentType: previewSunatDoc.documentType,
                      series: previewSunatDoc.series,
                      correlative: previewSunatDoc.correlative,
                      taxTotal: previewSunatDoc.taxTotal,
                      total: previewSunatDoc.total,
                      createdAt: previewSunatDoc.createdAt,
                      customerDocType: previewSunatDoc.customerDocType,
                      customerDocNumber: previewSunatDoc.customerDocNumber,
                      hash: previewSunatDoc.pseHash,
                    });
                  const docTitle =
                    previewSunatDoc.documentType === 'factura'
                      ? 'Factura Electrónica'
                      : previewSunatDoc.documentType === 'nota_credito'
                        ? 'Nota de Crédito Electrónica'
                        : 'Boleta de Venta Electrónica';

                  let pdfItems: Array<{ name: string; quantity: number; unitPrice?: number; lineTotal: number }> = [];
                  if (linkedSale) {
                    pdfItems = linkedSale.items.map((item) => ({
                      name: item.productName,
                      quantity: item.quantity,
                      unitPrice: item.unitPrice,
                      lineTotal: item.lineTotal,
                    }));
                  } else {
                    try {
                      const parsed = JSON.parse(previewSunatDoc.psePayloadJson) as {
                        items?: Array<{ descripcion?: string; cantidad?: number; total?: number }>;
                      };
                      if (Array.isArray(parsed.items)) {
                        pdfItems = parsed.items.map((it) => ({
                          name: String(it.descripcion || 'PRODUCTO'),
                          quantity: Number(it.cantidad || 1),
                          lineTotal: Number(it.total || 0),
                        }));
                      }
                    } catch {
                      pdfItems = [];
                    }
                  }

                  void downloadReceiptPdf({
                    companyName: docBusinessName,
                    legalBusinessName: previewSunatDoc.emitterBusinessName || resolvedDoc.businessName,
                    logoUrl: resolvedDoc.logoUrl,
                    ruc: docRuc,
                    fiscalAddress: resolvedDoc.fiscalAddress,
                    phone: resolvedDoc.phone,
                    email: resolvedDoc.email,
                    branchCode: previewSunatDoc.branchCode,
                    registerCode: linkedSale?.registerCode,
                    documentTitle: docTitle,
                    fullNumber: previewSunatDoc.fullNumber,
                    dateTimeLabel: formatLimaDateTime(previewSunatDoc.createdAt),
                    customerName: previewSunatDoc.customerName,
                    customerDocNumber: previewSunatDoc.customerDocNumber,
                    cashierName: linkedSale?.cashierName,
                    notes: linkedSale?.notes,
                    relatedFullNumber: previewSunatDoc.relatedFullNumber,
                    creditNoteReason: previewSunatDoc.creditNoteReason,
                    isVoided: previewSunatDoc.pseStatus === 'voided_communicated',
                    paperSize: resolvedDoc.ticketPaperSize,
                    template: resolvedDoc.ticketTemplate,
                    items: pdfItems,
                    discountTotal: linkedSale?.discountTotal,
                    cardSurcharge: linkedSale?.cardSurcharge,
                    cardSurchargePercent: linkedSale?.cardSurchargePercent,
                    taxTotal: previewSunatDoc.taxTotal,
                    total: previewSunatDoc.total,
                    payments:
                      linkedSale?.payments.map((p) => ({
                        label: `${PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method}${p.referenceCode ? ` (${p.referenceCode})` : ''}`,
                        amount: p.amount,
                      })) ?? [],
                    cashReceived: linkedSale?.cashReceived,
                    changeAmount: linkedSale?.changeAmount,
                    qrValue: qrVal,
                    hash: previewSunatDoc.pseHash,
                    pseMessage: previewSunatDoc.pseMessage,
                    footer: resolvedDoc.ticketFooter,
                    filename: `${docRuc}-${previewSunatDoc.fullNumber}`,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar PDF
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Imprimir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CLIENTE */}
      {customerModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                {editingCustomer ? 'Editar Cliente' : 'Registrar Nuevo Cliente'}
              </h2>
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveCustomer} className="space-y-3.5">
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tipo Doc.</label>
                  <select
                    value={custDocType}
                    onChange={(e) => {
                      setCustDocType(e.target.value as CustomerDocType);
                      setCustLookupMsg(null);
                    }}
                    className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg"
                  >
                    <option value="dni">DNI</option>
                    <option value="ruc">RUC</option>
                    <option value="ce">C.E.</option>
                    <option value="varios">Varios</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Número de documento</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={custDocNumber}
                      onChange={(e) => {
                        setCustDocNumber(e.target.value);
                        if (custLookupMsg) setCustLookupMsg(null);
                      }}
                      placeholder={custDocType === 'ruc' ? '11 dígitos' : custDocType === 'dni' ? '8 dígitos' : 'Número'}
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => void handleLookupCustomer()}
                      disabled={lookingUpCust || busy || (custDocType !== 'dni' && custDocType !== 'ruc')}
                      title={
                        custDocType === 'dni'
                          ? 'Buscar datos en RENIEC'
                          : custDocType === 'ruc'
                          ? 'Buscar razón social y dirección en SUNAT'
                          : 'Búsqueda automática disponible solo para DNI o RUC'
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-45 cursor-pointer shrink-0"
                    >
                      <Search className="w-3.5 h-3.5" />
                      {lookingUpCust ? '...' : 'Buscar'}
                    </button>
                  </div>
                </div>
              </div>
              {custLookupMsg && (
                <div
                  className={`px-3 py-2 rounded-lg border text-xs leading-relaxed ${
                    custLookupMsg.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  {custLookupMsg.text}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nombre completo o Razón Social</label>
                <input
                  type="text"
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Teléfono</label>
                  <input
                    type="text"
                    value={custPhone}
                    onChange={(e) => setCustPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Correo electrónico</label>
                  <input
                    type="email"
                    value={custEmail}
                    onChange={(e) => setCustEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tipo de cliente (tarifa automática POS)</label>
                <select
                  value={custType}
                  onChange={(e) => setCustType(e.target.value as CustomerType)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="minorista">Minorista (Precio público estándar)</option>
                  <option value="mayorista">Mayorista (Aplica tarifa por mayor en POS)</option>
                  <option value="corporativo">Corporativo (Aplica tarifa por mayor / RUC)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Dirección fiscal / entrega</label>
                <input
                  type="text"
                  value={custAddress}
                  onChange={(e) => setCustAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCustomerModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Guardando...' : 'Guardar cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: JSON PAYLOAD PSE */}
      {inspectJsonDoc && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Payload Electrónico SUNAT · {inspectJsonDoc.fullNumber}
                </h3>
                <p className="font-mono text-[11px] text-slate-500">
                  Hash CDR: {inspectJsonDoc.pseHash}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectJsonDoc(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {inspectJsonLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-600 rounded-lg bg-slate-50 border border-slate-200">
                <Loader2 className="w-4 h-4 animate-spin" />
                Descargando JSON desde Railway...
              </div>
            ) : inspectJsonError ? (
              <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {inspectJsonError}
              </div>
            ) : (
              <pre className="max-h-80 overflow-auto rounded-lg bg-slate-50 border border-slate-200 p-3 font-mono text-[11px] text-slate-800">
                {inspectJsonText}
              </pre>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={inspectJsonLoading || !inspectJsonText}
                onClick={() => {
                  downloadTextAsJson(inspectJsonText, `${inspectJsonDoc.fullNumber}.json`);
                }}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                Descargar JSON
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EMITIR NOTA DE CRÉDITO */}
      {ncSaleTarget &&
        (() => {
          const expectedPrefix = ncSaleTarget.documentType === 'factura' ? 'F' : 'B';
          const compatibleSeries = getCompatibleNcSeries(ncSaleTarget);
          const relatedSession = cashSessions.find((cs) => cs.id === ncSaleTarget.sessionId) || null;
          const isOpenShift = relatedSession?.status === 'open';
          return (
            <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
              <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      Emitir Nota de Crédito · Ref. {ncSaleTarget.fullNumber}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Total a anular: {formatPEN(ncSaleTarget.total)} ({ncSaleTarget.customerName})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNcSaleTarget(null)}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!profile) return;
                    const seriesObj = compatibleSeries.find((s) => s.id === ncSeriesId);
                    if (!seriesObj) {
                      setFeedback({
                        type: 'err',
                        text: `Configura una serie de Nota de Crédito activa que empiece con "${expectedPrefix}" en Sedes y Cajas.`,
                      });
                      return;
                    }
                    const origSunat = allSunatDocuments.find(
                      (d) => d.saleId === ncSaleTarget.id && d.documentType !== 'nota_credito'
                    );
                    setBusy(true);
                    try {
                      const resolvedNc = resolveCompanyForBranch(ncSaleTarget.branchId, ncSaleTarget.branchCode);
                      const res = await issueSunatCreditNote({
                        actorUid: profile.uid,
                        actorName: profile.fullName,
                        sale: ncSaleTarget,
                        creditSeries: seriesObj,
                        company: { ...resolvedNc.company, updatedByUid: profile.uid },
                        branch: resolvedNc.branch,
                        reason: ncReason,
                        restockItems: ncRestock,
                        originalSunatDoc: origSunat,
                      });
                      const patchSaleNc = (list: SaleRecord[]) =>
                        list.map((s) =>
                          s.id === ncSaleTarget.id
                            ? { ...s, status: 'voided' as const, voidReason: `NC ${res.fullNumber}: ${ncReason.trim()}` }
                            : s
                        );
                      setSalesQueryResults(patchSaleNc);
                      setExtraSales(patchSaleNc);
                      if (origSunat) {
                        const patchOrigDoc = (list: SunatDocumentRecord[]) =>
                          list.map((d) =>
                            d.id === origSunat.id
                              ? { ...d, pseStatus: 'voided_communicated' as const }
                              : d
                          );
                        setSunatQueryResults(patchOrigDoc);
                        setExtraSunatDocs(patchOrigDoc);
                      }
                      setNcSaleTarget(null);
                      const parts: string[] = [
                        `Nota de Crédito ${res.fullNumber} emitida contra ${ncSaleTarget.fullNumber}.`,
                      ];
                      if (!res.saleAlreadyVoided) {
                        parts.push(
                          ncRestock
                            ? `Stock repuesto en ${ncSaleTarget.warehouseCode}.`
                            : 'Sin reingreso de stock.'
                        );
                        parts.push(
                          res.cashSessionReverted
                            ? 'Montos descontados del turno de caja abierto.'
                            : 'Turno original ya cerrado (si devolviste efectivo físico hoy, registra un retiro en el turno vigente).'
                        );
                      }
                      if (res.pseMessage) parts.push(res.pseMessage);
                      setFeedback({
                        type: res.pseStatus === 'sent_accepted' ? 'ok' : 'err',
                        text: parts.join(' '),
                      });
                    } catch (err) {
                      setFeedback({ type: 'err', text: extractReadableError(err) });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="space-y-3.5 text-xs"
                >
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Serie Nota de Crédito ({ncSaleTarget.branchCode} · debe iniciar con {expectedPrefix})
                    </label>
                    {compatibleSeries.length === 0 ? (
                      <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 leading-relaxed">
                        No tienes una serie activa de <strong>Nota de Crédito</strong> para{' '}
                        <strong>{ncSaleTarget.documentType === 'factura' ? 'Factura' : 'Boleta'}</strong> en{' '}
                        <strong>{ncSaleTarget.branchCode}</strong>. Crea{' '}
                        <span className="font-mono font-semibold">{expectedPrefix}C08</span> (Verónica) o{' '}
                        <span className="font-mono font-semibold">{expectedPrefix}C09</span> (Greitmy) en{' '}
                        <em>Sedes, Cajas y Series → Series documentales</em>.
                      </div>
                    ) : (
                      <select
                        required
                        value={ncSeriesId}
                        onChange={(e) => setNcSeriesId(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {compatibleSeries.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.series} (sig. #{s.currentCorrelative + 1})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Motivo tributario SUNAT *</label>
                    <input
                      required
                      value={ncReason}
                      onChange={(e) => setNcReason(e.target.value)}
                      placeholder="Ej. Anulación de la operación / Devolución total"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-slate-700">
                    <input
                      type="checkbox"
                      checked={ncRestock}
                      onChange={(e) => setNcRestock(e.target.checked)}
                    />
                    Reingresar mercadería vendida al almacén {ncSaleTarget.warehouseCode}
                  </label>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1">
                    <p>
                      • Envía la Nota de Crédito a SUNAT y marca la venta{' '}
                      <span className="font-mono font-semibold">{ncSaleTarget.fullNumber}</span> como anulada.
                    </p>
                    <p>
                      •{' '}
                      {isOpenShift
                        ? 'El turno de caja sigue abierto: los montos se descontarán automáticamente del arqueo actual.'
                        : 'El turno original ya fue cerrado: si devuelves efectivo de la caja de hoy, registra un retiro manual.'}
                    </p>
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setNcSaleTarget(null)}
                      className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={busy || !ncSeriesId}
                      className="px-4 py-2 font-semibold text-white bg-rose-700 rounded-lg hover:bg-rose-600 disabled:opacity-50 cursor-pointer"
                    >
                      {busy ? 'Emitiendo NC...' : 'Confirmar Nota de Crédito'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}

      {/* MODAL: IMPORTACIÓN MASIVA DE CLIENTES (EXCEL / CSV) */}
      {custImportModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-slate-700" />
                <h2 className="text-base font-semibold text-slate-900">
                  Importación Masiva de Clientes (Excel / CSV)
                </h2>
              </div>
              <button
                type="button"
                disabled={custImporting || custParsingImport}
                onClick={() => setCustImportModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto text-xs">
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900">
                    1. Formato compatible con tu Excel de clientes (14 columnas)
                  </p>
                  <p className="text-slate-600 leading-relaxed">
                    Columnas aceptadas: <strong>Tipo de documento</strong> (DNI, RUC, CE, Doc.trib.no.dom.sin.ruc),{' '}
                    <strong>Número de documento</strong>, <strong>Nombre</strong>, Nombre comercial, Código interno,{' '}
                    <strong>Correo</strong>, <strong>Teléfono</strong>, <strong>Ubigeo</strong>,{' '}
                    <strong>Departamento</strong>, <strong>Provincia</strong>, <strong>Distrito</strong>, Zona, Vendedor y Observacion.
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Si el cliente ya existe por documento, se actualizarán sus datos sin duplicarlo.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void downloadCustomersImportTemplateExcel()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 shrink-0 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Descargar plantilla
                </button>
              </div>

              <div className="p-4 rounded-lg border border-dashed border-slate-300 text-center space-y-2.5">
                <label
                  className={`inline-flex items-center gap-2 px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 ${
                    custImporting || custParsingImport ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                  }`}
                >
                  {custParsingImport ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {custParsingImport ? 'Leyendo archivo...' : 'Seleccionar archivo .xlsx o .csv'}
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    disabled={custImporting || custParsingImport}
                    onChange={(e) => void handleCustomerImportFileSelect(e)}
                    className="hidden"
                  />
                </label>

                {!custParsingImport && custImportFileName && (
                  <p className="text-slate-600 tabular-nums">
                    Archivo cargado: <span className="font-semibold text-slate-900">{custImportFileName}</span> ·{' '}
                    <span className="text-emerald-700 font-semibold">
                      {validCustomerImportRows.length.toLocaleString('es-PE')} filas válidas
                    </span>{' '}
                    · <span className={errorCustomerImportRows.length > 0 ? 'text-rose-700 font-semibold' : ''}>
                      {errorCustomerImportRows.length.toLocaleString('es-PE')} con error
                    </span>
                  </p>
                )}
              </div>

              {custImportErrorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-medium">
                  {custImportErrorMsg}
                </div>
              )}

              {(custImporting || custImportProgress) && custImportProgress && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between font-medium text-slate-800">
                    <span className="inline-flex items-center gap-2">
                      {custImporting && <Loader2 className="w-4 h-4 animate-spin text-slate-900" />}
                      <span>
                        Procesando: {custImportProgress.processedCount.toLocaleString('es-PE')} /{' '}
                        {custImportProgress.totalValidCount.toLocaleString('es-PE')} clientes (Lote{' '}
                        {custImportProgress.currentChunk} de {custImportProgress.totalChunks})
                      </span>
                    </span>
                    <span className="font-mono font-bold tabular-nums">
                      {Math.round(
                        (custImportProgress.processedCount / Math.max(1, custImportProgress.totalValidCount)) * 100
                      )}
                      %
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-slate-900 transition-all duration-200"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (custImportProgress.processedCount / Math.max(1, custImportProgress.totalValidCount)) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 tabular-nums">
                    Nuevos: <strong>{custImportProgress.createdCount}</strong> · Actualizados:{' '}
                    <strong>{custImportProgress.updatedCount}</strong>
                  </p>
                </div>
              )}

              {errorCustomerImportRows.length > 0 && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 space-y-1.5">
                  <p className="font-semibold text-rose-800">
                    Filas observadas que se omitirán ({errorCustomerImportRows.length}):
                  </p>
                  <div className="max-h-24 overflow-y-auto text-[11px] text-rose-700 font-mono space-y-0.5">
                    {errorCustomerImportRows.slice(0, 20).map((r) => (
                      <p key={r.rowNumber}>
                        Fila {r.rowNumber} ({r.documentNumber || 'sin doc.'}): {r.error}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {custParsedRows.length > 0 && (
                <div className="border border-slate-200 rounded-lg overflow-hidden max-h-64 overflow-y-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                        <th className="py-2 px-3">Fila</th>
                        <th className="py-2 px-3">Tipo Doc.</th>
                        <th className="py-2 px-3">Número</th>
                        <th className="py-2 px-3">Nombre / Razón Social</th>
                        <th className="py-2 px-3">Teléfono / Correo</th>
                        <th className="py-2 px-3">Ubigeo / Ubicación</th>
                        <th className="py-2 px-3">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {custParsedRows.slice(0, 120).map((r) => (
                        <tr key={`${r.rowNumber}_${r.documentNumber}`} className={r.error ? 'bg-rose-50/70' : ''}>
                          <td className="py-2 px-3 font-mono text-slate-500">{r.rowNumber}</td>
                          <td className="py-2 px-3 uppercase font-mono text-[11px] text-slate-700">
                            {r.documentType}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-900">{r.documentNumber || '—'}</td>
                          <td className="py-2 px-3 text-slate-900 truncate max-w-[220px]">{r.fullName || '—'}</td>
                          <td className="py-2 px-3 text-slate-600 truncate max-w-[160px]">
                            {[r.phone, r.email].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="py-2 px-3 text-slate-600 truncate max-w-[180px]">{r.address || '—'}</td>
                          <td className="py-2 px-3">
                            {r.error ? (
                              <span className="text-rose-700 font-medium">{r.error}</span>
                            ) : (
                              <span className="text-emerald-700 font-medium">Válida</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">
                {custParsedRows.length > 120
                  ? `Vista previa de las primeras 120 filas (total leídas: ${custParsedRows.length.toLocaleString('es-PE')}).`
                  : 'Vista previa lista para importar en lotes seguros.'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={custImporting || custParsingImport}
                  onClick={() => setCustImportModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  disabled={custImporting || custParsingImport || validCustomerImportRows.length === 0}
                  onClick={() => void handleConfirmCustomerImport()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {custImporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {custImporting
                    ? 'Importando...'
                    : `Importar ${validCustomerImportRows.length.toLocaleString('es-PE')} clientes`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ANULAR MOVIMIENTO DE EFECTIVO (ADMIN) */}
      {voidMovTarget && isAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Anular {voidMovTarget.type === 'income' ? 'ingreso' : 'retiro'} de efectivo
              </h2>
              <button
                type="button"
                disabled={busy}
                onClick={() => setVoidMovTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Caja / Sede:</span>
                <span className="font-mono font-medium text-slate-900">
                  {voidMovTarget.branchCode} · {voidMovTarget.registerCode}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Tipo y monto:</span>
                <span
                  className={`font-mono font-semibold ${
                    voidMovTarget.type === 'income' ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {voidMovTarget.type === 'income' ? 'Ingreso +' : 'Retiro -'}
                  {formatPEN(voidMovTarget.amount)}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 shrink-0">Registrado por:</span>
                <span className="text-slate-800 text-right">{voidMovTarget.actorName}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 shrink-0">Motivo original:</span>
                <span className="text-slate-800 text-right">{voidMovTarget.reason}</span>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Al anular este movimiento se revertirá automáticamente su efecto en el efectivo
              esperado y totales del turno (si el turno ya está cerrado, también se recalculará su
              diferencia de arqueo). El registro quedará visible como <strong>Anulado</strong> para
              auditoría.
            </p>

            <form onSubmit={handleVoidCashMovement} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Motivo de la anulación *
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={3}
                  maxLength={240}
                  value={voidMovReason}
                  onChange={(e) => setVoidMovReason(e.target.value)}
                  placeholder="Ej. Cajero registró ingreso por error en vez de retiro"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500/20"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setVoidMovTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy || voidMovReason.trim().length < 3}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {busy ? 'Anulando...' : 'Confirmar anulación'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
