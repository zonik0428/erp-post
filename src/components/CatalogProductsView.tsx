import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Barcode,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderArchive,
  History,
  ImagePlus,
  Layers,
  Loader2,
  Package,
  Pause,
  Play,
  Plus,
  Printer,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import {
  downloadBarcodeLabelsPdf,
  encodeCode128B,
  type BarcodeLabelFormat,
  type BarcodeLabelItem,
} from '../lib/barcodeLabels.ts';
import { extractReadableError, formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import { isDisplayableProductImage, uploadImageAsset } from '../lib/imageUtils.ts';
import {
  buildCatalogScopeKey,
  CATALOG_CACHE_UPDATED_EVENT,
  loadPosCatalogCache,
} from '../lib/posCatalogCache.ts';
import { matchesProductTokens, tokenizeSearchQuery } from '../lib/productSearch.ts';
import {
  batchDeleteUnusedProducts,
  batchSetProductsActive,
  countProductsForScope,
  deleteCatalogProductsBatchChunked,
  downloadProductsImportTemplateExcel,
  exportProductsCatalogExcel,
  fetchBalancesForProductIds,
  fetchFilteredProductsServer,
  fetchProductsPage,
  importProductsChunked,
  initializeBaseCategoriesAndBrands,
  matchWarehouseByInput,
  parseProductsSpreadsheetFile,
  recordInventoryMovement,
  saveBranchProductConfig,
  saveBrand,
  saveCategory,
  saveProduct,
  searchProductsServer,
  type BulkLotDeleteProgress,
  type ChunkedImportProgress,
  type ParsedImportProductRow,
} from '../services/erpStage3Service.ts';
import {
  saveProductPack,
} from '../services/erpStage5Service.ts';
import { CatalogImageArchiveModal } from './CatalogImageArchiveModal.tsx';
import {
  UNIT_OF_MEASURE_OPTIONS,
  type Branch,
  type BranchProductConfig,
  type Brand,
  type Category,
  type InventoryBalance,
  type PriceHistoryEntry,
  type Product,
  type ProductPack,
  type ProductPackItem,
  type Warehouse,
} from '../types/erp.ts';

interface CatalogProductsViewProps {
  branches: Branch[];
  warehouses?: Warehouse[];
  categories: Category[];
  brands: Brand[];
  products: Product[];
  balances?: InventoryBalance[];
  branchConfigs: BranchProductConfig[];
  priceHistory: PriceHistoryEntry[];
  productPacks?: ProductPack[];
}

type CatalogSubTab = 'catalog' | 'packs' | 'branch_prices' | 'taxonomy' | 'history';

const CATALOG_PAGE_SIZE = 20;

function compareProductsFast(a: Product, b: Product): number {
  const an = a.nameLower || a.name.toLowerCase();
  const bn = b.nameLower || b.name.toLowerCase();
  return an < bn ? -1 : an > bn ? 1 : 0;
}

function buildPaginationSlots(currentPage: number, totalPages: number): (number | 'ellipsis')[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }
  const slots: (number | 'ellipsis')[] = [1];
  const left = Math.max(2, currentPage - 1);
  const right = Math.min(totalPages - 1, currentPage + 1);

  if (currentPage <= 4) {
    for (let p = 2; p <= 5; p++) slots.push(p);
    slots.push('ellipsis');
  } else if (currentPage >= totalPages - 3) {
    slots.push('ellipsis');
    for (let p = totalPages - 4; p <= totalPages - 1; p++) slots.push(p);
  } else {
    slots.push('ellipsis');
    for (let p = left; p <= right; p++) slots.push(p);
    slots.push('ellipsis');
  }
  slots.push(totalPages);
  return slots;
}

function PaginationBar({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  loading,
  itemLabel = 'productos',
  onPageChange,
}: {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  loading?: boolean;
  itemLabel?: string;
  onPageChange: (nextPage: number) => void;
}) {
  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, currentPage), safeTotalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);
  const slots = buildPaginationSlots(safePage, safeTotalPages);

  return (
    <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
      <div className="text-slate-600 tabular-nums flex items-center gap-2">
        <span>
          Mostrando <strong>{startIdx.toLocaleString('es-PE')}</strong>–<strong>{endIdx.toLocaleString('es-PE')}</strong> de{' '}
          <strong>{totalItems.toLocaleString('es-PE')}</strong> {itemLabel}
        </span>
        {loading && (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Cargando página...
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={loading || safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-45 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Anterior
        </button>

        {slots.map((slot, idx) =>
          slot === 'ellipsis' ? (
            <span key={`e_${idx}`} className="px-1.5 text-slate-400 select-none">
              ...
            </span>
          ) : (
            <button
              key={slot}
              type="button"
              disabled={loading}
              onClick={() => onPageChange(slot)}
              className={`min-w-[32px] h-8 px-2 font-mono text-xs font-semibold rounded-md border transition-colors cursor-pointer tabular-nums ${
                slot === safePage
                  ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {slot}
            </button>
          )
        )}

        <button
          type="button"
          disabled={loading || safePage >= safeTotalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-45 cursor-pointer"
        >
          Siguiente
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

function ProductThumbnail({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const validUrl = isDisplayableProductImage(src) && !failed;

  if (!validUrl) {
    return (
      <div className="w-9 h-9 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0">
        <Package className="w-4 h-4 text-slate-400" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-9 h-9 rounded-md border border-slate-200 object-cover bg-white shrink-0"
    />
  );
}

export function CatalogProductsView({
  branches,
  warehouses = [],
  categories,
  brands,
  products,
  balances = [],
  branchConfigs,
  priceHistory,
  productPacks = [],
}: CatalogProductsViewProps) {
  const { profile, can, canViewSection } = useAuth();
  const { companySettings } = useUiSettings();
  const canCreate = Boolean(profile?.isSuperAdmin) || can('productos', 'crear');
  const canEdit = Boolean(profile?.isSuperAdmin) || can('productos', 'editar');
  const canDeactivate =
    Boolean(profile?.isSuperAdmin) ||
    can('productos', 'desactivar') ||
    can('productos', 'anular') ||
    can('productos', 'editar');
  const canDeleteProducts =
    Boolean(profile?.isSuperAdmin) ||
    can('productos', 'desactivar') ||
    can('productos', 'anular');
  const canExport = Boolean(profile?.isSuperAdmin) || can('productos', 'exportar');
  const canViewCosts =
    Boolean(profile?.isSuperAdmin) ||
    can('productos', 'crear') ||
    can('productos', 'editar') ||
    can('compras', 'ver') ||
    can('reportes', 'ver');
  const canSetInitialStock =
    Boolean(profile?.isSuperAdmin) ||
    can('inventario', 'crear') ||
    can('compras', 'crear') ||
    can('productos', 'crear');

  const visibleCatalogSubTabs = useMemo<CatalogSubTab[]>(() => {
    const all: CatalogSubTab[] = ['catalog', 'packs', 'branch_prices', 'taxonomy', 'history'];
    return all.filter((id) => canViewSection('catalog', id));
  }, [canViewSection]);

  const [subTab, setSubTab] = useState<CatalogSubTab>(() => visibleCatalogSubTabs[0] ?? 'catalog');

  useEffect(() => {
    if (visibleCatalogSubTabs.length > 0 && !visibleCatalogSubTabs.includes(subTab)) {
      setSubTab(visibleCatalogSubTabs[0]);
    }
  }, [visibleCatalogSubTabs, subTab]);

  // Estado de Packs / Promociones
  const [editingPack, setEditingPack] = useState<ProductPack | null>(null);
  const [packCode, setPackCode] = useState('');
  const [packName, setPackName] = useState('');
  const [packDesc, setPackDesc] = useState('');
  const [packPrice, setPackPrice] = useState('0');
  const [packWholesale, setPackWholesale] = useState('0');
  const [packIsGlobal, setPackIsGlobal] = useState(true);
  const [packBranchCode, setPackBranchCode] = useState('');
  const [packIsActive, setPackIsActive] = useState(true);
  const [packItems, setPackItems] = useState<ProductPackItem[]>([]);
  const [packProdSearch, setPackProdSearch] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [scopeFilter, setScopeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('active');

  const [initializing, setInitializing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Selector de sede para tarifas por sede
  const visibleBranches = useMemo(() => {
    if (!profile) return branches;
    if (profile.isSuperAdmin || profile.branchScope.includes('ALL')) return branches;
    return branches.filter((b) => profile.branchScope.includes(b.code));
  }, [branches, profile]);

  const [selectedBranchCode, setSelectedBranchCode] = useState<string>('');
  const activeBranch = useMemo(() => {
    if (selectedBranchCode) {
      const found = visibleBranches.find((b) => b.code === selectedBranchCode);
      if (found) return found;
    }
    return visibleBranches[0] ?? null;
  }, [visibleBranches, selectedBranchCode]);

  const accessibleWarehouses = useMemo(() => {
    if (!profile) return warehouses.filter((w) => w.isActive);
    if (profile.isSuperAdmin || profile.branchScope.includes('ALL')) {
      return warehouses.filter((w) => w.isActive);
    }
    return warehouses.filter((w) => w.isActive && profile.branchScope.includes(w.branchCode));
  }, [warehouses, profile]);

  // Modal de Producto
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [pSku, setPSku] = useState('');
  const [pBarcode, setPBarcode] = useState('');
  const [pName, setPName] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pCatId, setPCatId] = useState('');
  const [pSubCat, setPSubCat] = useState('');
  const [pBrandId, setPBrandId] = useState('');
  const [pUnit, setPUnit] = useState('UND');
  const [pImageUrl, setPImageUrl] = useState('');
  const [pImageProcessing, setPImageProcessing] = useState(false);
  const [pInitialStock, setPInitialStock] = useState('0');
  const [pInitialWarehouseId, setPInitialWarehouseId] = useState('');
  const [pPurchase, setPPurchase] = useState('0');
  const [pSale, setPSale] = useState('0');
  const [pWholesale, setPWholesale] = useState('0');
  const [pOfferPrice, setPOfferPrice] = useState('');
  const [pVariantsText, setPVariantsText] = useState('');
  const [pMinStock, setPMinStock] = useState('5');
  const [pIsGlobal, setPIsGlobal] = useState(true);
  const [pExclusiveBranch, setPExclusiveBranch] = useState('');
  const [pIsActive, setPIsActive] = useState(true);
  const [pPriceReason, setPPriceReason] = useState('');

  // Modal de Tarifa por Sede
  const [branchPriceModalOpen, setBranchPriceModalOpen] = useState(false);
  const [bpProduct, setBpProduct] = useState<Product | null>(null);
  const [bpExisting, setBpExisting] = useState<BranchProductConfig | null>(null);
  const [bpEnabled, setBpEnabled] = useState(true);
  const [bpSale, setBpSale] = useState('0');
  const [bpWholesale, setBpWholesale] = useState('0');
  const [bpMinStock, setBpMinStock] = useState('5');
  const [bpReason, setBpReason] = useState('');

  // Modal Categoría / Marca
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [cName, setCName] = useState('');
  const [cParentId, setCParentId] = useState('');
  const [cIsActive, setCIsActive] = useState(true);

  const [brandModalOpen, setBrandModalOpen] = useState(false);
  const [editingBrand, setEditingBrand] = useState<Brand | null>(null);
  const [brName, setBrName] = useState('');
  const [brIsActive, setBrIsActive] = useState(true);

  // Modal Importación Excel por lotes reanudables (Paso 3)
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [parsedRows, setParsedRows] = useState<ParsedImportProductRow[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [parsingImport, setParsingImport] = useState(false);
  const [parseProgress, setParseProgress] = useState<{ parsed: number; total: number } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<ChunkedImportProgress | null>(null);
  const [pausedAtIndex, setPausedAtIndex] = useState<number | null>(null);
  const [importErrors, setImportErrors] = useState<{ rowNumber: number; sku: string; message: string }[]>([]);
  const [importDefaultWarehouseId, setImportDefaultWarehouseId] = useState('');
  const [importExistingStockMode, setImportExistingStockMode] = useState<'set' | 'add'>('set');
  const shouldPauseRef = useRef(false);

  // Modal Exportar / Importar Catálogo con Imágenes (ZIP)
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [archiveModalTab, setArchiveModalTab] = useState<'export' | 'import'>('export');

  // Selección múltiple, acciones masivas y generador de etiquetas de código de barras
  const [selectedLabelProductIds, setSelectedLabelProductIds] = useState<string[]>([]);
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [lotDeleteModalOpen, setLotDeleteModalOpen] = useState(false);
  const [lotDeleteScope, setLotDeleteScope] = useState<'all' | 'filtered'>('all');
  const [lotDeleteClearStock, setLotDeleteClearStock] = useState(false);
  const [lotDeleteRunning, setLotDeleteRunning] = useState(false);
  const [lotDeleteProgress, setLotDeleteProgress] = useState<BulkLotDeleteProgress | null>(null);
  const lotDeletePauseRef = useRef(false);
  const [bulkReport, setBulkReport] = useState<{
    deletedNames: string[];
    blocked: { product: Product; reason: string }[];
  } | null>(null);
  const [labelModalOpen, setLabelModalOpen] = useState(false);
  const [labelFormat, setLabelFormat] = useState<BarcodeLabelFormat>('thermal_50x25');
  const [labelShowPrice, setLabelShowPrice] = useState(true);
  const [labelPriceTier, setLabelPriceTier] = useState<'sale' | 'wholesale'>('sale');
  const [labelQueue, setLabelQueue] = useState<BarcodeLabelItem[]>([]);
  const [labelAddSearch, setLabelAddSearch] = useState('');

  // Escalabilidad 8,000–15,000+ SKUs: conteo servidor, paginación 20/pág y filtros en servidor
  const isAdminUser = Boolean(profile?.isSuperAdmin) || Boolean(profile?.branchScope.includes('ALL'));
  const [serverTotalCount, setServerTotalCount] = useState<number | null>(null);
  const [serverActiveCount, setServerActiveCount] = useState<number | null>(null);
  const [extraPagedProducts, setExtraPagedProducts] = useState<Product[]>([]);
  const [productsCursor, setProductsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreProducts, setHasMoreProducts] = useState(true);
  const [loadingPage, setLoadingPage] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [branchPricesPage, setBranchPricesPage] = useState(1);
  const [serverSearchHits, setServerSearchHits] = useState<Product[]>([]);
  const [serverFilterHits, setServerFilterHits] = useState<Product[]>([]);
  const [cachedCatalogProducts, setCachedCatalogProducts] = useState<Product[]>([]);
  const [searchingServer, setSearchingServer] = useState(false);

  const cursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const hasMoreRef = useRef(true);
  const extraMapRef = useRef<Map<string, Product>>(new Map());
  const pageJumpTokenRef = useRef(0);
  const branchScopeKey = (profile?.branchScope ?? []).join(',');

  const refreshServerCounts = useCallback(async () => {
    if (!profile) return;
    try {
      const [total, active] = await Promise.all([
        countProductsForScope(isAdminUser, profile.branchScope, false),
        isAdminUser ? countProductsForScope(true, profile.branchScope, true) : Promise.resolve(null),
      ]);
      setServerTotalCount(total);
      if (active !== null) setServerActiveCount(active);
    } catch {
      // Ignorar errores transitorios de conteo
    }
  }, [profile?.uid, isAdminUser, profile?.branchScope]);

  useEffect(() => {
    void refreshServerCounts();
  }, [refreshServerCounts]);

  // Leer la caché local del catálogo completo (misma que POS/Inventario/Compras) sin lecturas extra en Firestore
  const [catalogCacheTick, setCatalogCacheTick] = useState(0);

  useEffect(() => {
    const onCacheUpdated = () => setCatalogCacheTick((t) => t + 1);
    window.addEventListener(CATALOG_CACHE_UPDATED_EVENT, onCacheUpdated);
    return () => window.removeEventListener(CATALOG_CACHE_UPDATED_EVENT, onCacheUpdated);
  }, []);

  useEffect(() => {
    if (!profile) {
      setCachedCatalogProducts([]);
      return;
    }
    let cancelled = false;
    const scopeKey = buildCatalogScopeKey(isAdminUser, profile.branchScope);
    void loadPosCatalogCache(scopeKey)
      .then((rec) => {
        if (!cancelled && rec?.products) {
          setCachedCatalogProducts(rec.products);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [profile?.uid, isAdminUser, branchScopeKey, catalogCacheTick]);

  const hasAttributeFilter =
    categoryFilter !== 'all' ||
    brandFilter !== 'all' ||
    scopeFilter !== 'all' ||
    statusFilter === 'inactive';

  const runServerCatalogSearch = useCallback(async () => {
    if (!profile) return;
    const term = searchTerm.trim();
    if (term.length >= 2) {
      setSearchingServer(true);
      try {
        const hits = await searchProductsServer({
          term,
          isAdminUser,
          branchScope: profile.branchScope,
          maxResults: 120,
        });
        setServerSearchHits(hits);
        setServerFilterHits([]);
      } catch {
        setServerSearchHits([]);
      } finally {
        setSearchingServer(false);
      }
      return;
    }
    if (hasAttributeFilter) {
      setSearchingServer(true);
      try {
        const hits = await fetchFilteredProductsServer({
          isAdminUser,
          branchScope: profile.branchScope,
          categoryId: categoryFilter,
          brandId: brandFilter,
          scopeFilter,
          statusFilter,
          maxResults: 600,
        });
        setServerFilterHits(hits);
      } catch {
        setServerFilterHits([]);
      } finally {
        setSearchingServer(false);
      }
    }
  }, [
    profile,
    searchTerm,
    isAdminUser,
    hasAttributeFilter,
    categoryFilter,
    brandFilter,
    scopeFilter,
    statusFilter,
  ]);

  // Limpiar resultados remotos cuando el usuario borra la búsqueda
  useEffect(() => {
    if (searchTerm.trim().length < 2) {
      setServerSearchHits([]);
    }
    if (!hasAttributeFilter) {
      setServerFilterHits([]);
    }
  }, [searchTerm, hasAttributeFilter]);

  // Reiniciar a página 1 al cambiar cualquier filtro o búsqueda
  useEffect(() => {
    setCurrentPage(1);
    setBranchPricesPage(1);
  }, [searchTerm, categoryFilter, brandFilter, scopeFilter, statusFilter, selectedBranchCode]);

  const mergedProducts = useMemo(() => {
    if (
      extraPagedProducts.length === 0 &&
      serverSearchHits.length === 0 &&
      serverFilterHits.length === 0 &&
      cachedCatalogProducts.length === 0
    ) {
      return products;
    }
    const map = new Map<string, Product>();
    for (let i = 0; i < products.length; i++) {
      map.set(products[i].id, products[i]);
    }
    for (let i = 0; i < extraPagedProducts.length; i++) {
      const p = extraPagedProducts[i];
      if (!map.has(p.id)) map.set(p.id, p);
    }
    for (let i = 0; i < serverSearchHits.length; i++) {
      const p = serverSearchHits[i];
      if (!map.has(p.id)) map.set(p.id, p);
    }
    for (let i = 0; i < serverFilterHits.length; i++) {
      const p = serverFilterHits[i];
      if (!map.has(p.id)) map.set(p.id, p);
    }
    for (let i = 0; i < cachedCatalogProducts.length; i++) {
      const p = cachedCatalogProducts[i];
      if (!map.has(p.id)) map.set(p.id, p);
    }
    return Array.from(map.values()).sort(compareProductsFast);
  }, [products, extraPagedProducts, serverSearchHits, serverFilterHits, cachedCatalogProducts]);

  const filteredProducts = useMemo(() => {
    const tokens = tokenizeSearchQuery(searchTerm);
    return mergedProducts.filter((p) => {
      if (statusFilter === 'active' && !p.isActive) return false;
      if (statusFilter === 'inactive' && p.isActive) return false;
      if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false;
      if (brandFilter !== 'all' && p.brandId !== brandFilter) return false;
      if (scopeFilter === 'global' && !p.isGlobal) return false;
      if (scopeFilter !== 'all' && scopeFilter !== 'global') {
        if (p.isGlobal || p.exclusiveBranchCode !== scopeFilter) return false;
      }
      if (tokens.length > 0 && !matchesProductTokens(p, tokens)) {
        return false;
      }
      return true;
    });
  }, [mergedProducts, searchTerm, categoryFilter, brandFilter, scopeFilter, statusFilter]);

  const isBroadServerList =
    searchTerm.trim().length === 0 &&
    categoryFilter === 'all' &&
    brandFilter === 'all' &&
    scopeFilter === 'all' &&
    (statusFilter === 'all' || (statusFilter === 'active' && isAdminUser));

  const effectiveTotalItems = useMemo(() => {
    if (!isBroadServerList || !hasMoreProducts) {
      return filteredProducts.length;
    }
    if (statusFilter === 'active' && serverActiveCount !== null) {
      return Math.max(filteredProducts.length, serverActiveCount);
    }
    if (statusFilter === 'all' && serverTotalCount !== null) {
      return Math.max(filteredProducts.length, serverTotalCount);
    }
    return filteredProducts.length;
  }, [
    isBroadServerList,
    hasMoreProducts,
    filteredProducts.length,
    statusFilter,
    serverActiveCount,
    serverTotalCount,
  ]);

  const totalCatalogPages = Math.max(1, Math.ceil(effectiveTotalItems / CATALOG_PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalCatalogPages);

  const pagedCatalogProducts = useMemo(() => {
    const start = (safeCurrentPage - 1) * CATALOG_PAGE_SIZE;
    return filteredProducts.slice(start, start + CATALOG_PAGE_SIZE);
  }, [filteredProducts, safeCurrentPage]);

  const handleCatalogPageChange = async (targetPage: number) => {
    const clampedPage = Math.max(1, Math.min(targetPage, totalCatalogPages));
    const neededCount = clampedPage * CATALOG_PAGE_SIZE;

    if (filteredProducts.length >= neededCount || !hasMoreRef.current || !profile) {
      setCurrentPage(clampedPage);
      return;
    }

    const token = ++pageJumpTokenRef.current;
    setLoadingPage(true);
    try {
      const localMap = new Map(mergedProducts.map((p) => [p.id, p]));
      let matchingEstimate = filteredProducts.length;

      while (matchingEstimate < neededCount && hasMoreRef.current) {
        if (pageJumpTokenRef.current !== token) return;
        const missing = neededCount - matchingEstimate;
        const skippingSubscribed = extraMapRef.current.size < products.length;
        const fetchSize = skippingSubscribed || missing > 150 ? 500 : 120;
        const page = await fetchProductsPage({
          isAdminUser,
          branchScope: profile.branchScope,
          pageSize: fetchSize,
          cursor: cursorRef.current,
        });
        if (pageJumpTokenRef.current !== token) return;

        for (const item of page.items) {
          extraMapRef.current.set(item.id, item);
          if (!localMap.has(item.id)) {
            localMap.set(item.id, item);
            const okStatus =
              statusFilter === 'all' ||
              (statusFilter === 'active' && item.isActive) ||
              (statusFilter === 'inactive' && !item.isActive);
            const okCat = categoryFilter === 'all' || item.categoryId === categoryFilter;
            const okBrand = brandFilter === 'all' || item.brandId === brandFilter;
            const okScope =
              scopeFilter === 'all' ||
              (scopeFilter === 'global' && item.isGlobal) ||
              (!item.isGlobal && item.exclusiveBranchCode === scopeFilter);
            if (okStatus && okCat && okBrand && okScope) {
              matchingEstimate++;
            }
          }
        }
        cursorRef.current = page.nextCursor;
        hasMoreRef.current = page.hasMore;
        setProductsCursor(page.nextCursor);
        setHasMoreProducts(page.hasMore);
        if (!page.hasMore || page.items.length === 0) break;
      }

      if (pageJumpTokenRef.current !== token) return;
      setExtraPagedProducts(Array.from(extraMapRef.current.values()));
      const finalPage = Math.max(1, Math.min(clampedPage, Math.ceil(Math.max(1, matchingEstimate) / CATALOG_PAGE_SIZE)));
      setCurrentPage(finalPage);
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      if (pageJumpTokenRef.current === token) {
        setLoadingPage(false);
      }
    }
  };

  // Mantener productsCursor sincronizado si se resetea
  void productsCursor;

  const branchConfigMap = useMemo(() => {
    const map = new Map<string, BranchProductConfig>();
    branchConfigs.forEach((cfg) => {
      map.set(`${cfg.branchCode}_${cfg.productId}`, cfg);
    });
    return map;
  }, [branchConfigs]);

  const [extraPageBalances, setExtraPageBalances] = useState<InventoryBalance[]>([]);
  const liveBalanceProductIds = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < balances.length; i++) {
      set.add(balances[i].productId);
    }
    return set;
  }, [balances]);

  const missingVisibleProductIds = useMemo(() => {
    if (subTab !== 'catalog') return [];
    if (balances.length >= 1900) {
      return pagedCatalogProducts.map((p) => p.id);
    }
    const missing: string[] = [];
    for (let i = 0; i < pagedCatalogProducts.length; i++) {
      const pid = pagedCatalogProducts[i].id;
      if (!liveBalanceProductIds.has(pid)) {
        missing.push(pid);
      }
    }
    return missing;
  }, [subTab, balances.length, pagedCatalogProducts, liveBalanceProductIds]);

  const missingVisibleKey = missingVisibleProductIds.join(',');

  useEffect(() => {
    if (!profile || subTab !== 'catalog' || missingVisibleProductIds.length === 0) return;
    let cancelled = false;
    void fetchBalancesForProductIds({
      productIds: missingVisibleProductIds,
      isAdminUser,
      branchScope: profile.branchScope,
    })
      .then((rows) => {
        if (cancelled || rows.length === 0) return;
        setExtraPageBalances((prev) => {
          const map = new Map<string, InventoryBalance>();
          for (let i = 0; i < prev.length; i++) map.set(prev[i].id, prev[i]);
          for (let i = 0; i < rows.length; i++) map.set(rows[i].id, rows[i]);
          return Array.from(map.values());
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [profile?.uid, subTab, missingVisibleKey, isAdminUser, branchScopeKey]);

  const stockByProductMap = useMemo(() => {
    const mergedById = new Map<string, InventoryBalance>();
    for (let i = 0; i < extraPageBalances.length; i++) {
      mergedById.set(extraPageBalances[i].id, extraPageBalances[i]);
    }
    // Los saldos en tiempo real siempre tienen prioridad sobre los consultados por página
    for (let i = 0; i < balances.length; i++) {
      mergedById.set(balances[i].id, balances[i]);
    }

    const map = new Map<
      string,
      { total: number; reserved: number; byBranch: { branchCode: string; quantity: number }[] }
    >();
    const branchAccum = new Map<string, Map<string, number>>();
    mergedById.forEach((bal) => {
      const qty = Number(bal.quantity) || 0;
      const res = Number(bal.reservedQuantity) || 0;
      const prev = map.get(bal.productId);
      if (prev) {
        prev.total += qty;
        prev.reserved += res;
      } else {
        map.set(bal.productId, { total: qty, reserved: res, byBranch: [] });
      }
      let bMap = branchAccum.get(bal.productId);
      if (!bMap) {
        bMap = new Map<string, number>();
        branchAccum.set(bal.productId, bMap);
      }
      bMap.set(bal.branchCode, (bMap.get(bal.branchCode) ?? 0) + qty);
    });
    branchAccum.forEach((bMap, productId) => {
      const entry = map.get(productId);
      if (!entry) return;
      entry.total = Math.round(entry.total * 1000) / 1000;
      entry.reserved = Math.round(entry.reserved * 1000) / 1000;
      entry.byBranch = Array.from(bMap.entries())
        .map(([branchCode, quantity]) => ({
          branchCode,
          quantity: Math.round(quantity * 1000) / 1000,
        }))
        .sort((a, b) => a.branchCode.localeCompare(b.branchCode, 'es', { numeric: true }));
    });
    return map;
  }, [balances, extraPageBalances]);

  const handleInitTaxonomy = async () => {
    if (!profile) return;
    setInitializing(true);
    setFeedback(null);
    try {
      const ok = await initializeBaseCategoriesAndBrands(profile.uid, profile.fullName);
      setFeedback({
        type: ok ? 'success' : 'error',
        text: ok
          ? 'Categorías comerciales (Hogar, Belleza, Tecnología, Juguetes, Navideños, Otros) y marcas base inicializadas.'
          : 'Ya existen categorías registradas en el catálogo.',
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setInitializing(false);
    }
  };

  const openProductModal = (prod: Product | null) => {
    setEditingProduct(prod);
    setPSku(prod?.internalCode ?? '');
    setPBarcode(prod?.barcode ?? '');
    setPName(prod?.name ?? '');
    setPDesc(prod?.description ?? '');
    setPCatId(prod?.categoryId ?? categories.find((c) => c.isActive)?.id ?? '');
    setPSubCat(prod?.subCategoryName ?? '');
    setPBrandId(prod?.brandId ?? brands.find((b) => b.isActive)?.id ?? '');
    setPUnit(prod?.unitOfMeasure ?? 'UND');
    setPImageUrl(prod?.imageUrl ?? '');
    setPInitialStock('0');
    setPInitialWarehouseId(accessibleWarehouses[0]?.id ?? '');
    setPPurchase(String(prod?.purchasePrice ?? 0));
    setPSale(String(prod?.salePrice ?? 0));
    setPWholesale(String(prod?.wholesalePrice ?? 0));
    setPOfferPrice(
      prod?.extraPrices?.oferta !== undefined && Number(prod.extraPrices.oferta) > 0
        ? String(prod.extraPrices.oferta)
        : ''
    );
    setPVariantsText((prod?.variantsSummary ?? []).join(', '));
    setPMinStock(String(prod?.minStockDefault ?? 5));
    setPIsGlobal(
      prod ? prod.isGlobal : Boolean(profile?.isSuperAdmin || profile?.branchScope.includes('ALL'))
    );
    setPExclusiveBranch(prod?.exclusiveBranchCode || visibleBranches[0]?.code || 'SEDE-01');
    setPIsActive(prod ? prod.isActive : true);
    setPPriceReason('');
    setProductModalOpen(true);
  };

  const openDuplicateProductModal = (source: Product) => {
    setEditingProduct(null);
    setPSku('');
    setPBarcode('');
    setPName(`${source.name} (Copia)`);
    setPDesc(source.description ?? '');
    setPCatId(source.categoryId || categories.find((c) => c.isActive)?.id || '');
    setPSubCat(source.subCategoryName ?? '');
    setPBrandId(source.brandId || brands.find((b) => b.isActive)?.id || '');
    setPUnit(source.unitOfMeasure || 'UND');
    setPImageUrl(source.imageUrl ?? '');
    setPInitialStock('0');
    setPInitialWarehouseId(accessibleWarehouses[0]?.id ?? '');
    setPPurchase(String(source.purchasePrice ?? 0));
    setPSale(String(source.salePrice ?? 0));
    setPWholesale(String(source.wholesalePrice ?? 0));
    setPOfferPrice(
      source.extraPrices?.oferta !== undefined && Number(source.extraPrices.oferta) > 0
        ? String(source.extraPrices.oferta)
        : ''
    );
    setPVariantsText((source.variantsSummary ?? []).join(', '));
    setPMinStock(String(source.minStockDefault ?? 5));
    setPIsGlobal(source.isGlobal);
    setPExclusiveBranch(source.exclusiveBranchCode || visibleBranches[0]?.code || 'SEDE-01');
    setPIsActive(true);
    setPPriceReason('');
    setProductModalOpen(true);
  };

  const buildLabelItemFromProduct = (
    p: Product,
    tier: 'sale' | 'wholesale',
    copies = 1
  ): BarcodeLabelItem => ({
    productId: p.id,
    sku: p.internalCode || 'SIN-SKU',
    barcodeValue: (p.barcode || p.internalCode || p.id.slice(-8).toUpperCase()).trim(),
    name: p.name,
    price: tier === 'wholesale' && p.wholesalePrice > 0 ? p.wholesalePrice : p.salePrice,
    copies,
  });

  const openBarcodeLabelsModal = (seedProducts: Product[]) => {
    const items = seedProducts.slice(0, 40).map((p) => buildLabelItemFromProduct(p, labelPriceTier, 1));
    setLabelQueue(items);
    setLabelAddSearch('');
    setLabelModalOpen(true);
  };

  const selectedIdSet = useMemo(() => new Set(selectedLabelProductIds), [selectedLabelProductIds]);

  const toggleProductSelection = useCallback((productId: string) => {
    setSelectedLabelProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  }, []);

  const selectedProducts = useMemo(() => {
    if (selectedLabelProductIds.length === 0) return [];
    return mergedProducts.filter((p) => selectedIdSet.has(p.id));
  }, [mergedProducts, selectedLabelProductIds.length, selectedIdSet]);

  const handleBatchSetActive = async (targetProducts: Product[], nextActive: boolean) => {
    if (!profile || targetProducts.length === 0 || bulkProcessing) return;
    setBulkProcessing(true);
    setFeedback(null);
    try {
      const updatedCount = await batchSetProductsActive({
        actorUid: profile.uid,
        actorName: profile.fullName,
        products: targetProducts,
        isActive: nextActive,
      });
      const targetIds = new Set(targetProducts.map((p) => p.id));
      targetIds.forEach((id) => {
        const ex = extraMapRef.current.get(id);
        if (ex) extraMapRef.current.set(id, { ...ex, isActive: nextActive });
      });
      setExtraPagedProducts((prev) =>
        prev.map((p) => (targetIds.has(p.id) ? { ...p, isActive: nextActive } : p))
      );
      setServerSearchHits((prev) =>
        prev.map((p) => (targetIds.has(p.id) ? { ...p, isActive: nextActive } : p))
      );
      setServerFilterHits((prev) =>
        prev.map((p) => (targetIds.has(p.id) ? { ...p, isActive: nextActive } : p))
      );
      setCachedCatalogProducts((prev) =>
        prev.map((p) => (targetIds.has(p.id) ? { ...p, isActive: nextActive } : p))
      );
      setSelectedLabelProductIds((prev) => prev.filter((id) => !targetIds.has(id)));
      setBulkReport(null);
      void refreshServerCounts();
      setFeedback({
        type: 'success',
        text: nextActive
          ? `${updatedCount} producto(s) habilitado(s) nuevamente en el catálogo y POS.`
          : `${updatedCount} producto(s) inhabilitado(s). Ya no aparecerán en el Punto de Venta.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setBulkProcessing(false);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (!profile || selectedProducts.length === 0 || bulkProcessing) return;
    setBulkProcessing(true);
    setFeedback(null);
    try {
      const res = await batchDeleteUnusedProducts({
        actorUid: profile.uid,
        actorName: profile.fullName,
        isAdminUser,
        branchScope: profile.branchScope,
        products: selectedProducts,
        productPacks,
      });
      const deletedSet = new Set(res.deletedIds);
      if (deletedSet.size > 0) {
        deletedSet.forEach((id) => extraMapRef.current.delete(id));
        setExtraPagedProducts((prev) => prev.filter((p) => !deletedSet.has(p.id)));
        setServerSearchHits((prev) => prev.filter((p) => !deletedSet.has(p.id)));
        setServerFilterHits((prev) => prev.filter((p) => !deletedSet.has(p.id)));
        setCachedCatalogProducts((prev) => prev.filter((p) => !deletedSet.has(p.id)));
        setSelectedLabelProductIds((prev) => prev.filter((id) => !deletedSet.has(id)));
        void refreshServerCounts();
      }
      setBulkDeleteModalOpen(false);
      if (res.blocked.length > 0) {
        setBulkReport({ deletedNames: res.deletedNames, blocked: res.blocked });
        setFeedback({
          type: res.deletedIds.length > 0 ? 'success' : 'error',
          text:
            res.deletedIds.length > 0
              ? `Se eliminaron ${res.deletedIds.length} producto(s) nuevo(s) sin historial. ${res.blocked.length} producto(s) tienen ventas, compras o stock y fueron protegidos (puedes inhabilitarlos).`
              : `No se pudo eliminar ${res.blocked.length} producto(s) porque ya tienen movimientos, ventas, compras o stock. Usa "Inhabilitar" para ocultarlos del POS.`,
        });
      } else {
        setBulkReport(null);
        setFeedback({
          type: 'success',
          text: `${res.deletedIds.length} producto(s) nuevo(s) sin movimientos eliminados definitivamente.`,
        });
      }
    } catch (err) {
      setBulkDeleteModalOpen(false);
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setBulkProcessing(false);
    }
  };

  const hasActiveCatalogFilter =
    searchTerm.trim() !== '' ||
    categoryFilter !== 'all' ||
    brandFilter !== 'all' ||
    scopeFilter !== 'all' ||
    statusFilter !== 'active';

  const handleConfirmLotDelete = async () => {
    if (!profile || lotDeleteRunning) return;
    lotDeletePauseRef.current = false;
    setLotDeleteRunning(true);
    setLotDeleteProgress(null);
    setFeedback(null);

    const q = searchTerm.trim().toLowerCase();
    const filterFn =
      lotDeleteScope === 'filtered' && hasActiveCatalogFilter
        ? (p: Product) => {
            if (statusFilter === 'active' && !p.isActive) return false;
            if (statusFilter === 'inactive' && p.isActive) return false;
            if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false;
            if (brandFilter !== 'all' && p.brandId !== brandFilter) return false;
            if (scopeFilter === 'global' && !p.isGlobal) return false;
            if (scopeFilter !== 'all' && scopeFilter !== 'global') {
              if (p.isGlobal || p.exclusiveBranchCode !== scopeFilter) return false;
            }
            if (q) {
              const matches =
                (p.nameLower || p.name.toLowerCase()).includes(q) ||
                p.internalCode.toLowerCase().includes(q) ||
                p.barcode.toLowerCase().includes(q) ||
                p.categoryName.toLowerCase().includes(q) ||
                p.brandName.toLowerCase().includes(q);
              if (!matches) return false;
            }
            return true;
          }
        : undefined;

    try {
      const res = await deleteCatalogProductsBatchChunked({
        actorUid: profile.uid,
        actorName: profile.fullName,
        isAdminUser,
        branchScope: profile.branchScope,
        productPacks,
        clearUnusedStock: lotDeleteClearStock,
        filterPredicate: filterFn,
        shouldPauseRef: lotDeletePauseRef,
        onProgress: (prog) => setLotDeleteProgress(prog),
      });

      extraMapRef.current.clear();
      cursorRef.current = null;
      hasMoreRef.current = true;
      setExtraPagedProducts([]);
      setProductsCursor(null);
      setHasMoreProducts(true);
      setServerSearchHits([]);
      setServerFilterHits([]);
      setCachedCatalogProducts([]);
      setSelectedLabelProductIds([]);
      setCurrentPage(1);
      void refreshServerCounts();

      setLotDeleteModalOpen(false);
      if (res.blocked.length > 0) {
        setBulkReport({ deletedNames: res.deletedNames, blocked: res.blocked });
        setFeedback({
          type: res.deletedIds.length > 0 ? 'success' : 'error',
          text: res.paused
            ? `Eliminación detenida tras borrar ${res.deletedIds.length.toLocaleString('es-PE')} producto(s). ${res.blocked.length.toLocaleString('es-PE')} protegidos.`
            : res.deletedIds.length > 0
              ? `Eliminación por lote completada: ${res.deletedIds.length.toLocaleString('es-PE')} producto(s) eliminados. ${res.blocked.length.toLocaleString('es-PE')} producto(s) tienen historial o stock y fueron protegidos.`
              : `No se eliminaron productos (${res.blocked.length.toLocaleString('es-PE')} protegidos por historial o stock).`,
        });
      } else {
        setBulkReport(null);
        setFeedback({
          type: 'success',
          text: res.paused
            ? `Eliminación detenida tras borrar ${res.deletedIds.length.toLocaleString('es-PE')} producto(s).`
            : `Eliminación por lote completada: ${res.deletedIds.length.toLocaleString('es-PE')} producto(s) eliminados definitivamente.`,
        });
      }
    } catch (err) {
      setLotDeleteModalOpen(false);
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setLotDeleteRunning(false);
    }
  };

  const handleProductImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPImageProcessing(true);
    setFeedback(null);
    try {
      const savedUrl = await uploadImageAsset({ file, folder: 'products' });
      setPImageUrl(savedUrl);
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setPImageProcessing(false);
    }
  };

  const submitProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setFeedback(null);
    try {
      const cat = categories.find((c) => c.id === pCatId);
      const brand = brands.find((b) => b.id === pBrandId);
      const extraPrices: Record<string, number> = {};
      const parsedOffer = Number(pOfferPrice);
      if (pOfferPrice.trim() !== '' && Number.isFinite(parsedOffer) && parsedOffer > 0) {
        extraPrices.oferta = parsedOffer;
      }
      const variantsSummary = pVariantsText
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);

      const savedProduct = await saveProduct({
        actorUid: profile.uid,
        actorName: profile.fullName,
        existing: editingProduct,
        internalCode: pSku,
        barcode: pBarcode,
        name: pName,
        description: pDesc,
        categoryId: cat?.id ?? '',
        categoryName: cat?.name ?? 'Sin categoría',
        subCategoryName: pSubCat,
        brandId: brand?.id ?? '',
        brandName: brand?.name ?? 'Genérico',
        unitOfMeasure: pUnit,
        imageUrl: pImageUrl,
        purchasePrice: Number(pPurchase) || 0,
        salePrice: Number(pSale) || 0,
        wholesalePrice: Number(pWholesale) || 0,
        extraPrices,
        variantsSummary,
        minStockDefault: Number(pMinStock) || 0,
        isGlobal: pIsGlobal,
        exclusiveBranchCode: pIsGlobal ? '' : pExclusiveBranch,
        isActive: pIsActive,
        priceChangeReason: pPriceReason,
        knownProducts: mergedProducts,
      });

      const initialQty = !editingProduct ? Number(pInitialStock) || 0 : 0;
      const targetWh = accessibleWarehouses.find((w) => w.id === pInitialWarehouseId) || accessibleWarehouses[0];
      let stockNote = '';
      if (!editingProduct && canSetInitialStock && initialQty > 0 && targetWh) {
        await recordInventoryMovement({
          actorUid: profile.uid,
          actorName: profile.fullName,
          warehouse: targetWh,
          product: savedProduct,
          movementType: 'entrada',
          quantity: initialQty,
          unitCost: savedProduct.purchasePrice,
          notes: 'Stock inicial al registrar producto',
          referenceType: 'stock_inicial',
        });
        stockNote = ` con stock inicial de ${initialQty} en ${targetWh.code}`;
      }

      extraMapRef.current.set(savedProduct.id, savedProduct);
      setExtraPagedProducts((prev) => {
        const idx = prev.findIndex((p) => p.id === savedProduct.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = savedProduct;
          return next;
        }
        return [savedProduct, ...prev];
      });
      setCachedCatalogProducts((prev) => {
        const idx = prev.findIndex((p) => p.id === savedProduct.id);
        if (idx < 0) return [savedProduct, ...prev];
        const next = [...prev];
        next[idx] = savedProduct;
        return next;
      });
      void refreshServerCounts();
      setProductModalOpen(false);
      const savedLabel = savedProduct.internalCode || savedProduct.name;
      setFeedback({
        type: 'success',
        text: editingProduct
          ? `Producto ${savedLabel} actualizado correctamente.`
          : `Producto ${savedLabel} registrado${stockNote}.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const openBranchPriceModal = (product: Product) => {
    if (!activeBranch) return;
    const existing = branchConfigMap.get(`${activeBranch.code}_${product.id}`) ?? null;
    setBpProduct(product);
    setBpExisting(existing);
    setBpEnabled(existing ? existing.isEnabled : true);
    setBpSale(String(existing ? existing.salePrice : product.salePrice));
    setBpWholesale(String(existing ? existing.wholesalePrice : product.wholesalePrice));
    setBpMinStock(String(existing ? existing.minStock : product.minStockDefault));
    setBpReason('');
    setBranchPriceModalOpen(true);
  };

  const submitBranchPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !activeBranch || !bpProduct) return;
    setSaving(true);
    setFeedback(null);
    try {
      await saveBranchProductConfig({
        actorUid: profile.uid,
        actorName: profile.fullName,
        branch: activeBranch,
        product: bpProduct,
        existing: bpExisting,
        isEnabled: bpEnabled,
        salePrice: Number(bpSale) || 0,
        wholesalePrice: Number(bpWholesale) || 0,
        minStock: Number(bpMinStock) || 0,
        reason: bpReason,
      });
      setBranchPriceModalOpen(false);
      setFeedback({
        type: 'success',
        text: `Tarifa actualizada para ${bpProduct.internalCode || bpProduct.name} en ${activeBranch.name}.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const submitCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setFeedback(null);
    try {
      const parent = categories.find((c) => c.id === cParentId);
      await saveCategory({
        actorUid: profile.uid,
        actorName: profile.fullName,
        existing: editingCat,
        name: cName,
        parentId: parent?.id ?? '',
        parentName: parent?.name ?? '',
        isActive: cIsActive,
      });
      setCatModalOpen(false);
      setFeedback({ type: 'success', text: `Categoría "${cName}" guardada.` });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const submitBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setFeedback(null);
    try {
      await saveBrand({
        actorUid: profile.uid,
        actorName: profile.fullName,
        existing: editingBrand,
        name: brName,
        isActive: brIsActive,
      });
      setBrandModalOpen(false);
      setFeedback({ type: 'success', text: `Marca "${brName}" guardada.` });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleImportFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    setImportProgress(null);
    setPausedAtIndex(null);
    setImportErrors([]);
    setParsedRows([]);
    setImportFileName(file.name);
    setParsingImport(true);
    setParseProgress({ parsed: 0, total: 0 });
    try {
      // Ceder un frame para pintar el spinner de carga antes de decodificar el archivo Excel
      await new Promise<void>((resolve) => window.setTimeout(resolve, 30));
      const rows = await parseProductsSpreadsheetFile(file, {
        onProgress: (parsed, total) => setParseProgress({ parsed, total }),
        warehouses: accessibleWarehouses,
      });
      setParsedRows(rows);
    } catch (err) {
      setImportFileName('');
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setParsingImport(false);
    }
  };

  const handleConfirmImport = async (resumeIndex = 0) => {
    if (!profile || parsedRows.length === 0) return;
    shouldPauseRef.current = false;
    setImporting(true);
    setPausedAtIndex(null);
    setFeedback(null);
    try {
      const res = await importProductsChunked({
        actorUid: profile.uid,
        actorName: profile.fullName,
        isAdminUser,
        branchScope: profile.branchScope,
        rows: parsedRows,
        existingCategories: categories,
        existingBrands: brands,
        warehouses: accessibleWarehouses,
        defaultWarehouseId: importDefaultWarehouseId || accessibleWarehouses[0]?.id,
        existingStockMode: importExistingStockMode,
        startIndex: resumeIndex,
        batchSize: 100,
        shouldPauseRef,
        onProgress: (prog) => {
          setImportProgress(prog);
          if (prog.rowErrors.length > 0) {
            setImportErrors(prog.rowErrors);
          }
        },
      });

      if (res.pausedAtIndex !== null) {
        setPausedAtIndex(res.pausedAtIndex);
        void refreshServerCounts();
        setFeedback({
          type: 'success',
          text: `Importación pausada en ${res.processedCount} filas (${res.createdCount} nuevos, ${res.updatedCount} actualizados, ${res.stockSyncedCount} saldos en inventario). Puedes reanudar en cualquier momento.`,
        });
        return;
      }

      extraMapRef.current.clear();
      cursorRef.current = null;
      hasMoreRef.current = true;
      setExtraPagedProducts([]);
      setProductsCursor(null);
      setHasMoreProducts(true);
      setCurrentPage(1);
      void refreshServerCounts();

      if (res.rowErrors.length > 0) {
        setImportErrors(res.rowErrors);
        setFeedback({
          type: 'error',
          text: `Importación finalizada con ${res.rowErrors.length} error(es) de fila. Descarga el reporte antes de cerrar.`,
        });
        return;
      }

      setImportModalOpen(false);
      setParsedRows([]);
      setImportFileName('');
      setImportProgress(null);
      setParseProgress(null);
      const stockSuffix =
        res.stockSyncedCount > 0
          ? ` y ${res.stockSyncedCount.toLocaleString('es-PE')} registros sincronizados en Inventario/Kárdex`
          : '';
      setFeedback({
        type: 'success',
        text: `Importación completada: ${res.createdCount} productos nuevos, ${res.updatedCount} actualizados${stockSuffix}.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadImportErrorsCsv = () => {
    if (importErrors.length === 0) return;
    const lines = [
      'fila,sku,error',
      ...importErrors.map((e) => `${e.rowNumber},"${e.sku.replace(/"/g, '""')}","${e.message.replace(/"/g, '""')}"`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `errores_importacion_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const { validImportCount, errorImportCount } = useMemo(() => {
    let valid = 0;
    let errs = 0;
    for (let i = 0; i < parsedRows.length; i++) {
      if (parsedRows[i].error) errs++;
      else valid++;
    }
    return { validImportCount: valid, errorImportCount: errs };
  }, [parsedRows]);

  const branchPriceFilteredProducts = useMemo(() => {
    if (!activeBranch) return [];
    return filteredProducts.filter((p) => p.isGlobal || p.exclusiveBranchCode === activeBranch.code);
  }, [filteredProducts, activeBranch]);

  const totalBranchPricePages = Math.max(1, Math.ceil(branchPriceFilteredProducts.length / CATALOG_PAGE_SIZE));
  const safeBranchPricesPage = Math.min(branchPricesPage, totalBranchPricePages);
  const pagedBranchPriceProducts = useMemo(() => {
    const start = (safeBranchPricesPage - 1) * CATALOG_PAGE_SIZE;
    return branchPriceFilteredProducts.slice(start, start + CATALOG_PAGE_SIZE);
  }, [branchPriceFilteredProducts, safeBranchPricesPage]);

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Productos, Precios y Packs · Gestión Multi-Sede</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            Productos, Precios y Packs
          </h1>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {serverTotalCount !== null ? `${serverTotalCount.toLocaleString('es-PE')} registrados · ` : ''}
            {serverActiveCount !== null
              ? `${serverActiveCount.toLocaleString('es-PE')} activos · `
              : `${mergedProducts.filter((p) => p.isActive).length} activos · `}
            {categories.filter((c) => c.isActive).length} categorías · {brands.filter((b) => b.isActive).length} marcas
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {mergedProducts.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const selectedSet = new Set(selectedLabelProductIds);
                const chosen =
                  selectedLabelProductIds.length > 0
                    ? mergedProducts.filter((p) => selectedSet.has(p.id))
                    : filteredProducts.slice(0, 4);
                openBarcodeLabelsModal(chosen);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Barcode className="w-4 h-4" />
              {selectedLabelProductIds.length > 0
                ? `Imprimir Etiquetas (${selectedLabelProductIds.length})`
                : 'Etiquetas Código de Barras'}
            </button>
          )}
          {canExport && mergedProducts.length > 0 && (
            <button
              type="button"
              onClick={() => void exportProductsCatalogExcel(filteredProducts)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              Exportar Excel
            </button>
          )}
          {(canExport || canCreate || canEdit) && (
            <button
              type="button"
              onClick={() => {
                setArchiveModalTab(canExport ? 'export' : 'import');
                setArchiveModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Exportar o importar todos los productos con sus imágenes en un archivo ZIP"
            >
              <FolderArchive className="w-4 h-4" />
              Con Imágenes (ZIP)
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => {
                const defaultWh =
                  accessibleWarehouses.find((w) => w.isPrimary) ?? accessibleWarehouses[0];
                setParsedRows([]);
                setImportFileName('');
                setImportProgress(null);
                setPausedAtIndex(null);
                setImportErrors([]);
                setImportDefaultWarehouseId(defaultWh?.id ?? '');
                setImportExistingStockMode('set');
                setImportModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              Importar Excel / CSV
            </button>
          )}
          {canDeleteProducts && (serverTotalCount ?? mergedProducts.length) > 0 && (
            <button
              type="button"
              onClick={() => {
                setLotDeleteScope('all');
                setLotDeleteClearStock(false);
                setLotDeleteProgress(null);
                setLotDeleteModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-4 h-4" />
              Eliminar todo el lote
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => openProductModal(null)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Nuevo producto
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-sm flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {feedback.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline shrink-0 cursor-pointer"
          >
            Ocultar
          </button>
        </div>
      )}

      {/* Inicialización rápida de categorías base */}
      {categories.length === 0 && canCreate && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Inicializar rubros comerciales base del catálogo
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Crea las 6 líneas principales (Hogar, Belleza, Tecnología, Juguetes, Artículos Navideños, Otros) y 2 marcas base para agilizar la carga del catálogo.
            </p>
          </div>
          <button
            type="button"
            disabled={initializing}
            onClick={() => void handleInitTaxonomy()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-4 h-4" />
            {initializing ? 'Inicializando...' : 'Inicializar categorías y marcas'}
          </button>
        </div>
      )}

      {/* Sub-pestañas */}
      <div className="border-b border-slate-200 flex flex-nowrap sm:flex-wrap gap-1 overflow-x-auto mobile-scroll-tabs -mx-3 px-3 sm:mx-0 sm:px-0">
        {[
          { id: 'catalog' as const, label: 'Productos', icon: <Package className="w-4 h-4" />, count: serverTotalCount ?? mergedProducts.length },
          { id: 'packs' as const, label: 'Conjuntos / Packs', icon: <Sparkles className="w-4 h-4" />, count: productPacks.length },
          { id: 'branch_prices' as const, label: 'Precios por Sede', icon: <Tag className="w-4 h-4" />, count: branchConfigs.length },
          { id: 'taxonomy' as const, label: 'Categorías y Marcas', icon: <Layers className="w-4 h-4" />, count: categories.length + brands.length },
          { id: 'history' as const, label: 'Historial de Precios', icon: <History className="w-4 h-4" />, count: priceHistory.length },
        ]
          .filter((tab) => canViewSection('catalog', tab.id))
          .map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">{tab.count}</span>
            </button>
          );
        })}
      </div>

      {/* PESTAÑA 1: CATÁLOGO DE PRODUCTOS */}
      {subTab === 'catalog' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="lg:col-span-2 relative flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void runServerCatalogSearch();
                    }
                  }}
                  placeholder="Filtrar local o Enter para buscar en servidor..."
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
              <button
                type="button"
                disabled={searchingServer || (searchTerm.trim().length < 2 && !hasAttributeFilter)}
                onClick={() => void runServerCatalogSearch()}
                className="px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer shrink-0"
                title="Consultar en Firestore (evita lecturas mientras escribes)"
              >
                {searchingServer ? 'Buscando...' : 'Buscar'}
              </button>
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="all">Todas las categorías</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>

            <select
              value={brandFilter}
              onChange={(e) => setBrandFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="all">Todas las marcas</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>

            <div className="flex gap-2">
              <select
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                className="flex-1 px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                <option value="all">Todo alcance</option>
                <option value="global">Global</option>
                {visibleBranches.map((b) => (
                  <option key={b.id} value={b.code}>Solo {b.code}</option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                <option value="active">Activos</option>
                <option value="all">Todos</option>
                <option value="inactive">Inactivos</option>
              </select>
            </div>
          </div>

          {selectedProducts.length > 0 && (
            <div className="bg-slate-900 text-white rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="font-semibold tabular-nums">
                  {selectedProducts.length} producto(s) seleccionado(s)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedLabelProductIds((prev) =>
                      Array.from(new Set([...prev, ...pagedCatalogProducts.map((p) => p.id)]))
                    )
                  }
                  className="text-slate-300 hover:text-white underline cursor-pointer"
                >
                  Seleccionar esta página ({pagedCatalogProducts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedLabelProductIds([])}
                  className="text-slate-300 hover:text-white underline cursor-pointer"
                >
                  Limpiar selección
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canDeactivate && selectedProducts.some((p) => p.isActive) && (
                  <button
                    type="button"
                    disabled={bulkProcessing}
                    onClick={() =>
                      void handleBatchSetActive(
                        selectedProducts.filter((p) => p.isActive),
                        false
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500 text-slate-950 rounded-md hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Inhabilitar ({selectedProducts.filter((p) => p.isActive).length})
                  </button>
                )}
                {canDeactivate && selectedProducts.some((p) => !p.isActive) && (
                  <button
                    type="button"
                    disabled={bulkProcessing}
                    onClick={() =>
                      void handleBatchSetActive(
                        selectedProducts.filter((p) => !p.isActive),
                        true
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-500 text-slate-950 rounded-md hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Habilitar ({selectedProducts.filter((p) => !p.isActive).length})
                  </button>
                )}
                {canDeleteProducts && (
                  <button
                    type="button"
                    disabled={bulkProcessing}
                    onClick={() => setBulkDeleteModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-red-600 text-white rounded-md hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Eliminar nuevos ({selectedProducts.length})
                  </button>
                )}
              </div>
            </div>
          )}

          {bulkReport && bulkReport.blocked.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  {bulkReport.blocked.length} producto(s) protegido(s) contra eliminación
                </span>
                <div className="flex items-center gap-2">
                  {canDeactivate && bulkReport.blocked.some((b) => b.product.isActive) && (
                    <button
                      type="button"
                      disabled={bulkProcessing}
                      onClick={() =>
                        void handleBatchSetActive(
                          bulkReport.blocked.map((b) => b.product).filter((p) => p.isActive),
                          false
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-amber-950 bg-amber-200 rounded hover:bg-amber-300 cursor-pointer"
                    >
                      <Ban className="w-3 h-3" />
                      Inhabilitar protegidos ({bulkReport.blocked.filter((b) => b.product.isActive).length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setBulkReport(null)}
                    className="text-[11px] font-medium text-amber-800 underline cursor-pointer"
                  >
                    Cerrar detalle
                  </button>
                </div>
              </div>
              <div className="max-h-32 overflow-y-auto space-y-1 text-[11px] text-amber-900">
                {bulkReport.blocked.map((item) => (
                  <p key={item.product.id}>
                    <strong>{item.product.name}</strong>
                    {item.product.internalCode ? ` (${item.product.internalCode})` : ''}: {item.reason}
                  </p>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {pagedCatalogProducts.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                {loadingPage || searchingServer ? (
                  <>
                    <Loader2 className="w-8 h-8 text-slate-500 animate-spin mx-auto" />
                    <p className="text-sm font-medium text-slate-700">Buscando productos en servidor...</p>
                  </>
                ) : (
                  <>
                    <Package className="w-8 h-8 text-slate-300 mx-auto" />
                    <p className="text-sm font-medium text-slate-700">
                      {products.length === 0 ? 'Aún no hay productos registrados' : 'No se encontraron productos con los filtros actuales'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {products.length === 0
                        ? 'Registra un producto manualmente o carga tu archivo Excel con "Importar Excel / CSV".'
                        : 'Prueba limpiando los filtros de búsqueda o categoría.'}
                    </p>
                  </>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto relative">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 pl-3 pr-1.5 w-8">
                        <input
                          type="checkbox"
                          aria-label="Seleccionar todos los productos de esta página"
                          checked={
                            pagedCatalogProducts.length > 0 &&
                            pagedCatalogProducts.every((p) => selectedIdSet.has(p.id))
                          }
                          onChange={(e) => {
                            const targetIds = pagedCatalogProducts.map((p) => p.id);
                            if (e.target.checked) {
                              setSelectedLabelProductIds((prev) =>
                                Array.from(new Set([...prev, ...targetIds]))
                              );
                            } else {
                              setSelectedLabelProductIds((prev) =>
                                prev.filter((id) => !targetIds.includes(id))
                              );
                            }
                          }}
                          className="rounded border-slate-300"
                        />
                      </th>
                      <th className="py-2.5 px-2.5">Producto / SKU</th>
                      <th className="py-2.5 px-2.5">Categoría / Marca</th>
                      <th className="py-2.5 px-2.5">Unidad</th>
                      {canViewCosts && <th className="py-2.5 px-2 text-right whitespace-nowrap">Costo</th>}
                      <th className="py-2.5 px-2 text-right whitespace-nowrap">Venta</th>
                      <th className="py-2.5 px-2 text-right whitespace-nowrap">Mayor</th>
                      <th className="py-2.5 px-2 text-right whitespace-nowrap">Stock</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">Alcance / Estado</th>
                      <th className="py-2.5 pl-2 pr-3 text-right sm:sticky sm:right-0 z-10 bg-slate-50 sm:shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.08)]">
                        Acciones
                      </th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y divide-slate-100 text-xs transition-opacity ${loadingPage ? 'opacity-50' : 'opacity-100'}`}>
                    {pagedCatalogProducts.map((p) => {
                      const offerVal = Number(p.extraPrices?.oferta ?? 0);
                      return (
                        <tr key={p.id} className="group hover:bg-slate-50">
                          <td className="py-2.5 pl-3 pr-1.5">
                            <input
                              type="checkbox"
                              aria-label={`Seleccionar ${p.name}`}
                              checked={selectedIdSet.has(p.id)}
                              onChange={() => toggleProductSelection(p.id)}
                              className="rounded border-slate-300"
                            />
                          </td>
                          <td className="py-2.5 px-2.5">
                            <div className="flex items-center gap-2.5">
                              <ProductThumbnail src={p.imageUrl} alt={p.name} />
                              <div className="min-w-0">
                                <p className="font-medium text-slate-900 truncate max-w-[190px] xl:max-w-[235px]" title={p.name}>
                                  {p.name}
                                </p>
                                <p className="font-mono text-[11px] text-slate-500 truncate max-w-[190px] xl:max-w-[235px]">
                                  {p.internalCode || 'Sin SKU'}
                                  {p.barcode ? ` · ${p.barcode}` : ''}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-2.5 text-slate-700 max-w-[140px]">
                            <p className="font-medium text-slate-800 truncate">{p.categoryName || '—'}</p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {p.brandName || 'Genérico'}
                              {p.subCategoryName ? ` · ${p.subCategoryName}` : ''}
                            </p>
                          </td>
                          <td className="py-2.5 px-2.5 text-slate-600 max-w-[96px]">
                            <span className="font-mono text-[11px] font-medium text-slate-800">{p.unitOfMeasure}</span>
                            {p.variantsSummary.length > 0 && (
                              <p className="text-[11px] text-slate-500 truncate">
                                {p.variantsSummary.join(' · ')}
                              </p>
                            )}
                          </td>
                          {canViewCosts && (
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {formatPEN(p.purchasePrice)}
                            </td>
                          )}
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            <p>{formatPEN(p.salePrice)}</p>
                            {offerVal > 0 && (
                              <p className="text-[10px] font-medium text-rose-600">
                                Oferta {formatPEN(offerVal)}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatPEN(p.wholesalePrice)}
                          </td>
                          {(() => {
                            const st = stockByProductMap.get(p.id);
                            const qty = st?.total ?? 0;
                            const reserved = st?.reserved ?? 0;
                            const isOut = qty <= 0;
                            const isLow = qty > 0 && p.minStockDefault > 0 && qty <= p.minStockDefault;
                            const breakdownTitle = st && st.byBranch.length > 0
                              ? st.byBranch.map((b) => `${b.branchCode}: ${b.quantity}`).join(' · ')
                              : 'Sin stock registrado';
                            return (
                              <td
                                className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap"
                                title={breakdownTitle}
                              >
                                <p
                                  className={`font-semibold ${
                                    isOut
                                      ? 'text-rose-600'
                                      : isLow
                                        ? 'text-amber-700'
                                        : 'text-emerald-700'
                                  }`}
                                >
                                  {qty.toLocaleString('es-PE', { maximumFractionDigits: 3 })}
                                </p>
                                {reserved > 0 ? (
                                  <p className="text-[10px] font-medium text-amber-600">
                                    Res. {reserved.toLocaleString('es-PE', { maximumFractionDigits: 3 })}
                                  </p>
                                ) : st && st.byBranch.length > 1 ? (
                                  <p className="text-[10px] font-sans text-slate-400">
                                    {st.byBranch.length} sedes
                                  </p>
                                ) : null}
                              </td>
                            );
                          })()}
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <p className="text-[11px] text-slate-700">
                              {p.isGlobal ? 'Todas las sedes' : p.exclusiveBranchCode}
                            </p>
                            <p className={`text-[11px] font-medium ${p.isActive ? 'text-emerald-700' : 'text-slate-400'}`}>
                              {p.isActive ? 'Activo' : 'Inactivo'}
                            </p>
                          </td>
                          <td className="py-2.5 pl-2 pr-3 text-right whitespace-nowrap sm:sticky sm:right-0 z-10 bg-white group-hover:bg-slate-50 sm:shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.08)]">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => openBarcodeLabelsModal([p])}
                                title="Imprimir etiqueta de código de barras"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                              >
                                <Barcode className="w-3.5 h-3.5" />
                                <span className="hidden xl:inline">Etiqueta</span>
                              </button>
                              {canCreate && (
                                <button
                                  type="button"
                                  onClick={() => openDuplicateProductModal(p)}
                                  title="Duplicar producto para crear una variante rápida"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                  Duplicar
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openProductModal(p)}
                                  title="Editar producto"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  Editar
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {effectiveTotalItems > 0 && (
              <PaginationBar
                currentPage={safeCurrentPage}
                totalPages={totalCatalogPages}
                totalItems={effectiveTotalItems}
                pageSize={CATALOG_PAGE_SIZE}
                loading={loadingPage}
                itemLabel="productos"
                onPageChange={(nextPage) => void handleCatalogPageChange(nextPage)}
              />
            )}
          </div>
        </div>
      )}

      {/* PESTAÑA 2: PRECIOS POR SEDE */}
      {subTab === 'branch_prices' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-medium text-slate-700">Sede a configurar:</label>
              <select
                value={activeBranch?.code ?? ''}
                onChange={(e) => setSelectedBranchCode(e.target.value)}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {visibleBranches.map((b) => (
                  <option key={b.id} value={b.code}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filtrar producto..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {!activeBranch ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
              Primero inicializa o crea al menos una sede en el módulo Sedes, Almacenes y Cajas.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4">Producto</th>
                      <th className="py-3 px-4 text-right">Precio Base Global</th>
                      <th className="py-3 px-4 text-right">Precio en {activeBranch.code}</th>
                      <th className="py-3 px-4 text-right">Mayorista Sede</th>
                      <th className="py-3 px-4 text-right">Stock Mín.</th>
                      <th className="py-3 px-4">Disponibilidad</th>
                      <th className="py-3 px-4 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {pagedBranchPriceProducts.map((p) => {
                      const cfg = branchConfigMap.get(`${activeBranch.code}_${p.id}`);
                      const effSale = cfg ? cfg.salePrice : p.salePrice;
                      const effWholesale = cfg ? cfg.wholesalePrice : p.wholesalePrice;
                      const effMin = cfg ? cfg.minStock : p.minStockDefault;
                      const effEnabled = cfg ? cfg.isEnabled : p.isActive;
                      const hasOverride = Boolean(cfg && cfg.salePrice !== p.salePrice);

                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900">{p.name}</p>
                            <p className="font-mono text-[11px] text-slate-500">{p.internalCode || 'Sin SKU'}</p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                            {formatPEN(p.salePrice)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatPEN(effSale)}
                            {hasOverride && (
                              <span className="ml-1.5 text-[10px] font-sans font-medium text-amber-700">
                                Personalizado
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {formatPEN(effWholesale)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {effMin}
                          </td>
                          <td className="py-3 px-4">
                            <span className={effEnabled ? 'text-emerald-700 font-medium' : 'text-slate-400 font-medium'}>
                              {effEnabled ? 'Habilitado en sede' : 'Deshabilitado en sede'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openBranchPriceModal(p)}
                                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                              >
                                Ajustar tarifa
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {branchPriceFilteredProducts.length > 0 && (
                <PaginationBar
                  currentPage={safeBranchPricesPage}
                  totalPages={totalBranchPricePages}
                  totalItems={branchPriceFilteredProducts.length}
                  pageSize={CATALOG_PAGE_SIZE}
                  itemLabel="productos"
                  onPageChange={(nextPage) => setBranchPricesPage(nextPage)}
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* PESTAÑA 3: CATEGORÍAS Y MARCAS */}
      {subTab === 'taxonomy' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Categorías */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Categorías y Subcategorías</h2>
                <p className="text-xs text-slate-500">{categories.length} registradas</p>
              </div>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCat(null);
                    setCName('');
                    setCParentId('');
                    setCIsActive(true);
                    setCatModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Categoría
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {categories.length === 0 ? (
                <p className="p-6 text-xs text-slate-500">No hay categorías creadas.</p>
              ) : (
                categories.map((cat) => (
                  <div key={cat.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-medium text-slate-900">{cat.name}</p>
                      <p className="text-slate-500">
                        {cat.parentName ? `Subcategoría de ${cat.parentName}` : 'Categoría principal'} ·{' '}
                        <span className={cat.isActive ? 'text-emerald-700' : 'text-slate-400'}>
                          {cat.isActive ? 'Activa' : 'Inactiva'}
                        </span>
                      </p>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCat(cat);
                          setCName(cat.name);
                          setCParentId(cat.parentId);
                          setCIsActive(cat.isActive);
                          setCatModalOpen(true);
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        Editar
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Marcas */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Marcas Comerciales</h2>
                <p className="text-xs text-slate-500">{brands.length} registradas</p>
              </div>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingBrand(null);
                    setBrName('');
                    setBrIsActive(true);
                    setBrandModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Marca
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {brands.length === 0 ? (
                <p className="p-6 text-xs text-slate-500">No hay marcas creadas.</p>
              ) : (
                brands.map((brand) => (
                  <div key={brand.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-medium text-slate-900">{brand.name}</p>
                      <p className={brand.isActive ? 'text-emerald-700' : 'text-slate-400'}>
                        {brand.isActive ? 'Activa' : 'Inactiva'}
                      </p>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBrand(brand);
                          setBrName(brand.name);
                          setBrIsActive(brand.isActive);
                          setBrandModalOpen(true);
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        Editar
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* PESTAÑA: CONJUNTOS / PACKS / PROMOCIONES */}
      {subTab === 'packs' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {(canCreate || canEdit) && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!profile) return;
                setSaving(true);
                setFeedback(null);
                try {
                  await saveProductPack({
                    actorUid: profile.uid,
                    actorName: profile.fullName,
                    existing: editingPack,
                    code: packCode,
                    name: packName,
                    description: packDesc,
                    items: packItems,
                    packPrice: Number(packPrice) || 0,
                    wholesalePackPrice: Number(packWholesale) || 0,
                    isGlobal: packIsGlobal,
                    exclusiveBranchCode: packIsGlobal ? '' : (packBranchCode || visibleBranches[0]?.code || ''),
                    isActive: packIsActive,
                  });
                  setEditingPack(null);
                  setPackCode('');
                  setPackName('');
                  setPackDesc('');
                  setPackItems([]);
                  setPackPrice('0');
                  setPackWholesale('0');
                  setFeedback({ type: 'success', text: 'Pack / promoción guardado correctamente.' });
                } catch (err) {
                  setFeedback({ type: 'error', text: extractReadableError(err) });
                } finally {
                  setSaving(false);
                }
              }}
              className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3.5 h-fit"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  {editingPack ? `Editar Pack · ${editingPack.code}` : 'Nuevo Conjunto / Pack'}
                </h2>
                {editingPack && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPack(null);
                      setPackCode('');
                      setPackName('');
                      setPackDesc('');
                      setPackItems([]);
                      setPackPrice('0');
                      setPackWholesale('0');
                    }}
                    className="text-xs text-slate-500 underline cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Código *</label>
                  <input
                    required
                    disabled={Boolean(editingPack)}
                    value={packCode}
                    onChange={(e) => setPackCode(e.target.value.toUpperCase())}
                    placeholder="PACK-01"
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg disabled:bg-slate-50"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Nombre del Pack *</label>
                  <input
                    required
                    value={packName}
                    onChange={(e) => setPackName(e.target.value)}
                    placeholder="Ej. Combo Cocina 3 Piezas"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <input
                value={packDesc}
                onChange={(e) => setPackDesc(e.target.value)}
                placeholder="Descripción promocional corta..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Precio Pack Minorista (S/)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={packPrice}
                    onChange={(e) => setPackPrice(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono font-semibold border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Precio Pack Mayorista (S/)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={packWholesale}
                    onChange={(e) => setPackWholesale(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3">
                <label className="block text-[11px] font-semibold text-slate-700">
                  Agregar productos componentes ({packItems.length})
                </label>
                <input
                  value={packProdSearch}
                  onChange={(e) => setPackProdSearch(e.target.value)}
                  placeholder="Buscar producto por SKU o nombre..."
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                <div className="max-h-32 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {mergedProducts
                    .filter(
                      (p) =>
                        p.isActive &&
                        (!packProdSearch.trim() ||
                          p.nameLower.includes(packProdSearch.trim().toLowerCase()) ||
                          p.internalCode.toLowerCase().includes(packProdSearch.trim().toLowerCase()))
                    )
                    .slice(0, 12)
                    .map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setPackItems((prev) => {
                            const ex = prev.find((i) => i.productId === p.id);
                            if (ex) {
                              return prev.map((i) =>
                                i.productId === p.id ? { ...i, quantity: i.quantity + 1 } : i
                              );
                            }
                            return [
                              ...prev,
                              { productId: p.id, productCode: p.internalCode, productName: p.name, quantity: 1 },
                            ];
                          })
                        }
                        className="w-full flex items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-slate-50 cursor-pointer"
                      >
                        <span className="truncate pr-2">
                          <span className="font-mono text-slate-500">{p.internalCode}</span> · {p.name}
                        </span>
                        <Plus className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      </button>
                    ))}
                </div>

                {packItems.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {packItems.map((it) => (
                      <div key={it.productId} className="flex items-center justify-between gap-2 text-xs bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200">
                        <span className="truncate flex-1">{it.productCode} · {it.productName}</span>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={it.quantity}
                          onChange={(e) =>
                            setPackItems((prev) =>
                              prev.map((x) =>
                                x.productId === it.productId
                                  ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) }
                                  : x
                              )
                            )
                          }
                          className="w-14 px-1.5 py-0.5 text-right font-mono border border-slate-300 rounded bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setPackItems((prev) => prev.filter((x) => x.productId !== it.productId))}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={packIsGlobal}
                    onChange={(e) => setPackIsGlobal(e.target.checked)}
                  />
                  Disponible en todas las sedes
                </label>
                {!packIsGlobal && (
                  <select
                    value={packBranchCode || visibleBranches[0]?.code || ''}
                    onChange={(e) => setPackBranchCode(e.target.value)}
                    className="px-2 py-1 border border-slate-300 rounded text-xs"
                  >
                    {visibleBranches.map((b) => (
                      <option key={b.id} value={b.code}>
                        {b.code}
                      </option>
                    ))}
                  </select>
                )}
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={packIsActive}
                    onChange={(e) => setPackIsActive(e.target.checked)}
                  />
                  Activo
                </label>
              </div>

              <button
                type="submit"
                disabled={saving || packItems.length === 0}
                className="w-full py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Guardando...' : editingPack ? 'Actualizar Pack' : 'Crear Pack Promocional'}
              </button>
            </form>
          )}

          <div className={`${canCreate || canEdit ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-lg overflow-hidden`}>
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Conjuntos y Promociones Vigentes</h2>
              <span className="text-xs text-slate-500">Descuenta stock componente en POS automáticamente</span>
            </div>
            <div className="divide-y divide-slate-100">
              {productPacks.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Aún no hay packs creados. Arma combos con múltiples productos y precio promocional.
                </div>
              ) : (
                productPacks.map((pk) => (
                  <div key={pk.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">{pk.code}</span>
                        <span className="text-sm font-medium text-slate-900">{pk.name}</span>
                        <span className={`text-[11px] font-medium ${pk.isActive ? 'text-emerald-700' : 'text-slate-400'}`}>
                          · {pk.isActive ? 'Activo' : 'Inactivo'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Incluye: {pk.items.map((i) => `${i.quantity}x ${i.productName}`).join(' + ')}
                      </p>
                      <p className="font-mono text-xs text-slate-700 tabular-nums">
                        Minorista: <strong>{formatPEN(pk.packPrice)}</strong> · Mayorista:{' '}
                        <strong>{formatPEN(pk.wholesalePackPrice)}</strong> ·{' '}
                        {pk.isGlobal ? 'Todas las sedes' : `Solo ${pk.exclusiveBranchCode}`}
                      </p>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPack(pk);
                          setPackCode(pk.code);
                          setPackName(pk.name);
                          setPackDesc(pk.description);
                          setPackPrice(String(pk.packPrice));
                          setPackWholesale(String(pk.wholesalePackPrice));
                          setPackIsGlobal(pk.isGlobal);
                          setPackBranchCode(pk.exclusiveBranchCode);
                          setPackIsActive(pk.isActive);
                          setPackItems(pk.items);
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer shrink-0"
                      >
                        Editar
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* PESTAÑA 4: HISTORIAL DE PRECIOS */}
      {subTab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {priceHistory.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Aún no se han registrado variaciones de precios.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Fecha / Hora</th>
                    <th className="py-3 px-4">Producto</th>
                    <th className="py-3 px-4">Ámbito</th>
                    <th className="py-3 px-4 text-right">Venta Ant. → Nuevo</th>
                    <th className="py-3 px-4 text-right">Costo Ant. → Nuevo</th>
                    <th className="py-3 px-4">Motivo / Responsable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {priceHistory.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                        {formatLimaDateTime(h.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{h.productName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{h.productCode}</p>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-700">{h.branchCode}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {formatPEN(h.previousSalePrice)} → <span className="font-semibold">{formatPEN(h.newSalePrice)}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatPEN(h.previousPurchasePrice)} → {formatPEN(h.newPurchasePrice)}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-slate-800">{h.reason}</p>
                        <p className="text-[11px] text-slate-500">{h.actorName}</p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL PRODUCTO */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingProduct
                  ? `Editar producto · ${editingProduct.internalCode || editingProduct.name}`
                  : 'Registrar nuevo producto'}
              </h2>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={submitProduct} className="p-6 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Código Interno / SKU <span className="text-slate-400 font-normal">(opcional)</span>
                  </label>
                  <input
                    type="text"
                    value={pSku}
                    onChange={(e) => setPSku(e.target.value.toUpperCase())}
                    placeholder="Opcional — déjalo vacío si no usa código interno"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Código de Barras (EAN/UPC)</label>
                  <input
                    type="text"
                    value={pBarcode}
                    onChange={(e) => setPBarcode(e.target.value)}
                    placeholder="775..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Nombre comercial del producto *</label>
                <input
                  type="text"
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="Ej. Juego de Ollas Acero Quirúrgico 12 Piezas"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Categoría</label>
                  <select
                    value={pCatId}
                    onChange={(e) => setPCatId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Seleccionar...</option>
                    {categories.filter((c) => c.isActive).map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Subcategoría</label>
                  <input
                    type="text"
                    value={pSubCat}
                    onChange={(e) => setPSubCat(e.target.value)}
                    placeholder="Ej. Menaje"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Marca</label>
                  <select
                    value={pBrandId}
                    onChange={(e) => setPBrandId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Seleccionar...</option>
                    {brands.filter((b) => b.isActive).map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Costo Compra (S/)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={pPurchase}
                    onChange={(e) => setPPurchase(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Precio Venta (S/) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={pSale}
                    onChange={(e) => setPSale(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Precio Mayor (S/)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={pWholesale}
                    onChange={(e) => setPWholesale(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Unidad de Medida</label>
                  <select
                    value={pUnit}
                    onChange={(e) => setPUnit(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {UNIT_OF_MEASURE_OPTIONS.map((u) => (
                      <option key={u.code} value={u.code}>{u.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Tarifa Oferta (S/) <span className="text-slate-400 font-normal">(opcional)</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={pOfferPrice}
                    onChange={(e) => setPOfferPrice(e.target.value)}
                    placeholder="Dejar vacío para quitar oferta"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Si tiene precio oferta mayor a S/ 0, en POS el cajero elegirá Normal u Oferta.
                  </p>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Stock mínimo base</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={pMinStock}
                    onChange={(e) => setPMinStock(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              {!editingProduct && canSetInitialStock && accessibleWarehouses.length > 0 && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Stock inicial (opcional)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={pInitialStock}
                      onChange={(e) => setPInitialStock(e.target.value)}
                      placeholder="0"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Almacén para stock inicial
                    </label>
                    <select
                      value={pInitialWarehouseId}
                      onChange={(e) => setPInitialWarehouseId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      {accessibleWarehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name} ({w.branchCode})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Variantes (separadas por coma)</label>
                  <input
                    type="text"
                    value={pVariantsText}
                    onChange={(e) => setPVariantsText(e.target.value)}
                    placeholder="Ej. Rojo, Azul, Dorado"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="space-y-2">
                  <label className="block font-medium text-slate-700">Imagen del producto</label>
                  <div className="flex items-center gap-3">
                    {isDisplayableProductImage(pImageUrl) ? (
                      <img
                        src={pImageUrl}
                        alt="Vista previa"
                        className="w-12 h-12 rounded-lg border border-slate-200 object-cover bg-white shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center shrink-0">
                        <Package className="w-5 h-5 text-slate-400" />
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                        <ImagePlus className="w-4 h-4" />
                        <span>{pImageProcessing ? 'Procesando...' : 'Seleccionar imagen'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/*"
                          disabled={pImageProcessing}
                          onChange={(e) => void handleProductImageFileChange(e)}
                          className="hidden"
                        />
                      </label>
                      {pImageUrl && (
                        <button
                          type="button"
                          onClick={() => setPImageUrl('')}
                          className="inline-flex items-center gap-1 px-2.5 py-2 font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Quitar
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={
                      pImageUrl.startsWith('data:image/') || pImageUrl.startsWith('/api/media/')
                        ? ''
                        : pImageUrl
                    }
                    onChange={(e) => setPImageUrl(e.target.value)}
                    placeholder={
                      pImageUrl.startsWith('data:image/') || pImageUrl.startsWith('/api/media/')
                        ? 'Imagen cargada desde tu equipo (lista para guardar)'
                        : 'O pega una URL externa https://...'
                    }
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-[11px] text-slate-600"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Descripción</label>
                <textarea
                  rows={2}
                  value={pDesc}
                  onChange={(e) => setPDesc(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pIsGlobal}
                      onChange={(e) => setPIsGlobal(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span className="font-medium text-slate-800">Disponible en todas las sedes</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pIsActive}
                      onChange={(e) => setPIsActive(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span className="font-medium text-slate-800">Producto activo</span>
                  </label>
                </div>

                {!pIsGlobal && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Sede exclusiva</label>
                    <select
                      value={pExclusiveBranch}
                      onChange={(e) => setPExclusiveBranch(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      {visibleBranches.map((b) => (
                        <option key={b.id} value={b.code}>
                          {b.code} — {b.name}{b.ruc ? ` (RUC ${b.ruc})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {editingProduct && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Motivo del ajuste (opcional para historial de precios)
                  </label>
                  <input
                    type="text"
                    value={pPriceReason}
                    onChange={(e) => setPPriceReason(e.target.value)}
                    placeholder="Ej. Campaña navideña o actualización de proveedor"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Guardando...' : 'Guardar producto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL TARIFA POR SEDE */}
      {branchPriceModalOpen && bpProduct && activeBranch && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Tarifa en {activeBranch.code}
              </h2>
              <button
                type="button"
                onClick={() => setBranchPriceModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={submitBranchPrice} className="p-6 space-y-4 text-xs">
              <div>
                <p className="font-semibold text-slate-900">{bpProduct.name}</p>
                <p className="font-mono text-slate-500">
                  {bpProduct.internalCode} · Base global {formatPEN(bpProduct.salePrice)}
                </p>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Venta (S/)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={bpSale}
                    onChange={(e) => setBpSale(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Mayor (S/)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={bpWholesale}
                    onChange={(e) => setBpWholesale(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Stock mín.</label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    required
                    value={bpMinStock}
                    onChange={(e) => setBpMinStock(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bpEnabled}
                  onChange={(e) => setBpEnabled(e.target.checked)}
                />
                <span className="font-medium text-slate-800">Habilitado para venta en {activeBranch.name}</span>
              </label>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Motivo del cambio</label>
                <input
                  type="text"
                  value={bpReason}
                  onChange={(e) => setBpReason(e.target.value)}
                  placeholder="Ej. Competencia zonal o promoción local"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBranchPriceModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Guardando...' : 'Guardar tarifa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CATEGORÍA */}
      {catModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingCat ? 'Editar categoría' : 'Nueva categoría'}
              </h2>
              <button type="button" onClick={() => setCatModalOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={submitCategory} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nombre *</label>
                <input
                  type="text"
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Categoría padre (opcional)</label>
                <select
                  value={cParentId}
                  onChange={(e) => setCParentId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Categoría principal</option>
                  {categories
                    .filter((c) => c.id !== editingCat?.id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                </select>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={cIsActive} onChange={(e) => setCIsActive(e.target.checked)} />
                <span className="font-medium text-slate-800">Activa</span>
              </label>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCatModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-medium text-white bg-slate-900 rounded-lg cursor-pointer"
                >
                  Guardar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL MARCA */}
      {brandModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingBrand ? 'Editar marca' : 'Nueva marca'}
              </h2>
              <button type="button" onClick={() => setBrandModalOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={submitBrand} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nombre *</label>
                <input
                  type="text"
                  required
                  value={brName}
                  onChange={(e) => setBrName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={brIsActive} onChange={(e) => setBrIsActive(e.target.checked)} />
                <span className="font-medium text-slate-800">Activa</span>
              </label>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBrandModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-medium text-white bg-slate-900 rounded-lg cursor-pointer"
                >
                  Guardar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL IMPORTACIÓN EXCEL */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-slate-700" />
                <h2 className="text-base font-semibold text-slate-900">
                  Importación Masiva de Productos (Excel / CSV)
                </h2>
              </div>
              <button
                type="button"
                disabled={importing || parsingImport}
                onClick={() => setImportModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto text-xs">
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900">1. Descarga o re-importa tu Excel (.xlsx / .csv)</p>
                  <p className="text-slate-500">
                    Obligatorios: <strong>nombre</strong> y <strong>precio_venta</strong>. Al re-importar el mismo archivo, el sistema verifica por <strong>codigo_interno</strong>, <strong>codigo_barras</strong> o <strong>nombre</strong> y actualiza/sobrescribe los campos sin duplicar.
                  </p>
                  <p className="text-[11px] text-slate-600">
                    Para inventario y Kárdex incluye <strong>stock_inicial</strong> y <strong>almacen</strong>. Códigos disponibles:{' '}
                    {accessibleWarehouses.length > 0 ? (
                      <span className="font-mono font-semibold text-slate-800">
                        {accessibleWarehouses.map((w) => `${w.code} (${w.name})`).join(' · ')}
                      </span>
                    ) : (
                      <span className="text-amber-700">Sin almacenes activos</span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void downloadProductsImportTemplateExcel(accessibleWarehouses)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 shrink-0 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Descargar plantilla
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-white border border-slate-200">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Almacén por defecto para Stock Inicial
                  </label>
                  <select
                    value={importDefaultWarehouseId}
                    disabled={importing || parsingImport}
                    onChange={(e) => setImportDefaultWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:opacity-60"
                  >
                    {accessibleWarehouses.length === 0 ? (
                      <option value="">Sin almacén disponible</option>
                    ) : (
                      accessibleWarehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name} ({w.branchCode})
                        </option>
                      ))
                    )}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Se usa si la columna <strong>almacen</strong> está vacía en el Excel.
                  </p>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Si el producto ya existe y trae stock_inicial
                  </label>
                  <select
                    value={importExistingStockMode}
                    disabled={importing || parsingImport}
                    onChange={(e) => setImportExistingStockMode(e.target.value as 'set' | 'add')}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:opacity-60"
                  >
                    <option value="set">Sobrescribir / establecer stock exacto del Excel</option>
                    <option value="add">Sumar stock_inicial al stock actual en almacén</option>
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Si dejas la celda <strong>stock_inicial</strong> vacía, el stock actual no se modifica.
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-lg border border-dashed border-slate-300 text-center space-y-2.5">
                <label
                  className={`inline-flex items-center gap-2 px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 ${
                    importing || parsingImport ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                  }`}
                >
                  {parsingImport ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {parsingImport ? 'Leyendo archivo...' : 'Seleccionar archivo .xlsx o .csv'}
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    disabled={importing || parsingImport}
                    onChange={(e) => void handleImportFileSelect(e)}
                    className="hidden"
                  />
                </label>

                {parsingImport && (
                  <div className="max-w-md mx-auto p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-left">
                    <div className="flex items-center justify-between text-xs font-medium text-slate-800">
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-900" />
                        Analizando filas de {importFileName}...
                      </span>
                      <span className="font-mono tabular-nums">
                        {parseProgress && parseProgress.total > 0
                          ? `${Math.min(100, Math.round((parseProgress.parsed / parseProgress.total) * 100))}%`
                          : 'Leyendo...'}
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                      {parseProgress && parseProgress.total > 0 ? (
                        <div
                          className="h-full bg-slate-900 transition-all duration-150"
                          style={{
                            width: `${Math.min(100, Math.round((parseProgress.parsed / parseProgress.total) * 100))}%`,
                          }}
                        />
                      ) : (
                        <div className="h-full w-2/3 bg-slate-800 rounded-full animate-pulse" />
                      )}
                    </div>
                    {parseProgress && parseProgress.total > 0 && (
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {parseProgress.parsed.toLocaleString('es-PE')} / {parseProgress.total.toLocaleString('es-PE')} filas validadas
                      </p>
                    )}
                  </div>
                )}

                {!parsingImport && importFileName && (
                  <p className="text-slate-600 tabular-nums">
                    Archivo cargado: <span className="font-semibold text-slate-900">{importFileName}</span> ·{' '}
                    <span className="text-emerald-700 font-semibold">{validImportCount.toLocaleString('es-PE')} filas válidas</span> ·{' '}
                    {errorImportCount} con error
                  </p>
                )}
              </div>

              {(importing || importProgress) && importProgress && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-800">
                    <span className="inline-flex items-center gap-2">
                      {importing && <Loader2 className="w-4 h-4 animate-spin text-slate-900 shrink-0" />}
                      <span>
                        {importing ? 'Subiendo catálogo: ' : 'Estado: '}
                        {importProgress.processedCount.toLocaleString('es-PE')} /{' '}
                        {importProgress.totalValidCount.toLocaleString('es-PE')} filas (Lote {importProgress.currentChunk} de {importProgress.totalChunks})
                      </span>
                    </span>
                    <span className="font-mono font-bold tabular-nums text-slate-900">
                      {Math.round((importProgress.processedCount / Math.max(1, importProgress.totalValidCount)) * 100)}%
                    </span>
                  </div>
                  <div className="w-full h-3 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full bg-slate-900 transition-all duration-300 ${importing ? 'animate-pulse' : ''}`}
                      style={{
                        width: `${Math.max(
                          importing ? 4 : 0,
                          Math.min(100, Math.round((importProgress.processedCount / Math.max(1, importProgress.totalValidCount)) * 100))
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 tabular-nums">
                    <span>
                      Nuevos: <strong className="text-slate-900">{importProgress.createdCount.toLocaleString('es-PE')}</strong> ·{' '}
                      Actualizados: <strong className="text-slate-900">{importProgress.updatedCount.toLocaleString('es-PE')}</strong> ·{' '}
                      Stock/Kárdex: <strong className="text-slate-900">{importProgress.stockSyncedCount.toLocaleString('es-PE')}</strong> ·{' '}
                      Errores: <strong>{importErrors.length}</strong>
                    </span>
                    {importing && <span className="text-slate-500">Procesando en segundo plano, espera un momento...</span>}
                  </div>
                </div>
              )}

              {importErrors.length > 0 && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-red-800">
                      Errores reportados ({importErrors.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleDownloadImportErrorsCsv}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-red-800 bg-white border border-red-300 rounded hover:bg-red-100 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Descargar errores CSV
                    </button>
                  </div>
                  <div className="max-h-28 overflow-y-auto text-[11px] text-red-700 space-y-0.5 font-mono">
                    {importErrors.slice(0, 20).map((err, i) => (
                      <p key={i}>
                        Fila {err.rowNumber} ({err.sku}): {err.message}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {parsedRows.length > 0 && (
                <div className="border border-slate-200 rounded-lg overflow-hidden max-h-64 overflow-y-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                        <th className="py-2 px-3">Fila</th>
                        <th className="py-2 px-3">SKU</th>
                        <th className="py-2 px-3">Producto</th>
                        <th className="py-2 px-3 text-right">Venta</th>
                        <th className="py-2 px-3 text-right">Stock Ini.</th>
                        <th className="py-2 px-3">Almacén</th>
                        <th className="py-2 px-3">Validación</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsedRows.slice(0, 100).map((r) => {
                        const previewWh = r.warehouseInput
                          ? matchWarehouseByInput(r.warehouseInput, accessibleWarehouses)
                          : r.exclusiveBranchCode
                            ? accessibleWarehouses.find((w) => w.branchCode === r.exclusiveBranchCode && w.isPrimary) ??
                              accessibleWarehouses.find((w) => w.branchCode === r.exclusiveBranchCode)
                            : accessibleWarehouses.find((w) => w.id === importDefaultWarehouseId) ??
                              accessibleWarehouses[0];
                        return (
                          <tr key={`${r.rowNumber}_${r.internalCode}`} className={r.error ? 'bg-red-50/70' : ''}>
                            <td className="py-2 px-3 font-mono text-slate-500">{r.rowNumber}</td>
                            <td className="py-2 px-3 font-mono text-slate-800">{r.internalCode || '—'}</td>
                            <td className="py-2 px-3 text-slate-900 truncate max-w-[200px]">{r.name || '—'}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatPEN(r.salePrice)}</td>
                            <td className="py-2 px-3 text-right font-mono">
                              {r.hasInitialStock ? r.initialStock : '—'}
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-600">
                              {r.hasInitialStock ? (previewWh?.code ?? r.warehouseInput ?? 'Sin almacén') : '—'}
                            </td>
                            <td className="py-2 px-3">
                              {r.error ? (
                                <span className="text-red-700 font-medium">{r.error}</span>
                              ) : (
                                <span className="text-emerald-700 font-medium">Válida</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">
                Lotes optimizados de hasta 100 productos por ciclo (producto + stock + Kárdex) con pausa/reanudación.
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={importing || parsingImport}
                  onClick={() => setImportModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  Cerrar
                </button>
                {importing && (
                  <button
                    type="button"
                    onClick={() => {
                      shouldPauseRef.current = true;
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pausar
                  </button>
                )}
                {pausedAtIndex !== null && !importing && (
                  <button
                    type="button"
                    onClick={() => void handleConfirmImport(pausedAtIndex)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Reanudar desde fila {pausedAtIndex + 1}
                  </button>
                )}
                {pausedAtIndex === null && (
                  <button
                    type="button"
                    disabled={importing || parsingImport || validImportCount === 0}
                    onClick={() => void handleConfirmImport(0)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {importing ? 'Importando lotes...' : `Importar ${validImportCount.toLocaleString('es-PE')} productos`}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL GENERADOR DE ETIQUETAS DE CÓDIGO DE BARRAS (TÉRMICA / A4) */}
      {labelModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Barcode className="w-5 h-5 text-slate-800" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Generador de Etiquetas de Código de Barras (Code 128)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Impresión vectorial nítida para etiqueteras térmicas o impresoras A4 al recibir mercadería.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLabelModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
              {/* Columna izquierda: Configuración y buscador rápido */}
              <div className="lg:col-span-5 space-y-4">
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Formato de papel / rollo</label>
                    <select
                      value={labelFormat}
                      onChange={(e) => setLabelFormat(e.target.value as BarcodeLabelFormat)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="thermal_50x25">Etiquetera Térmica 50 × 25 mm (1 por pág.)</option>
                      <option value="thermal_58">Rollo Térmico 58 × 34 mm (1 por pág.)</option>
                      <option value="a4_24">Hoja A4 Estándar (24 etiquetas · 3×8)</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={labelShowPrice}
                        onChange={(e) => setLabelShowPrice(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span className="font-medium text-slate-800">Mostrar precio en etiqueta</span>
                    </label>
                    {labelShowPrice && (
                      <select
                        value={labelPriceTier}
                        onChange={(e) => {
                          const nextTier = e.target.value as 'sale' | 'wholesale';
                          setLabelPriceTier(nextTier);
                          setLabelQueue((prev) =>
                            prev.map((item) => {
                              const prod = mergedProducts.find((p) => p.id === item.productId);
                              if (!prod) return item;
                              return {
                                ...item,
                                price:
                                  nextTier === 'wholesale' && prod.wholesalePrice > 0
                                    ? prod.wholesalePrice
                                    : prod.salePrice,
                              };
                            })
                          );
                        }}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="sale">Precio Venta</option>
                        <option value="wholesale">Precio Mayor</option>
                      </select>
                    )}
                  </div>
                </div>

                {/* Vista previa vectorial Code128 de la primera etiqueta */}
                {labelQueue[0] &&
                  (() => {
                    const sample = labelQueue[0];
                    const enc = encodeCode128B(sample.barcodeValue || sample.sku);
                    const totalW = enc.totalModules + 12;
                    let xAcc = 6;
                    return (
                      <div className="space-y-1.5">
                        <p className="font-medium text-slate-700">Vista previa aproximada</p>
                        <div className="mx-auto max-w-[260px] rounded-lg border border-dashed border-slate-300 bg-white p-3 text-center shadow-xs">
                          <div className="flex items-center justify-between text-[9px] font-semibold text-slate-500">
                            <span className="truncate">{companySettings.tradeName.slice(0, 18).toUpperCase()}</span>
                            <span className="font-mono">{sample.sku}</span>
                          </div>
                          <p className="mt-1 text-[11px] font-bold text-slate-900 truncate">{sample.name}</p>
                          <svg
                            viewBox={`0 0 ${totalW} 40`}
                            className="w-full h-11 mt-1.5"
                            preserveAspectRatio="none"
                            aria-label={`Código de barras ${enc.value}`}
                          >
                            {enc.runs.map((run, rIdx) => {
                              const xPos = xAcc;
                              xAcc += run.modules;
                              if (!run.isBar) return null;
                              return (
                                <rect
                                  key={rIdx}
                                  x={xPos}
                                  y={0}
                                  width={run.modules}
                                  height={40}
                                  fill="#0f172a"
                                />
                              );
                            })}
                          </svg>
                          <p className="font-mono text-[10px] font-bold text-slate-800 tracking-wider mt-0.5">
                            {enc.value}
                          </p>
                          {labelShowPrice && (
                            <p className="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
                              {formatPEN(sample.price)}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                {/* Agregar producto rápido a la cola */}
                <div className="space-y-1.5">
                  <label className="block font-medium text-slate-700">Agregar otro producto a la cola</label>
                  <input
                    type="text"
                    value={labelAddSearch}
                    onChange={(e) => setLabelAddSearch(e.target.value)}
                    placeholder="Buscar por nombre, SKU o EAN..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                  {labelAddSearch.trim().length >= 1 && (
                    <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {mergedProducts
                        .filter((p) => {
                          const q = labelAddSearch.trim().toLowerCase();
                          return (
                            p.isActive &&
                            (p.nameLower.includes(q) ||
                              p.internalCode.toLowerCase().includes(q) ||
                              p.barcode.toLowerCase().includes(q))
                          );
                        })
                        .slice(0, 8)
                        .map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setLabelQueue((prev) => {
                                const existingIdx = prev.findIndex((i) => i.productId === p.id);
                                if (existingIdx >= 0) {
                                  return prev.map((it, idx) =>
                                    idx === existingIdx ? { ...it, copies: it.copies + 1 } : it
                                  );
                                }
                                return [...prev, buildLabelItemFromProduct(p, labelPriceTier, 1)];
                              });
                              setLabelAddSearch('');
                            }}
                            className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="truncate font-medium text-slate-800">{p.name}</span>
                            <span className="font-mono text-[11px] text-slate-500 shrink-0">
                              + {p.internalCode}
                            </span>
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Columna derecha: Cola de productos y cantidades */}
              <div className="lg:col-span-7 flex flex-col border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="font-semibold text-slate-700">
                    Cola de impresión ({labelQueue.length} SKUs ·{' '}
                    {labelQueue.reduce((acc, it) => acc + Math.max(1, it.copies), 0)} etiquetas)
                  </span>
                  {labelQueue.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setLabelQueue([])}
                      className="text-[11px] text-red-600 hover:underline cursor-pointer"
                    >
                      Vaciar lista
                    </button>
                  )}
                </div>

                <div className="flex-1 max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {labelQueue.length === 0 ? (
                    <div className="p-8 text-center text-slate-500">
                      Usa el buscador de la izquierda para añadir productos a imprimir.
                    </div>
                  ) : (
                    labelQueue.map((item) => (
                      <div key={item.productId} className="px-4 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-slate-900 truncate">{item.name}</p>
                          <p className="font-mono text-[11px] text-slate-500">
                            SKU: {item.sku} · Código barras: {item.barcodeValue} · {formatPEN(item.price)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] text-slate-500 mr-1">Copias:</span>
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={item.copies}
                            onChange={(e) => {
                              const nextCopies = Math.max(1, Math.min(500, Math.trunc(Number(e.target.value) || 1)));
                              setLabelQueue((prev) =>
                                prev.map((it) =>
                                  it.productId === item.productId ? { ...it, copies: nextCopies } : it
                                )
                              );
                            }}
                            className="w-16 px-2 py-1 text-center font-mono border border-slate-300 rounded"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setLabelQueue((prev) => prev.filter((it) => it.productId !== item.productId))
                            }
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Quitar"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">
                Tip: Si el producto no tiene EAN/UPC, se codifica automáticamente su SKU en formato Code 128 universal.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLabelModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  disabled={labelQueue.length === 0}
                  onClick={() => {
                    try {
                      const totalPrinted = downloadBarcodeLabelsPdf({
                        items: labelQueue,
                        format: labelFormat,
                        showPrice: labelShowPrice,
                        companyTradeName: companySettings.tradeName,
                      });
                      setFeedback({
                        type: 'success',
                        text: `PDF generado con ${totalPrinted} etiqueta(s) en formato ${labelFormat === 'a4_24' ? 'Hoja A4 (24/pág.)' : labelFormat === 'thermal_58' ? 'Térmica 58mm' : 'Térmica 50×25mm'}.`,
                      });
                      setLabelModalOpen(false);
                    } catch (err) {
                      setFeedback({ type: 'error', text: extractReadableError(err) });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  Descargar PDF Etiquetas
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CONFIRMACIÓN ELIMINACIÓN MASIVA SEGURA */}
      {bulkDeleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-red-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  Eliminar productos sin historial
                </h2>
              </div>
              <button
                type="button"
                disabled={bulkProcessing}
                onClick={() => setBulkDeleteModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-3 text-xs text-slate-700">
              <p>
                Se verificará cada uno de los <strong>{selectedProducts.length}</strong> producto(s) seleccionado(s).
              </p>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <p>
                  <strong>Se eliminarán definitivamente:</strong> solo productos nuevos sin ventas, compras, pedidos en espera, packs ni stock en almacenes.
                </p>
                <p>
                  <strong>Se protegerán automáticamente:</strong> cualquier producto que ya haya generado ventas, movimientos o stock (podrás inhabilitarlos para que no salgan en el POS).
                </p>
              </div>
              <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {selectedProducts.map((p) => (
                  <div key={p.id} className="px-3 py-1.5 flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-900">{p.name}</span>
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">
                      {p.internalCode || 'Sin SKU'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-2 text-xs">
              <button
                type="button"
                disabled={bulkProcessing}
                onClick={() => setBulkDeleteModalOpen(false)}
                className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={bulkProcessing}
                onClick={() => void handleConfirmBulkDelete()}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {bulkProcessing ? 'Verificando y eliminando...' : 'Confirmar eliminación'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL ELIMINACIÓN COMPLETA POR LOTE (UN SOLO CLICK) */}
      {lotDeleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-red-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  Eliminar lote completo de productos
                </h2>
              </div>
              <button
                type="button"
                disabled={lotDeleteRunning}
                onClick={() => setLotDeleteModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs text-slate-700">
              <p>
                Esta acción verifica y elimina de un solo golpe todos los productos del catálogo en lotes rápidos, protegiendo automáticamente los productos que ya tengan ventas, compras, packs o pedidos pendientes.
              </p>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <p className="font-semibold text-slate-900">Alcance a eliminar:</p>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="lotDeleteScope"
                    disabled={lotDeleteRunning}
                    checked={lotDeleteScope === 'all'}
                    onChange={() => setLotDeleteScope('all')}
                    className="mt-0.5 cursor-pointer"
                  />
                  <span>
                    <strong>Todo el catálogo completo</strong>{' '}
                    ({(serverTotalCount ?? mergedProducts.length).toLocaleString('es-PE')} productos registrados)
                  </span>
                </label>
                {hasActiveCatalogFilter && (
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="lotDeleteScope"
                      disabled={lotDeleteRunning}
                      checked={lotDeleteScope === 'filtered'}
                      onChange={() => setLotDeleteScope('filtered')}
                      className="mt-0.5 cursor-pointer"
                    />
                    <span>
                      <strong>Solo productos del filtro actual</strong> (categoría, marca, sede, estado o búsqueda activa)
                    </span>
                  </label>
                )}
              </div>

              <label className="flex items-start gap-2.5 p-3.5 rounded-lg border border-amber-200 bg-amber-50/70 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={lotDeleteRunning}
                  checked={lotDeleteClearStock}
                  onChange={(e) => setLotDeleteClearStock(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 cursor-pointer"
                />
                <span className="text-slate-800">
                  <strong>Incluir productos con stock en almacén</strong> (si no tienen ventas ni compras registradas, limpia su stock a 0 y los elimina definitivamente).
                </span>
              </label>

              {(lotDeleteRunning || lotDeleteProgress) && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between font-medium text-slate-800">
                    <span className="inline-flex items-center gap-2">
                      {lotDeleteRunning && <Loader2 className="w-4 h-4 animate-spin text-red-600 shrink-0" />}
                      <span>{lotDeleteProgress?.phaseLabel || 'Iniciando depuración del catálogo...'}</span>
                    </span>
                    {lotDeleteProgress && lotDeleteProgress.totalToDelete > 0 && (
                      <span className="font-mono font-bold tabular-nums text-slate-900">
                        {Math.round(
                          (lotDeleteProgress.deletedCount / Math.max(1, lotDeleteProgress.totalToDelete)) * 100
                        )}
                        %
                      </span>
                    )}
                  </div>
                  <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                    {lotDeleteProgress && lotDeleteProgress.phase === 'deleting' && lotDeleteProgress.totalToDelete > 0 ? (
                      <div
                        className="h-full bg-red-600 transition-all duration-200"
                        style={{
                          width: `${Math.max(
                            4,
                            Math.min(
                              100,
                              Math.round(
                                (lotDeleteProgress.deletedCount / Math.max(1, lotDeleteProgress.totalToDelete)) * 100
                              )
                            )
                          )}%`,
                        }}
                      />
                    ) : (
                      <div className="h-full w-2/3 bg-red-600 rounded-full animate-pulse" />
                    )}
                  </div>
                  {lotDeleteProgress && lotDeleteProgress.scannedProducts > 0 && (
                    <p className="text-[11px] text-slate-600 tabular-nums">
                      Analizados: <strong>{lotDeleteProgress.scannedProducts.toLocaleString('es-PE')}</strong> ·{' '}
                      Eliminables: <strong className="text-red-700">{lotDeleteProgress.deletableCount.toLocaleString('es-PE')}</strong> ·{' '}
                      Protegidos: <strong>{lotDeleteProgress.blockedCount.toLocaleString('es-PE')}</strong>
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 text-xs">
              <button
                type="button"
                disabled={lotDeleteRunning}
                onClick={() => setLotDeleteModalOpen(false)}
                className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Cancelar
              </button>
              {lotDeleteRunning && (
                <button
                  type="button"
                  onClick={() => {
                    lotDeletePauseRef.current = true;
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  Detener
                </button>
              )}
              <button
                type="button"
                disabled={lotDeleteRunning}
                onClick={() => void handleConfirmLotDelete()}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {lotDeleteRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                {lotDeleteRunning ? 'Eliminando lote...' : 'Eliminar todo el lote'}
              </button>
            </div>
          </div>
        </div>
      )}

      {archiveModalOpen && profile && (
        <CatalogImageArchiveModal
          open={archiveModalOpen}
          initialTab={archiveModalTab}
          onClose={() => setArchiveModalOpen(false)}
          actorUid={profile.uid}
          actorName={profile.fullName}
          isAdminUser={isAdminUser}
          branchScope={profile.branchScope}
          branches={visibleBranches}
          categories={categories}
          brands={brands}
          companyName={companySettings?.tradeName || companySettings?.businessName || 'Catálogo'}
          existingProducts={mergedProducts}
          canExport={canExport}
          canImport={canCreate || canEdit}
          onImportCompleted={(summary) => {
            extraMapRef.current.clear();
            cursorRef.current = null;
            hasMoreRef.current = true;
            setExtraPagedProducts([]);
            setProductsCursor(null);
            setHasMoreProducts(true);
            setServerSearchHits([]);
            setServerFilterHits([]);
            setCurrentPage(1);
            void refreshServerCounts();
            setFeedback({
              type: 'success',
              text: `Catálogo con imágenes importado: ${summary.created} nuevo(s), ${summary.updated} actualizado(s), ${summary.imagesUploaded} imagen(es) cargada(s).`,
            });
          }}
        />
      )}
    </div>
  );
}
