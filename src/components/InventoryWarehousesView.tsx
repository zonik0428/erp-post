import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  Download,
  History,
  MinusCircle,
  PackageCheck,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext.tsx';
import { extractReadableError, formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import {
  buildCatalogScopeKey,
  CATALOG_CACHE_UPDATED_EVENT,
  loadPosCatalogCache,
} from '../lib/posCatalogCache.ts';
import {
  filterAndRankProducts,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../lib/productSearch.ts';
import {
  advanceStockTransfer,
  applyBulkInventoryAdjustments,
  countScopedCollection,
  createStockTransfer,
  exportInventoryBalancesExcel,
  fetchInventoryBalancesPage,
  fetchInventoryMovementsPage,
  recordInventoryMovement,
  searchInventoryBalancesServer,
  searchInventoryMovementsServer,
  searchProductsServer,
  transferBetweenWarehousesImmediate,
} from '../services/erpStage3Service.ts';
import {
  INVENTORY_MOVEMENT_LABELS,
  TRANSFER_STATUS_LABELS,
  type Branch,
  type InventoryBalance,
  type InventoryMovement,
  type InventoryMovementType,
  type Product,
  type StockTransfer,
  type StockTransferItem,
  type Warehouse,
} from '../types/erp.ts';

interface InventoryWarehousesViewProps {
  branches: Branch[];
  warehouses: Warehouse[];
  products: Product[];
  balances: InventoryBalance[];
  movements: InventoryMovement[];
  transfers: StockTransfer[];
}

type InventorySubTab = 'stock' | 'kardex' | 'physical_count' | 'transfers';

const INVENTORY_PAGE_SIZE = 20;

function buildInvPaginationSlots(currentPage: number, totalPages: number): (number | 'ellipsis')[] {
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

export function InventoryWarehousesView({
  branches,
  warehouses,
  products,
  balances,
  movements,
  transfers,
}: InventoryWarehousesViewProps) {
  const { profile, can } = useAuth();
  const isAdminUser = Boolean(profile?.isSuperAdmin) || Boolean(profile?.branchScope.includes('ALL'));
  const canCreateMov = Boolean(profile?.isSuperAdmin) || can('inventario', 'crear');
  const canAuthorize = Boolean(profile?.isSuperAdmin) || can('inventario', 'autorizar');
  const canExport = Boolean(profile?.isSuperAdmin) || can('inventario', 'exportar');

  const [subTab, setSubTab] = useState<InventorySubTab>('stock');
  const [searchTerm, setSearchTerm] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [stockAlertFilter, setStockAlertFilter] = useState<'all' | 'low' | 'zero'>('all');
  const [movementTypeFilter, setMovementTypeFilter] = useState<string>('all');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal de Movimiento Manual (incluye traslado entre almacenes)
  const [movModalOpen, setMovModalOpen] = useState(false);
  const [movWarehouseId, setMovWarehouseId] = useState('');
  const [movDestWarehouseId, setMovDestWarehouseId] = useState('');
  const [movProductId, setMovProductId] = useState('');
  const [movType, setMovType] = useState<InventoryMovementType | 'traslado'>('entrada');
  const [movQty, setMovQty] = useState('1');
  const [movCost, setMovCost] = useState('0');
  const [movNotes, setMovNotes] = useState('');
  const [movProductSearch, setMovProductSearch] = useState('');
  const [movPickerOpen, setMovPickerOpen] = useState(false);
  const [movServerHits, setMovServerHits] = useState<Product[]>([]);
  const [movSearching, setMovSearching] = useState(false);

  // Modales rápidos por fila: Trasladar, Eliminar (retirar), Ajustes
  const [rowTransferBalance, setRowTransferBalance] = useState<InventoryBalance | null>(null);
  const [rowTrDestWarehouseId, setRowTrDestWarehouseId] = useState('');
  const [rowTrQty, setRowTrQty] = useState('1');
  const [rowTrNotes, setRowTrNotes] = useState('');

  const [rowRemoveBalance, setRowRemoveBalance] = useState<InventoryBalance | null>(null);
  const [rowRemQty, setRowRemQty] = useState('1');
  const [rowRemNotes, setRowRemNotes] = useState('');

  const [rowAdjustBalance, setRowAdjustBalance] = useState<InventoryBalance | null>(null);
  const [rowAdjRealStock, setRowAdjRealStock] = useState('0');
  const [rowAdjNotes, setRowAdjNotes] = useState('');

  // Multiselección y Ajuste Masivo
  const [selectedBalanceIds, setSelectedBalanceIds] = useState<Set<string>>(() => new Set());
  const [bulkAdjustModalOpen, setBulkAdjustModalOpen] = useState(false);
  const [bulkRealDrafts, setBulkRealDrafts] = useState<Record<string, string>>({});
  const [bulkAdjustNotes, setBulkAdjustNotes] = useState('');

  // Estado de Conteo Físico
  const [countWarehouseId, setCountWarehouseId] = useState('');
  const [countDrafts, setCountDrafts] = useState<Record<string, string>>({});
  const [countNote, setCountNote] = useState('Conteo físico de inventario');

  // Modal de Transferencia
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [trFromWarehouseId, setTrFromWarehouseId] = useState('');
  const [trToWarehouseId, setTrToWarehouseId] = useState('');
  const [trNotes, setTrNotes] = useState('');
  const [trPickProductId, setTrPickProductId] = useState('');
  const [trPickQty, setTrPickQty] = useState('1');
  const [trItems, setTrItems] = useState<StockTransferItem[]>([]);
  const [trProductSearch, setTrProductSearch] = useState('');
  const [trPickerOpen, setTrPickerOpen] = useState(false);
  const [trServerHits, setTrServerHits] = useState<Product[]>([]);
  const [trSearching, setTrSearching] = useState(false);

  // Caché local de 5,000+ productos (IndexedDB del POS)
  const [cachedCatalog, setCachedCatalog] = useState<Product[]>([]);

  // Paginación por cursor y conteo en servidor (Paso 3)
  const [serverBalancesCount, setServerBalancesCount] = useState<number | null>(null);
  const [serverMovementsCount, setServerMovementsCount] = useState<number | null>(null);
  const [extraBalances, setExtraBalances] = useState<InventoryBalance[]>([]);
  const [balCursor, setBalCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreBal, setHasMoreBal] = useState(true);
  const [loadingMoreBal, setLoadingMoreBal] = useState(false);

  const [extraMovements, setExtraMovements] = useState<InventoryMovement[]>([]);
  const [movCursor, setMovCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreMov, setHasMoreMov] = useState(true);
  const [loadingMoreMov, setLoadingMoreMov] = useState(false);

  const [stockPage, setStockPage] = useState(1);
  const [kardexPage, setKardexPage] = useState(1);
  const [serverBalSearchResults, setServerBalSearchResults] = useState<InventoryBalance[] | null>(null);
  const [searchingServerBal, setSearchingServerBal] = useState(false);
  const [serverMovSearchResults, setServerMovSearchResults] = useState<InventoryMovement[] | null>(null);
  const [searchingServerMov, setSearchingServerMov] = useState(false);
  const [catalogCacheTick, setCatalogCacheTick] = useState(0);

  useEffect(() => {
    setStockPage(1);
    setKardexPage(1);
  }, [searchTerm, branchFilter, warehouseFilter, stockAlertFilter, movementTypeFilter]);

  useEffect(() => {
    if (!profile) return;
    let active = true;
    void Promise.all([
      countScopedCollection('inventory_balances', isAdminUser, profile.branchScope),
      countScopedCollection('inventory_movements', isAdminUser, profile.branchScope),
    ])
      .then(([bCount, mCount]) => {
        if (active) {
          setServerBalancesCount(bCount);
          setServerMovementsCount(mCount);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [profile?.uid, isAdminUser, profile?.branchScope, balances.length, movements.length]);

  useEffect(() => {
    const trimmed = searchTerm.trim();
    if (!profile || subTab !== 'stock' || trimmed.length < 2) {
      setServerBalSearchResults(null);
      setSearchingServerBal(false);
      return;
    }

    const tokens = tokenizeSearchQuery(trimmed);
    const localIds: string[] = [];
    if (tokens.length > 0) {
      const seen = new Set<string>();
      const pools = [products, cachedCatalog];
      for (const pool of pools) {
        for (let i = 0; i < pool.length && localIds.length < 30; i++) {
          const p = pool[i];
          if (seen.has(p.id)) continue;
          const hay = normalizeSearchText(`${p.name} ${p.internalCode} ${p.barcode}`);
          if (tokens.every((t) => hay.includes(t))) {
            seen.add(p.id);
            localIds.push(p.id);
          }
        }
      }
    }

    let cancelled = false;
    setSearchingServerBal(true);
    const timer = window.setTimeout(() => {
      void searchInventoryBalancesServer({
        isAdminUser,
        branchScope: profile.branchScope,
        warehouseId: warehouseFilter,
        searchTerm: trimmed,
        productIds: localIds,
        maxResults: 80,
      })
        .then((res) => {
          if (!cancelled) setServerBalSearchResults(res);
        })
        .catch(() => {
          if (!cancelled) setServerBalSearchResults(null);
        })
        .finally(() => {
          if (!cancelled) setSearchingServerBal(false);
        });
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchTerm, warehouseFilter, subTab, profile?.uid, isAdminUser, profile?.branchScope, products, cachedCatalog]);

  useEffect(() => {
    const trimmed = searchTerm.trim();
    if (!profile || subTab !== 'kardex' || trimmed.length < 2) {
      setServerMovSearchResults(null);
      setSearchingServerMov(false);
      return;
    }

    const tokens = tokenizeSearchQuery(trimmed);
    const localIds: string[] = [];
    if (tokens.length > 0) {
      const seen = new Set<string>();
      const pools = [products, cachedCatalog];
      for (const pool of pools) {
        for (let i = 0; i < pool.length && localIds.length < 30; i++) {
          const p = pool[i];
          if (seen.has(p.id)) continue;
          const hay = normalizeSearchText(`${p.name} ${p.internalCode} ${p.barcode}`);
          if (tokens.every((t) => hay.includes(t))) {
            seen.add(p.id);
            localIds.push(p.id);
          }
        }
      }
    }

    if (localIds.length === 0) {
      setServerMovSearchResults(null);
      setSearchingServerMov(false);
      return;
    }

    let cancelled = false;
    setSearchingServerMov(true);
    const timer = window.setTimeout(() => {
      void searchInventoryMovementsServer({
        isAdminUser,
        branchScope: profile.branchScope,
        warehouseId: warehouseFilter,
        productIds: localIds,
        maxResults: 120,
      })
        .then((res) => {
          if (!cancelled) setServerMovSearchResults(res);
        })
        .catch(() => {
          if (!cancelled) setServerMovSearchResults(null);
        })
        .finally(() => {
          if (!cancelled) setSearchingServerMov(false);
        });
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchTerm, warehouseFilter, subTab, profile?.uid, isAdminUser, profile?.branchScope, products, cachedCatalog]);

  const branchScopeKey = useMemo(
    () => (profile?.branchScope ?? []).slice().sort().join('|'),
    [profile?.branchScope]
  );

  useEffect(() => {
    const onCacheUpdated = () => setCatalogCacheTick((t) => t + 1);
    window.addEventListener(CATALOG_CACHE_UPDATED_EVENT, onCacheUpdated);
    return () => window.removeEventListener(CATALOG_CACHE_UPDATED_EVENT, onCacheUpdated);
  }, []);

  useEffect(() => {
    if (!profile) {
      setCachedCatalog([]);
      return;
    }
    let cancelled = false;
    const scopeKey = buildCatalogScopeKey(isAdminUser, profile.branchScope);
    void loadPosCatalogCache(scopeKey)
      .then((rec) => {
        if (!cancelled && rec?.products) {
          setCachedCatalog(rec.products);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [profile?.uid, isAdminUser, branchScopeKey, catalogCacheTick]);

  useEffect(() => {
    if (!profile || !movModalOpen) {
      setMovServerHits([]);
      setMovSearching(false);
      return;
    }
    const trimmed = movProductSearch.trim();
    if (trimmed.length < 2) {
      setMovServerHits([]);
      setMovSearching(false);
      return;
    }
    let cancelled = false;
    setMovSearching(true);
    const timer = window.setTimeout(() => {
      void searchProductsServer({
        term: trimmed,
        isAdminUser,
        branchScope: profile.branchScope,
        maxResults: 30,
      })
        .then((hits) => {
          if (!cancelled) setMovServerHits(hits);
        })
        .catch(() => {
          if (!cancelled) setMovServerHits([]);
        })
        .finally(() => {
          if (!cancelled) setMovSearching(false);
        });
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [movProductSearch, movModalOpen, profile?.uid, isAdminUser, branchScopeKey]);

  useEffect(() => {
    if (!profile || !transferModalOpen) {
      setTrServerHits([]);
      setTrSearching(false);
      return;
    }
    const trimmed = trProductSearch.trim();
    if (trimmed.length < 2) {
      setTrServerHits([]);
      setTrSearching(false);
      return;
    }
    let cancelled = false;
    setTrSearching(true);
    const timer = window.setTimeout(() => {
      void searchProductsServer({
        term: trimmed,
        isAdminUser,
        branchScope: profile.branchScope,
        maxResults: 30,
      })
        .then((hits) => {
          if (!cancelled) setTrServerHits(hits);
        })
        .catch(() => {
          if (!cancelled) setTrServerHits([]);
        })
        .finally(() => {
          if (!cancelled) setTrSearching(false);
        });
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trProductSearch, transferModalOpen, profile?.uid, isAdminUser, branchScopeKey]);

  const handleLoadMoreBalances = async () => {
    if (!profile || loadingMoreBal) return;
    setLoadingMoreBal(true);
    try {
      const page = await fetchInventoryBalancesPage({
        isAdminUser,
        branchScope: profile.branchScope,
        warehouseId: warehouseFilter,
        pageSize: 200,
        cursor: balCursor,
      });
      setExtraBalances((prev) => {
        const map = new Map(prev.map((b) => [b.id, b]));
        page.items.forEach((b) => map.set(b.id, b));
        return Array.from(map.values());
      });
      setBalCursor(page.nextCursor);
      setHasMoreBal(page.hasMore);
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setLoadingMoreBal(false);
    }
  };

  const handleLoadMoreMovements = async () => {
    if (!profile || loadingMoreMov) return;
    setLoadingMoreMov(true);
    try {
      const page = await fetchInventoryMovementsPage({
        isAdminUser,
        branchScope: profile.branchScope,
        pageSize: 100,
        cursor: movCursor,
      });
      setExtraMovements((prev) => {
        const map = new Map(prev.map((m) => [m.id, m]));
        page.items.forEach((m) => map.set(m.id, m));
        return Array.from(map.values());
      });
      setMovCursor(page.nextCursor);
      setHasMoreMov(page.hasMore);
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setLoadingMoreMov(false);
    }
  };

  const allBalances = useMemo(() => {
    const map = new Map<string, InventoryBalance>();
    balances.forEach((b) => map.set(b.id, b));
    extraBalances.forEach((b) => {
      if (!map.has(b.id)) map.set(b.id, b);
    });
    if (serverBalSearchResults) {
      serverBalSearchResults.forEach((b) => {
        if (!map.has(b.id)) map.set(b.id, b);
      });
    }
    return Array.from(map.values());
  }, [balances, extraBalances, serverBalSearchResults]);

  const allMovements = useMemo(() => {
    const map = new Map<string, InventoryMovement>();
    movements.forEach((m) => map.set(m.id, m));
    extraMovements.forEach((m) => {
      if (!map.has(m.id)) map.set(m.id, m);
    });
    if (serverMovSearchResults) {
      serverMovSearchResults.forEach((m) => {
        if (!map.has(m.id)) map.set(m.id, m);
      });
    }
    return Array.from(map.values());
  }, [movements, extraMovements, serverMovSearchResults]);

  const catalogPool = useMemo(() => {
    const map = new Map<string, Product>();
    cachedCatalog.forEach((p) => map.set(p.id, p));
    movServerHits.forEach((p) => map.set(p.id, p));
    trServerHits.forEach((p) => map.set(p.id, p));
    products.forEach((p) => map.set(p.id, p));
    return Array.from(map.values());
  }, [cachedCatalog, products, movServerHits, trServerHits]);

  const productsById = useMemo(() => {
    const map = new Map<string, Product>();
    catalogPool.forEach((p) => map.set(p.id, p));
    return map;
  }, [catalogPool]);

  const stockByWarehouseAndProduct = useMemo(() => {
    const map = new Map<string, number>();
    allBalances.forEach((b) => {
      map.set(`${b.warehouseId}__${b.productId}`, b.quantity);
    });
    return map;
  }, [allBalances]);

  const movFilteredProducts = useMemo(() => {
    const activeItems = catalogPool
      .filter((p) => p.isActive)
      .map((product) => ({
        product,
        stock: movWarehouseId
          ? (stockByWarehouseAndProduct.get(`${movWarehouseId}__${product.id}`) ?? 0)
          : 0,
      }));
    return filterAndRankProducts(activeItems, movProductSearch, { limit: 35 });
  }, [catalogPool, movWarehouseId, movProductSearch, stockByWarehouseAndProduct]);

  const trFilteredProducts = useMemo(() => {
    const activeItems = catalogPool
      .filter((p) => p.isActive)
      .map((product) => ({
        product,
        stock: trFromWarehouseId
          ? (stockByWarehouseAndProduct.get(`${trFromWarehouseId}__${product.id}`) ?? 0)
          : 0,
      }));
    return filterAndRankProducts(activeItems, trProductSearch, { limit: 35 });
  }, [catalogPool, trFromWarehouseId, trProductSearch, stockByWarehouseAndProduct]);

  const resolveProductForBalance = (bal: InventoryBalance): Product => {
    const cached = productsById.get(bal.productId);
    if (cached) return cached;
    return {
      id: bal.productId,
      internalCode: bal.productCode,
      barcode: bal.barcode,
      name: bal.productName,
      nameLower: bal.productName.toLowerCase(),
      description: '',
      categoryId: '',
      categoryName: '',
      subCategoryName: '',
      brandId: '',
      brandName: '',
      unitOfMeasure: 'UND',
      imageUrl: '',
      purchasePrice: bal.averageCost,
      averageCost: bal.averageCost,
      salePrice: 0,
      wholesalePrice: 0,
      extraPrices: {},
      variantsSummary: [],
      minStockDefault: bal.minStock,
      isGlobal: true,
      exclusiveBranchCode: '',
      isActive: true,
    };
  };

  const accessibleWarehouses = useMemo(() => {
    if (isAdminUser) return warehouses.filter((w) => w.isActive);
    const scope = profile?.branchScope ?? [];
    return warehouses.filter((w) => w.isActive && scope.includes(w.branchCode));
  }, [warehouses, isAdminUser, profile]);

  const visibleBranches = useMemo(() => {
    if (isAdminUser) return branches.filter((b) => b.isActive);
    const scope = profile?.branchScope ?? [];
    return branches.filter((b) => b.isActive && scope.includes(b.code));
  }, [branches, isAdminUser, profile]);

  const hasBranchAccess = (branchCode: string): boolean => {
    if (isAdminUser) return true;
    return Boolean(profile?.branchScope.includes(branchCode));
  };

  // KPIs
  const totalUnits = useMemo(
    () => allBalances.reduce((acc, b) => acc + (b.quantity || 0), 0),
    [allBalances]
  );
  const totalValuation = useMemo(
    () => allBalances.reduce((acc, b) => acc + (b.quantity || 0) * (b.averageCost || 0), 0),
    [allBalances]
  );
  const lowStockCount = useMemo(
    () => allBalances.filter((b) => b.quantity > 0 && b.quantity <= b.minStock).length,
    [allBalances]
  );
  const outOfStockCount = useMemo(
    () => allBalances.filter((b) => b.quantity <= 0).length,
    [allBalances]
  );
  const activeTransfersCount = useMemo(
    () => transfers.filter((t) => t.status !== 'recibida' && t.status !== 'rechazada').length,
    [transfers]
  );

  // Balances filtrados
  const filteredBalances = useMemo(() => {
    const tokens = tokenizeSearchQuery(searchTerm);
    return allBalances.filter((b) => {
      if (branchFilter !== 'all' && b.branchCode !== branchFilter) return false;
      if (warehouseFilter !== 'all' && b.warehouseId !== warehouseFilter) return false;
      if (stockAlertFilter === 'low' && !(b.quantity > 0 && b.quantity <= b.minStock)) return false;
      if (stockAlertFilter === 'zero' && b.quantity > 0) return false;
      if (tokens.length > 0) {
        const hay = normalizeSearchText(`${b.productName} ${b.productCode} ${b.barcode}`);
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [allBalances, branchFilter, warehouseFilter, stockAlertFilter, searchTerm]);

  // Movimientos filtrados
  const filteredMovements = useMemo(() => {
    const tokens = tokenizeSearchQuery(searchTerm);
    return allMovements.filter((m) => {
      if (branchFilter !== 'all' && m.branchCode !== branchFilter) return false;
      if (warehouseFilter !== 'all' && m.warehouseId !== warehouseFilter) return false;
      if (movementTypeFilter !== 'all' && m.movementType !== movementTypeFilter) return false;
      if (tokens.length > 0) {
        const hay = normalizeSearchText(`${m.productName} ${m.productCode} ${m.notes}`);
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [allMovements, branchFilter, warehouseFilter, movementTypeFilter, searchTerm]);

  // Productos registrados en catálogo que coinciden con la búsqueda pero aún no tienen saldo ni movimientos
  const matchingCatalogWithoutStock = useMemo(() => {
    const tokens = tokenizeSearchQuery(searchTerm);
    if (tokens.length === 0) return [];
    const balanceProdIds = new Set(filteredBalances.map((b) => b.productId));
    return catalogPool
      .filter((p) => {
        if (balanceProdIds.has(p.id)) return false;
        const hay = normalizeSearchText(`${p.name} ${p.internalCode} ${p.barcode}`);
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 6);
  }, [catalogPool, filteredBalances, searchTerm]);

  const matchingCatalogWithoutMovements = useMemo(() => {
    const tokens = tokenizeSearchQuery(searchTerm);
    if (tokens.length === 0) return [];
    const movProdIds = new Set(filteredMovements.map((m) => m.productId));
    return catalogPool
      .filter((p) => {
        if (movProdIds.has(p.id)) return false;
        const hay = normalizeSearchText(`${p.name} ${p.internalCode} ${p.barcode}`);
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 6);
  }, [catalogPool, filteredMovements, searchTerm]);

  const stockTotalPages = Math.max(1, Math.ceil(filteredBalances.length / INVENTORY_PAGE_SIZE));
  const safeStockPage = Math.min(stockPage, stockTotalPages);
  const pagedBalances = useMemo(() => {
    const start = (safeStockPage - 1) * INVENTORY_PAGE_SIZE;
    return filteredBalances.slice(start, start + INVENTORY_PAGE_SIZE);
  }, [filteredBalances, safeStockPage]);

  const kardexTotalPages = Math.max(1, Math.ceil(filteredMovements.length / INVENTORY_PAGE_SIZE));
  const safeKardexPage = Math.min(kardexPage, kardexTotalPages);
  const pagedMovements = useMemo(() => {
    const start = (safeKardexPage - 1) * INVENTORY_PAGE_SIZE;
    return filteredMovements.slice(start, start + INVENTORY_PAGE_SIZE);
  }, [filteredMovements, safeKardexPage]);

  // Almacén activo para conteo físico
  const selectedCountWarehouse = useMemo(() => {
    if (countWarehouseId) {
      const found = accessibleWarehouses.find((w) => w.id === countWarehouseId);
      if (found) return found;
    }
    return accessibleWarehouses[0] ?? null;
  }, [accessibleWarehouses, countWarehouseId]);

  const physicalCountRows = useMemo(() => {
    if (!selectedCountWarehouse) return [];
    const tokens = tokenizeSearchQuery(searchTerm);
    const balMap = new Map<string, InventoryBalance>();
    allBalances
      .filter((b) => b.warehouseId === selectedCountWarehouse.id)
      .forEach((b) => balMap.set(b.productId, b));

    return catalogPool
      .filter((p) => p.isActive && (p.isGlobal || p.exclusiveBranchCode === selectedCountWarehouse.branchCode))
      .filter((p) => {
        if (tokens.length === 0) return true;
        const hay = normalizeSearchText(`${p.name} ${p.internalCode} ${p.barcode} ${p.brandName}`);
        return tokens.every((t) => hay.includes(t));
      })
      .map((p) => {
        const bal = balMap.get(p.id);
        const systemQty = bal ? bal.quantity : 0;
        const draftRaw = countDrafts[p.id];
        const hasDraft = draftRaw !== undefined && draftRaw.trim() !== '';
        const countedQty = hasDraft ? Number(draftRaw) : systemQty;
        const validCount = Number.isFinite(countedQty) && countedQty >= 0;
        const diff = validCount ? Math.round((countedQty - systemQty) * 1000) / 1000 : 0;
        return { product: p, systemQty, draftRaw: draftRaw ?? '', hasDraft, countedQty, diff, validCount };
      });
  }, [selectedCountWarehouse, allBalances, catalogPool, searchTerm, countDrafts]);

  const openMovementModal = (preset?: {
    warehouseId?: string;
    productId?: string;
    type?: InventoryMovementType | 'traslado';
  }) => {
    const defaultWh = preset?.warehouseId || accessibleWarehouses[0]?.id || '';
    const defaultDestWh =
      warehouses.find((w) => w.isActive && w.id !== defaultWh)?.id || '';
    const defaultProd = preset?.productId || '';
    const prodObj = defaultProd ? productsById.get(defaultProd) : undefined;

    setMovWarehouseId(defaultWh);
    setMovDestWarehouseId(defaultDestWh);
    setMovProductId(defaultProd);
    setMovProductSearch(prodObj ? `${prodObj.internalCode} — ${prodObj.name}` : '');
    setMovPickerOpen(false);
    setMovServerHits([]);
    setMovType(preset?.type ?? 'entrada');
    setMovQty('1');
    setMovCost(String(prodObj?.averageCost || prodObj?.purchasePrice || 0));
    setMovNotes('');
    setMovModalOpen(true);
  };

  const movCurrentOriginStock = useMemo(() => {
    if (!movWarehouseId || !movProductId) return 0;
    const found = allBalances.find(
      (b) => b.warehouseId === movWarehouseId && b.productId === movProductId
    );
    return found ? found.quantity : 0;
  }, [allBalances, movWarehouseId, movProductId]);

  const handleSubmitMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const warehouse = accessibleWarehouses.find((w) => w.id === movWarehouseId);
    const product = productsById.get(movProductId);
    if (!warehouse || !product) {
      setFeedback({ type: 'error', text: 'Selecciona un almacén y un producto válidos.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      if (movType === 'traslado') {
        const destWh = warehouses.find((w) => w.isActive && w.id === movDestWarehouseId);
        if (!destWh || destWh.id === warehouse.id) {
          throw new Error('Selecciona un almacén de destino distinto al almacén de origen.');
        }
        const qty = Number(movQty);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new Error('Ingresa una cantidad mayor a cero para trasladar.');
        }
        if (hasBranchAccess(destWh.branchCode)) {
          const res = await transferBetweenWarehousesImmediate({
            actorUid: profile.uid,
            actorName: profile.fullName,
            fromWarehouse: warehouse,
            toWarehouse: destWh,
            product,
            quantity: qty,
            notes: movNotes,
          });
          setMovModalOpen(false);
          setFeedback({
            type: 'success',
            text: `Traslado completado: ${qty} und. de ${product.internalCode} (${warehouse.code} ${res.fromPrevious} → ${res.fromNew} | ${destWh.code} ${res.toPrevious} → ${res.toNew}).`,
          });
        } else {
          await createStockTransfer({
            actorUid: profile.uid,
            actorName: profile.fullName,
            fromWarehouse: warehouse,
            toWarehouse: destWh,
            items: [
              {
                productId: product.id,
                productCode: product.internalCode,
                productName: product.name,
                quantity: qty,
                unitCost: product.averageCost || product.purchasePrice,
              },
            ],
            notes: movNotes,
          });
          setMovModalOpen(false);
          setFeedback({
            type: 'success',
            text: `Solicitud de traslado enviada hacia ${destWh.code} (${destWh.branchCode}) para autorización y recepción.`,
          });
        }
        return;
      }

      const res = await recordInventoryMovement({
        actorUid: profile.uid,
        actorName: profile.fullName,
        warehouse,
        product,
        movementType: movType,
        quantity: Number(movQty),
        unitCost: Number(movCost) || 0,
        notes: movNotes.trim() || INVENTORY_MOVEMENT_LABELS[movType],
      });
      setMovModalOpen(false);
      setFeedback({
        type: 'success',
        text: `Movimiento registrado en ${warehouse.code}: ${product.internalCode} (${res.previousQuantity} → ${res.newQuantity}).`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  // Acciones rápidas por fila: Trasladar, Eliminar, Ajustes y Multiselección
  const openRowTransferModal = (bal: InventoryBalance) => {
    const destWh = warehouses.find((w) => w.isActive && w.id !== bal.warehouseId);
    setRowTransferBalance(bal);
    setRowTrDestWarehouseId(destWh?.id ?? '');
    setRowTrQty(bal.quantity >= 1 ? '1' : String(bal.quantity || 0));
    setRowTrNotes('');
  };

  const handleSubmitRowTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !rowTransferBalance) return;
    const fromWh = warehouses.find((w) => w.id === rowTransferBalance.warehouseId);
    const destWh = warehouses.find((w) => w.isActive && w.id === rowTrDestWarehouseId);
    const product = resolveProductForBalance(rowTransferBalance);
    if (!fromWh || !destWh) {
      setFeedback({ type: 'error', text: 'Selecciona un almacén destino válido.' });
      return;
    }

    const qty = Number(rowTrQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setFeedback({ type: 'error', text: 'La cantidad a trasladar debe ser mayor a cero.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      if (hasBranchAccess(destWh.branchCode)) {
        const res = await transferBetweenWarehousesImmediate({
          actorUid: profile.uid,
          actorName: profile.fullName,
          fromWarehouse: fromWh,
          toWarehouse: destWh,
          product,
          quantity: qty,
          notes: rowTrNotes,
        });
        setRowTransferBalance(null);
        setFeedback({
          type: 'success',
          text: `Traslado completado: ${qty} und. de ${product.internalCode} (${fromWh.code} ${res.fromPrevious} → ${res.fromNew} | ${destWh.code} ${res.toPrevious} → ${res.toNew}).`,
        });
      } else {
        await createStockTransfer({
          actorUid: profile.uid,
          actorName: profile.fullName,
          fromWarehouse: fromWh,
          toWarehouse: destWh,
          items: [
            {
              productId: product.id,
              productCode: product.internalCode,
              productName: product.name,
              quantity: qty,
              unitCost: product.averageCost || product.purchasePrice,
            },
          ],
          notes: rowTrNotes,
        });
        setRowTransferBalance(null);
        setFeedback({
          type: 'success',
          text: `Solicitud de traslado enviada de ${fromWh.code} hacia ${destWh.code}.`,
        });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const openRowRemoveModal = (bal: InventoryBalance) => {
    setRowRemoveBalance(bal);
    setRowRemQty(bal.quantity >= 1 ? '1' : String(bal.quantity || 0));
    setRowRemNotes('');
  };

  const handleSubmitRowRemove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !rowRemoveBalance) return;
    const warehouse = warehouses.find((w) => w.id === rowRemoveBalance.warehouseId);
    const product = resolveProductForBalance(rowRemoveBalance);
    if (!warehouse) {
      setFeedback({ type: 'error', text: 'Almacén no encontrado.' });
      return;
    }

    const qty = Number(rowRemQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setFeedback({ type: 'error', text: 'Ingresa una cantidad mayor a cero para retirar.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await recordInventoryMovement({
        actorUid: profile.uid,
        actorName: profile.fullName,
        warehouse,
        product,
        movementType: 'salida',
        quantity: qty,
        unitCost: product.averageCost || product.purchasePrice,
        notes: rowRemNotes.trim() || 'Retiro directo de inventario',
        referenceType: 'retiro_directo',
      });
      setRowRemoveBalance(null);
      setFeedback({
        type: 'success',
        text: `Retiro registrado en ${warehouse.code}: ${product.internalCode} (${res.previousQuantity} → ${res.newQuantity}).`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const openRowAdjustModal = (bal: InventoryBalance) => {
    setRowAdjustBalance(bal);
    setRowAdjRealStock(String(bal.quantity));
    setRowAdjNotes('');
  };

  const handleSubmitRowAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !rowAdjustBalance) return;
    const warehouse = warehouses.find((w) => w.id === rowAdjustBalance.warehouseId);
    const product = resolveProductForBalance(rowAdjustBalance);
    if (!warehouse) {
      setFeedback({ type: 'error', text: 'Almacén no encontrado.' });
      return;
    }

    const realQty = Number(rowAdjRealStock);
    if (!Number.isFinite(realQty) || realQty < 0) {
      setFeedback({ type: 'error', text: 'El stock real debe ser mayor o igual a cero.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await recordInventoryMovement({
        actorUid: profile.uid,
        actorName: profile.fullName,
        warehouse,
        product,
        movementType: 'conteo_fisico',
        quantity: realQty,
        unitCost: product.averageCost || product.purchasePrice,
        notes: rowAdjNotes.trim() || 'Ajuste directo a stock real',
        referenceType: 'ajuste_directo',
      });
      setRowAdjustBalance(null);
      setFeedback({
        type: 'success',
        text: `Stock ajustado en ${warehouse.code} para ${product.internalCode}: ${res.previousQuantity} → ${res.newQuantity}.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const selectedBalancesList = useMemo(
    () => allBalances.filter((b) => selectedBalanceIds.has(b.id)),
    [allBalances, selectedBalanceIds]
  );

  const toggleSelectBalance = (id: string) => {
    setSelectedBalanceIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    const allPageSelected =
      pagedBalances.length > 0 && pagedBalances.every((b) => selectedBalanceIds.has(b.id));
    setSelectedBalanceIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        pagedBalances.forEach((b) => next.delete(b.id));
      } else {
        pagedBalances.forEach((b) => next.add(b.id));
      }
      return next;
    });
  };

  const openBulkAdjustModal = () => {
    const drafts: Record<string, string> = {};
    selectedBalancesList.forEach((b) => {
      drafts[b.id] = String(b.quantity);
    });
    setBulkRealDrafts(drafts);
    setBulkAdjustNotes('');
    setBulkAdjustModalOpen(true);
  };

  const handleSubmitBulkAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const itemsToApply: { warehouse: Warehouse; product: Product; realQuantity: number }[] = [];

    for (const bal of selectedBalancesList) {
      const warehouse = warehouses.find((w) => w.id === bal.warehouseId);
      const product = resolveProductForBalance(bal);
      if (!warehouse) continue;
      const rawVal = bulkRealDrafts[bal.id];
      const realQty = Number(rawVal);
      if (!Number.isFinite(realQty) || realQty < 0) {
        setFeedback({ type: 'error', text: `Cantidad inválida para ${bal.productCode}.` });
        return;
      }
      if (realQty !== bal.quantity) {
        itemsToApply.push({ warehouse, product, realQuantity: realQty });
      }
    }

    if (itemsToApply.length === 0) {
      setFeedback({ type: 'error', text: 'No modificaste el stock real de ningún producto seleccionado.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const count = await applyBulkInventoryAdjustments({
        actorUid: profile.uid,
        actorName: profile.fullName,
        items: itemsToApply,
        notes: bulkAdjustNotes,
      });
      setBulkAdjustModalOpen(false);
      setSelectedBalanceIds(new Set());
      setFeedback({
        type: 'success',
        text: `Se actualizaron ${count} producto(s) al stock real ingresado.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleApplyPhysicalCount = async () => {
    if (!profile || !selectedCountWarehouse) return;
    const pendingChanges = physicalCountRows.filter((r) => r.hasDraft && r.validCount && r.diff !== 0);
    if (pendingChanges.length === 0) {
      setFeedback({ type: 'error', text: 'No hay diferencias ingresadas respecto al stock del sistema.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      for (const row of pendingChanges) {
        await recordInventoryMovement({
          actorUid: profile.uid,
          actorName: profile.fullName,
          warehouse: selectedCountWarehouse,
          product: row.product,
          movementType: 'conteo_fisico',
          quantity: row.countedQty,
          unitCost: row.product.averageCost || row.product.purchasePrice,
          notes: countNote || 'Ajuste por conteo físico',
          referenceType: 'conteo_fisico',
        });
      }
      setCountDrafts({});
      setFeedback({
        type: 'success',
        text: `Conteo físico aplicado en ${selectedCountWarehouse.code}: ${pendingChanges.length} productos regularizados en Kardex.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const openTransferModal = () => {
    const originWh = accessibleWarehouses[0] ?? warehouses.find((w) => w.isActive) ?? null;
    const destWh = warehouses.find((w) => w.isActive && w.id !== originWh?.id) ?? null;

    setTrFromWarehouseId(originWh?.id ?? '');
    setTrToWarehouseId(destWh?.id ?? '');
    setTrPickProductId('');
    setTrProductSearch('');
    setTrPickerOpen(false);
    setTrServerHits([]);
    setTrPickQty('1');
    setTrItems([]);
    setTrNotes('');
    setTransferModalOpen(true);
  };

  const handleAddTransferItem = () => {
    const prod = productsById.get(trPickProductId);
    const qty = Number(trPickQty);
    if (!prod || !Number.isFinite(qty) || qty <= 0) {
      setFeedback({ type: 'error', text: 'Busca y selecciona un producto válido para agregar.' });
      return;
    }

    setTrItems((prev) => {
      const existingIdx = prev.findIndex((i) => i.productId === prod.id);
      if (existingIdx >= 0) {
        const clone = [...prev];
        clone[existingIdx] = { ...clone[existingIdx], quantity: clone[existingIdx].quantity + qty };
        return clone;
      }
      return [
        ...prev,
        {
          productId: prod.id,
          productCode: prod.internalCode,
          productName: prod.name,
          quantity: qty,
          unitCost: prod.averageCost || prod.purchasePrice,
        },
      ];
    });
    setTrPickProductId('');
    setTrProductSearch('');
    setTrPickerOpen(false);
    setTrPickQty('1');
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const fromWh = warehouses.find((w) => w.id === trFromWarehouseId);
    const toWh = warehouses.find((w) => w.id === trToWarehouseId);
    if (!fromWh || !toWh) {
      setFeedback({ type: 'error', text: 'Selecciona almacén de origen y destino.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      await createStockTransfer({
        actorUid: profile.uid,
        actorName: profile.fullName,
        fromWarehouse: fromWh,
        toWarehouse: toWh,
        items: trItems,
        notes: trNotes,
      });
      setTransferModalOpen(false);
      setFeedback({
        type: 'success',
        text: `Transferencia solicitada de ${fromWh.code} hacia ${toWh.code}. Pendiente de autorización.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleAdvanceTransfer = async (
    transfer: StockTransfer,
    action: 'autorizar' | 'rechazar' | 'preparar' | 'despachar' | 'recibir'
  ) => {
    if (!profile) return;
    setSaving(true);
    setFeedback(null);
    try {
      await advanceStockTransfer({
        actorUid: profile.uid,
        actorName: profile.fullName,
        transfer,
        action,
        productsById,
      });
      setFeedback({
        type: 'success',
        text: `Transferencia ${transfer.code}: acción "${action}" ejecutada correctamente.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Etapa 3 · Control de Almacenes por Sede</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            Inventario, Kardex, Conteos y Transferencias
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {canExport && balances.length > 0 && (
            <button
              type="button"
              onClick={() => void exportInventoryBalancesExcel(filteredBalances)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              Exportar valorización
            </button>
          )}
          {canCreateMov && (
            <button
              type="button"
              onClick={openTransferModal}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="w-4 h-4" />
              Nueva transferencia
            </button>
          )}
          {canCreateMov && (
            <button
              type="button"
              onClick={() => openMovementModal()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Registrar movimiento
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
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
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

      {/* KPIs de Inventario */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Unidades en stock</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {totalUnits.toLocaleString('es-PE')}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {balances.length} registros almacén-producto
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Valorización al costo</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatPEN(totalValuation)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Costo promedio ponderado</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Alertas de reposición</p>
          <p className="mt-2 text-2xl font-semibold text-amber-700 font-mono tabular-nums">
            {lowStockCount + outOfStockCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {lowStockCount} stock bajo · {outOfStockCount} agotados
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Transferencias activas</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {activeTransfersCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {transfers.filter((t) => t.status === 'despachada').length} en tránsito entre sedes
          </p>
        </div>
      </div>

      {/* Sub-pestañas */}
      <div className="border-b border-slate-200 flex flex-nowrap sm:flex-wrap gap-1 overflow-x-auto mobile-scroll-tabs -mx-3 px-3 sm:mx-0 sm:px-0">
        {[
          { id: 'stock' as const, label: 'Existencias por Almacén', icon: <WarehouseIcon className="w-4 h-4" />, count: serverBalancesCount ?? allBalances.length },
          { id: 'kardex' as const, label: 'Movimientos (Kardex)', icon: <History className="w-4 h-4" />, count: serverMovementsCount ?? allMovements.length },
          { id: 'physical_count' as const, label: 'Conteo Físico', icon: <ClipboardCheck className="w-4 h-4" />, count: accessibleWarehouses.length },
          { id: 'transfers' as const, label: 'Transferencias entre Sedes', icon: <ArrowLeftRight className="w-4 h-4" />, count: transfers.length },
        ].map((tab) => {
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

      {/* PESTAÑA 1: EXISTENCIAS POR ALMACÉN */}
      {subTab === 'stock' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar producto, SKU o código..."
                className="w-full pl-9 pr-16 py-2 text-xs border border-slate-300 rounded-lg"
              />
              {searchingServerBal && (
                <Loader2 className="w-3.5 h-3.5 text-slate-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
              )}
            </div>

            <select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setWarehouseFilter('all');
              }}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">Todas las sedes autorizadas</option>
              {visibleBranches.map((b) => (
                <option key={b.id} value={b.code}>{b.code} — {b.name}</option>
              ))}
            </select>

            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">Todos los almacenes</option>
              {accessibleWarehouses
                .filter((w) => branchFilter === 'all' || w.branchCode === branchFilter)
                .map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                ))}
            </select>

            <select
              value={stockAlertFilter}
              onChange={(e) => setStockAlertFilter(e.target.value as 'all' | 'low' | 'zero')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">Todos los niveles</option>
              <option value="low">Solo stock bajo</option>
              <option value="zero">Solo agotados (0)</option>
            </select>
          </div>

          {canCreateMov && selectedBalanceIds.size > 0 && (
            <div className="bg-slate-900 text-white rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <SlidersHorizontal className="w-4 h-4 text-slate-300" />
                <span className="font-semibold">
                  {selectedBalanceIds.size} producto(s) seleccionado(s)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedBalanceIds(new Set())}
                  className="px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  Limpiar selección
                </button>
                <button
                  type="button"
                  onClick={openBulkAdjustModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-900 bg-white rounded-md hover:bg-slate-100 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Ajustar seleccionados
                </button>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filteredBalances.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <WarehouseIcon className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  {balances.length === 0
                    ? 'Sin movimientos de stock registrados aún'
                    : matchingCatalogWithoutStock.length > 0
                      ? 'Producto registrado en catálogo, pero aún sin stock en almacén'
                      : 'No hay existencias que coincidan con el filtro'}
                </p>
                <p className="text-xs text-slate-500">
                  {matchingCatalogWithoutStock.length > 0
                    ? 'Al registrar un producto con stock inicial 0, no se crea fila de existencia hasta su primera entrada, compra o conteo físico.'
                    : 'Usa "Registrar movimiento" o importa tu Excel con stock_inicial y almacen para registrar mercadería en tus almacenes.'}
                </p>
                {canCreateMov && matchingCatalogWithoutStock.length > 0 && (
                  <div className="pt-2 flex flex-wrap justify-center gap-2">
                    {matchingCatalogWithoutStock.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => openMovementModal({ productId: p.id, type: 'entrada' })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span className="truncate max-w-[220px]">{p.name}</span>
                        {p.internalCode ? (
                          <span className="font-mono text-[10px] text-slate-500">({p.internalCode})</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {canCreateMov && (
                        <th className="py-3 pl-4 pr-2 w-9">
                          <input
                            type="checkbox"
                            aria-label="Seleccionar todos"
                            checked={
                              pagedBalances.length > 0 &&
                              pagedBalances.every((b) => selectedBalanceIds.has(b.id))
                            }
                            onChange={toggleSelectAllFiltered}
                            className="rounded border-slate-300 cursor-pointer"
                          />
                        </th>
                      )}
                      <th className="py-3 px-4">Sede / Almacén</th>
                      <th className="py-3 px-4">Producto / SKU</th>
                      <th className="py-3 px-4 text-right">Stock Actual</th>
                      <th className="py-3 px-4 text-right">Mínimo</th>
                      <th className="py-3 px-4 text-right">Costo Prom.</th>
                      <th className="py-3 px-4 text-right">Valorizado</th>
                      <th className="py-3 px-4">Estado</th>
                      <th className="py-3 px-4 text-right sm:sticky sm:right-0 bg-slate-50 border-l border-slate-200">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {pagedBalances.map((b) => {
                      const isZero = b.quantity <= 0;
                      const isLow = !isZero && b.quantity <= b.minStock;
                      const val = b.quantity * b.averageCost;
                      const isSelected = selectedBalanceIds.has(b.id);
                      return (
                        <tr key={b.id} className={isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/70'}>
                          {canCreateMov && (
                            <td className="py-3 pl-4 pr-2">
                              <input
                                type="checkbox"
                                aria-label={`Seleccionar ${b.productName}`}
                                checked={isSelected}
                                onChange={() => toggleSelectBalance(b.id)}
                                className="rounded border-slate-300 cursor-pointer"
                              />
                            </td>
                          )}
                          <td className="py-3 px-4">
                            <p className="font-mono font-medium text-slate-900">{b.warehouseCode}</p>
                            <p className="text-[11px] text-slate-500">{b.branchCode}</p>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900">{b.productName}</p>
                            <p className="font-mono text-[11px] text-slate-500">{b.productCode || b.barcode || 'Sin SKU'}</p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {b.quantity}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                            {b.minStock}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                            {formatPEN(b.averageCost)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                            {formatPEN(val)}
                          </td>
                          <td className="py-3 px-4">
                            {isZero ? (
                              <span className="text-red-700 font-medium">Agotado</span>
                            ) : isLow ? (
                              <span className="text-amber-700 font-medium">Stock bajo</span>
                            ) : (
                              <span className="text-emerald-700 font-medium">Óptimo</span>
                            )}
                          </td>
                          <td className={`py-3 px-4 text-right sm:sticky sm:right-0 border-l border-slate-100 ${isSelected ? 'bg-slate-50' : 'bg-white'}`}>
                            {canCreateMov && (
                              <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openRowTransferModal(b)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                                >
                                  <ArrowLeftRight className="w-3 h-3" />
                                  Trasladar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openRowAdjustModal(b)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer"
                                >
                                  <SlidersHorizontal className="w-3 h-3" />
                                  Ajustes
                                </button>
                                <button
                                  type="button"
                                  disabled={b.quantity <= 0}
                                  onClick={() => openRowRemoveModal(b)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 disabled:opacity-40 cursor-pointer"
                                >
                                  <MinusCircle className="w-3 h-3" />
                                  Eliminar
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {filteredBalances.length > 0 && (
              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <span className="text-slate-600 tabular-nums">
                  Mostrando <strong>{((safeStockPage - 1) * INVENTORY_PAGE_SIZE + 1).toLocaleString('es-PE')}</strong>–<strong>{Math.min(filteredBalances.length, safeStockPage * INVENTORY_PAGE_SIZE).toLocaleString('es-PE')}</strong> de{' '}
                  <strong>{filteredBalances.length.toLocaleString('es-PE')}</strong> saldos
                  {serverBalancesCount !== null && serverBalancesCount > allBalances.length
                    ? ` (${serverBalancesCount.toLocaleString('es-PE')} en servidor)`
                    : ''}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeStockPage <= 1}
                    onClick={() => setStockPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Anterior
                  </button>
                  {buildInvPaginationSlots(safeStockPage, stockTotalPages).map((slot, sIdx) =>
                    slot === 'ellipsis' ? (
                      <span key={`sep_${sIdx}`} className="px-1.5 text-slate-400">...</span>
                    ) : (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setStockPage(slot)}
                        className={`min-w-[30px] px-2 py-1.5 font-mono font-medium rounded-md border cursor-pointer tabular-nums ${
                          slot === safeStockPage
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {slot}
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    disabled={safeStockPage >= stockTotalPages}
                    onClick={() => setStockPage((p) => Math.min(stockTotalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    Siguiente
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  {hasMoreBal && (serverBalancesCount === null || allBalances.length < serverBalancesCount) && (
                    <button
                      type="button"
                      disabled={loadingMoreBal}
                      onClick={() => void handleLoadMoreBalances()}
                      className="ml-1 px-3 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                    >
                      {loadingMoreBal ? 'Cargando...' : 'Cargar más (+200)'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PESTAÑA 2: KARDEX DE MOVIMIENTOS */}
      {subTab === 'kardex' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar SKU, producto o nota..."
                className="w-full pl-9 pr-9 py-2 text-xs border border-slate-300 rounded-lg"
              />
              {searchingServerMov && (
                <Loader2 className="w-3.5 h-3.5 text-slate-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
              )}
            </div>

            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">Todos los almacenes</option>
              {accessibleWarehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
              ))}
            </select>

            <select
              value={movementTypeFilter}
              onChange={(e) => setMovementTypeFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">Todos los tipos de movimiento</option>
              {Object.entries(INVENTORY_MOVEMENT_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filteredMovements.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-sm font-medium text-slate-700">
                  {matchingCatalogWithoutMovements.length > 0
                    ? 'Producto registrado en catálogo, pero aún sin movimientos en Kardex'
                    : 'No hay movimientos registrados en el Kardex.'}
                </p>
                {matchingCatalogWithoutMovements.length > 0 && (
                  <p className="text-xs text-slate-500">
                    Para que aparezca en el Kardex, registra su primera entrada de mercadería, stock inicial o compra.
                  </p>
                )}
                {canCreateMov && matchingCatalogWithoutMovements.length > 0 && (
                  <div className="pt-1 flex flex-wrap justify-center gap-2">
                    {matchingCatalogWithoutMovements.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => openMovementModal({ productId: p.id, type: 'entrada' })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span className="truncate max-w-[220px]">{p.name}</span>
                        {p.internalCode ? (
                          <span className="font-mono text-[10px] text-slate-500">({p.internalCode})</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4">Fecha / Hora</th>
                      <th className="py-3 px-4">Almacén</th>
                      <th className="py-3 px-4">Producto</th>
                      <th className="py-3 px-4">Tipo</th>
                      <th className="py-3 px-4 text-right">Variación</th>
                      <th className="py-3 px-4 text-right">Saldo Ant. → Nuevo</th>
                      <th className="py-3 px-4">Detalle / Usuario</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {pagedMovements.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                          {formatLimaDateTime(m.createdAt)}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-700">
                          {m.warehouseCode} <span className="text-slate-400">· {m.branchCode}</span>
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{m.productName}</p>
                          <p className="font-mono text-[11px] text-slate-500">{m.productCode || 'Sin SKU'}</p>
                        </td>
                        <td className="py-3 px-4 text-slate-800">
                          {INVENTORY_MOVEMENT_LABELS[m.movementType] ?? m.movementType}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                            m.quantityDelta > 0
                              ? 'text-emerald-700'
                              : m.quantityDelta < 0
                                ? 'text-red-700'
                                : 'text-slate-600'
                          }`}
                        >
                          {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {m.previousQuantity} → <span className="font-semibold text-slate-900">{m.newQuantity}</span>
                        </td>
                        <td className="py-3 px-4">
                          <p className="text-slate-800">{m.notes || '—'}</p>
                          <p className="text-[11px] text-slate-500">{m.actorName}</p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {filteredMovements.length > 0 && (
              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <span className="text-slate-600 tabular-nums">
                  Mostrando <strong>{((safeKardexPage - 1) * INVENTORY_PAGE_SIZE + 1).toLocaleString('es-PE')}</strong>–<strong>{Math.min(filteredMovements.length, safeKardexPage * INVENTORY_PAGE_SIZE).toLocaleString('es-PE')}</strong> de{' '}
                  <strong>{filteredMovements.length.toLocaleString('es-PE')}</strong> movimientos
                  {serverMovementsCount !== null && serverMovementsCount > allMovements.length
                    ? ` (${serverMovementsCount.toLocaleString('es-PE')} en servidor)`
                    : ''}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeKardexPage <= 1}
                    onClick={() => setKardexPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Anterior
                  </button>
                  {buildInvPaginationSlots(safeKardexPage, kardexTotalPages).map((slot, kIdx) =>
                    slot === 'ellipsis' ? (
                      <span key={`ksep_${kIdx}`} className="px-1.5 text-slate-400">...</span>
                    ) : (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setKardexPage(slot)}
                        className={`min-w-[30px] px-2 py-1.5 font-mono font-medium rounded-md border cursor-pointer tabular-nums ${
                          slot === safeKardexPage
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {slot}
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    disabled={safeKardexPage >= kardexTotalPages}
                    onClick={() => setKardexPage((p) => Math.min(kardexTotalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    Siguiente
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  {hasMoreMov && (serverMovementsCount === null || allMovements.length < serverMovementsCount) && (
                    <button
                      type="button"
                      disabled={loadingMoreMov}
                      onClick={() => void handleLoadMoreMovements()}
                      className="ml-1 px-3 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                    >
                      {loadingMoreMov ? 'Cargando...' : 'Cargar más (+100)'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PESTAÑA 3: CONTEO FÍSICO */}
      {subTab === 'physical_count' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-medium text-slate-700">Almacén a auditar:</label>
              <select
                value={selectedCountWarehouse?.id ?? ''}
                onChange={(e) => {
                  setCountWarehouseId(e.target.value);
                  setCountDrafts({});
                }}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
              >
                {accessibleWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name} ({w.branchCode})
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={countNote}
                onChange={(e) => setCountNote(e.target.value)}
                placeholder="Motivo / acta de conteo"
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg w-64"
              />
            </div>

            {canCreateMov && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleApplyPhysicalCount()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <PackageCheck className="w-4 h-4" />
                {saving ? 'Aplicando ajustes...' : 'Aplicar diferencias al Kardex'}
              </button>
            )}
          </div>

          {!selectedCountWarehouse ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
              No tienes almacenes activos asignados.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4">Producto / SKU</th>
                      <th className="py-3 px-4 text-right">Stock Sistema</th>
                      <th className="py-3 px-4 text-right">Conteo Físico Real</th>
                      <th className="py-3 px-4 text-right">Diferencia</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {physicalCountRows.slice(0, 120).map((row) => (
                      <tr key={row.product.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <p className="font-medium text-slate-900">{row.product.name}</p>
                          <p className="font-mono text-[11px] text-slate-500">{row.product.internalCode}</p>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                          {row.systemQty}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={row.draftRaw}
                            placeholder={String(row.systemQty)}
                            onChange={(e) =>
                              setCountDrafts((prev) => ({ ...prev, [row.product.id]: e.target.value }))
                            }
                            className="w-28 px-2.5 py-1.5 text-right font-mono text-xs border border-slate-300 rounded-md"
                          />
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${
                            row.diff > 0
                              ? 'text-emerald-700'
                              : row.diff < 0
                                ? 'text-red-700'
                                : 'text-slate-400'
                          }`}
                        >
                          {row.hasDraft ? (row.diff > 0 ? `+${row.diff}` : row.diff) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PESTAÑA 4: TRANSFERENCIAS ENTRE SEDES */}
      {subTab === 'transfers' && (
        <div className="space-y-4">
          {transfers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-2">
              <ArrowLeftRight className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700">Sin transferencias registradas</p>
              <p className="text-xs text-slate-500">
                Solicita traslados de mercadería entre Sede Principal y Segunda Sede con validación en 6 estados.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {transfers.map((tr) => {
                const canDispatchOrigin = canCreateMov && hasBranchAccess(tr.fromBranchCode);
                const canReceiveDest = canCreateMov && hasBranchAccess(tr.toBranchCode);

                return (
                  <div key={tr.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-900">{tr.code}</span>
                          <span className="text-slate-300">·</span>
                          <span
                            className={`font-semibold ${
                              tr.status === 'recibida'
                                ? 'text-emerald-700'
                                : tr.status === 'rechazada'
                                  ? 'text-red-700'
                                  : tr.status === 'despachada'
                                    ? 'text-amber-700'
                                    : 'text-slate-800'
                            }`}
                          >
                            {TRANSFER_STATUS_LABELS[tr.status]}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-1">
                          Origen: <span className="font-medium text-slate-900">{tr.fromWarehouseCode} ({tr.fromBranchCode})</span>
                          <span className="mx-2 text-slate-400">→</span>
                          Destino: <span className="font-medium text-slate-900">{tr.toWarehouseCode} ({tr.toBranchCode})</span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {tr.status === 'solicitada' && canAuthorize && (
                          <>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleAdvanceTransfer(tr, 'autorizar')}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                            >
                              Autorizar
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleAdvanceTransfer(tr, 'rechazar')}
                              className="px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 cursor-pointer"
                            >
                              Rechazar
                            </button>
                          </>
                        )}
                        {tr.status === 'autorizada' && canDispatchOrigin && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleAdvanceTransfer(tr, 'preparar')}
                            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            Marcar en preparación
                          </button>
                        )}
                        {(tr.status === 'autorizada' || tr.status === 'en_preparacion') && canDispatchOrigin && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleAdvanceTransfer(tr, 'despachar')}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                          >
                            Despachar (Descontar origen)
                          </button>
                        )}
                        {tr.status === 'despachada' && canReceiveDest && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleAdvanceTransfer(tr, 'recibir')}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                          >
                            Confirmar recepción en destino
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
                      <div className="lg:col-span-7 overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="text-[11px] font-semibold text-slate-500 border-b border-slate-100">
                              <th className="py-1.5 pr-3">SKU</th>
                              <th className="py-1.5 pr-3">Producto</th>
                              <th className="py-1.5 text-right">Cantidad</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {tr.items.map((item) => (
                              <tr key={item.productId}>
                                <td className="py-1.5 pr-3 font-mono text-slate-600">{item.productCode}</td>
                                <td className="py-1.5 pr-3 text-slate-900">{item.productName}</td>
                                <td className="py-1.5 text-right font-mono font-semibold text-slate-900">
                                  {item.quantity}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="lg:col-span-5 text-[11px] text-slate-600 space-y-1 bg-slate-50 border border-slate-100 rounded-lg p-3">
                        <p>
                          <span className="text-slate-400">Solicitó:</span> {tr.requestedByName} ·{' '}
                          <span className="font-mono">{formatLimaDateTime(tr.createdAt)}</span>
                        </p>
                        {tr.authorizedByName && (
                          <p><span className="text-slate-400">Autorizó:</span> {tr.authorizedByName}</p>
                        )}
                        {tr.preparedByName && (
                          <p><span className="text-slate-400">Preparó:</span> {tr.preparedByName}</p>
                        )}
                        {tr.dispatchedByName && (
                          <p><span className="text-slate-400">Despachó:</span> {tr.dispatchedByName}</p>
                        )}
                        {tr.receivedByName && (
                          <p><span className="text-slate-400">Recibió:</span> {tr.receivedByName}</p>
                        )}
                        {tr.notes && <p className="pt-1 text-slate-700">Nota: {tr.notes}</p>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MODAL MOVIMIENTO MANUAL (INCLUYE TRASLADO ENTRE ALMACENES) */}
      {movModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Registrar movimiento de almacén</h2>
              <button type="button" onClick={() => setMovModalOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitMovement} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Tipo de movimiento *</label>
                <select
                  value={movType}
                  onChange={(e) => setMovType(e.target.value as InventoryMovementType | 'traslado')}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="entrada">Entrada (+)</option>
                  <option value="salida">Salida (-)</option>
                  <option value="ajuste_positivo">Ajuste positivo (+)</option>
                  <option value="ajuste_negativo">Ajuste negativo (-)</option>
                  <option value="traslado">Traslado entre almacenes</option>
                </select>
              </div>

              <div className={movType === 'traslado' ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''}>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {movType === 'traslado' ? 'Almacén Origen *' : 'Almacén *'}
                  </label>
                  <select
                    required
                    value={movWarehouseId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMovWarehouseId(val);
                      if (val === movDestWarehouseId) {
                        const alt = warehouses.find((w) => w.isActive && w.id !== val);
                        setMovDestWarehouseId(alt?.id ?? '');
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {accessibleWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name} ({w.branchCode})
                      </option>
                    ))}
                  </select>
                </div>

                {movType === 'traslado' && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Almacén Destino *</label>
                    <select
                      required
                      value={movDestWarehouseId}
                      onChange={(e) => setMovDestWarehouseId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      {warehouses
                        .filter((w) => w.isActive && w.id !== movWarehouseId)
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.code} — {w.name} ({w.branchCode})
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="relative">
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium text-slate-700">Producto *</label>
                  <span className="font-mono text-[11px] text-slate-500">
                    Stock en origen: <strong className="text-slate-900">{movCurrentOriginStock}</strong>
                  </span>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={movProductSearch}
                    onFocus={() => setMovPickerOpen(true)}
                    onBlur={() => window.setTimeout(() => setMovPickerOpen(false), 160)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMovProductSearch(val);
                      setMovProductId('');
                      setMovPickerOpen(true);
                    }}
                    placeholder="Buscar por nombre, SKU o código de barras..."
                    className="w-full pl-8 pr-8 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                  {movSearching ? (
                    <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
                  ) : movProductSearch ? (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setMovProductSearch('');
                        setMovProductId('');
                        setMovPickerOpen(true);
                      }}
                      className="text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>
                {movProductId && (
                  <p className="mt-1 text-[11px] text-emerald-700 font-medium">
                    Seleccionado: {productsById.get(movProductId)?.internalCode} — {productsById.get(movProductId)?.name}
                  </p>
                )}
                {movPickerOpen && (
                  <div className="absolute left-0 right-0 z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                    {movFilteredProducts.length === 0 ? (
                      <div className="px-3 py-3 text-slate-500 text-center">
                        {movSearching ? 'Buscando en catálogo...' : 'Sin coincidencias. Escribe al menos 2 letras para buscar en servidor.'}
                      </div>
                    ) : (
                      movFilteredProducts.map(({ product: p, stock }) => (
                        <button
                          key={p.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setMovProductId(p.id);
                            setMovProductSearch(`${p.internalCode} — ${p.name}`);
                            setMovCost(String(p.averageCost || p.purchasePrice || 0));
                            setMovPickerOpen(false);
                          }}
                          className={`w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer ${
                            movProductId === p.id ? 'bg-slate-100' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">{p.name}</p>
                            <p className="font-mono text-[10px] text-slate-500 truncate">
                              {p.internalCode}
                              {p.barcode ? ` · ${p.barcode}` : ''}
                            </p>
                          </div>
                          <span className="font-mono text-[11px] text-slate-600 shrink-0">
                            Stk: <strong className={stock > 0 ? 'text-slate-900' : 'text-red-600'}>{stock}</strong>
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className={movType === 'traslado' ? '' : 'grid grid-cols-1 sm:grid-cols-2 gap-3'}>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Cantidad *</label>
                  <input
                    type="number"
                    min="0.001"
                    max={movType === 'traslado' ? movCurrentOriginStock || undefined : undefined}
                    step="any"
                    required
                    value={movQty}
                    onChange={(e) => setMovQty(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                {movType !== 'traslado' && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Costo Unit. (S/)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={movCost}
                      onChange={(e) => setMovCost(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Referencia / Motivo <span className="text-slate-400 font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={movNotes}
                  onChange={(e) => setMovNotes(e.target.value)}
                  placeholder="Opcional: Ej. Reposición, conteo o nota interna"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMovModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Procesando...' : movType === 'traslado' ? 'Confirmar traslado' : 'Guardar movimiento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL RÁPIDO: TRASLADAR PRODUCTO */}
      {rowTransferBalance && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Trasladar producto entre almacenes</h2>
              <button type="button" onClick={() => setRowTransferBalance(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitRowTransfer} className="p-6 space-y-4 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <p className="font-semibold text-slate-900">{rowTransferBalance.productName}</p>
                <p className="font-mono text-[11px] text-slate-500">
                  {rowTransferBalance.productCode} · Origen: {rowTransferBalance.warehouseCode} ({rowTransferBalance.branchCode})
                </p>
                <p className="pt-1 text-slate-700">
                  Stock actual en origen:{' '}
                  <strong className="font-mono text-sm text-slate-900">{rowTransferBalance.quantity}</strong>
                </p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Almacén de destino *</label>
                <select
                  required
                  value={rowTrDestWarehouseId}
                  onChange={(e) => setRowTrDestWarehouseId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {warehouses
                    .filter((w) => w.isActive && w.id !== rowTransferBalance.warehouseId)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name} ({w.branchCode})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Cantidad a trasladar *</label>
                <input
                  type="number"
                  min="0.001"
                  max={rowTransferBalance.quantity}
                  step="any"
                  required
                  value={rowTrQty}
                  onChange={(e) => setRowTrQty(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Motivo del traslado <span className="text-slate-400 font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={rowTrNotes}
                  onChange={(e) => setRowTrNotes(e.target.value)}
                  placeholder="Opcional"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRowTransferBalance(null)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || rowTransferBalance.quantity <= 0}
                  className="px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Trasladando...' : 'Confirmar traslado'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL RÁPIDO: ELIMINAR / RETIRAR STOCK */}
      {rowRemoveBalance && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Retirar stock del almacén</h2>
              <button type="button" onClick={() => setRowRemoveBalance(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitRowRemove} className="p-6 space-y-4 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <p className="font-semibold text-slate-900">{rowRemoveBalance.productName}</p>
                <p className="font-mono text-[11px] text-slate-500">
                  {rowRemoveBalance.productCode} · {rowRemoveBalance.warehouseCode}
                </p>
                <p className="pt-1 text-slate-700">
                  Stock actual:{' '}
                  <strong className="font-mono text-sm text-slate-900">{rowRemoveBalance.quantity}</strong>
                </p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Cantidad a retirar *</label>
                <input
                  type="number"
                  min="0.001"
                  max={rowRemoveBalance.quantity}
                  step="any"
                  required
                  value={rowRemQty}
                  onChange={(e) => setRowRemQty(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Motivo <span className="text-slate-400 font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={rowRemNotes}
                  onChange={(e) => setRowRemNotes(e.target.value)}
                  placeholder="Opcional: Ej. Producto dañado, merma o salida"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRowRemoveBalance(null)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-medium text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Retirando...' : 'Confirmar retiro'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL RÁPIDO: AJUSTES DE STOCK REAL */}
      {rowAdjustBalance && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Ajustar stock real</h2>
              <button type="button" onClick={() => setRowAdjustBalance(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitRowAdjust} className="p-6 space-y-4 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <p className="font-semibold text-slate-900">{rowAdjustBalance.productName}</p>
                <p className="font-mono text-[11px] text-slate-500">
                  {rowAdjustBalance.productCode} · {rowAdjustBalance.warehouseCode}
                </p>
                <p className="pt-1 text-slate-700">
                  Stock actual en el sistema:{' '}
                  <strong className="font-mono text-sm text-slate-900">{rowAdjustBalance.quantity}</strong>
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium text-slate-700">Stock real físico *</label>
                  {Number.isFinite(Number(rowAdjRealStock)) && (
                    <span className="font-mono text-[11px] text-slate-600">
                      Diferencia:{' '}
                      <strong
                        className={
                          Number(rowAdjRealStock) - rowAdjustBalance.quantity > 0
                            ? 'text-emerald-700'
                            : Number(rowAdjRealStock) - rowAdjustBalance.quantity < 0
                              ? 'text-red-700'
                              : 'text-slate-500'
                        }
                      >
                        {Number(rowAdjRealStock) - rowAdjustBalance.quantity > 0 ? '+' : ''}
                        {Math.round((Number(rowAdjRealStock) - rowAdjustBalance.quantity) * 1000) / 1000}
                      </strong>
                    </span>
                  )}
                </div>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={rowAdjRealStock}
                  onChange={(e) => setRowAdjRealStock(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Motivo <span className="text-slate-400 font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={rowAdjNotes}
                  onChange={(e) => setRowAdjNotes(e.target.value)}
                  placeholder="Opcional: Ej. Ajuste de inventario físico"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRowAdjustBalance(null)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Actualizando...' : 'Actualizar stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL AJUSTE MASIVO MULTI-SELECCIÓN */}
      {bulkAdjustModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Ajustar stock real ({selectedBalancesList.length} seleccionados)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ingresa el stock físico real de cada producto para actualizar el sistema en un solo paso.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkAdjustModalOpen(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitBulkAdjust} className="p-6 space-y-4 overflow-y-auto text-xs">
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2 px-3">Almacén</th>
                      <th className="py-2 px-3">Producto</th>
                      <th className="py-2 px-3 text-right">Stock sistema</th>
                      <th className="py-2 px-3 text-right">Stock real</th>
                      <th className="py-2 px-3 text-right">Diferencia</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedBalancesList.map((bal) => {
                      const raw = bulkRealDrafts[bal.id] ?? String(bal.quantity);
                      const parsed = Number(raw);
                      const valid = Number.isFinite(parsed) && parsed >= 0;
                      const diff = valid ? Math.round((parsed - bal.quantity) * 1000) / 1000 : 0;
                      return (
                        <tr key={bal.id}>
                          <td className="py-2 px-3 font-mono text-slate-700">{bal.warehouseCode}</td>
                          <td className="py-2 px-3">
                            <p className="font-medium text-slate-900">{bal.productName}</p>
                            <p className="font-mono text-[11px] text-slate-500">{bal.productCode}</p>
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-700">{bal.quantity}</td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              required
                              value={raw}
                              onChange={(e) =>
                                setBulkRealDrafts((prev) => ({ ...prev, [bal.id]: e.target.value }))
                              }
                              className="w-24 px-2 py-1 text-right font-mono font-semibold border border-slate-300 rounded"
                            />
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-mono font-semibold ${
                              diff > 0 ? 'text-emerald-700' : diff < 0 ? 'text-red-700' : 'text-slate-400'
                            }`}
                          >
                            {valid ? `${diff > 0 ? '+' : ''}${diff}` : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Motivo general <span className="text-slate-400 font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={bulkAdjustNotes}
                  onChange={(e) => setBulkAdjustNotes(e.target.value)}
                  placeholder="Opcional: Ej. Regularización de stock físico"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBulkAdjustModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Aplicando...' : 'Aplicar ajustes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL NUEVA TRANSFERENCIA */}
      {transferModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Solicitar transferencia entre almacenes</h2>
              <button type="button" onClick={() => setTransferModalOpen(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitTransfer} className="p-6 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Almacén Origen *</label>
                  <select
                    required
                    value={trFromWarehouseId}
                    onChange={(e) => setTrFromWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {accessibleWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name} ({w.branchCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Almacén Destino *</label>
                  <select
                    required
                    value={trToWarehouseId}
                    onChange={(e) => setTrToWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {warehouses
                      .filter((w) => w.isActive && w.id !== trFromWarehouseId)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name} ({w.branchCode})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                <p className="font-medium text-slate-800">Agregar productos a trasladar</p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={trProductSearch}
                      onFocus={() => setTrPickerOpen(true)}
                      onBlur={() => window.setTimeout(() => setTrPickerOpen(false), 160)}
                      onChange={(e) => {
                        setTrProductSearch(e.target.value);
                        setTrPickProductId('');
                        setTrPickerOpen(true);
                      }}
                      placeholder="Buscar producto por nombre, SKU o barras..."
                      className="w-full pl-8 pr-8 py-2 border border-slate-300 rounded-lg bg-white"
                    />
                    {trSearching ? (
                      <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
                    ) : trProductSearch ? (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setTrProductSearch('');
                          setTrPickProductId('');
                          setTrPickerOpen(true);
                        }}
                        className="text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                    {trPickerOpen && (
                      <div className="absolute left-0 right-0 z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                        {trFilteredProducts.length === 0 ? (
                          <div className="px-3 py-3 text-slate-500 text-center">
                            {trSearching ? 'Buscando en catálogo...' : 'Sin coincidencias. Escribe al menos 2 letras para buscar en servidor.'}
                          </div>
                        ) : (
                          trFilteredProducts.map(({ product: p, stock }) => (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setTrPickProductId(p.id);
                                setTrProductSearch(`${p.internalCode} — ${p.name}`);
                                setTrPickerOpen(false);
                              }}
                              className={`w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer ${
                                trPickProductId === p.id ? 'bg-slate-100' : ''
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-slate-900 truncate">{p.name}</p>
                                <p className="font-mono text-[10px] text-slate-500 truncate">
                                  {p.internalCode}
                                  {p.barcode ? ` · ${p.barcode}` : ''}
                                </p>
                              </div>
                              <span className="font-mono text-[11px] text-slate-600 shrink-0">
                                Stk: <strong className={stock > 0 ? 'text-slate-900' : 'text-red-600'}>{stock}</strong>
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={trPickQty}
                    onChange={(e) => setTrPickQty(e.target.value)}
                    className="w-24 px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleAddTransferItem}
                    className="px-3.5 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer shrink-0"
                  >
                    Agregar
                  </button>
                </div>

                {trItems.length > 0 && (
                  <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-100">
                    {trItems.map((item) => (
                      <div key={item.productId} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono text-slate-500 mr-2">{item.productCode}</span>
                          <span className="font-medium text-slate-900">{item.productName}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono font-semibold text-slate-900">{item.quantity} und.</span>
                          <button
                            type="button"
                            onClick={() => setTrItems((prev) => prev.filter((i) => i.productId !== item.productId))}
                            className="text-red-600 hover:text-red-800 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Observaciones / Guía interna</label>
                <input
                  type="text"
                  value={trNotes}
                  onChange={(e) => setTrNotes(e.target.value)}
                  placeholder="Ej. Reposición fin de semana Segunda Sede"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTransferModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || trItems.length === 0}
                  className="px-4 py-2 font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Creando...' : 'Enviar solicitud'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
