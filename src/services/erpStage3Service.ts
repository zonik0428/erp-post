import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile, { type SheetData } from 'write-excel-file/browser';
import { db } from '../lib/firebase.ts';
import { notifyErpRefreshed } from '../lib/erpRefreshBus.ts';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors.ts';
import { isSafeStoredMediaPath } from '../lib/imageUtils.ts';
import {
  markPosCatalogCacheStale,
  removeProductsFromAllCachedCatalogs,
  upsertProductsInAllCachedCatalogs,
} from '../lib/posCatalogCache.ts';
import {
  matchesProductTokens,
  normalizeSearchText,
  scoreProductMatch,
  tokenizeSearchQuery,
} from '../lib/productSearch.ts';
import type {
  Branch,
  BranchProductConfig,
  Brand,
  Category,
  HeldOrder,
  InventoryBalance,
  InventoryMovement,
  InventoryMovementType,
  PriceHistoryEntry,
  Product,
  ProductPack,
  PurchaseRecord,
  SaleRecord,
  StockTransfer,
  StockTransferItem,
  Warehouse,
} from '../types/erp.ts';
import { recordAuditLog } from './erpStage1Service.ts';

function sanitizeDocId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 128);
}

function sanitizeSku(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, '-')
    .slice(0, 48);
}

function truncate(raw: string, max: number): string {
  return raw.trim().slice(0, max);
}

function nonNegNumber(val: unknown, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 1000) / 1000;
}

function nonNegInt(val: unknown, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.trunc(num);
}

function parseOptionalNumber(raw: string, fallback: number): number {
  if (raw.trim() === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 1000) / 1000;
}

function parseOptionalInt(raw: string, fallback: number): number {
  if (raw.trim() === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.trunc(num);
}

export function normalizeSafeImageUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (isSafeStoredMediaPath(trimmed)) {
    return trimmed;
  }
  if (/^data:image\//i.test(trimmed)) {
    throw new Error('Las imágenes deben subirse al servidor (Railway) y no guardarse como texto en la base de datos.');
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed.slice(0, 400);
    }
  } catch {
    // URL inválida
  }
  throw new Error('La imagen debe ser un archivo válido del equipo o una URL http(s)://');
}

function timestampToMs(value?: Timestamp | null): number {
  if (!value) return 0;
  try {
    return value.toMillis();
  } catch {
    return 0;
  }
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function compareProductNames(a: Product, b: Product): number {
  const an = a.nameLower || a.name.toLowerCase();
  const bn = b.nameLower || b.name.toLowerCase();
  return an < bn ? -1 : an > bn ? 1 : 0;
}

function normalizeLookupText(val: string): string {
  return val
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

export function matchWarehouseByInput(rawInput: string, warehouses: Warehouse[]): Warehouse | undefined {
  const norm = normalizeLookupText(rawInput);
  if (!norm) return undefined;
  const active = warehouses.filter((w) => w.isActive);
  if (active.length === 0) return undefined;

  const exactCode = active.find((w) => normalizeLookupText(w.code) === norm);
  if (exactCode) return exactCode;

  const compact = norm.replace(/[-_\s]/g, '');
  const compactCode = active.find(
    (w) => normalizeLookupText(w.code).replace(/[-_\s]/g, '') === compact
  );
  if (compactCode) return compactCode;

  const exactName = active.find((w) => normalizeLookupText(w.name) === norm);
  if (exactName) return exactName;

  const firstToken = norm.split(/\s*(?:—|-)\s*/)[0]?.trim() ?? '';
  if (firstToken) {
    const byToken = active.find((w) => normalizeLookupText(w.code) === firstToken);
    if (byToken) return byToken;
  }

  const startsWithCode = active.find((w) => {
    const wc = normalizeLookupText(w.code);
    return wc.length > 0 && (norm.startsWith(`${wc} `) || norm.startsWith(`${wc}-`) || norm.startsWith(`${wc}—`));
  });
  if (startsWithCode) return startsWithCode;

  const byBranch = active.filter((w) => normalizeLookupText(w.branchCode) === norm);
  if (byBranch.length > 0) {
    return byBranch.find((w) => w.isPrimary) ?? byBranch[0];
  }

  return undefined;
}

// ============================================================
// SUSCRIPCIONES EN TIEMPO REAL
// ============================================================

export function subscribeCategories(
  isAdminUser: boolean,
  onData: (items: Category[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'categories';
  const q = isAdminUser
    ? query(collection(db, path), limit(1000))
    : query(collection(db, path), where('isActive', '==', true), limit(1000));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Category, 'id'>) }));
      list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export function subscribeBrands(
  isAdminUser: boolean,
  onData: (items: Brand[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'brands';
  const q = isAdminUser
    ? query(collection(db, path), limit(1000))
    : query(collection(db, path), where('isActive', '==', true), limit(1000));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Brand, 'id'>) }));
      list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export function subscribeProducts(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: Product[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'products';
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');

  if (hasGlobalScope) {
    const q = query(collection(db, path), orderBy('nameLower', 'asc'), limit(1500));
    let isFirst = true;
    let debounceTimer: number | null = null;
    let latestList: Product[] = [];

    const unsub = onSnapshot(
      q,
      (snap) => {
        latestList = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }));
        latestList.sort(compareProductNames);
        if (isFirst) {
          isFirst = false;
          onData(latestList);
          return;
        }
        if (debounceTimer !== null) window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          debounceTimer = null;
          onData(latestList);
        }, 260);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (e) {
          onError(e instanceof Error ? e : new Error(String(e)));
        }
      }
    );

    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      unsub();
    };
  }

  // Consulta particionada para cumplir reglas de aislamiento por sede
  const globalMap = new Map<string, Product>();
  const branchMap = new Map<string, Product>();
  let isFirstEmit = true;
  let emitTimer: number | null = null;

  const flushMerged = () => {
    const merged = new Map<string, Product>([...globalMap, ...branchMap]);
    const list = Array.from(merged.values());
    list.sort(compareProductNames);
    onData(list);
  };

  const scheduleEmit = () => {
    if (isFirstEmit) {
      isFirstEmit = false;
      flushMerged();
      return;
    }
    if (emitTimer !== null) window.clearTimeout(emitTimer);
    emitTimer = window.setTimeout(() => {
      emitTimer = null;
      flushMerged();
    }, 260);
  };

  const unsubs: Unsubscribe[] = [];
  unsubs.push(
    onSnapshot(
      query(collection(db, path), where('isGlobal', '==', true), orderBy('nameLower', 'asc'), limit(1200)),
      (snap) => {
        globalMap.clear();
        snap.docs.forEach((d) => globalMap.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) }));
        scheduleEmit();
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (e) {
          onError(e instanceof Error ? e : new Error(String(e)));
        }
      }
    )
  );

  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (scopes.length > 0) {
    unsubs.push(
      onSnapshot(
        query(collection(db, path), where('exclusiveBranchCode', 'in', scopes), limit(400)),
        (snap) => {
          branchMap.clear();
          snap.docs.forEach((d) => branchMap.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) }));
          scheduleEmit();
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, path);
          } catch (e) {
            onError(e instanceof Error ? e : new Error(String(e)));
          }
        }
      )
    );
  }

  return () => {
    if (emitTimer !== null) window.clearTimeout(emitTimer);
    unsubs.forEach((u) => u());
  };
}

export function subscribeBranchProductConfigs(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: BranchProductConfig[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'branch_product_configs';
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobalScope && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobalScope
    ? query(collection(db, path), limit(1500))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(1500));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BranchProductConfig, 'id'>) }));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export function subscribePriceHistory(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: PriceHistoryEntry[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'price_history';
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  const scopes = ['GLOBAL', ...branchScope.filter((s) => s && s !== 'ALL')].slice(0, 10);

  const q = hasGlobalScope
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(200))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(200));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PriceHistoryEntry, 'id'>) }));
      list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export function subscribeInventoryBalances(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: InventoryBalance[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'inventory_balances';
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobalScope && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  if (hasGlobalScope || scopes.length === 1) {
    const q = hasGlobalScope
      ? query(collection(db, path), orderBy('productName', 'asc'), limit(2000))
      : query(collection(db, path), where('branchCode', '==', scopes[0]), orderBy('productName', 'asc'), limit(1200));

    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) }));
        list.sort((a, b) => {
          const an = a.productName.toLowerCase();
          const bn = b.productName.toLowerCase();
          return an < bn ? -1 : an > bn ? 1 : 0;
        });
        onData(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (e) {
          onError(e instanceof Error ? e : new Error(String(e)));
        }
      }
    );
  }

  // Consulta particionada por sede usando el índice existente (branchCode ASC, productName ASC)
  const branchMaps = new Map<string, Map<string, InventoryBalance>>();
  const emitMerged = () => {
    const merged = new Map<string, InventoryBalance>();
    branchMaps.forEach((m) => m.forEach((v, k) => merged.set(k, v)));
    const list = Array.from(merged.values());
    list.sort((a, b) => {
      const an = a.productName.toLowerCase();
      const bn = b.productName.toLowerCase();
      return an < bn ? -1 : an > bn ? 1 : 0;
    });
    onData(list);
  };
  const perBranchLimit = Math.max(200, Math.floor(1500 / scopes.length));
  const unsubs = scopes.map((bCode) => {
    const branchMap = new Map<string, InventoryBalance>();
    branchMaps.set(bCode, branchMap);
    return onSnapshot(
      query(collection(db, path), where('branchCode', '==', bCode), orderBy('productName', 'asc'), limit(perBranchLimit)),
      (snap) => {
        branchMap.clear();
        snap.docs.forEach((d) => branchMap.set(d.id, { id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) }));
        emitMerged();
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (e) {
          onError(e instanceof Error ? e : new Error(String(e)));
        }
      }
    );
  });

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeInventoryMovements(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: InventoryMovement[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'inventory_movements';
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobalScope && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  if (hasGlobalScope || scopes.length === 1) {
    const q = hasGlobalScope
      ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(150))
      : query(collection(db, path), where('branchCode', '==', scopes[0]), orderBy('createdAt', 'desc'), limit(150));

    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryMovement, 'id'>) }));
        list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
        onData(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (e) {
          onError(e instanceof Error ? e : new Error(String(e)));
        }
      }
    );
  }

  // Consulta particionada por sede usando el índice existente (branchCode ASC, createdAt DESC)
  // para asegurar que los movimientos más recientes de cada sede siempre aparezcan en el Kardex
  const branchMaps = new Map<string, Map<string, InventoryMovement>>();
  const emitMerged = () => {
    const merged = new Map<string, InventoryMovement>();
    branchMaps.forEach((m) => m.forEach((v, k) => merged.set(k, v)));
    const list = Array.from(merged.values());
    list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
    onData(list.slice(0, 200));
  };
  const perBranchLimit = Math.max(40, Math.floor(200 / scopes.length));
  const unsubs = scopes.map((bCode) => {
    const branchMap = new Map<string, InventoryMovement>();
    branchMaps.set(bCode, branchMap);
    return onSnapshot(
      query(collection(db, path), where('branchCode', '==', bCode), orderBy('createdAt', 'desc'), limit(perBranchLimit)),
      (snap) => {
        branchMap.clear();
        snap.docs.forEach((d) => branchMap.set(d.id, { id: d.id, ...(d.data() as Omit<InventoryMovement, 'id'>) }));
        emitMerged();
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (e) {
          onError(e instanceof Error ? e : new Error(String(e)));
        }
      }
    );
  });

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeStockTransfers(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: StockTransfer[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'stock_transfers';
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');

  if (hasGlobalScope) {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockTransfer, 'id'>) }));
        list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
        onData(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (e) {
          onError(e instanceof Error ? e : new Error(String(e)));
        }
      }
    );
  }

  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const fromMap = new Map<string, StockTransfer>();
  const toMap = new Map<string, StockTransfer>();
  const emitMerged = () => {
    const merged = new Map<string, StockTransfer>([...fromMap, ...toMap]);
    const list = Array.from(merged.values());
    list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
    onData(list);
  };

  const unsubs: Unsubscribe[] = [
    onSnapshot(
      query(collection(db, path), where('fromBranchCode', 'in', scopes), limit(150)),
      (snap) => {
        fromMap.clear();
        snap.docs.forEach((d) => fromMap.set(d.id, { id: d.id, ...(d.data() as Omit<StockTransfer, 'id'>) }));
        emitMerged();
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (e) {
          onError(e instanceof Error ? e : new Error(String(e)));
        }
      }
    ),
    onSnapshot(
      query(collection(db, path), where('toBranchCode', 'in', scopes), limit(150)),
      (snap) => {
        toMap.clear();
        snap.docs.forEach((d) => toMap.set(d.id, { id: d.id, ...(d.data() as Omit<StockTransfer, 'id'>) }));
        emitMerged();
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (e) {
          onError(e instanceof Error ? e : new Error(String(e)));
        }
      }
    ),
  ];

  return () => unsubs.forEach((u) => u());
}

export async function fetchCategoriesOnce(isAdminUser: boolean): Promise<Category[]> {
  const q = isAdminUser
    ? query(collection(db, 'categories'), limit(1000))
    : query(collection(db, 'categories'), where('isActive', '==', true), limit(1000));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Category, 'id'>) }));
  list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return list;
}

export async function fetchBrandsOnce(isAdminUser: boolean): Promise<Brand[]> {
  const q = isAdminUser
    ? query(collection(db, 'brands'), limit(1000))
    : query(collection(db, 'brands'), where('isActive', '==', true), limit(1000));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Brand, 'id'>) }));
  list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return list;
}

export async function fetchProductsOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 1500
): Promise<Product[]> {
  const path = 'products';
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobalScope && scopes.length === 0) return [];
  const safeLimit = Math.max(100, Math.min(2000, maxItems));
  if (hasGlobalScope) {
    const snap = await getDocs(
      query(collection(db, path), orderBy('nameLower', 'asc'), limit(safeLimit))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }));
  }
  const [globalSnap, branchSnap] = await Promise.all([
    getDocs(query(collection(db, path), where('isGlobal', '==', true), orderBy('nameLower', 'asc'), limit(1200))),
    getDocs(query(collection(db, path), where('exclusiveBranchCode', 'in', scopes), limit(400))),
  ]);
  const map = new Map<string, Product>();
  globalSnap.docs.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) }));
  branchSnap.docs.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) }));
  return Array.from(map.values()).sort((a, b) => {
    const an = (a.nameLower || a.name).toLowerCase();
    const bn = (b.nameLower || b.name).toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });
}

export async function fetchBranchProductConfigsOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 1500
): Promise<BranchProductConfig[]> {
  const path = 'branch_product_configs';
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobalScope && scopes.length === 0) return [];
  const safeLimit = Math.max(100, Math.min(2000, maxItems));
  const q = hasGlobalScope
    ? query(collection(db, path), limit(safeLimit))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(safeLimit));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BranchProductConfig, 'id'>) }));
}

export async function fetchInventoryBalancesOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 1500
): Promise<InventoryBalance[]> {
  const path = 'inventory_balances';
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobalScope && scopes.length === 0) return [];
  const safeLimit = Math.max(100, Math.min(2000, maxItems));
  if (hasGlobalScope || scopes.length === 1) {
    const q = hasGlobalScope
      ? query(collection(db, path), orderBy('productName', 'asc'), limit(safeLimit))
      : query(collection(db, path), where('branchCode', '==', scopes[0]), orderBy('productName', 'asc'), limit(Math.min(1200, safeLimit)));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) }))
      .sort((a, b) => {
        const an = a.productName.toLowerCase();
        const bn = b.productName.toLowerCase();
        return an < bn ? -1 : an > bn ? 1 : 0;
      });
  }
  const perBranch = Math.max(150, Math.floor(safeLimit / scopes.length));
  const snaps = await Promise.all(
    scopes.map((bCode) =>
      getDocs(query(collection(db, path), where('branchCode', '==', bCode), orderBy('productName', 'asc'), limit(perBranch)))
    )
  );
  const map = new Map<string, InventoryBalance>();
  snaps.forEach((snap) =>
    snap.docs.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) }))
  );
  return Array.from(map.values()).sort((a, b) => {
    const an = a.productName.toLowerCase();
    const bn = b.productName.toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });
}

export async function fetchPriceHistoryOnce(
  isAdminUser: boolean,
  branchScope: string[]
): Promise<PriceHistoryEntry[]> {
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  const scopes = ['GLOBAL', ...branchScope.filter((s) => s && s !== 'ALL')].slice(0, 10);
  const q = hasGlobalScope
    ? query(collection(db, 'price_history'), orderBy('createdAt', 'desc'), limit(200))
    : query(collection(db, 'price_history'), where('branchCode', 'in', scopes), limit(200));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PriceHistoryEntry, 'id'>) }));
  list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
  return list;
}

export async function fetchInventoryMovementsOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 150
): Promise<InventoryMovement[]> {
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobalScope && scopes.length === 0) return [];
  const safeLimit = Math.max(30, Math.min(300, maxItems));
  if (hasGlobalScope || scopes.length === 1) {
    const q = hasGlobalScope
      ? query(collection(db, 'inventory_movements'), orderBy('createdAt', 'desc'), limit(safeLimit))
      : query(
          collection(db, 'inventory_movements'),
          where('branchCode', '==', scopes[0]),
          orderBy('createdAt', 'desc'),
          limit(safeLimit)
        );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryMovement, 'id'>) }));
  }
  const perBranch = Math.max(30, Math.floor(safeLimit / scopes.length));
  const snaps = await Promise.all(
    scopes.map((bCode) =>
      getDocs(
        query(
          collection(db, 'inventory_movements'),
          where('branchCode', '==', bCode),
          orderBy('createdAt', 'desc'),
          limit(perBranch)
        )
      )
    )
  );
  const merged = new Map<string, InventoryMovement>();
  snaps.forEach((s) =>
    s.docs.forEach((d) => merged.set(d.id, { id: d.id, ...(d.data() as Omit<InventoryMovement, 'id'>) }))
  );
  return Array.from(merged.values())
    .sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt))
    .slice(0, safeLimit);
}

export async function fetchStockTransfersOnce(
  isAdminUser: boolean,
  branchScope: string[]
): Promise<StockTransfer[]> {
  const hasGlobalScope = isAdminUser || branchScope.includes('ALL');
  if (hasGlobalScope) {
    const snap = await getDocs(query(collection(db, 'stock_transfers'), orderBy('createdAt', 'desc'), limit(150)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockTransfer, 'id'>) }));
  }
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (scopes.length === 0) return [];
  const [fromSnap, toSnap] = await Promise.all([
    getDocs(query(collection(db, 'stock_transfers'), where('fromBranchCode', 'in', scopes), limit(100))),
    getDocs(query(collection(db, 'stock_transfers'), where('toBranchCode', 'in', scopes), limit(100))),
  ]);
  const merged = new Map<string, StockTransfer>();
  fromSnap.docs.forEach((d) => merged.set(d.id, { id: d.id, ...(d.data() as Omit<StockTransfer, 'id'>) }));
  toSnap.docs.forEach((d) => merged.set(d.id, { id: d.id, ...(d.data() as Omit<StockTransfer, 'id'>) }));
  return Array.from(merged.values()).sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
}

// ============================================================
// INICIALIZACIÓN EXPLÍCITA DE CATEGORÍAS Y MARCAS COMERCIALES
// ============================================================

export async function initializeBaseCategoriesAndBrands(
  actorUid: string,
  actorName: string
): Promise<boolean> {
  const existingCats = await getDocs(query(collection(db, 'categories'), limit(1)));
  if (!existingCats.empty) {
    return false;
  }

  try {
    const batch = writeBatch(db);
    const baseCategories = [
      { id: 'cat_hogar', name: 'Hogar y Cocina' },
      { id: 'cat_belleza', name: 'Belleza y Cuidado Personal' },
      { id: 'cat_tecnologia', name: 'Tecnología y Accesorios' },
      { id: 'cat_juguetes', name: 'Juguetes y Regalos' },
      { id: 'cat_navidad', name: 'Artículos Navideños' },
      { id: 'cat_otros', name: 'Otros Productos' },
    ];

    for (const c of baseCategories) {
      batch.set(doc(db, 'categories', c.id), {
        name: c.name,
        parentId: '',
        parentName: '',
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const baseBrands = [
      { id: 'brand_importado', name: 'Importado / Estándar' },
      { id: 'brand_veronica_select', name: 'Verónica Select' },
    ];

    for (const b of baseBrands) {
      batch.set(doc(db, 'brands', b.id), {
        name: b.name,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    await recordAuditLog({
      actorUid,
      actorName,
      module: 'productos',
      action: 'INIT_CATEGORIES_BRANDS',
      entityType: 'catalog_base',
      entityId: 'initial_categories_brands',
      branchCode: 'ALL',
      previousValues: {},
      newValues: { categories: baseCategories.length, brands: baseBrands.length },
      result: 'success',
      summary: 'Inicialización de 6 categorías comerciales y 2 marcas base del catálogo.',
    });

    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'categories');
  }
}

// ============================================================
// CATEGORÍAS Y MARCAS
// ============================================================

export async function saveCategory(params: {
  actorUid: string;
  actorName: string;
  existing: Category | null;
  name: string;
  parentId: string;
  parentName: string;
  isActive: boolean;
}): Promise<void> {
  const cleanName = truncate(params.name, 80);
  if (cleanName.length < 2) {
    throw new Error('El nombre de la categoría debe tener al menos 2 caracteres.');
  }
  const catId = params.existing ? params.existing.id : sanitizeDocId(`cat_${cleanName}`);
  const path = `categories/${catId}`;

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'categories', catId), {
        name: cleanName,
        parentId: truncate(params.parentId, 128),
        parentName: truncate(params.parentName, 80),
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'categories', catId), {
        name: cleanName,
        parentId: truncate(params.parentId, 128),
        parentName: truncate(params.parentName, 80),
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'productos',
      action: params.existing ? 'UPDATE_CATEGORY' : 'CREATE_CATEGORY',
      entityType: 'category',
      entityId: catId,
      branchCode: 'ALL',
      previousValues: params.existing ? { name: params.existing.name, isActive: params.existing.isActive } : {},
      newValues: { name: cleanName, isActive: params.isActive },
      result: 'success',
      summary: `${params.existing ? 'Actualización' : 'Creación'} de categoría "${cleanName}".`,
    });
    notifyErpRefreshed('catalog_meta');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveBrand(params: {
  actorUid: string;
  actorName: string;
  existing: Brand | null;
  name: string;
  isActive: boolean;
}): Promise<void> {
  const cleanName = truncate(params.name, 80);
  if (cleanName.length < 1) {
    throw new Error('Ingresa el nombre de la marca.');
  }
  const brandId = params.existing ? params.existing.id : sanitizeDocId(`brand_${cleanName}`);
  const path = `brands/${brandId}`;

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'brands', brandId), {
        name: cleanName,
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'brands', brandId), {
        name: cleanName,
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'productos',
      action: params.existing ? 'UPDATE_BRAND' : 'CREATE_BRAND',
      entityType: 'brand',
      entityId: brandId,
      branchCode: 'ALL',
      previousValues: params.existing ? { name: params.existing.name, isActive: params.existing.isActive } : {},
      newValues: { name: cleanName, isActive: params.isActive },
      result: 'success',
      summary: `${params.existing ? 'Actualización' : 'Creación'} de marca "${cleanName}".`,
    });
    notifyErpRefreshed('catalog_meta');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================
// PRODUCTOS E HISTORIAL DE PRECIOS
// ============================================================

export function computeNextCorrelativeSkuFromList(productsList: Product[]): string {
  let maxNum = 0;
  for (const p of productsList) {
    const match = /^PROD-(\d+)$/i.exec(p.internalCode.trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const next = maxNum + 1;
  return `PROD-${String(next).padStart(4, '0')}`;
}

export async function generateNextCorrelativeSku(knownProducts: Product[] = []): Promise<string> {
  let maxNum = 0;
  const scan = (code: string) => {
    const match = /^PROD-(\d+)$/i.exec(code.trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  };
  knownProducts.forEach((p) => scan(p.internalCode));

  try {
    const snap = await getDocs(
      query(
        collection(db, 'products'),
        where('internalCode', '>=', 'PROD-'),
        where('internalCode', '<=', 'PROD-\uf8ff'),
        limit(500)
      )
    );
    snap.docs.forEach((d) => {
      const data = d.data() as { internalCode?: string };
      if (data.internalCode) scan(data.internalCode);
    });
  } catch {
    // Fallback al listado en memoria o timestamp si la consulta filtrada no está disponible
  }

  let candidateNum = maxNum + 1;
  for (let i = 0; i < 15; i++) {
    const candidate = `PROD-${String(candidateNum).padStart(4, '0')}`;
    const candidateId = sanitizeDocId(`prod_${candidate}`);
    const existingDoc = await getDoc(doc(db, 'products', candidateId));
    if (!existingDoc.exists()) {
      return candidate;
    }
    candidateNum++;
  }
  return `PROD-${Date.now().toString().slice(-6)}`;
}

export interface SaveProductParams {
  actorUid: string;
  actorName: string;
  existing: Product | null;
  internalCode: string;
  barcode: string;
  name: string;
  description: string;
  categoryId: string;
  categoryName: string;
  subCategoryName: string;
  brandId: string;
  brandName: string;
  unitOfMeasure: string;
  imageUrl: string;
  purchasePrice: number;
  salePrice: number;
  wholesalePrice: number;
  extraPrices: Record<string, number>;
  variantsSummary: string[];
  minStockDefault: number;
  isGlobal: boolean;
  exclusiveBranchCode: string;
  isActive: boolean;
  priceChangeReason?: string;
  knownProducts?: Product[];
}

export async function saveProduct(params: SaveProductParams): Promise<Product> {
  const cleanCode = sanitizeSku(params.internalCode);
  if (cleanCode.length === 1) {
    throw new Error('Si ingresas un SKU manual, debe tener al menos 2 caracteres alfanuméricos.');
  }
  const cleanName = truncate(params.name, 160);
  if (cleanName.length < 2) {
    throw new Error('El nombre del producto debe tener al menos 2 caracteres.');
  }

  const safeImg = normalizeSafeImageUrl(params.imageUrl);
  const productId = params.existing
    ? params.existing.id
    : cleanCode
      ? sanitizeDocId(`prod_${cleanCode}`)
      : doc(collection(db, 'products')).id;
  const path = `products/${productId}`;

  const purchasePrice = nonNegNumber(params.purchasePrice);
  const salePrice = nonNegNumber(params.salePrice);
  const wholesalePrice = nonNegNumber(params.wholesalePrice);
  const minStockDefault = nonNegInt(params.minStockDefault);

  const extraPricesClean: Record<string, number> = {};
  Object.entries(params.extraPrices).slice(0, 10).forEach(([k, v]) => {
    const key = truncate(k, 40);
    const cleanVal = nonNegNumber(v);
    if (key && cleanVal > 0) extraPricesClean[key] = cleanVal;
  });

  const variantsClean = params.variantsSummary
    .map((v) => truncate(v, 64))
    .filter(Boolean)
    .slice(0, 15);

  const exclusiveCode = params.isGlobal ? '' : truncate(params.exclusiveBranchCode, 32);
  const effectiveCode = cleanCode || (params.existing ? params.existing.internalCode : '');
  const codeLabel = effectiveCode || cleanName;
  const averageCost = params.existing && params.existing.averageCost > 0 ? params.existing.averageCost : purchasePrice;

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'products', productId), {
        internalCode: effectiveCode,
        barcode: truncate(params.barcode, 64),
        name: cleanName,
        nameLower: cleanName.toLowerCase(),
        description: truncate(params.description, 500),
        categoryId: truncate(params.categoryId, 128),
        categoryName: truncate(params.categoryName, 80),
        subCategoryName: truncate(params.subCategoryName, 80),
        brandId: truncate(params.brandId, 128),
        brandName: truncate(params.brandName, 80),
        unitOfMeasure: truncate(params.unitOfMeasure || 'UND', 24),
        imageUrl: safeImg,
        purchasePrice,
        averageCost,
        salePrice,
        wholesalePrice,
        extraPrices: extraPricesClean,
        variantsSummary: variantsClean,
        minStockDefault,
        isGlobal: params.isGlobal,
        exclusiveBranchCode: exclusiveCode,
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });

      const priceChanged =
        params.existing.salePrice !== salePrice || params.existing.purchasePrice !== purchasePrice;

      if (priceChanged) {
        const histRef = doc(collection(db, 'price_history'));
        await setDoc(histRef, {
          productId,
          productCode: effectiveCode,
          productName: cleanName,
          branchCode: 'GLOBAL',
          previousSalePrice: params.existing.salePrice,
          newSalePrice: salePrice,
          previousPurchasePrice: params.existing.purchasePrice,
          newPurchasePrice: purchasePrice,
          actorUid: params.actorUid,
          actorName: truncate(params.actorName, 120),
          reason: truncate(params.priceChangeReason || 'Actualización desde ficha de producto', 200),
          createdAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(doc(db, 'products', productId), {
        internalCode: cleanCode,
        barcode: truncate(params.barcode, 64),
        name: cleanName,
        nameLower: cleanName.toLowerCase(),
        description: truncate(params.description, 500),
        categoryId: truncate(params.categoryId, 128),
        categoryName: truncate(params.categoryName, 80),
        subCategoryName: truncate(params.subCategoryName, 80),
        brandId: truncate(params.brandId, 128),
        brandName: truncate(params.brandName, 80),
        unitOfMeasure: truncate(params.unitOfMeasure || 'UND', 24),
        imageUrl: safeImg,
        purchasePrice,
        averageCost: purchasePrice,
        salePrice,
        wholesalePrice,
        extraPrices: extraPricesClean,
        variantsSummary: variantsClean,
        minStockDefault,
        isGlobal: params.isGlobal,
        exclusiveBranchCode: exclusiveCode,
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const histRef = doc(collection(db, 'price_history'));
      await setDoc(histRef, {
        productId,
        productCode: cleanCode,
        productName: cleanName,
        branchCode: 'GLOBAL',
        previousSalePrice: 0,
        newSalePrice: salePrice,
        previousPurchasePrice: 0,
        newPurchasePrice: purchasePrice,
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        reason: 'Precio inicial de alta de producto',
        createdAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'productos',
      action: params.existing ? 'UPDATE_PRODUCT' : 'CREATE_PRODUCT',
      entityType: 'product',
      entityId: productId,
      branchCode: params.isGlobal ? 'ALL' : exclusiveCode || 'ALL',
      previousValues: params.existing
        ? {
            salePrice: params.existing.salePrice,
            purchasePrice: params.existing.purchasePrice,
            isActive: params.existing.isActive,
          }
        : {},
      newValues: {
        internalCode: effectiveCode,
        name: cleanName,
        salePrice,
        purchasePrice,
        isActive: params.isActive,
      },
      result: 'success',
      summary: `${params.existing ? 'Edición' : 'Alta'} de producto ${codeLabel}${effectiveCode ? ` — ${cleanName}` : ''}.`,
    });

    const savedProduct: Product = {
      id: productId,
      internalCode: effectiveCode,
      barcode: truncate(params.barcode, 64),
      name: cleanName,
      nameLower: cleanName.toLowerCase(),
      description: truncate(params.description, 500),
      categoryId: truncate(params.categoryId, 128),
      categoryName: truncate(params.categoryName, 80),
      subCategoryName: truncate(params.subCategoryName, 80),
      brandId: truncate(params.brandId, 128),
      brandName: truncate(params.brandName, 80),
      unitOfMeasure: truncate(params.unitOfMeasure || 'UND', 24),
      imageUrl: safeImg,
      purchasePrice,
      averageCost,
      salePrice,
      wholesalePrice,
      extraPrices: extraPricesClean,
      variantsSummary: variantsClean,
      minStockDefault,
      isGlobal: params.isGlobal,
      exclusiveBranchCode: exclusiveCode,
      isActive: params.isActive,
      ...(typeof params.existing?.isPosFavorite === 'boolean'
        ? { isPosFavorite: params.existing.isPosFavorite }
        : {}),
    };

    markPosCatalogCacheStale();
    void bumpCatalogVersionSeal(params.actorUid);
    await upsertProductsInAllCachedCatalogs([savedProduct]);
    notifyErpRefreshed('products');

    return savedProduct;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function batchSetProductsActive(params: {
  actorUid: string;
  actorName: string;
  products: Product[];
  isActive: boolean;
}): Promise<number> {
  if (params.products.length === 0) return 0;

  try {
    let updatedCount = 0;
    let batch = writeBatch(db);
    let ops = 0;

    for (const prod of params.products) {
      if (prod.isActive === params.isActive) continue;
      batch.update(doc(db, 'products', prod.id), {
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });
      ops++;
      updatedCount++;
      if (ops >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }

    if (ops > 0) {
      await batch.commit();
    }

    if (updatedCount > 0) {
      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'productos',
        action: params.isActive ? 'BATCH_ENABLE_PRODUCTS' : 'BATCH_DISABLE_PRODUCTS',
        entityType: 'product_batch',
        entityId: `status_${Date.now()}`,
        branchCode: 'ALL',
        previousValues: { isActive: !params.isActive },
        newValues: { isActive: params.isActive, count: updatedCount },
        result: 'success',
        summary: `${params.isActive ? 'Habilitación' : 'Inhabilitación'} masiva de ${updatedCount} producto(s).`,
      });
      markPosCatalogCacheStale();
      void bumpCatalogVersionSeal(params.actorUid);
      const updatedProducts = params.products
        .filter((p) => p.isActive !== params.isActive)
        .map((p) => ({ ...p, isActive: params.isActive }));
      await upsertProductsInAllCachedCatalogs(updatedProducts);
      notifyErpRefreshed('products');
    }

    return updatedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products');
  }
}

export interface BatchDeleteProductsResult {
  deletedIds: string[];
  deletedNames: string[];
  blocked: { product: Product; reason: string }[];
}

export async function batchDeleteUnusedProducts(params: {
  actorUid: string;
  actorName: string;
  isAdminUser: boolean;
  branchScope: string[];
  products: Product[];
  productPacks?: ProductPack[];
}): Promise<BatchDeleteProductsResult> {
  if (params.products.length === 0) {
    return { deletedIds: [], deletedNames: [], blocked: [] };
  }

  const targetIds = new Set(params.products.map((p) => p.id));
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  const usedInSales = new Set<string>();
  const usedInPurchases = new Set<string>();
  const usedInHeldOrders = new Set<string>();
  const usedInPacks = new Set<string>();
  const stockQtyByProductId = new Map<string, number>();
  const zeroBalanceIdsByProductId = new Map<string, string[]>();
  const configIdsByProductId = new Map<string, string[]>();

  try {
    // 1. Verificar ventas registradas (sales)
    const scanSalesBranch = async (branchCode: string | null) => {
      let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
      let scanned = 0;
      while (scanned < 5000) {
        const constraints: QueryConstraint[] = [];
        if (branchCode) constraints.push(where('branchCode', '==', branchCode));
        constraints.push(orderBy('createdAt', 'desc'));
        if (cursor) constraints.push(startAfter(cursor));
        constraints.push(limit(500));
        const snap = await getDocs(query(collection(db, 'sales'), ...constraints));
        snap.docs.forEach((d) => {
          const data = d.data() as Partial<SaleRecord>;
          if (Array.isArray(data.items)) {
            for (const item of data.items) {
              if (item.productId && targetIds.has(item.productId)) {
                usedInSales.add(item.productId);
              }
            }
          }
        });
        scanned += snap.docs.length;
        if (snap.docs.length < 500) break;
        cursor = snap.docs[snap.docs.length - 1] ?? null;
        if (!cursor) break;
      }
    };

    if (hasGlobal) {
      await scanSalesBranch(null);
    } else {
      await Promise.all(scopes.map((b) => scanSalesBranch(b)));
    }

    // 2. Verificar movimientos de kardex (venta_pos / compra)
    if (hasGlobal) {
      await Promise.all(
        params.products.map(async (p) => {
          const movSnap = await getDocs(
            query(collection(db, 'inventory_movements'), where('productId', '==', p.id), limit(20))
          );
          movSnap.docs.forEach((d) => {
            const mov = d.data() as Partial<InventoryMovement>;
            if (mov.referenceType === 'venta_pos') usedInSales.add(p.id);
            else if (mov.referenceType === 'compra') usedInPurchases.add(p.id);
          });
        })
      );
    } else if (scopes.length > 0) {
      const movSnap = await getDocs(
        query(collection(db, 'inventory_movements'), where('branchCode', 'in', scopes), orderBy('createdAt', 'desc'), limit(1500))
      );
      movSnap.docs.forEach((d) => {
        const mov = d.data() as Partial<InventoryMovement>;
        if (!mov.productId || !targetIds.has(mov.productId)) return;
        if (mov.referenceType === 'venta_pos') usedInSales.add(mov.productId);
        else if (mov.referenceType === 'compra') usedInPurchases.add(mov.productId);
      });
    }

    // 3. Verificar compras registradas (si el usuario tiene permiso de compras)
    try {
      const purSnap = hasGlobal
        ? await getDocs(query(collection(db, 'purchases'), limit(1500)))
        : scopes.length > 0
          ? await getDocs(query(collection(db, 'purchases'), where('branchCode', 'in', scopes), limit(1500)))
          : null;
      purSnap?.docs.forEach((d) => {
        const pur = d.data() as Partial<PurchaseRecord>;
        if (Array.isArray(pur.items)) {
          for (const it of pur.items) {
            if (it.productId && targetIds.has(it.productId)) {
              usedInPurchases.add(it.productId);
            }
          }
        }
      });
    } catch {
      // Si el rol no tiene lectura en compras, la verificación por kardex arriba ya cubre las entradas por compra
    }

    // 4. Verificar pedidos en espera / proformas / adelantos pendientes
    const heldSnap = hasGlobal
      ? await getDocs(query(collection(db, 'held_orders'), where('status', '==', 'pending'), limit(500)))
      : scopes.length > 0
        ? await getDocs(query(collection(db, 'held_orders'), where('branchCode', 'in', scopes), limit(500)))
        : null;
    heldSnap?.docs.forEach((d) => {
      const ho = d.data() as Partial<HeldOrder>;
      if (ho.status !== 'pending') return;
      if (Array.isArray(ho.items)) {
        for (const it of ho.items) {
          if (it.productId && targetIds.has(it.productId)) usedInHeldOrders.add(it.productId);
        }
      }
      if (Array.isArray(ho.reservedItems)) {
        for (const ri of ho.reservedItems) {
          if (ri.productId && targetIds.has(ri.productId)) usedInHeldOrders.add(ri.productId);
        }
      }
    });

    // 5. Verificar packs / promociones
    (params.productPacks || []).forEach((pack) => {
      for (const comp of pack.items) {
        if (comp.productId && targetIds.has(comp.productId)) usedInPacks.add(comp.productId);
      }
    });
    if (hasGlobal) {
      try {
        const packsSnap = await getDocs(query(collection(db, 'product_packs'), limit(300)));
        packsSnap.docs.forEach((d) => {
          const pk = d.data() as Partial<ProductPack>;
          if (Array.isArray(pk.items)) {
            for (const comp of pk.items) {
              if (comp.productId && targetIds.has(comp.productId)) usedInPacks.add(comp.productId);
            }
          }
        });
      } catch {
        // fallback con los packs cargados en sesión
      }
    }

    // 6. Verificar saldos en almacén y configuraciones por sede
    if (hasGlobal) {
      await Promise.all(
        params.products.map(async (p) => {
          const [balSnap, cfgSnap] = await Promise.all([
            getDocs(query(collection(db, 'inventory_balances'), where('productId', '==', p.id), limit(50))),
            getDocs(query(collection(db, 'branch_product_configs'), where('productId', '==', p.id), limit(50))),
          ]);
          let totalStock = 0;
          const zeroBalIds: string[] = [];
          balSnap.docs.forEach((d) => {
            const bal = d.data() as Partial<InventoryBalance>;
            const qty = Number(bal.quantity) || 0;
            const res = Number(bal.reservedQuantity) || 0;
            if (qty !== 0 || res !== 0) {
              totalStock += Math.abs(qty) + Math.abs(res);
            } else {
              zeroBalIds.push(d.id);
            }
          });
          if (totalStock > 0) stockQtyByProductId.set(p.id, totalStock);
          if (zeroBalIds.length > 0) zeroBalanceIdsByProductId.set(p.id, zeroBalIds);
          if (cfgSnap.docs.length > 0) {
            configIdsByProductId.set(p.id, cfgSnap.docs.map((d) => d.id));
          }
        })
      );
    } else if (scopes.length > 0) {
      const [balSnap, cfgSnap] = await Promise.all([
        getDocs(query(collection(db, 'inventory_balances'), where('branchCode', 'in', scopes), limit(2000))),
        getDocs(query(collection(db, 'branch_product_configs'), where('branchCode', 'in', scopes), limit(2000))),
      ]);
      balSnap.docs.forEach((d) => {
        const bal = d.data() as Partial<InventoryBalance>;
        if (!bal.productId || !targetIds.has(bal.productId)) return;
        const qty = Number(bal.quantity) || 0;
        const res = Number(bal.reservedQuantity) || 0;
        if (qty !== 0 || res !== 0) {
          stockQtyByProductId.set(bal.productId, (stockQtyByProductId.get(bal.productId) || 0) + Math.abs(qty) + Math.abs(res));
        } else {
          const list = zeroBalanceIdsByProductId.get(bal.productId) || [];
          list.push(d.id);
          zeroBalanceIdsByProductId.set(bal.productId, list);
        }
      });
      cfgSnap.docs.forEach((d) => {
        const cfg = d.data() as Partial<BranchProductConfig>;
        if (!cfg.productId || !targetIds.has(cfg.productId)) return;
        const list = configIdsByProductId.get(cfg.productId) || [];
        list.push(d.id);
        configIdsByProductId.set(cfg.productId, list);
      });
    }

    const deletable: Product[] = [];
    const blocked: { product: Product; reason: string }[] = [];

    for (const p of params.products) {
      if (usedInSales.has(p.id)) {
        blocked.push({ product: p, reason: 'Ya tiene ventas registradas (usa Inhabilitar)' });
      } else if (usedInPurchases.has(p.id)) {
        blocked.push({ product: p, reason: 'Tiene compras registradas (usa Inhabilitar)' });
      } else if (usedInHeldOrders.has(p.id)) {
        blocked.push({ product: p, reason: 'Está en un pedido en espera o proforma pendiente' });
      } else if (usedInPacks.has(p.id)) {
        blocked.push({ product: p, reason: 'Forma parte de un Pack / Promoción' });
      } else if ((stockQtyByProductId.get(p.id) || 0) > 0) {
        blocked.push({
          product: p,
          reason: `Tiene stock en almacén (${stockQtyByProductId.get(p.id)} und.); ajústalo a 0 o usa Inhabilitar`,
        });
      } else {
        deletable.push(p);
      }
    }

    const deletedIds: string[] = [];
    const deletedNames: string[] = [];
    let batch = writeBatch(db);
    let ops = 0;

    const flushIfNeeded = async () => {
      if (ops >= 350) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    };

    for (const p of deletable) {
      batch.delete(doc(db, 'products', p.id));
      ops++;
      await flushIfNeeded();

      for (const cfgId of configIdsByProductId.get(p.id) || []) {
        batch.delete(doc(db, 'branch_product_configs', cfgId));
        ops++;
        await flushIfNeeded();
      }
      for (const balId of zeroBalanceIdsByProductId.get(p.id) || []) {
        batch.delete(doc(db, 'inventory_balances', balId));
        ops++;
        await flushIfNeeded();
      }

      deletedIds.push(p.id);
      deletedNames.push(p.name);
    }

    if (ops > 0) {
      await batch.commit();
    }

    if (deletedIds.length > 0) {
      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'productos',
        action: 'DELETE_UNUSED_PRODUCTS',
        entityType: 'product_batch',
        entityId: `del_${Date.now()}`,
        branchCode: 'ALL',
        previousValues: { deletedNames: deletedNames.slice(0, 15) },
        newValues: { deletedCount: deletedIds.length, blockedCount: blocked.length },
        result: 'success',
        summary: `Eliminación segura de ${deletedIds.length} producto(s) nuevos sin ventas (${blocked.length} protegidos).`,
      });
      markPosCatalogCacheStale();
      void bumpCatalogVersionSeal(params.actorUid);
      await removeProductsFromAllCachedCatalogs(deletedIds);
      notifyErpRefreshed('products');
    }

    return { deletedIds, deletedNames, blocked };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'products');
  }
}

export interface BulkLotDeleteProgress {
  phase: 'scanning' | 'cleaning_stock' | 'deleting';
  phaseLabel: string;
  scannedProducts: number;
  deletableCount: number;
  blockedCount: number;
  deletedCount: number;
  totalToDelete: number;
}

export async function deleteCatalogProductsBatchChunked(params: {
  actorUid: string;
  actorName: string;
  isAdminUser: boolean;
  branchScope: string[];
  productPacks?: ProductPack[];
  clearUnusedStock?: boolean;
  filterPredicate?: (p: Product) => boolean;
  shouldPauseRef?: { current: boolean };
  onProgress?: (progress: BulkLotDeleteProgress) => void;
}): Promise<BatchDeleteProductsResult & { paused: boolean }> {
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    return { deletedIds: [], deletedNames: [], blocked: [], paused: false };
  }

  const usedInSales = new Set<string>();
  const usedInPurchases = new Set<string>();
  const usedInHeldOrders = new Set<string>();
  const usedInPacks = new Set<string>();
  const stockQtyByProductId = new Map<string, number>();
  const zeroBalanceIdsByProductId = new Map<string, string[]>();
  const nonZeroBalanceIdsByProductId = new Map<string, string[]>();
  const configIdsByProductId = new Map<string, string[]>();

  params.onProgress?.({
    phase: 'scanning',
    phaseLabel: 'Verificando historial de ventas, compras y almacenes...',
    scannedProducts: 0,
    deletableCount: 0,
    blockedCount: 0,
    deletedCount: 0,
    totalToDelete: 0,
  });
  await yieldToMainThread();

  try {
    // 1. Escanear ventas una sola vez
    const scanSalesBranch = async (branchCode: string | null) => {
      let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
      let scanned = 0;
      while (scanned < 10000) {
        const constraints: QueryConstraint[] = [];
        if (branchCode) constraints.push(where('branchCode', '==', branchCode));
        constraints.push(orderBy('createdAt', 'desc'));
        if (cursor) constraints.push(startAfter(cursor));
        constraints.push(limit(500));
        const snap = await getDocs(query(collection(db, 'sales'), ...constraints));
        snap.docs.forEach((d) => {
          const data = d.data() as Partial<SaleRecord>;
          if (Array.isArray(data.items)) {
            for (const item of data.items) {
              if (item.productId) usedInSales.add(item.productId);
            }
          }
        });
        scanned += snap.docs.length;
        if (snap.docs.length < 500) break;
        cursor = snap.docs[snap.docs.length - 1] ?? null;
        if (!cursor) break;
      }
    };

    if (hasGlobal) {
      await scanSalesBranch(null);
    } else {
      await Promise.all(scopes.map((b) => scanSalesBranch(b)));
    }

    // 2. Escanear movimientos Kárdex por páginas (venta_pos / compra)
    const scanMovementsBranch = async (branchCode: string | null) => {
      let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
      let scanned = 0;
      while (scanned < 25000) {
        const constraints: QueryConstraint[] = [];
        if (branchCode) constraints.push(where('branchCode', '==', branchCode));
        constraints.push(orderBy('createdAt', 'desc'));
        if (cursor) constraints.push(startAfter(cursor));
        constraints.push(limit(1000));
        const snap = await getDocs(query(collection(db, 'inventory_movements'), ...constraints));
        snap.docs.forEach((d) => {
          const mov = d.data() as Partial<InventoryMovement>;
          if (!mov.productId) return;
          if (mov.referenceType === 'venta_pos') usedInSales.add(mov.productId);
          else if (mov.referenceType === 'compra') usedInPurchases.add(mov.productId);
        });
        scanned += snap.docs.length;
        if (snap.docs.length < 1000) break;
        cursor = snap.docs[snap.docs.length - 1] ?? null;
        if (!cursor) break;
      }
    };

    if (hasGlobal) {
      await scanMovementsBranch(null);
    } else {
      await Promise.all(scopes.map((b) => scanMovementsBranch(b)));
    }

    // 3. Escanear compras (opcional si tiene permiso de lectura)
    try {
      const scanPurchasesBranch = async (branchCode: string | null) => {
        let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
        let scanned = 0;
        while (scanned < 10000) {
          const constraints: QueryConstraint[] = [];
          if (branchCode) constraints.push(where('branchCode', '==', branchCode));
          constraints.push(orderBy('createdAt', 'desc'));
          if (cursor) constraints.push(startAfter(cursor));
          constraints.push(limit(500));
          const snap = await getDocs(query(collection(db, 'purchases'), ...constraints));
          snap.docs.forEach((d) => {
            const pur = d.data() as Partial<PurchaseRecord>;
            if (Array.isArray(pur.items)) {
              for (const it of pur.items) {
                if (it.productId) usedInPurchases.add(it.productId);
              }
            }
          });
          scanned += snap.docs.length;
          if (snap.docs.length < 500) break;
          cursor = snap.docs[snap.docs.length - 1] ?? null;
          if (!cursor) break;
        }
      };

      if (hasGlobal) {
        await scanPurchasesBranch(null);
      } else {
        await Promise.all(scopes.map((b) => scanPurchasesBranch(b)));
      }
    } catch {
      // Kárdex ya protege compras registradas
    }

    // 4. Pedidos en espera y packs
    const heldSnap = hasGlobal
      ? await getDocs(query(collection(db, 'held_orders'), where('status', '==', 'pending'), limit(500)))
      : await getDocs(query(collection(db, 'held_orders'), where('branchCode', 'in', scopes), limit(500)));
    heldSnap.docs.forEach((d) => {
      const ho = d.data() as Partial<HeldOrder>;
      if (ho.status !== 'pending') return;
      if (Array.isArray(ho.items)) {
        for (const it of ho.items) {
          if (it.productId) usedInHeldOrders.add(it.productId);
        }
      }
      if (Array.isArray(ho.reservedItems)) {
        for (const ri of ho.reservedItems) {
          if (ri.productId) usedInHeldOrders.add(ri.productId);
        }
      }
    });

    (params.productPacks || []).forEach((pack) => {
      for (const comp of pack.items) {
        if (comp.productId) usedInPacks.add(comp.productId);
      }
    });
    if (hasGlobal) {
      try {
        const packsSnap = await getDocs(query(collection(db, 'product_packs'), limit(500)));
        packsSnap.docs.forEach((d) => {
          const pk = d.data() as Partial<ProductPack>;
          if (Array.isArray(pk.items)) {
            for (const comp of pk.items) {
              if (comp.productId) usedInPacks.add(comp.productId);
            }
          }
        });
      } catch {
        // fallback con packs cargados
      }
    }

    // 5. Escanear todos los saldos de almacén en páginas (1 query por cada 1000 saldos)
    const collectBalanceDoc = (id: string, bal: Partial<InventoryBalance>) => {
      if (!bal.productId) return;
      const qty = Number(bal.quantity) || 0;
      const res = Number(bal.reservedQuantity) || 0;
      if (qty !== 0 || res !== 0) {
        stockQtyByProductId.set(
          bal.productId,
          (stockQtyByProductId.get(bal.productId) || 0) + Math.abs(qty) + Math.abs(res)
        );
        const nzList = nonZeroBalanceIdsByProductId.get(bal.productId) || [];
        nzList.push(id);
        nonZeroBalanceIdsByProductId.set(bal.productId, nzList);
      } else {
        const zList = zeroBalanceIdsByProductId.get(bal.productId) || [];
        zList.push(id);
        zeroBalanceIdsByProductId.set(bal.productId, zList);
      }
    };

    if (hasGlobal) {
      const balRes = await fetchPaginatedQueryDocs<{ id: string; data: Partial<InventoryBalance> }>({
        path: 'inventory_balances',
        baseConstraints: [],
        orderField: 'productName',
        pageSize: 1000,
        maxDocs: 30000,
        mapDoc: (id, data) => ({ id, data: data as Partial<InventoryBalance> }),
      });
      balRes.items.forEach((it) => collectBalanceDoc(it.id, it.data));
    } else {
      for (const bCode of scopes) {
        const balRes = await fetchPaginatedQueryDocs<{ id: string; data: Partial<InventoryBalance> }>({
          path: 'inventory_balances',
          baseConstraints: [where('branchCode', '==', bCode)],
          orderField: 'productName',
          pageSize: 1000,
          maxDocs: 20000,
          mapDoc: (id, data) => ({ id, data: data as Partial<InventoryBalance> }),
        });
        balRes.items.forEach((it) => collectBalanceDoc(it.id, it.data));
      }
    }

    // 6. Configuraciones por sede
    if (hasGlobal) {
      const cfgSnap = await getDocs(query(collection(db, 'branch_product_configs'), limit(3000)));
      cfgSnap.docs.forEach((d) => {
        const cfg = d.data() as Partial<BranchProductConfig>;
        if (!cfg.productId) return;
        const list = configIdsByProductId.get(cfg.productId) || [];
        list.push(d.id);
        configIdsByProductId.set(cfg.productId, list);
      });
    } else {
      const cfgSnap = await getDocs(
        query(collection(db, 'branch_product_configs'), where('branchCode', 'in', scopes), limit(3000))
      );
      cfgSnap.docs.forEach((d) => {
        const cfg = d.data() as Partial<BranchProductConfig>;
        if (!cfg.productId) return;
        const list = configIdsByProductId.get(cfg.productId) || [];
        list.push(d.id);
        configIdsByProductId.set(cfg.productId, list);
      });
    }

    // 7. Cargar todo el catálogo de productos paginado
    params.onProgress?.({
      phase: 'scanning',
      phaseLabel: 'Cargando lista completa de productos para depuración...',
      scannedProducts: 0,
      deletableCount: 0,
      blockedCount: 0,
      deletedCount: 0,
      totalToDelete: 0,
    });
    await yieldToMainThread();

    const productsMap = new Map<string, Product>();
    if (hasGlobal) {
      const prodRes = await fetchPaginatedQueryDocs<Product>({
        path: 'products',
        baseConstraints: [],
        orderField: 'nameLower',
        pageSize: 1000,
        maxDocs: 25000,
        mapDoc: (id, data) => ({ id, ...(data as Omit<Product, 'id'>) }),
      });
      prodRes.items.forEach((p) => productsMap.set(p.id, p));
    } else {
      const globalProdRes = await fetchPaginatedQueryDocs<Product>({
        path: 'products',
        baseConstraints: [where('isGlobal', '==', true)],
        orderField: 'nameLower',
        pageSize: 1000,
        maxDocs: 25000,
        mapDoc: (id, data) => ({ id, ...(data as Omit<Product, 'id'>) }),
      });
      globalProdRes.items.forEach((p) => productsMap.set(p.id, p));

      for (const bCode of scopes) {
        const brProdRes = await fetchPaginatedQueryDocs<Product>({
          path: 'products',
          baseConstraints: [where('exclusiveBranchCode', '==', bCode)],
          orderField: 'nameLower',
          pageSize: 1000,
          maxDocs: 25000,
          mapDoc: (id, data) => ({ id, ...(data as Omit<Product, 'id'>) }),
        });
        brProdRes.items.forEach((p) => productsMap.set(p.id, p));
      }
    }

    const allProducts = Array.from(productsMap.values());
    const targetProducts = params.filterPredicate
      ? allProducts.filter(params.filterPredicate)
      : allProducts;

    const deletable: Product[] = [];
    const blocked: { product: Product; reason: string }[] = [];
    const nonZeroIdsToZero: string[] = [];

    for (const p of targetProducts) {
      if (usedInSales.has(p.id)) {
        blocked.push({ product: p, reason: 'Ya tiene ventas registradas (usa Inhabilitar)' });
      } else if (usedInPurchases.has(p.id)) {
        blocked.push({ product: p, reason: 'Tiene compras registradas (usa Inhabilitar)' });
      } else if (usedInHeldOrders.has(p.id)) {
        blocked.push({ product: p, reason: 'Está en un pedido en espera o proforma pendiente' });
      } else if (usedInPacks.has(p.id)) {
        blocked.push({ product: p, reason: 'Forma parte de un Pack / Promoción' });
      } else if (!params.clearUnusedStock && (stockQtyByProductId.get(p.id) || 0) > 0) {
        blocked.push({
          product: p,
          reason: `Tiene stock en almacén (${stockQtyByProductId.get(p.id)} und.); activa "Incluir productos con stock sin ventas/compras" o ajústalo a 0`,
        });
      } else {
        deletable.push(p);
        if (params.clearUnusedStock) {
          for (const nzId of nonZeroBalanceIdsByProductId.get(p.id) || []) {
            nonZeroIdsToZero.push(nzId);
          }
        }
      }
    }

    // 8. Si el usuario autorizó limpiar saldos sin ventas/compras, poner en 0 primero (requisito de reglas para poder eliminar balance)
    if (params.clearUnusedStock && nonZeroIdsToZero.length > 0) {
      params.onProgress?.({
        phase: 'cleaning_stock',
        phaseLabel: `Limpiando ${nonZeroIdsToZero.length.toLocaleString('es-PE')} saldo(s) en almacén...`,
        scannedProducts: targetProducts.length,
        deletableCount: deletable.length,
        blockedCount: blocked.length,
        deletedCount: 0,
        totalToDelete: deletable.length,
      });
      await yieldToMainThread();

      let zeroBatch = writeBatch(db);
      let zOps = 0;
      for (const balId of nonZeroIdsToZero) {
        if (params.shouldPauseRef?.current) break;
        zeroBatch.update(doc(db, 'inventory_balances', balId), {
          quantity: 0,
          reservedQuantity: 0,
          updatedAt: serverTimestamp(),
        });
        zOps++;
        if (zOps >= 350) {
          await zeroBatch.commit();
          zeroBatch = writeBatch(db);
          zOps = 0;
          await yieldToMainThread();
        }
      }
      if (zOps > 0) {
        await zeroBatch.commit();
        await yieldToMainThread();
      }
    }

    // 9. Eliminar productos, configuraciones y saldos en lotes de hasta 350 operaciones
    const deletedIds: string[] = [];
    const deletedNames: string[] = [];
    let paused = false;

    params.onProgress?.({
      phase: 'deleting',
      phaseLabel: `Eliminando ${deletable.length.toLocaleString('es-PE')} producto(s) por lote...`,
      scannedProducts: targetProducts.length,
      deletableCount: deletable.length,
      blockedCount: blocked.length,
      deletedCount: 0,
      totalToDelete: deletable.length,
    });
    await yieldToMainThread();

    let batch = writeBatch(db);
    let ops = 0;

    const commitAndEmit = async () => {
      if (ops === 0) return;
      await batch.commit();
      batch = writeBatch(db);
      ops = 0;
      params.onProgress?.({
        phase: 'deleting',
        phaseLabel: `Eliminando productos (${deletedIds.length.toLocaleString('es-PE')} / ${deletable.length.toLocaleString('es-PE')})...`,
        scannedProducts: targetProducts.length,
        deletableCount: deletable.length,
        blockedCount: blocked.length,
        deletedCount: deletedIds.length,
        totalToDelete: deletable.length,
      });
      await yieldToMainThread();
    };

    for (const p of deletable) {
      if (params.shouldPauseRef?.current) {
        paused = true;
        break;
      }

      const balIdsToDelete = [
        ...(zeroBalanceIdsByProductId.get(p.id) || []),
        ...(params.clearUnusedStock ? nonZeroBalanceIdsByProductId.get(p.id) || [] : []),
      ];
      const cfgIdsToDelete = configIdsByProductId.get(p.id) || [];
      const neededOps = 1 + balIdsToDelete.length + cfgIdsToDelete.length;

      if (ops > 0 && ops + neededOps > 350) {
        await commitAndEmit();
      }

      batch.delete(doc(db, 'products', p.id));
      ops++;
      deletedIds.push(p.id);
      if (deletedNames.length < 25) deletedNames.push(p.name);

      for (const cfgId of cfgIdsToDelete) {
        batch.delete(doc(db, 'branch_product_configs', cfgId));
        ops++;
        if (ops >= 350) await commitAndEmit();
      }
      for (const balId of balIdsToDelete) {
        batch.delete(doc(db, 'inventory_balances', balId));
        ops++;
        if (ops >= 350) await commitAndEmit();
      }
    }

    if (ops > 0) {
      await commitAndEmit();
    }

    if (deletedIds.length > 0) {
      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'productos',
        action: 'DELETE_CATALOG_LOT',
        entityType: 'product_batch',
        entityId: `del_lot_${Date.now()}`,
        branchCode: 'ALL',
        previousValues: { sampleDeleted: deletedNames.slice(0, 10) },
        newValues: { deletedCount: deletedIds.length, blockedCount: blocked.length, clearUnusedStock: Boolean(params.clearUnusedStock) },
        result: 'success',
        summary: `Eliminación masiva por lote completo: ${deletedIds.length} producto(s) eliminados (${blocked.length} protegidos).`,
      });
      markPosCatalogCacheStale();
      void bumpCatalogVersionSeal(params.actorUid);
      await removeProductsFromAllCachedCatalogs(deletedIds);
      notifyErpRefreshed('products');
    }

    return { deletedIds, deletedNames, blocked, paused };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'products');
  }
}

export async function saveBranchProductConfig(params: {
  actorUid: string;
  actorName: string;
  branch: Branch;
  product: Product;
  existing: BranchProductConfig | null;
  isEnabled: boolean;
  salePrice: number;
  wholesalePrice: number;
  minStock: number;
  reason?: string;
}): Promise<void> {
  const configId = sanitizeDocId(`${params.branch.code}_${params.product.id}`);
  const path = `branch_product_configs/${configId}`;
  const newSalePrice = nonNegNumber(params.salePrice);
  const newWholesalePrice = nonNegNumber(params.wholesalePrice);
  const newMinStock = nonNegInt(params.minStock);

  try {
    const prevSale = params.existing ? params.existing.salePrice : params.product.salePrice;
    const payload = {
      branchId: params.branch.id,
      branchCode: truncate(params.branch.code, 32),
      productId: params.product.id,
      productCode: truncate(params.product.internalCode, 48),
      productName: truncate(params.product.name, 160),
      isEnabled: params.isEnabled,
      salePrice: newSalePrice,
      wholesalePrice: newWholesalePrice,
      minStock: newMinStock,
      updatedByUid: params.actorUid,
      updatedAt: serverTimestamp(),
    };

    if (params.existing) {
      await updateDoc(doc(db, 'branch_product_configs', configId), {
        productCode: payload.productCode,
        productName: payload.productName,
        isEnabled: payload.isEnabled,
        salePrice: payload.salePrice,
        wholesalePrice: payload.wholesalePrice,
        minStock: payload.minStock,
        updatedByUid: payload.updatedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'branch_product_configs', configId), payload);
    }

    if (prevSale !== newSalePrice) {
      await setDoc(doc(collection(db, 'price_history')), {
        productId: params.product.id,
        productCode: params.product.internalCode,
        productName: params.product.name,
        branchCode: params.branch.code,
        previousSalePrice: prevSale,
        newSalePrice,
        previousPurchasePrice: params.product.purchasePrice,
        newPurchasePrice: params.product.purchasePrice,
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        reason: truncate(params.reason || `Tarifa específica para ${params.branch.name}`, 200),
        createdAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'productos',
      action: 'SET_BRANCH_PRICE',
      entityType: 'branch_product_config',
      entityId: configId,
      branchCode: params.branch.code,
      previousValues: { salePrice: prevSale, isEnabled: params.existing?.isEnabled ?? true },
      newValues: { salePrice: newSalePrice, wholesalePrice: newWholesalePrice, isEnabled: params.isEnabled },
      result: 'success',
      summary: `Tarifa en ${params.branch.code} para ${params.product.internalCode}: S/ ${newSalePrice.toFixed(2)}.`,
    });
    notifyErpRefreshed('catalog_meta');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================
// IMPORTACIÓN Y EXPORTACIÓN EXCEL (.xlsx) / CSV
// ============================================================

export interface ParsedImportProductRow {
  rowNumber: number;
  internalCode: string;
  barcode: string;
  name: string;
  categoryName: string;
  subCategoryName: string;
  brandName: string;
  unitOfMeasure: string;
  purchasePrice: number;
  salePrice: number;
  wholesalePrice: number;
  minStockDefault: number;
  hasInitialStock: boolean;
  initialStock: number;
  warehouseInput: string;
  exclusiveBranchCode: string;
  description: string;
  imageUrl: string;
  error?: string;
}

function parseCsvLines(text: string): string[][] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line) => {
    const separator = line.includes(';') && !line.includes(',') ? ';' : ',';
    return line.split(separator).map((cell) => cell.replace(/^"|"$/g, '').trim());
  });
}

export async function parseProductsSpreadsheetFile(
  file: File,
  options?: { onProgress?: (parsed: number, total: number) => void; warehouses?: Warehouse[] }
): Promise<ParsedImportProductRow[]> {
  let rawRows: unknown[][];

  if (file.name.toLowerCase().endsWith('.csv')) {
    const text = await file.text();
    rawRows = parseCsvLines(text);
  } else {
    rawRows = await readSheet(file);
  }

  if (rawRows.length < 2) {
    throw new Error('El archivo debe contener una fila de encabezados y al menos una fila de producto.');
  }

  const totalDataRows = rawRows.length - 1;
  options?.onProgress?.(0, totalDataRows);
  await yieldToMainThread();

  const headers = rawRows[0].map((h) =>
    String(h ?? '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, '_')
  );

  const colIndex = (candidates: string[]): number =>
    headers.findIndex((h) => candidates.includes(h));

  const idxSku = colIndex(['codigo_interno', 'sku', 'sku_interno', 'codigo']);
  const idxBarcode = colIndex(['codigo_barras', 'barcode', 'ean']);
  const idxName = colIndex(['nombre', 'producto', 'descripcion_corta']);
  const idxCat = colIndex(['categoria', 'rubro']);
  const idxSubCat = colIndex(['subcategoria', 'sub_categoria']);
  const idxBrand = colIndex(['marca']);
  const idxUnit = colIndex(['unidad_medida', 'unidad', 'und']);
  const idxPurchase = colIndex(['precio_compra', 'costo', 'costo_compra', 'costo_compra_(s/)']);
  const idxSale = colIndex(['precio_venta', 'pvp', 'precio', 'precio_venta_(s/)']);
  const idxWholesale = colIndex(['precio_mayor', 'precio_mayorista', 'precio_mayor_(s/)']);
  const idxMinStock = colIndex(['stock_minimo', 'min_stock']);
  const idxInitialStock = colIndex([
    'stock_inicial',
    'stock',
    'cantidad_inicial',
    'inventario_inicial',
    'stock_actual',
  ]);
  const idxWarehouse = colIndex([
    'almacen',
    'codigo_almacen',
    'bodega',
    'warehouse',
    'almacen_inicial',
  ]);
  const idxBranch = colIndex(['sede_exclusiva', 'sede', 'alcance']);
  const idxDesc = colIndex(['descripcion', 'detalle']);
  const idxImg = colIndex(['imagen_url', 'url_imagen', 'imagen']);

  if (idxName === -1 || idxSale === -1) {
    throw new Error(
      'Faltan columnas obligatorias en el archivo. Debes incluir al menos: nombre y precio_venta.'
    );
  }

  const results: ParsedImportProductRow[] = [];

  for (let i = 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === '')) {
      continue;
    }

    const getCell = (idx: number): string =>
      idx >= 0 && row[idx] !== null && row[idx] !== undefined ? String(row[idx]).trim() : '';
    const rawSku = getCell(idxSku);
    const cleanSku = rawSku ? sanitizeSku(rawSku) : '';
    const name = truncate(getCell(idxName), 160);
    const rawSale = getCell(idxSale);
    const salePriceNum = Number(rawSale);
    const salePrice =
      rawSale !== '' && Number.isFinite(salePriceNum) && salePriceNum >= 0
        ? Math.round(salePriceNum * 1000) / 1000
        : 0;
    const purchasePrice = parseOptionalNumber(getCell(idxPurchase), 0);
    const wholesalePrice = parseOptionalNumber(getCell(idxWholesale), 0);
    const minStockDefault = parseOptionalInt(getCell(idxMinStock), 5);

    const rawInitialStock = getCell(idxInitialStock);
    const normalizedInitialStock = /^\d+(,\d+)?$/.test(rawInitialStock)
      ? rawInitialStock.replace(',', '.')
      : rawInitialStock;
    const hasInitialStock = rawInitialStock !== '';
    const initialStockNum = hasInitialStock ? Number(normalizedInitialStock) : 0;
    const initialStockValid =
      !hasInitialStock || (Number.isFinite(initialStockNum) && initialStockNum >= 0);
    const initialStock =
      hasInitialStock && initialStockValid ? Math.round(initialStockNum * 1000) / 1000 : 0;

    const warehouseInput = truncate(getCell(idxWarehouse), 100);
    const warehouseValid =
      !warehouseInput ||
      !options?.warehouses?.length ||
      Boolean(matchWarehouseByInput(warehouseInput, options.warehouses));

    const rawBranch = getCell(idxBranch).toUpperCase();
    const exclusiveBranchCode =
      !rawBranch ||
      rawBranch === 'ALL' ||
      rawBranch === 'TODAS' ||
      rawBranch === 'TODAS LAS SEDES' ||
      rawBranch === 'GLOBAL'
        ? ''
        : truncate(rawBranch, 32);
    const rawImg = getCell(idxImg);

    let rowError: string | undefined;
    if (cleanSku.length === 1) rowError = 'SKU inválido (déjalo vacío o mín. 2 caracteres)';
    else if (name.length < 2) rowError = 'Nombre inválido';
    else if (rawSale === '' || !Number.isFinite(salePriceNum) || salePriceNum < 0)
      rowError = 'Precio de venta inválido';
    else if (!initialStockValid) rowError = 'Stock inicial inválido (debe ser >= 0)';
    else if (!warehouseValid) rowError = `Almacén "${warehouseInput}" no encontrado`;
    else if (rawImg && !/^https?:\/\//i.test(rawImg) && !isSafeStoredMediaPath(rawImg))
      rowError = 'URL de imagen debe iniciar con http(s)://';

    results.push({
      rowNumber: i + 1,
      internalCode: cleanSku,
      barcode: truncate(getCell(idxBarcode), 64),
      name,
      categoryName: truncate(getCell(idxCat) || 'Otros Productos', 80),
      subCategoryName: truncate(getCell(idxSubCat), 80),
      brandName: truncate(getCell(idxBrand) || 'Importado / Estándar', 80),
      unitOfMeasure: truncate(getCell(idxUnit).toUpperCase() || 'UND', 24),
      purchasePrice,
      salePrice,
      wholesalePrice,
      minStockDefault,
      hasInitialStock,
      initialStock,
      warehouseInput,
      exclusiveBranchCode,
      description: truncate(getCell(idxDesc), 500),
      imageUrl: truncate(rawImg, 400),
      error: rowError,
    });

    if (i % 350 === 0) {
      options?.onProgress?.(i, totalDataRows);
      await yieldToMainThread();
    }
  }

  options?.onProgress?.(totalDataRows, totalDataRows);
  return results;
}

export async function importProductsBatch(params: {
  actorUid: string;
  actorName: string;
  rows: ParsedImportProductRow[];
  existingCategories: Category[];
  existingBrands: Brand[];
  existingProducts: Product[];
}): Promise<{ createdCount: number; updatedCount: number }> {
  const validRows = params.rows.filter((r) => !r.error);
  if (validRows.length === 0) {
    throw new Error('No hay filas válidas para importar.');
  }

  const categoryByLower = new Map(params.existingCategories.map((c) => [c.name.toLowerCase(), c]));
  const brandByLower = new Map(params.existingBrands.map((b) => [b.name.toLowerCase(), b]));
  const productBySku = new Map(
    params.existingProducts
      .filter((p) => p.internalCode.trim() !== '')
      .map((p) => [p.internalCode.toUpperCase(), p])
  );

  try {
    // 1. Crear categorías y marcas faltantes del Excel primero
    const taxonomyBatch = writeBatch(db);
    let taxOps = 0;

    for (const row of validRows) {
      const catKey = row.categoryName.toLowerCase();
      if (!categoryByLower.has(catKey)) {
        const catId = sanitizeDocId(`cat_${row.categoryName}`);
        const newCat: Category = {
          id: catId,
          name: row.categoryName,
          parentId: '',
          parentName: '',
          isActive: true,
        };
        categoryByLower.set(catKey, newCat);
        taxonomyBatch.set(doc(db, 'categories', catId), {
          name: row.categoryName,
          parentId: '',
          parentName: '',
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        taxOps++;
      }

      const brandKey = row.brandName.toLowerCase();
      if (!brandByLower.has(brandKey)) {
        const brandId = sanitizeDocId(`brand_${row.brandName}`);
        const newBrand: Brand = {
          id: brandId,
          name: row.brandName,
          isActive: true,
        };
        brandByLower.set(brandKey, newBrand);
        taxonomyBatch.set(doc(db, 'brands', brandId), {
          name: row.brandName,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        taxOps++;
      }
    }

    if (taxOps > 0) {
      await taxonomyBatch.commit();
    }

    // 2. Importar productos en lotes de máximo 400 operaciones
    let createdCount = 0;
    let updatedCount = 0;
    let batch = writeBatch(db);
    let ops = 0;

    for (const row of validRows) {
      const cat = categoryByLower.get(row.categoryName.toLowerCase());
      const brand = brandByLower.get(row.brandName.toLowerCase());
      const existing = row.internalCode ? productBySku.get(row.internalCode.toUpperCase()) : undefined;
      const isGlobal = !row.exclusiveBranchCode || row.exclusiveBranchCode === 'ALL';
      const productId = existing
        ? existing.id
        : row.internalCode
          ? sanitizeDocId(`prod_${row.internalCode}`)
          : doc(collection(db, 'products')).id;

      if (existing) {
        updatedCount++;
        batch.update(doc(db, 'products', productId), {
          barcode: row.barcode,
          name: row.name,
          nameLower: row.name.toLowerCase(),
          description: row.description,
          categoryId: cat?.id ?? '',
          categoryName: cat?.name ?? row.categoryName,
          subCategoryName: row.subCategoryName,
          brandId: brand?.id ?? '',
          brandName: brand?.name ?? row.brandName,
          unitOfMeasure: row.unitOfMeasure,
          imageUrl: row.imageUrl,
          purchasePrice: row.purchasePrice,
          averageCost: existing.averageCost > 0 ? existing.averageCost : row.purchasePrice,
          salePrice: row.salePrice,
          wholesalePrice: row.wholesalePrice,
          extraPrices: existing.extraPrices ?? {},
          variantsSummary: existing.variantsSummary ?? [],
          minStockDefault: row.minStockDefault,
          isGlobal,
          exclusiveBranchCode: isGlobal ? '' : row.exclusiveBranchCode,
          isActive: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        createdCount++;
        batch.set(doc(db, 'products', productId), {
          internalCode: row.internalCode,
          barcode: row.barcode,
          name: row.name,
          nameLower: row.name.toLowerCase(),
          description: row.description,
          categoryId: cat?.id ?? '',
          categoryName: cat?.name ?? row.categoryName,
          subCategoryName: row.subCategoryName,
          brandId: brand?.id ?? '',
          brandName: brand?.name ?? row.brandName,
          unitOfMeasure: row.unitOfMeasure,
          imageUrl: row.imageUrl,
          purchasePrice: row.purchasePrice,
          averageCost: row.purchasePrice,
          salePrice: row.salePrice,
          wholesalePrice: row.wholesalePrice,
          extraPrices: {},
          variantsSummary: [],
          minStockDefault: row.minStockDefault,
          isGlobal,
          exclusiveBranchCode: isGlobal ? '' : row.exclusiveBranchCode,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      ops++;
      if (ops >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }

    if (ops > 0) {
      await batch.commit();
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'productos',
      action: 'IMPORT_EXCEL_CATALOG',
      entityType: 'product_batch',
      entityId: `import_${Date.now()}`,
      branchCode: 'ALL',
      previousValues: {},
      newValues: { createdCount, updatedCount, totalRows: validRows.length },
      result: 'success',
      summary: `Importación masiva Excel: ${createdCount} productos nuevos y ${updatedCount} actualizados.`,
    });

    markPosCatalogCacheStale();
    void bumpCatalogVersionSeal(params.actorUid);
    notifyErpRefreshed('products');
    return { createdCount, updatedCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products');
  }
}

export async function downloadProductsImportTemplateExcel(
  warehouses?: Warehouse[]
): Promise<void> {
  const sampleWh =
    warehouses?.find((w) => w.isActive && w.isPrimary) || warehouses?.find((w) => w.isActive);
  const sampleWhCode = sampleWh?.code || 'ALM-01';
  const sampleBranchCode = sampleWh?.branchCode || 'SEDE-01';

  const data: SheetData = [
    [
      { value: 'codigo_interno', fontWeight: 'bold' },
      { value: 'codigo_barras', fontWeight: 'bold' },
      { value: 'nombre', fontWeight: 'bold' },
      { value: 'categoria', fontWeight: 'bold' },
      { value: 'subcategoria', fontWeight: 'bold' },
      { value: 'marca', fontWeight: 'bold' },
      { value: 'unidad_medida', fontWeight: 'bold' },
      { value: 'precio_compra', fontWeight: 'bold' },
      { value: 'precio_venta', fontWeight: 'bold' },
      { value: 'precio_mayor', fontWeight: 'bold' },
      { value: 'stock_minimo', fontWeight: 'bold' },
      { value: 'stock_inicial', fontWeight: 'bold' },
      { value: 'almacen', fontWeight: 'bold' },
      { value: 'sede_exclusiva', fontWeight: 'bold' },
      { value: 'descripcion', fontWeight: 'bold' },
      { value: 'imagen_url', fontWeight: 'bold' },
    ],
    [
      'HOG-TERMO-001',
      '7750123456789',
      'Termo Acero Inoxidable 1L Negro Mate',
      'Hogar y Cocina',
      'Termos y Botellas',
      'Verónica Select',
      'UND',
      24.5,
      45.0,
      38.0,
      10,
      25,
      sampleWhCode,
      '',
      'Doble pared térmica mantiene 12h frío/calor',
      '',
    ],
    [
      '',
      '',
      'Producto Ejemplo Sin SKU (Campos Mínimos)',
      '',
      '',
      '',
      '',
      null,
      25.0,
      null,
      5,
      12,
      sampleWhCode,
      sampleBranchCode,
      '',
      '',
    ],
  ];

  await writeXlsxFile(data, { sheet: 'Plantilla_Productos' }).toFile(
    'plantilla_importacion_productos_veronica_valladares.xlsx'
  );
}

export async function exportProductsCatalogExcel(products: Product[]): Promise<void> {
  const header: SheetData[number] = [
    { value: 'SKU Interno', fontWeight: 'bold' },
    { value: 'Código Barras', fontWeight: 'bold' },
    { value: 'Producto', fontWeight: 'bold' },
    { value: 'Categoría', fontWeight: 'bold' },
    { value: 'Marca', fontWeight: 'bold' },
    { value: 'Unidad', fontWeight: 'bold' },
    { value: 'Costo Compra (S/)', fontWeight: 'bold' },
    { value: 'Precio Venta (S/)', fontWeight: 'bold' },
    { value: 'Precio Mayor (S/)', fontWeight: 'bold' },
    { value: 'Alcance', fontWeight: 'bold' },
    { value: 'Estado', fontWeight: 'bold' },
  ];

  const rows: SheetData = [
    header,
    ...products.map((p) => [
      p.internalCode,
      p.barcode,
      p.name,
      p.categoryName,
      p.brandName,
      p.unitOfMeasure,
      p.purchasePrice,
      p.salePrice,
      p.wholesalePrice,
      p.isGlobal ? 'Todas las sedes' : p.exclusiveBranchCode,
      p.isActive ? 'Activo' : 'Inactivo',
    ]),
  ];

  await writeXlsxFile(rows, { sheet: 'Catalogo' }).toFile(
    `catalogo_productos_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function exportInventoryBalancesExcel(balances: InventoryBalance[]): Promise<void> {
  const header: SheetData[number] = [
    { value: 'Sede', fontWeight: 'bold' },
    { value: 'Almacén', fontWeight: 'bold' },
    { value: 'SKU', fontWeight: 'bold' },
    { value: 'Producto', fontWeight: 'bold' },
    { value: 'Stock Actual', fontWeight: 'bold' },
    { value: 'Stock Mínimo', fontWeight: 'bold' },
    { value: 'Costo Promedio (S/)', fontWeight: 'bold' },
    { value: 'Valorización Total (S/)', fontWeight: 'bold' },
  ];

  const rows: SheetData = [
    header,
    ...balances.map((b) => [
      b.branchCode,
      `${b.warehouseCode} - ${b.warehouseName}`,
      b.productCode,
      b.productName,
      b.quantity,
      b.minStock,
      b.averageCost,
      Math.round(b.quantity * b.averageCost * 100) / 100,
    ]),
  ];

  await writeXlsxFile(rows, { sheet: 'Valorizacion' }).toFile(
    `inventario_valorizado_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

// ============================================================
// MOVIMIENTOS DE INVENTARIO, KARDEX Y CONTEOS FÍSICOS (TRANSACCIONES)
// ============================================================

export async function recordInventoryMovement(params: {
  actorUid: string;
  actorName: string;
  warehouse: Warehouse;
  product: Product;
  movementType: InventoryMovementType;
  quantity: number;
  unitCost: number;
  notes: string;
  referenceType?: string;
  referenceId?: string;
  minStockOverride?: number;
}): Promise<{ previousQuantity: number; newQuantity: number }> {
  const qtyInput = nonNegNumber(params.quantity);
  if (qtyInput <= 0 && params.movementType !== 'conteo_fisico') {
    throw new Error('La cantidad del movimiento debe ser mayor a cero.');
  }

  const balanceId = sanitizeDocId(`${params.warehouse.id}_${params.product.id}`);
  const balanceRef = doc(db, 'inventory_balances', balanceId);
  const movementRef = doc(collection(db, 'inventory_movements'));
  const unitCost = nonNegNumber(
    params.unitCost > 0 ? params.unitCost : params.product.averageCost || params.product.purchasePrice
  );

  let resultPrev = 0;
  let resultNew = 0;

  try {
    await runTransaction(db, async (tx) => {
      const balSnap = await tx.get(balanceRef);
      const existingData = balSnap.exists() ? (balSnap.data() as Omit<InventoryBalance, 'id'>) : null;
      const previousQuantity = existingData ? existingData.quantity : 0;
      const existingAvgCost = existingData
        ? existingData.averageCost
        : params.product.averageCost || params.product.purchasePrice;

      let delta = 0;
      if (params.movementType === 'entrada' || params.movementType === 'ajuste_positivo' || params.movementType === 'transferencia_entrada') {
        delta = qtyInput;
      } else if (params.movementType === 'salida' || params.movementType === 'ajuste_negativo' || params.movementType === 'transferencia_salida') {
        delta = -qtyInput;
      } else if (params.movementType === 'conteo_fisico') {
        delta = Math.round((qtyInput - previousQuantity) * 1000) / 1000;
      }

      const newQuantity = Math.round((previousQuantity + delta) * 1000) / 1000;
      if (newQuantity < 0) {
        throw new Error(
          `Stock insuficiente en ${params.warehouse.code} para ${params.product.internalCode}: disponible ${previousQuantity}, intento de salida ${Math.abs(delta)}.`
        );
      }

      let newAverageCost = existingAvgCost;
      if (delta > 0 && unitCost > 0 && newQuantity > 0) {
        const totalValue = previousQuantity * existingAvgCost + delta * unitCost;
        newAverageCost = Math.round((totalValue / newQuantity) * 1000) / 1000;
      }

      const minStock =
        params.minStockOverride !== undefined
          ? nonNegInt(params.minStockOverride)
          : existingData
            ? existingData.minStock
            : nonNegInt(params.product.minStockDefault);

      if (balSnap.exists()) {
        tx.update(balanceRef, {
          productCode: params.product.internalCode,
          productName: truncate(params.product.name, 160),
          barcode: truncate(params.product.barcode, 64),
          quantity: newQuantity,
          minStock,
          averageCost: newAverageCost,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(balanceRef, {
          branchId: params.warehouse.branchId,
          branchCode: truncate(params.warehouse.branchCode, 32),
          warehouseId: params.warehouse.id,
          warehouseCode: truncate(params.warehouse.code, 32),
          warehouseName: truncate(params.warehouse.name, 100),
          productId: params.product.id,
          productCode: params.product.internalCode,
          productName: truncate(params.product.name, 160),
          barcode: truncate(params.product.barcode, 64),
          quantity: newQuantity,
          minStock,
          averageCost: newAverageCost,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(movementRef, {
        branchId: params.warehouse.branchId,
        branchCode: truncate(params.warehouse.branchCode, 32),
        warehouseId: params.warehouse.id,
        warehouseCode: truncate(params.warehouse.code, 32),
        productId: params.product.id,
        productCode: params.product.internalCode,
        productName: truncate(params.product.name, 160),
        movementType: params.movementType,
        quantityDelta: delta,
        previousQuantity,
        newQuantity,
        unitCost,
        referenceType: truncate(params.referenceType || 'movimiento_manual', 64),
        referenceId: truncate(params.referenceId || movementRef.id, 128),
        notes: truncate(params.notes, 300),
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        createdAt: serverTimestamp(),
      });

      resultPrev = previousQuantity;
      resultNew = newQuantity;
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'inventario',
      action: `MOV_${params.movementType.toUpperCase()}`,
      entityType: 'inventory_balance',
      entityId: balanceId,
      branchCode: params.warehouse.branchCode,
      previousValues: { quantity: resultPrev },
      newValues: { quantity: resultNew, warehouse: params.warehouse.code, product: params.product.internalCode },
      result: 'success',
      summary: `${params.movementType}: ${params.product.internalCode} en ${params.warehouse.code} (${resultPrev} → ${resultNew}).`,
    });

    void bumpCatalogVersionSeal(params.actorUid);
    notifyErpRefreshed('inventory');
    return { previousQuantity: resultPrev, newQuantity: resultNew };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Stock insuficiente')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `inventory_balances/${balanceId}`);
  }
}

export async function transferBetweenWarehousesImmediate(params: {
  actorUid: string;
  actorName: string;
  fromWarehouse: Warehouse;
  toWarehouse: Warehouse;
  product: Product;
  quantity: number;
  notes?: string;
}): Promise<{ fromPrevious: number; fromNew: number; toPrevious: number; toNew: number }> {
  if (params.fromWarehouse.id === params.toWarehouse.id) {
    throw new Error('El almacén de origen y destino deben ser distintos.');
  }
  const qty = nonNegNumber(params.quantity);
  if (qty <= 0) {
    throw new Error('La cantidad a trasladar debe ser mayor a cero.');
  }

  const fromBalId = sanitizeDocId(`${params.fromWarehouse.id}_${params.product.id}`);
  const toBalId = sanitizeDocId(`${params.toWarehouse.id}_${params.product.id}`);
  const fromBalRef = doc(db, 'inventory_balances', fromBalId);
  const toBalRef = doc(db, 'inventory_balances', toBalId);
  const transferRefId = `tr_dir_${Date.now()}`;

  let fromPrevious = 0;
  let fromNew = 0;
  let toPrevious = 0;
  let toNew = 0;

  try {
    await runTransaction(db, async (tx) => {
      const [fromSnap, toSnap] = await Promise.all([tx.get(fromBalRef), tx.get(toBalRef)]);
      const fromData = fromSnap.exists() ? (fromSnap.data() as Omit<InventoryBalance, 'id'>) : null;
      const toData = toSnap.exists() ? (toSnap.data() as Omit<InventoryBalance, 'id'>) : null;

      fromPrevious = fromData ? fromData.quantity : 0;
      fromNew = Math.round((fromPrevious - qty) * 1000) / 1000;
      if (fromNew < 0) {
        throw new Error(
          `Stock insuficiente en ${params.fromWarehouse.code} para ${params.product.internalCode}: disponible ${fromPrevious}, intento de traslado ${qty}.`
        );
      }

      const unitCost = nonNegNumber(
        fromData?.averageCost || params.product.averageCost || params.product.purchasePrice
      );
      toPrevious = toData ? toData.quantity : 0;
      toNew = Math.round((toPrevious + qty) * 1000) / 1000;
      const toAvgCost = toData ? toData.averageCost : unitCost;
      const newToAvgCost =
        unitCost > 0 && toNew > 0
          ? Math.round(((toPrevious * toAvgCost + qty * unitCost) / toNew) * 1000) / 1000
          : toAvgCost;

      tx.update(fromBalRef, {
        quantity: fromNew,
        updatedAt: serverTimestamp(),
      });

      if (toSnap.exists()) {
        tx.update(toBalRef, {
          productCode: params.product.internalCode,
          productName: truncate(params.product.name, 160),
          barcode: truncate(params.product.barcode, 64),
          quantity: toNew,
          averageCost: newToAvgCost,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(toBalRef, {
          branchId: params.toWarehouse.branchId,
          branchCode: truncate(params.toWarehouse.branchCode, 32),
          warehouseId: params.toWarehouse.id,
          warehouseCode: truncate(params.toWarehouse.code, 32),
          warehouseName: truncate(params.toWarehouse.name, 100),
          productId: params.product.id,
          productCode: params.product.internalCode,
          productName: truncate(params.product.name, 160),
          barcode: truncate(params.product.barcode, 64),
          quantity: toNew,
          minStock: nonNegInt(params.product.minStockDefault),
          averageCost: newToAvgCost,
          updatedAt: serverTimestamp(),
        });
      }

      const outNote = truncate(
        params.notes?.trim()
          ? `Traslado hacia ${params.toWarehouse.code}: ${params.notes.trim()}`
          : `Traslado directo hacia ${params.toWarehouse.code}`,
        300
      );
      const inNote = truncate(
        params.notes?.trim()
          ? `Traslado desde ${params.fromWarehouse.code}: ${params.notes.trim()}`
          : `Traslado directo desde ${params.fromWarehouse.code}`,
        300
      );

      tx.set(doc(collection(db, 'inventory_movements')), {
        branchId: params.fromWarehouse.branchId,
        branchCode: truncate(params.fromWarehouse.branchCode, 32),
        warehouseId: params.fromWarehouse.id,
        warehouseCode: truncate(params.fromWarehouse.code, 32),
        productId: params.product.id,
        productCode: params.product.internalCode,
        productName: truncate(params.product.name, 160),
        movementType: 'transferencia_salida',
        quantityDelta: -qty,
        previousQuantity: fromPrevious,
        newQuantity: fromNew,
        unitCost,
        referenceType: 'traslado_almacen',
        referenceId: transferRefId,
        notes: outNote,
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        createdAt: serverTimestamp(),
      });

      tx.set(doc(collection(db, 'inventory_movements')), {
        branchId: params.toWarehouse.branchId,
        branchCode: truncate(params.toWarehouse.branchCode, 32),
        warehouseId: params.toWarehouse.id,
        warehouseCode: truncate(params.toWarehouse.code, 32),
        productId: params.product.id,
        productCode: params.product.internalCode,
        productName: truncate(params.product.name, 160),
        movementType: 'transferencia_entrada',
        quantityDelta: qty,
        previousQuantity: toPrevious,
        newQuantity: toNew,
        unitCost,
        referenceType: 'traslado_almacen',
        referenceId: transferRefId,
        notes: inNote,
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        createdAt: serverTimestamp(),
      });
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'inventario',
      action: 'TRANSFER_WAREHOUSE_DIRECT',
      entityType: 'inventory_balance',
      entityId: fromBalId,
      branchCode: params.fromWarehouse.branchCode,
      previousValues: { fromQuantity: fromPrevious, toQuantity: toPrevious },
      newValues: {
        fromQuantity: fromNew,
        toQuantity: toNew,
        fromWarehouse: params.fromWarehouse.code,
        toWarehouse: params.toWarehouse.code,
        product: params.product.internalCode,
        quantity: qty,
      },
      result: 'success',
      summary: `Traslado de ${qty} und. de ${params.product.internalCode}: ${params.fromWarehouse.code} → ${params.toWarehouse.code}.`,
    });

    void bumpCatalogVersionSeal(params.actorUid);
    notifyErpRefreshed('inventory');
    return { fromPrevious, fromNew, toPrevious, toNew };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Stock insuficiente')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `inventory_balances/${fromBalId}`);
  }
}

export async function applyBulkInventoryAdjustments(params: {
  actorUid: string;
  actorName: string;
  items: {
    warehouse: Warehouse;
    product: Product;
    realQuantity: number;
  }[];
  notes?: string;
}): Promise<number> {
  if (params.items.length === 0) return 0;

  let adjustedCount = 0;
  const cleanNotes = truncate(params.notes?.trim() || 'Ajuste directo de inventario', 300);

  // Procesar en lotes seguros de hasta 40 ajustes por transacción
  for (let i = 0; i < params.items.length; i += 40) {
    const chunk = params.items.slice(i, i + 40);
    await runTransaction(db, async (tx) => {
      const reads = await Promise.all(
        chunk.map(async (item) => {
          const balId = sanitizeDocId(`${item.warehouse.id}_${item.product.id}`);
          const balRef = doc(db, 'inventory_balances', balId);
          const balSnap = await tx.get(balRef);
          return { item, balRef, balSnap };
        })
      );

      for (const { item, balRef, balSnap } of reads) {
        const targetQty = nonNegNumber(item.realQuantity);
        const existingData = balSnap.exists() ? (balSnap.data() as Omit<InventoryBalance, 'id'>) : null;
        const prevQty = existingData ? existingData.quantity : 0;
        const delta = Math.round((targetQty - prevQty) * 1000) / 1000;
        if (delta === 0 && balSnap.exists()) continue;

        const avgCost = existingData
          ? existingData.averageCost
          : nonNegNumber(item.product.averageCost || item.product.purchasePrice);

        if (balSnap.exists()) {
          tx.update(balRef, {
            productCode: item.product.internalCode,
            productName: truncate(item.product.name, 160),
            barcode: truncate(item.product.barcode, 64),
            quantity: targetQty,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(balRef, {
            branchId: item.warehouse.branchId,
            branchCode: truncate(item.warehouse.branchCode, 32),
            warehouseId: item.warehouse.id,
            warehouseCode: truncate(item.warehouse.code, 32),
            warehouseName: truncate(item.warehouse.name, 100),
            productId: item.product.id,
            productCode: item.product.internalCode,
            productName: truncate(item.product.name, 160),
            barcode: truncate(item.product.barcode, 64),
            quantity: targetQty,
            minStock: nonNegInt(item.product.minStockDefault),
            averageCost: avgCost,
            updatedAt: serverTimestamp(),
          });
        }

        const movRef = doc(collection(db, 'inventory_movements'));
        tx.set(movRef, {
          branchId: item.warehouse.branchId,
          branchCode: truncate(item.warehouse.branchCode, 32),
          warehouseId: item.warehouse.id,
          warehouseCode: truncate(item.warehouse.code, 32),
          productId: item.product.id,
          productCode: item.product.internalCode,
          productName: truncate(item.product.name, 160),
          movementType: 'conteo_fisico',
          quantityDelta: delta,
          previousQuantity: prevQty,
          newQuantity: targetQty,
          unitCost: avgCost,
          referenceType: 'ajuste_masivo',
          referenceId: movRef.id,
          notes: cleanNotes,
          actorUid: params.actorUid,
          actorName: truncate(params.actorName, 120),
          createdAt: serverTimestamp(),
        });

        adjustedCount++;
      }
    });
  }

  if (adjustedCount > 0) {
    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'inventario',
      action: 'BULK_INVENTORY_ADJUST',
      entityType: 'inventory_balance',
      entityId: `bulk_${Date.now()}`,
      branchCode: params.items[0]?.warehouse.branchCode || 'ALL',
      previousValues: {},
      newValues: { adjustedCount },
      result: 'success',
      summary: `Ajuste directo de inventario aplicado sobre ${adjustedCount} registro(s).`,
    });
  }

  if (adjustedCount > 0) {
    void bumpCatalogVersionSeal(params.actorUid);
    notifyErpRefreshed('inventory');
  }
  return adjustedCount;
}

// ============================================================
// TRANSFERENCIAS ENTRE SEDES / ALMACENES (FLUJO DE 6 ESTADOS)
// ============================================================

export async function createStockTransfer(params: {
  actorUid: string;
  actorName: string;
  fromWarehouse: Warehouse;
  toWarehouse: Warehouse;
  items: StockTransferItem[];
  notes: string;
}): Promise<string> {
  if (params.fromWarehouse.id === params.toWarehouse.id) {
    throw new Error('El almacén de origen y destino deben ser distintos.');
  }
  const cleanItems = params.items
    .filter((i) => i.quantity > 0)
    .slice(0, 30)
    .map((i) => ({
      productId: i.productId,
      productCode: truncate(i.productCode, 48),
      productName: truncate(i.productName, 160),
      quantity: nonNegNumber(i.quantity),
      unitCost: nonNegNumber(i.unitCost),
    }));

  if (cleanItems.length === 0) {
    throw new Error('Agrega al menos un producto con cantidad mayor a cero.');
  }

  const nowTag = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  const code = `TRF-${nowTag}-${randomSuffix}`;
  const transferRef = doc(collection(db, 'stock_transfers'));

  try {
    await setDoc(transferRef, {
      code,
      fromBranchId: params.fromWarehouse.branchId,
      fromBranchCode: truncate(params.fromWarehouse.branchCode, 32),
      fromWarehouseId: params.fromWarehouse.id,
      fromWarehouseCode: truncate(params.fromWarehouse.code, 32),
      fromWarehouseName: truncate(params.fromWarehouse.name, 100),
      toBranchId: params.toWarehouse.branchId,
      toBranchCode: truncate(params.toWarehouse.branchCode, 32),
      toWarehouseId: params.toWarehouse.id,
      toWarehouseCode: truncate(params.toWarehouse.code, 32),
      toWarehouseName: truncate(params.toWarehouse.name, 100),
      status: 'solicitada',
      items: cleanItems,
      notes: truncate(params.notes, 300),
      requestedByUid: params.actorUid,
      requestedByName: truncate(params.actorName, 120),
      authorizedByName: '',
      preparedByName: '',
      dispatchedByName: '',
      receivedByName: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'inventario',
      action: 'CREATE_TRANSFER',
      entityType: 'stock_transfer',
      entityId: transferRef.id,
      branchCode: params.fromWarehouse.branchCode,
      previousValues: {},
      newValues: {
        code,
        from: params.fromWarehouse.code,
        to: params.toWarehouse.code,
        itemCount: cleanItems.length,
      },
      result: 'success',
      summary: `Solicitud de transferencia ${code}: ${params.fromWarehouse.code} → ${params.toWarehouse.code} (${cleanItems.length} ítems).`,
    });

    notifyErpRefreshed('inventory');
    return transferRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'stock_transfers');
  }
}

export async function advanceStockTransfer(params: {
  actorUid: string;
  actorName: string;
  transfer: StockTransfer;
  action: 'autorizar' | 'rechazar' | 'preparar' | 'despachar' | 'recibir';
  productsById: Map<string, Product>;
}): Promise<void> {
  const transferRef = doc(db, 'stock_transfers', params.transfer.id);
  const path = `stock_transfers/${params.transfer.id}`;

  try {
    if (params.action === 'autorizar' || params.action === 'rechazar') {
      if (params.transfer.status !== 'solicitada') {
        throw new Error('Solo se pueden autorizar o rechazar transferencias en estado Solicitada.');
      }
      const nextStatus = params.action === 'autorizar' ? 'autorizada' : 'rechazada';
      await updateDoc(transferRef, {
        status: nextStatus,
        authorizedByName: truncate(params.actorName, 120),
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'inventario',
        action: params.action === 'autorizar' ? 'AUTHORIZE_TRANSFER' : 'REJECT_TRANSFER',
        entityType: 'stock_transfer',
        entityId: params.transfer.id,
        branchCode: params.transfer.fromBranchCode,
        previousValues: { status: params.transfer.status },
        newValues: { status: nextStatus },
        result: 'success',
        summary: `Transferencia ${params.transfer.code} marcada como ${nextStatus}.`,
      });
      return;
    }

    if (params.action === 'preparar') {
      if (params.transfer.status !== 'autorizada') {
        throw new Error('La transferencia debe estar Autorizada antes de pasar a preparación.');
      }
      await updateDoc(transferRef, {
        status: 'en_preparacion',
        preparedByName: truncate(params.actorName, 120),
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'inventario',
        action: 'PREPARE_TRANSFER',
        entityType: 'stock_transfer',
        entityId: params.transfer.id,
        branchCode: params.transfer.fromBranchCode,
        previousValues: { status: params.transfer.status },
        newValues: { status: 'en_preparacion' },
        result: 'success',
        summary: `Transferencia ${params.transfer.code} en preparación en almacén origen.`,
      });
      return;
    }

    if (params.action === 'despachar') {
      if (params.transfer.status !== 'autorizada' && params.transfer.status !== 'en_preparacion') {
        throw new Error('La transferencia debe estar Autorizada o En preparación para despacharse.');
      }

      await runTransaction(db, async (tx) => {
        const tSnap = await tx.get(transferRef);
        if (!tSnap.exists()) throw new Error('Transferencia no encontrada.');
        const tData = tSnap.data() as Omit<StockTransfer, 'id'>;
        if (tData.status !== 'autorizada' && tData.status !== 'en_preparacion') {
          throw new Error('La transferencia ya fue procesada por otro usuario.');
        }

        // Leer todos los saldos origen antes de escribir (requisito de Firestore Transaction)
        const reads = await Promise.all(
          tData.items.map(async (item) => {
            const balId = sanitizeDocId(`${tData.fromWarehouseId}_${item.productId}`);
            const balRef = doc(db, 'inventory_balances', balId);
            const balSnap = await tx.get(balRef);
            return { item, balRef, balSnap };
          })
        );

        for (const { item, balRef, balSnap } of reads) {
          const prevQty = balSnap.exists() ? (balSnap.data() as InventoryBalance).quantity : 0;
          const newQty = Math.round((prevQty - item.quantity) * 1000) / 1000;
          if (newQty < 0) {
            throw new Error(
              `Stock insuficiente en ${tData.fromWarehouseCode} para ${item.productCode}: disponible ${prevQty}, requerido ${item.quantity}.`
            );
          }

          tx.update(balRef, {
            quantity: newQty,
            updatedAt: serverTimestamp(),
          });

          const movRef = doc(collection(db, 'inventory_movements'));
          tx.set(movRef, {
            branchId: tData.fromBranchId,
            branchCode: tData.fromBranchCode,
            warehouseId: tData.fromWarehouseId,
            warehouseCode: tData.fromWarehouseCode,
            productId: item.productId,
            productCode: item.productCode,
            productName: item.productName,
            movementType: 'transferencia_salida',
            quantityDelta: -item.quantity,
            previousQuantity: prevQty,
            newQuantity: newQty,
            unitCost: item.unitCost,
            referenceType: 'stock_transfer',
            referenceId: params.transfer.id,
            notes: truncate(`Despacho transferencia ${tData.code} hacia ${tData.toWarehouseCode}`, 300),
            actorUid: params.actorUid,
            actorName: truncate(params.actorName, 120),
            createdAt: serverTimestamp(),
          });
        }

        tx.update(transferRef, {
          status: 'despachada',
          dispatchedByName: truncate(params.actorName, 120),
          updatedAt: serverTimestamp(),
        });
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'inventario',
        action: 'DISPATCH_TRANSFER',
        entityType: 'stock_transfer',
        entityId: params.transfer.id,
        branchCode: params.transfer.fromBranchCode,
        previousValues: { status: params.transfer.status },
        newValues: { status: 'despachada' },
        result: 'success',
        summary: `Despacho ejecutado de ${params.transfer.code} desde ${params.transfer.fromWarehouseCode}.`,
      });
      return;
    }

    if (params.action === 'recibir') {
      if (params.transfer.status !== 'despachada') {
        throw new Error('Solo se pueden recibir transferencias que estén Despachadas (En tránsito).');
      }

      await runTransaction(db, async (tx) => {
        const tSnap = await tx.get(transferRef);
        if (!tSnap.exists()) throw new Error('Transferencia no encontrada.');
        const tData = tSnap.data() as Omit<StockTransfer, 'id'>;
        if (tData.status !== 'despachada') {
          throw new Error('Esta transferencia ya fue recibida anteriormente.');
        }

        const reads = await Promise.all(
          tData.items.map(async (item) => {
            const balId = sanitizeDocId(`${tData.toWarehouseId}_${item.productId}`);
            const balRef = doc(db, 'inventory_balances', balId);
            const balSnap = await tx.get(balRef);
            return { item, balRef, balSnap };
          })
        );

        for (const { item, balRef, balSnap } of reads) {
          const existing = balSnap.exists() ? (balSnap.data() as InventoryBalance) : null;
          const prevQty = existing ? existing.quantity : 0;
          const newQty = Math.round((prevQty + item.quantity) * 1000) / 1000;
          const prod = params.productsById.get(item.productId);
          const avgCost = existing ? existing.averageCost : item.unitCost;
          const newAvgCost =
            item.unitCost > 0 && newQty > 0
              ? Math.round(((prevQty * avgCost + item.quantity * item.unitCost) / newQty) * 1000) / 1000
              : avgCost;

          if (balSnap.exists()) {
            tx.update(balRef, {
              quantity: newQty,
              averageCost: newAvgCost,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(balRef, {
              branchId: tData.toBranchId,
              branchCode: tData.toBranchCode,
              warehouseId: tData.toWarehouseId,
              warehouseCode: tData.toWarehouseCode,
              warehouseName: tData.toWarehouseName,
              productId: item.productId,
              productCode: item.productCode,
              productName: item.productName,
              barcode: prod?.barcode ?? '',
              quantity: newQty,
              minStock: nonNegInt(prod?.minStockDefault ?? 5),
              averageCost: newAvgCost,
              updatedAt: serverTimestamp(),
            });
          }

          const movRef = doc(collection(db, 'inventory_movements'));
          tx.set(movRef, {
            branchId: tData.toBranchId,
            branchCode: tData.toBranchCode,
            warehouseId: tData.toWarehouseId,
            warehouseCode: tData.toWarehouseCode,
            productId: item.productId,
            productCode: item.productCode,
            productName: item.productName,
            movementType: 'transferencia_entrada',
            quantityDelta: item.quantity,
            previousQuantity: prevQty,
            newQuantity: newQty,
            unitCost: item.unitCost,
            referenceType: 'stock_transfer',
            referenceId: params.transfer.id,
            notes: truncate(`Recepción transferencia ${tData.code} desde ${tData.fromWarehouseCode}`, 300),
            actorUid: params.actorUid,
            actorName: truncate(params.actorName, 120),
            createdAt: serverTimestamp(),
          });
        }

        tx.update(transferRef, {
          status: 'recibida',
          receivedByName: truncate(params.actorName, 120),
          updatedAt: serverTimestamp(),
        });
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'inventario',
        action: 'RECEIVE_TRANSFER',
        entityType: 'stock_transfer',
        entityId: params.transfer.id,
        branchCode: params.transfer.toBranchCode,
        previousValues: { status: params.transfer.status },
        newValues: { status: 'recibida' },
        result: 'success',
        summary: `Recepción confirmada de ${params.transfer.code} en ${params.transfer.toWarehouseCode}.`,
      });
    }
    void bumpCatalogVersionSeal(params.actorUid);
    notifyErpRefreshed('inventory');
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('Stock insuficiente') ||
        error.message.includes('Solo se pueden') ||
        error.message.includes('ya fue') ||
        error.message.includes('debe estar'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================
// ETAPA 4.5 — ESCALABILIDAD 8,000–15,000 SKUs
// Paginación por cursor, conteo en servidor, búsqueda servidor e importación reanudable
// ============================================================

export interface CursorPageResult<T> {
  items: T[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function countProductsForScope(
  isAdminUser: boolean,
  branchScope: string[],
  onlyActive = false
): Promise<number> {
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  if (hasGlobal) {
    const snap = onlyActive
      ? await getCountFromServer(query(collection(db, 'products'), where('isActive', '==', true)))
      : await getCountFromServer(collection(db, 'products'));
    return snap.data().count;
  }
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const globalSnap = await getCountFromServer(
    query(collection(db, 'products'), where('isGlobal', '==', true))
  );
  if (scopes.length === 0) return globalSnap.data().count;
  const branchSnap = await getCountFromServer(
    query(collection(db, 'products'), where('exclusiveBranchCode', 'in', scopes))
  );
  return globalSnap.data().count + branchSnap.data().count;
}

export async function countScopedCollection(
  collectionName: 'inventory_balances' | 'inventory_movements',
  isAdminUser: boolean,
  branchScope: string[]
): Promise<number> {
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  if (hasGlobal) {
    const snap = await getCountFromServer(collection(db, collectionName));
    return snap.data().count;
  }
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (scopes.length === 0) return 0;
  const snap = await getCountFromServer(
    query(collection(db, collectionName), where('branchCode', 'in', scopes))
  );
  return snap.data().count;
}

export async function fetchProductsPage(params: {
  isAdminUser: boolean;
  branchScope: string[];
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CursorPageResult<Product>> {
  const pageSize = params.pageSize ?? 100;
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const constraints: QueryConstraint[] = [];

  if (!hasGlobal) {
    constraints.push(where('isGlobal', '==', true));
  }
  constraints.push(orderBy('nameLower', 'asc'));
  if (params.cursor) {
    constraints.push(startAfter(params.cursor));
  }
  constraints.push(limit(pageSize));

  const snap = await getDocs(query(collection(db, 'products'), ...constraints));
  const items: Product[] = snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Product, 'id'>),
  }));

  if (!hasGlobal && !params.cursor) {
    const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
    if (scopes.length > 0) {
      const branchSnaps = await Promise.all(
        scopes.map((bCode) =>
          getDocs(
            query(
              collection(db, 'products'),
              where('exclusiveBranchCode', '==', bCode),
              orderBy('nameLower', 'asc'),
              limit(pageSize)
            )
          )
        )
      );
      const map = new Map(items.map((p) => [p.id, p]));
      branchSnaps.forEach((bSnap) => {
        bSnap.docs.forEach((d) => {
          map.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) });
        });
      });
      const merged = Array.from(map.values()).sort(compareProductNames);
      return {
        items: merged,
        nextCursor: snap.docs[snap.docs.length - 1] ?? null,
        hasMore: snap.docs.length === pageSize,
      };
    }
  }

  return {
    items,
    nextCursor: snap.docs[snap.docs.length - 1] ?? null,
    hasMore: snap.docs.length === pageSize,
  };
}

export async function fetchFilteredProductsServer(params: {
  isAdminUser: boolean;
  branchScope: string[];
  categoryId: string;
  brandId: string;
  scopeFilter: string;
  statusFilter: 'all' | 'active' | 'inactive';
  maxResults?: number;
}): Promise<Product[]> {
  const maxResults = params.maxResults ?? 600;
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const byId = new Map<string, Product>();

  const collect = (docs: QueryDocumentSnapshot<DocumentData>[]) => {
    for (const d of docs) {
      if (!byId.has(d.id)) {
        byId.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) });
      }
    }
  };

  if (hasGlobal) {
    if (params.categoryId !== 'all') {
      const snap = await getDocs(
        query(
          collection(db, 'products'),
          where('categoryId', '==', params.categoryId),
          orderBy('nameLower', 'asc'),
          limit(maxResults)
        )
      );
      collect(snap.docs);
    } else if (params.scopeFilter !== 'all' && params.scopeFilter !== 'global') {
      const snap = await getDocs(
        query(
          collection(db, 'products'),
          where('exclusiveBranchCode', '==', params.scopeFilter),
          orderBy('nameLower', 'asc'),
          limit(maxResults)
        )
      );
      collect(snap.docs);
    } else if (params.brandId !== 'all') {
      const snap = await getDocs(
        query(
          collection(db, 'products'),
          where('brandId', '==', params.brandId),
          limit(maxResults)
        )
      );
      collect(snap.docs);
    } else if (params.statusFilter === 'inactive') {
      const snap = await getDocs(
        query(
          collection(db, 'products'),
          where('isActive', '==', false),
          limit(maxResults)
        )
      );
      collect(snap.docs);
    }
  } else {
    const queries: Promise<void>[] = [];
    if (params.scopeFilter === 'all' || params.scopeFilter === 'global') {
      queries.push(
        getDocs(
          query(
            collection(db, 'products'),
            where('isGlobal', '==', true),
            orderBy('nameLower', 'asc'),
            limit(maxResults)
          )
        ).then((s) => collect(s.docs))
      );
    }
    const targetBranches =
      params.scopeFilter !== 'all' && params.scopeFilter !== 'global'
        ? scopes.includes(params.scopeFilter)
          ? [params.scopeFilter]
          : []
        : scopes;
    for (const bCode of targetBranches) {
      queries.push(
        getDocs(
          query(
            collection(db, 'products'),
            where('exclusiveBranchCode', '==', bCode),
            orderBy('nameLower', 'asc'),
            limit(maxResults)
          )
        ).then((s) => collect(s.docs))
      );
    }
    await Promise.all(queries);
  }

  return Array.from(byId.values())
    .filter((p) => {
      if (params.statusFilter === 'active' && !p.isActive) return false;
      if (params.statusFilter === 'inactive' && p.isActive) return false;
      if (params.categoryId !== 'all' && p.categoryId !== params.categoryId) return false;
      if (params.brandId !== 'all' && p.brandId !== params.brandId) return false;
      if (params.scopeFilter === 'global' && !p.isGlobal) return false;
      if (params.scopeFilter !== 'all' && params.scopeFilter !== 'global') {
        if (p.isGlobal || p.exclusiveBranchCode !== params.scopeFilter) return false;
      }
      return true;
    })
    .sort(compareProductNames);
}

export async function searchProductsServer(params: {
  term: string;
  isAdminUser: boolean;
  branchScope: string[];
  maxResults?: number;
}): Promise<Product[]> {
  const raw = params.term.trim();
  if (!raw) return [];
  const normQuery = normalizeSearchText(raw);
  const tokens = tokenizeSearchQuery(raw);
  const lowerPrefix = tokens[0] || normQuery || raw.toLowerCase();
  const upperSku = raw.toUpperCase();
  const maxResults = params.maxResults ?? 40;
  const fetchLimit = tokens.length > 1 ? Math.min(90, Math.max(maxResults * 3, 60)) : maxResults;
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  const byId = new Map<string, Product>();
  const addSnap = (snapDocs: QueryDocumentSnapshot<DocumentData>[]) => {
    snapDocs.forEach((d) => {
      if (!byId.has(d.id)) {
        byId.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) });
      }
    });
  };

  if (hasGlobal) {
    const [byBarcode, bySku, byName] = await Promise.all([
      getDocs(query(collection(db, 'products'), where('barcode', '==', raw), limit(10))),
      getDocs(query(collection(db, 'products'), where('internalCode', '==', upperSku), limit(10))),
      getDocs(
        query(
          collection(db, 'products'),
          where('nameLower', '>=', lowerPrefix),
          where('nameLower', '<=', `${lowerPrefix}\uf8ff`),
          orderBy('nameLower', 'asc'),
          limit(fetchLimit)
        )
      ),
    ]);
    addSnap(byBarcode.docs);
    addSnap(bySku.docs);
    addSnap(byName.docs);
  } else {
    const queries: Promise<void>[] = [
      getDocs(
        query(
          collection(db, 'products'),
          where('isGlobal', '==', true),
          where('barcode', '==', raw),
          limit(10)
        )
      ).then((s) => addSnap(s.docs)),
      getDocs(
        query(
          collection(db, 'products'),
          where('isGlobal', '==', true),
          where('internalCode', '==', upperSku),
          limit(10)
        )
      ).then((s) => addSnap(s.docs)),
      getDocs(
        query(
          collection(db, 'products'),
          where('isGlobal', '==', true),
          where('nameLower', '>=', lowerPrefix),
          where('nameLower', '<=', `${lowerPrefix}\uf8ff`),
          orderBy('nameLower', 'asc'),
          limit(fetchLimit)
        )
      ).then((s) => addSnap(s.docs)),
    ];

    if (scopes.length > 0) {
      queries.push(
        getDocs(
          query(
            collection(db, 'products'),
            where('exclusiveBranchCode', 'in', scopes),
            where('barcode', '==', raw),
            limit(10)
          )
        ).then((s) => addSnap(s.docs)),
        getDocs(
          query(
            collection(db, 'products'),
            where('exclusiveBranchCode', 'in', scopes),
            where('internalCode', '==', upperSku),
            limit(10)
          )
        ).then((s) => addSnap(s.docs))
      );
      if (scopes.length === 1) {
        queries.push(
          getDocs(
            query(
              collection(db, 'products'),
              where('exclusiveBranchCode', '==', scopes[0]),
              where('nameLower', '>=', lowerPrefix),
              where('nameLower', '<=', `${lowerPrefix}\uf8ff`),
              orderBy('nameLower', 'asc'),
              limit(fetchLimit)
            )
          ).then((s) => addSnap(s.docs))
        );
      }
    }

    await Promise.all(queries);
  }

  const allDocs = Array.from(byId.values());
  const filtered = tokens.length > 1
    ? allDocs.filter((p) => matchesProductTokens(p, tokens))
    : allDocs;

  filtered.sort((a, b) => {
    const sa = scoreProductMatch(a, normQuery, tokens, 0);
    const sb = scoreProductMatch(b, normQuery, tokens, 0);
    if (sb !== sa) return sb - sa;
    return compareProductNames(a, b);
  });

  return filtered.slice(0, maxResults);
}

export async function fetchAllScopeProductsForCache(params: {
  isAdminUser: boolean;
  branchScope: string[];
  maxProducts?: number;
}): Promise<{ products: Product[]; complete: boolean }> {
  const maxProducts = params.maxProducts ?? 15000;
  const pageSize = 1000;
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const byId = new Map<string, Product>();

  const paginateQuery = async (baseConstraints: QueryConstraint[]): Promise<boolean> => {
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
    while (byId.size < maxProducts) {
      const constraints: QueryConstraint[] = [...baseConstraints];
      if (cursor) constraints.push(startAfter(cursor));
      constraints.push(limit(pageSize));
      const snap = await getDocs(query(collection(db, 'products'), ...constraints));
      snap.docs.forEach((d) => {
        if (!byId.has(d.id)) {
          byId.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) });
        }
      });
      if (snap.docs.length < pageSize) return true;
      cursor = snap.docs[snap.docs.length - 1];
      await yieldToMainThread();
    }
    return false;
  };

  let complete = true;
  if (hasGlobal) {
    complete = await paginateQuery([orderBy('nameLower', 'asc')]);
  } else {
    const globalDone = await paginateQuery([
      where('isGlobal', '==', true),
      orderBy('nameLower', 'asc'),
    ]);
    let branchDone = true;
    for (const branchCode of scopes) {
      const ok = await paginateQuery([
        where('exclusiveBranchCode', '==', branchCode),
        orderBy('nameLower', 'asc'),
      ]);
      if (!ok) branchDone = false;
    }
    complete = globalDone && branchDone;
  }

  const list = Array.from(byId.values());
  list.sort(compareProductNames);
  return { products: list, complete };
}

export interface CatalogVersionSeal {
  version: number;
  updatedAtMs: number;
}

const CATALOG_META_PATH = 'company_settings';
const CATALOG_META_DOC_ID = 'catalog_meta';

export async function bumpCatalogVersionSeal(actorUid: string): Promise<void> {
  if (!actorUid) return;
  try {
    await setDoc(
      doc(db, CATALOG_META_PATH, CATALOG_META_DOC_ID),
      {
        version: increment(1),
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // No bloquear operaciones de catálogo si las reglas aún no se han publicado
  }
}

export async function fetchCatalogVersionSeal(): Promise<CatalogVersionSeal | null> {
  try {
    const snap = await getDoc(doc(db, CATALOG_META_PATH, CATALOG_META_DOC_ID));
    if (!snap.exists()) return null;
    const data = snap.data() as { version?: unknown; updatedAt?: Timestamp | null };
    const version = Number(data.version);
    const updatedAtMs = data.updatedAt?.toMillis ? data.updatedAt.toMillis() : 0;
    if (!Number.isFinite(version) || version < 1) return null;
    return { version: Math.trunc(version), updatedAtMs };
  } catch {
    return null;
  }
}

/**
 * Escucha ligera sobre el único documento de versión del catálogo (1 lectura al abrir
 * y 1 lectura únicamente cuando alguien crea, edita o importa productos).
 * Falla en silencio si las reglas aún no están publicadas.
 */
export function subscribeCatalogVersionSeal(
  onSeal: (seal: CatalogVersionSeal) => void
): Unsubscribe {
  try {
    return onSnapshot(
      doc(db, CATALOG_META_PATH, CATALOG_META_DOC_ID),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as { version?: unknown; updatedAt?: Timestamp | null };
        const version = Number(data.version);
        if (!Number.isFinite(version) || version < 1) return;
        const updatedAtMs = data.updatedAt?.toMillis ? data.updatedAt.toMillis() : 0;
        onSeal({ version: Math.trunc(version), updatedAtMs });
      },
      () => {
        // Fallback silencioso: el POS continúa operando con caché local y recarga manual
      }
    );
  } catch {
    return () => {};
  }
}

/**
 * Consulta puntual (1 sola lectura) del saldo real de un producto en el almacén activo.
 * Devuelve null si no existe registro de saldo en Firestore.
 */
export async function fetchSingleInventoryBalance(
  warehouseId: string,
  productId: string
): Promise<InventoryBalance | null> {
  if (!warehouseId || !productId) return null;
  const balanceId = sanitizeDocId(`${warehouseId}_${productId}`);
  const snap = await getDoc(doc(db, 'inventory_balances', balanceId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...(snap.data() as Omit<InventoryBalance, 'id'>) };
}

export async function fetchProductDeltasSince(
  sinceMs: number,
  isAdminUser = true,
  branchScope: string[] = ['ALL']
): Promise<Product[]> {
  if (!Number.isFinite(sinceMs) || sinceMs <= 0) return [];
  const safeSince = Timestamp.fromMillis(Math.max(0, sinceMs - 2 * 60_000));
  const hasGlobal = isAdminUser || branchScope.includes('ALL');

  if (hasGlobal) {
    const snap = await getDocs(
      query(
        collection(db, 'products'),
        where('updatedAt', '>', safeSince),
        orderBy('updatedAt', 'asc'),
        limit(500)
      )
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }));
  }

  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const queries = [
    getDocs(
      query(
        collection(db, 'products'),
        where('isGlobal', '==', true),
        where('updatedAt', '>', safeSince),
        orderBy('updatedAt', 'asc'),
        limit(500)
      )
    ),
    ...scopes.map((branchCode) =>
      getDocs(
        query(
          collection(db, 'products'),
          where('exclusiveBranchCode', '==', branchCode),
          where('updatedAt', '>', safeSince),
          orderBy('updatedAt', 'asc'),
          limit(200)
        )
      )
    ),
  ];

  const snaps = await Promise.all(queries);
  const byId = new Map<string, Product>();
  for (const snap of snaps) {
    snap.docs.forEach((d) => {
      if (!byId.has(d.id)) {
        byId.set(d.id, { id: d.id, ...(d.data() as Omit<Product, 'id'>) });
      }
    });
  }
  return Array.from(byId.values());
}

/**
 * Consulta incremental (solo saldos modificados) para una sede desde la última sincronización.
 * Evita descargar todo el almacén cuando se ajusta stock, se confirma una compra o se traslada mercadería.
 */
export async function fetchBranchBalanceDeltasSince(
  branchCode: string,
  sinceMs: number
): Promise<InventoryBalance[]> {
  if (!branchCode || !Number.isFinite(sinceMs) || sinceMs <= 0) return [];
  const safeSince = Timestamp.fromMillis(Math.max(0, sinceMs - 2 * 60_000));
  const snap = await getDocs(
    query(
      collection(db, 'inventory_balances'),
      where('branchCode', '==', branchCode),
      where('updatedAt', '>', safeSince),
      orderBy('updatedAt', 'asc'),
      limit(500)
    )
  );
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) }));
}

export async function fetchAllBranchBalancesForCache(params: {
  branchCode: string;
  maxDocs?: number;
}): Promise<InventoryBalance[]> {
  if (!params.branchCode) return [];
  const maxDocs = params.maxDocs ?? 15000;
  const pageSize = 1000;
  const results: InventoryBalance[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  while (results.length < maxDocs) {
    const constraints: QueryConstraint[] = [
      where('branchCode', '==', params.branchCode),
      orderBy('productName', 'asc'),
    ];
    if (cursor) constraints.push(startAfter(cursor));
    constraints.push(limit(pageSize));
    const snap = await getDocs(query(collection(db, 'inventory_balances'), ...constraints));
    snap.docs.forEach((d) => {
      results.push({ id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) });
    });
    if (snap.docs.length < pageSize) break;
    cursor = snap.docs[snap.docs.length - 1];
    await yieldToMainThread();
  }
  return results;
}

export async function fetchAllBranchConfigsForCache(params: {
  branchCode: string;
  maxDocs?: number;
}): Promise<BranchProductConfig[]> {
  if (!params.branchCode) return [];
  const maxDocs = params.maxDocs ?? 15000;
  const pageSize = 1000;
  const results: BranchProductConfig[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  while (results.length < maxDocs) {
    const constraints: QueryConstraint[] = [
      where('branchCode', '==', params.branchCode),
    ];
    if (cursor) constraints.push(startAfter(cursor));
    constraints.push(limit(pageSize));
    const snap = await getDocs(query(collection(db, 'branch_product_configs'), ...constraints));
    snap.docs.forEach((d) => {
      results.push({ id: d.id, ...(d.data() as Omit<BranchProductConfig, 'id'>) });
    });
    if (snap.docs.length < pageSize) break;
    cursor = snap.docs[snap.docs.length - 1];
    await yieldToMainThread();
  }
  return results;
}

export async function fetchInventoryBalancesPage(params: {
  isAdminUser: boolean;
  branchScope: string[];
  warehouseId?: string;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CursorPageResult<InventoryBalance>> {
  const pageSize = params.pageSize ?? 50;
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    return { items: [], nextCursor: null, hasMore: false };
  }

  const constraints: QueryConstraint[] = [];
  if (params.warehouseId && params.warehouseId !== 'all') {
    constraints.push(where('warehouseId', '==', params.warehouseId));
  } else if (!hasGlobal) {
    constraints.push(where('branchCode', 'in', scopes));
  }
  constraints.push(orderBy('productName', 'asc'));
  if (params.cursor) constraints.push(startAfter(params.cursor));
  constraints.push(limit(pageSize));

  const snap = await getDocs(query(collection(db, 'inventory_balances'), ...constraints));
  return {
    items: snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) })),
    nextCursor: snap.docs[snap.docs.length - 1] ?? null,
    hasMore: snap.docs.length === pageSize,
  };
}

export async function fetchInventoryMovementsPage(params: {
  isAdminUser: boolean;
  branchScope: string[];
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CursorPageResult<InventoryMovement>> {
  const pageSize = params.pageSize ?? 50;
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    return { items: [], nextCursor: null, hasMore: false };
  }

  const constraints: QueryConstraint[] = [];
  if (!hasGlobal) {
    constraints.push(where('branchCode', 'in', scopes));
  }
  constraints.push(orderBy('createdAt', 'desc'));
  if (params.cursor) constraints.push(startAfter(params.cursor));
  constraints.push(limit(pageSize));

  const snap = await getDocs(query(collection(db, 'inventory_movements'), ...constraints));
  return {
    items: snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryMovement, 'id'>) })),
    nextCursor: snap.docs[snap.docs.length - 1] ?? null,
    hasMore: snap.docs.length === pageSize,
  };
}

export async function searchInventoryBalancesServer(params: {
  isAdminUser: boolean;
  branchScope: string[];
  warehouseId?: string;
  searchTerm: string;
  productIds?: string[];
  maxResults?: number;
}): Promise<InventoryBalance[]> {
  const term = params.searchTerm.trim();
  const maxResults = params.maxResults ?? 60;
  const prodIds = Array.from(new Set((params.productIds ?? []).filter(Boolean))).slice(0, 30);
  if (!term && prodIds.length === 0) return [];

  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobal && scopes.length === 0) return [];

  const byId = new Map<string, InventoryBalance>();
  const upper = term.toUpperCase();
  const capitalized = term ? term.charAt(0).toUpperCase() + term.slice(1).toLowerCase() : '';
  const titleCase = term
    ? term
        .split(/\s+/)
        .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''))
        .join(' ')
    : '';
  const namePrefixes = Array.from(new Set([term, capitalized, titleCase, upper])).filter(Boolean);

  const canAdd = (b: InventoryBalance): boolean => {
    if (params.warehouseId && params.warehouseId !== 'all' && b.warehouseId !== params.warehouseId) {
      return false;
    }
    return hasGlobal || scopes.includes(b.branchCode);
  };

  const addDocs = (docs: QueryDocumentSnapshot<DocumentData>[]) => {
    for (const d of docs) {
      if (byId.has(d.id)) continue;
      const item: InventoryBalance = { id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) };
      if (canAdd(item)) byId.set(d.id, item);
    }
  };

  if (hasGlobal) {
    const queries: Promise<void>[] = [];
    if (prodIds.length > 0) {
      queries.push(
        getDocs(
          query(collection(db, 'inventory_balances'), where('productId', 'in', prodIds), limit(90))
        ).then((s) => addDocs(s.docs))
      );
    }
    if (term) {
      queries.push(
        getDocs(
          query(
            collection(db, 'inventory_balances'),
            where('productCode', '>=', upper),
            where('productCode', '<=', `${upper}\uf8ff`),
            limit(25)
          )
        ).then((s) => addDocs(s.docs)),
        getDocs(
          query(collection(db, 'inventory_balances'), where('barcode', '==', term), limit(15))
        ).then((s) => addDocs(s.docs)),
        ...namePrefixes.slice(0, 3).map((prefix) =>
          getDocs(
            query(
              collection(db, 'inventory_balances'),
              where('productName', '>=', prefix),
              where('productName', '<=', `${prefix}\uf8ff`),
              orderBy('productName', 'asc'),
              limit(25)
            )
          ).then((s) => addDocs(s.docs))
        )
      );
    }
    await Promise.all(queries);
  } else {
    const branchList = scopes.slice(0, 3);
    const queries: Promise<void>[] = [];
    for (const bCode of branchList) {
      if (prodIds.length > 0) {
        queries.push(
          getDocs(
            query(
              collection(db, 'inventory_balances'),
              where('branchCode', '==', bCode),
              where('productId', 'in', prodIds),
              limit(60)
            )
          ).then((s) => addDocs(s.docs))
        );
      }
      if (term) {
        queries.push(
          ...namePrefixes.slice(0, 2).map((prefix) =>
            getDocs(
              query(
                collection(db, 'inventory_balances'),
                where('branchCode', '==', bCode),
                where('productName', '>=', prefix),
                where('productName', '<=', `${prefix}\uf8ff`),
                orderBy('productName', 'asc'),
                limit(25)
              )
            ).then((s) => addDocs(s.docs))
          )
        );
      }
    }
    await Promise.all(queries);
  }

  return Array.from(byId.values()).slice(0, maxResults);
}

export async function searchInventoryMovementsServer(params: {
  isAdminUser: boolean;
  branchScope: string[];
  warehouseId?: string;
  productIds: string[];
  maxResults?: number;
}): Promise<InventoryMovement[]> {
  const prodIds = Array.from(new Set(params.productIds.filter(Boolean))).slice(0, 30);
  const maxResults = params.maxResults ?? 120;
  if (prodIds.length === 0) return [];

  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobal && scopes.length === 0) return [];

  const byId = new Map<string, InventoryMovement>();
  const canAdd = (m: InventoryMovement): boolean => {
    if (params.warehouseId && params.warehouseId !== 'all' && m.warehouseId !== params.warehouseId) {
      return false;
    }
    return hasGlobal || scopes.includes(m.branchCode);
  };
  const addDocs = (docs: QueryDocumentSnapshot<DocumentData>[]) => {
    for (const d of docs) {
      if (byId.has(d.id)) continue;
      const item: InventoryMovement = { id: d.id, ...(d.data() as Omit<InventoryMovement, 'id'>) };
      if (canAdd(item)) byId.set(d.id, item);
    }
  };

  if (hasGlobal) {
    const snap = await getDocs(
      query(collection(db, 'inventory_movements'), where('productId', 'in', prodIds), limit(150))
    );
    addDocs(snap.docs);
  } else {
    const branchList = scopes.slice(0, 3);
    await Promise.all(
      branchList.map((bCode) =>
        getDocs(
          query(
            collection(db, 'inventory_movements'),
            where('branchCode', '==', bCode),
            where('productId', 'in', prodIds),
            limit(80)
          )
        ).then((s) => addDocs(s.docs))
      )
    );
  }

  return Array.from(byId.values())
    .sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt))
    .slice(0, maxResults);
}

export interface ChunkedImportProgress {
  processedCount: number;
  totalValidCount: number;
  createdCount: number;
  updatedCount: number;
  stockSyncedCount: number;
  currentChunk: number;
  totalChunks: number;
  rowErrors: { rowNumber: number; sku: string; message: string }[];
}

export async function importProductsChunked(params: {
  actorUid: string;
  actorName: string;
  isAdminUser?: boolean;
  branchScope?: string[];
  rows: ParsedImportProductRow[];
  existingCategories: Category[];
  existingBrands: Brand[];
  warehouses?: Warehouse[];
  defaultWarehouseId?: string;
  existingStockMode?: 'set' | 'add';
  startIndex?: number;
  batchSize?: number;
  shouldPauseRef?: { current: boolean };
  onProgress?: (progress: ChunkedImportProgress) => void;
}): Promise<{
  createdCount: number;
  updatedCount: number;
  stockSyncedCount: number;
  processedCount: number;
  pausedAtIndex: number | null;
  rowErrors: { rowNumber: number; sku: string; message: string }[];
}> {
  const validRows = params.rows.filter((r) => !r.error);
  if (validRows.length === 0) {
    throw new Error('No hay filas válidas para importar.');
  }

  const branchScope = params.branchScope ?? ['ALL'];
  const hasGlobalScope = Boolean(params.isAdminUser) || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  // Cada fila puede generar hasta 3 escrituras (producto + saldo almacén + movimiento Kardex)
  // Límite Firestore = 500 ops por writeBatch -> lote seguro de máx 100 filas (<= 300 ops)
  const batchSize = Math.min(100, Math.max(20, params.batchSize ?? 100));
  const startIndex = Math.max(0, params.startIndex ?? 0);

  const categoryByLower = new Map(params.existingCategories.map((c) => [c.name.toLowerCase(), c]));
  const categoryById = new Map(params.existingCategories.map((c) => [c.id, c]));
  const brandByLower = new Map(params.existingBrands.map((b) => [b.name.toLowerCase(), b]));
  const brandById = new Map(params.existingBrands.map((b) => [b.id, b]));
  const activeWarehouses = (params.warehouses ?? []).filter((w) => w.isActive);
  const defaultWarehouse =
    activeWarehouses.find((w) => w.id === params.defaultWarehouseId) ??
    activeWarehouses.find((w) => w.isPrimary) ??
    activeWarehouses[0];
  const existingStockMode = params.existingStockMode ?? 'set';

  const totalChunks = Math.ceil(validRows.length / batchSize);
  params.onProgress?.({
    processedCount: startIndex,
    totalValidCount: validRows.length,
    createdCount: 0,
    updatedCount: 0,
    stockSyncedCount: 0,
    currentChunk: Math.floor(startIndex / batchSize) + 1,
    totalChunks,
    rowErrors: [],
  });
  await yieldToMainThread();

  // 1. Detectar categorías y marcas faltantes (verificando existencia real en Firestore por ID para nunca sobrescribir createdAt)
  const candidateCats = new Map<string, string>();
  const candidateBrands = new Map<string, string>();

  for (let rIdx = 0; rIdx < validRows.length; rIdx++) {
    const row = validRows[rIdx];
    const catKey = row.categoryName.toLowerCase();
    if (!categoryByLower.has(catKey)) {
      const catId = sanitizeDocId(`cat_${row.categoryName}`);
      const existingById = categoryById.get(catId);
      if (existingById) {
        categoryByLower.set(catKey, existingById);
      } else if (!candidateCats.has(catId)) {
        candidateCats.set(catId, row.categoryName);
      }
    }

    const brandKey = row.brandName.toLowerCase();
    if (!brandByLower.has(brandKey)) {
      const brandId = sanitizeDocId(`brand_${row.brandName}`);
      const existingById = brandById.get(brandId);
      if (existingById) {
        brandByLower.set(brandKey, existingById);
      } else if (!candidateBrands.has(brandId)) {
        candidateBrands.set(brandId, row.brandName);
      }
    }

    if (rIdx > 0 && rIdx % 500 === 0) {
      await yieldToMainThread();
    }
  }

  try {
    const catEntries = Array.from(candidateCats.entries());
    const catToCreate: [string, string][] = [];
    for (let i = 0; i < catEntries.length; i += 30) {
      const slice = catEntries.slice(i, i + 30);
      const snaps = await Promise.all(slice.map(([catId]) => getDoc(doc(db, 'categories', catId))));
      snaps.forEach((snap, idx) => {
        const [catId, catName] = slice[idx];
        if (snap.exists()) {
          const data = snap.data() as Omit<Category, 'id'>;
          const catObj: Category = { id: snap.id, ...data };
          categoryById.set(catId, catObj);
          categoryByLower.set(catName.toLowerCase(), catObj);
          if (data.name) categoryByLower.set(data.name.toLowerCase(), catObj);
        } else {
          catToCreate.push([catId, catName]);
        }
      });
    }

    const brandEntries = Array.from(candidateBrands.entries());
    const brandToCreate: [string, string][] = [];
    for (let i = 0; i < brandEntries.length; i += 30) {
      const slice = brandEntries.slice(i, i + 30);
      const snaps = await Promise.all(slice.map(([brandId]) => getDoc(doc(db, 'brands', brandId))));
      snaps.forEach((snap, idx) => {
        const [brandId, brandName] = slice[idx];
        if (snap.exists()) {
          const data = snap.data() as Omit<Brand, 'id'>;
          const brandObj: Brand = { id: snap.id, ...data };
          brandById.set(brandId, brandObj);
          brandByLower.set(brandName.toLowerCase(), brandObj);
          if (data.name) brandByLower.set(data.name.toLowerCase(), brandObj);
        } else {
          brandToCreate.push([brandId, brandName]);
        }
      });
    }

    let taxBatch = writeBatch(db);
    let taxOps = 0;

    for (const [catId, catName] of catToCreate) {
      const newCat: Category = {
        id: catId,
        name: catName,
        parentId: '',
        parentName: '',
        isActive: true,
      };
      categoryById.set(catId, newCat);
      categoryByLower.set(catName.toLowerCase(), newCat);
      taxBatch.set(doc(db, 'categories', catId), {
        name: catName,
        parentId: '',
        parentName: '',
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      taxOps++;
      if (taxOps >= 300) {
        await taxBatch.commit();
        taxBatch = writeBatch(db);
        taxOps = 0;
        await yieldToMainThread();
      }
    }

    for (const [brandId, brandName] of brandToCreate) {
      const newBrand: Brand = {
        id: brandId,
        name: brandName,
        isActive: true,
      };
      brandById.set(brandId, newBrand);
      brandByLower.set(brandName.toLowerCase(), newBrand);
      taxBatch.set(doc(db, 'brands', brandId), {
        name: brandName,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      taxOps++;
      if (taxOps >= 300) {
        await taxBatch.commit();
        taxBatch = writeBatch(db);
        taxOps = 0;
        await yieldToMainThread();
      }
    }

    if (taxOps > 0) {
      await taxBatch.commit();
      await yieldToMainThread();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'categories_brands');
  }

  let createdCount = 0;
  let updatedCount = 0;
  let stockSyncedCount = 0;
  let processedCount = startIndex;
  let pausedAtIndex: number | null = null;
  const rowErrors: { rowNumber: number; sku: string; message: string }[] = [];

  for (let idx = startIndex; idx < validRows.length; idx += batchSize) {
    if (params.shouldPauseRef?.current) {
      pausedAtIndex = idx;
      break;
    }

    const chunk = validRows.slice(idx, idx + batchSize);
    const existingBySku = new Map<string, Product>();
    const existingByBarcode = new Map<string, Product>();
    const existingByNameLower = new Map<string, Product>();

    const fetchInChunks = async (field: 'internalCode' | 'barcode' | 'nameLower', values: string[]) => {
      if (values.length === 0) return;
      const subChunks: string[][] = [];
      for (let sIdx = 0; sIdx < values.length; sIdx += 30) {
        subChunks.push(values.slice(sIdx, sIdx + 30));
      }

      const addDocs = (docs: QueryDocumentSnapshot<DocumentData>[]) => {
        docs.forEach((d) => {
          const data = d.data() as Omit<Product, 'id'>;
          const prod: Product = { id: d.id, ...data };
          if (data.internalCode) existingBySku.set(data.internalCode.toUpperCase(), prod);
          if (data.barcode) existingByBarcode.set(data.barcode, prod);
          if (data.nameLower) existingByNameLower.set(data.nameLower, prod);
        });
      };

      if (hasGlobalScope) {
        const snaps = await Promise.all(
          subChunks.map((sub) => getDocs(query(collection(db, 'products'), where(field, 'in', sub))))
        );
        snaps.forEach((snap) => addDocs(snap.docs));
      } else {
        const queries: Promise<void>[] = subChunks.map((sub) =>
          getDocs(
            query(
              collection(db, 'products'),
              where('isGlobal', '==', true),
              where(field, 'in', sub)
            )
          ).then((s) => addDocs(s.docs))
        );
        for (const bCode of scopes) {
          for (const sub of subChunks) {
            queries.push(
              getDocs(
                query(
                  collection(db, 'products'),
                  where('exclusiveBranchCode', '==', bCode),
                  where(field, 'in', sub)
                )
              ).then((s) => addDocs(s.docs))
            );
          }
        }
        await Promise.all(queries);
      }
    };

    // Verificación escalonada en Firestore: 1) SKU, 2) Código de barras, 3) Nombre exacto (para productos sin SKU)
    try {
      const skus = Array.from(new Set(chunk.map((r) => r.internalCode.toUpperCase()).filter(Boolean)));
      await fetchInChunks('internalCode', skus);

      const barcodesToCheck = Array.from(
        new Set(
          chunk
            .filter((r) => r.barcode && (!r.internalCode || !existingBySku.has(r.internalCode.toUpperCase())))
            .map((r) => r.barcode)
        )
      );
      await fetchInChunks('barcode', barcodesToCheck);

      const namesToCheck = Array.from(
        new Set(
          chunk
            .filter((r) => {
              const skuHit = r.internalCode && existingBySku.has(r.internalCode.toUpperCase());
              const barHit = r.barcode && existingByBarcode.has(r.barcode);
              return !skuHit && !barHit;
            })
            .map((r) => r.name.toLowerCase())
            .filter(Boolean)
        )
      );
      await fetchInChunks('nameLower', namesToCheck);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'products');
    }

    // Verificar colisiones por ID determinístico `prod_<sku>` (ej. SKU.1 vs SKU_1 o producto de otra sede)
    const candidateSkuIdsToCheck = Array.from(
      new Set(
        chunk
          .filter((r) => {
            const matched =
              (r.internalCode ? existingBySku.get(r.internalCode.toUpperCase()) : undefined) ??
              (r.barcode ? existingByBarcode.get(r.barcode) : undefined) ??
              existingByNameLower.get(r.name.toLowerCase());
            return !matched && Boolean(r.internalCode);
          })
          .map((r) => sanitizeDocId(`prod_${r.internalCode}`))
      )
    );

    const occupiedProductIds = new Map<string, Product>();
    if (candidateSkuIdsToCheck.length > 0) {
      try {
        for (let i = 0; i < candidateSkuIdsToCheck.length; i += 30) {
          const slice = candidateSkuIdsToCheck.slice(i, i + 30);
          const snaps = await Promise.all(slice.map((pid) => getDoc(doc(db, 'products', pid))));
          snaps.forEach((snap) => {
            if (snap.exists()) {
              occupiedProductIds.set(snap.id, { id: snap.id, ...(snap.data() as Omit<Product, 'id'>) });
            }
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, 'products');
      }
    }

    const resolveWarehouseForRow = (row: ParsedImportProductRow): Warehouse | undefined => {
      if (row.warehouseInput) {
        return matchWarehouseByInput(row.warehouseInput, activeWarehouses);
      }
      if (row.exclusiveBranchCode) {
        return (
          activeWarehouses.find((w) => w.branchCode === row.exclusiveBranchCode && w.isPrimary) ??
          activeWarehouses.find((w) => w.branchCode === row.exclusiveBranchCode)
        );
      }
      return defaultWarehouse;
    };

    // Pre-resolver productos, almacenes y consultar saldos actuales en paralelo
    interface PreparedRow {
      row: ParsedImportProductRow;
      existing?: Product;
      productId: string;
      effectiveSku: string;
      targetWarehouse?: Warehouse;
      balanceId?: string;
    }

    const preparedRows: PreparedRow[] = [];
    const balanceIdsToFetch = new Set<string>();
    const claimedNewProductIds = new Set<string>();
    const plannedNewBySku = new Map<string, Product>();
    const plannedNewByBarcode = new Map<string, Product>();
    const plannedNewByNameLower = new Map<string, Product>();

    for (const row of chunk) {
      let existing =
        (row.internalCode ? existingBySku.get(row.internalCode.toUpperCase()) : undefined) ??
        (row.barcode ? existingByBarcode.get(row.barcode) : undefined) ??
        existingByNameLower.get(row.name.toLowerCase());

      const plannedMatch = !existing
        ? (row.internalCode ? plannedNewBySku.get(row.internalCode.toUpperCase()) : undefined) ??
          (row.barcode ? plannedNewByBarcode.get(row.barcode) : undefined) ??
          plannedNewByNameLower.get(row.name.toLowerCase())
        : undefined;

      let effectiveSku = row.internalCode || existing?.internalCode || plannedMatch?.internalCode || '';
      let productId: string;

      if (existing) {
        productId = existing.id;
      } else if (plannedMatch) {
        productId = plannedMatch.id;
      } else if (effectiveSku) {
        const deterministicId = sanitizeDocId(`prod_${effectiveSku}`);
        const occupying = occupiedProductIds.get(deterministicId);
        if (occupying) {
          if (occupying.internalCode.toUpperCase() === effectiveSku.toUpperCase()) {
            existing = occupying;
            productId = occupying.id;
          } else {
            // Colisión de puntuación (ej. SKU.1 vs SKU_1): asignar nuevo ID único para no sobrescribir createdAt del existente
            productId = doc(collection(db, 'products')).id;
          }
        } else if (claimedNewProductIds.has(deterministicId)) {
          productId = doc(collection(db, 'products')).id;
        } else {
          claimedNewProductIds.add(deterministicId);
          productId = deterministicId;
        }
      } else {
        productId = doc(collection(db, 'products')).id;
      }

      let targetWarehouse: Warehouse | undefined;
      let balanceId: string | undefined;

      if (row.hasInitialStock) {
        targetWarehouse = resolveWarehouseForRow(row);
        if (targetWarehouse) {
          balanceId = sanitizeDocId(`${targetWarehouse.id}_${productId}`);
          balanceIdsToFetch.add(balanceId);
        }
      }

      if (!existing && !plannedMatch) {
        const plannedProd: Product = {
          id: productId,
          internalCode: effectiveSku,
          barcode: row.barcode,
          name: row.name,
          nameLower: row.name.toLowerCase(),
          description: row.description,
          categoryId: '',
          categoryName: row.categoryName,
          subCategoryName: row.subCategoryName,
          brandId: '',
          brandName: row.brandName,
          unitOfMeasure: row.unitOfMeasure,
          imageUrl: row.imageUrl,
          purchasePrice: row.purchasePrice,
          averageCost: row.purchasePrice,
          salePrice: row.salePrice,
          wholesalePrice: row.wholesalePrice,
          extraPrices: {},
          variantsSummary: [],
          minStockDefault: row.minStockDefault,
          isGlobal: !row.exclusiveBranchCode || row.exclusiveBranchCode === 'ALL',
          exclusiveBranchCode: row.exclusiveBranchCode,
          isActive: true,
        };
        if (effectiveSku) plannedNewBySku.set(effectiveSku.toUpperCase(), plannedProd);
        if (row.barcode) plannedNewByBarcode.set(row.barcode, plannedProd);
        plannedNewByNameLower.set(row.name.toLowerCase(), plannedProd);
      }

      preparedRows.push({
        row,
        existing,
        productId,
        effectiveSku,
        targetWarehouse,
        balanceId,
      });
    }

    const balanceCache = new Map<string, Omit<InventoryBalance, 'id'> | null>();
    if (balanceIdsToFetch.size > 0) {
      try {
        const balIdsArr = Array.from(balanceIdsToFetch);
        const balSnaps = await Promise.all(
          balIdsArr.map((bId) => getDoc(doc(db, 'inventory_balances', bId)))
        );
        balSnaps.forEach((bSnap, i) => {
          balanceCache.set(
            balIdsArr[i],
            bSnap.exists() ? (bSnap.data() as Omit<InventoryBalance, 'id'>) : null
          );
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, 'inventory_balances');
      }
    }

    let batch = writeBatch(db);
    let ops = 0;
    const batchWrittenIds = new Set<string>();
    const writtenProductsById = new Map<string, Product>();

    const commitCurrentBatch = async () => {
      if (ops === 0) return;
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'products_import_batch');
      }
      batch = writeBatch(db);
      ops = 0;
      batchWrittenIds.clear();
      await yieldToMainThread();
    };

    const flushBatchIfNeeded = async (incomingIds: string[], neededOps: number) => {
      const hasCollision = incomingIds.some((id) => batchWrittenIds.has(id));
      if (ops > 0 && (hasCollision || ops + neededOps > 420)) {
        await commitCurrentBatch();
      }
    };

    for (const prep of preparedRows) {
      const { row, productId, effectiveSku, targetWarehouse, balanceId } = prep;
      // Solo tratar como actualización si ya existía en Firestore o fue creado por una fila previa en este chunk
      const liveExisting = prep.existing ?? writtenProductsById.get(productId);

      try {
        const neededIds = [productId, ...(balanceId ? [balanceId] : [])];
        await flushBatchIfNeeded(neededIds, 3);

        const cat =
          categoryByLower.get(row.categoryName.toLowerCase()) ??
          categoryById.get(sanitizeDocId(`cat_${row.categoryName}`));
        const brand =
          brandByLower.get(row.brandName.toLowerCase()) ??
          brandById.get(sanitizeDocId(`brand_${row.brandName}`));
        const isGlobal = !row.exclusiveBranchCode || row.exclusiveBranchCode === 'ALL';

        const baseAverageCost =
          liveExisting && liveExisting.averageCost > 0
            ? liveExisting.averageCost
            : row.purchasePrice;

        if (liveExisting) {
          updatedCount++;
          batch.update(doc(db, 'products', productId), {
            internalCode: effectiveSku,
            barcode: row.barcode,
            name: row.name,
            nameLower: row.name.toLowerCase(),
            description: row.description,
            categoryId: cat?.id ?? '',
            categoryName: cat?.name ?? row.categoryName,
            subCategoryName: row.subCategoryName,
            brandId: brand?.id ?? '',
            brandName: brand?.name ?? row.brandName,
            unitOfMeasure: row.unitOfMeasure,
            imageUrl: row.imageUrl,
            purchasePrice: row.purchasePrice,
            averageCost: baseAverageCost,
            salePrice: row.salePrice,
            wholesalePrice: row.wholesalePrice,
            extraPrices: liveExisting.extraPrices ?? {},
            variantsSummary: liveExisting.variantsSummary ?? [],
            minStockDefault: row.minStockDefault,
            isGlobal,
            exclusiveBranchCode: isGlobal ? '' : row.exclusiveBranchCode,
            isActive: true,
            updatedAt: serverTimestamp(),
          });
        } else {
          createdCount++;
          const createdProd: Product = {
            id: productId,
            internalCode: effectiveSku,
            barcode: row.barcode,
            name: row.name,
            nameLower: row.name.toLowerCase(),
            description: row.description,
            categoryId: cat?.id ?? '',
            categoryName: cat?.name ?? row.categoryName,
            subCategoryName: row.subCategoryName,
            brandId: brand?.id ?? '',
            brandName: brand?.name ?? row.brandName,
            unitOfMeasure: row.unitOfMeasure,
            imageUrl: row.imageUrl,
            purchasePrice: row.purchasePrice,
            averageCost: row.purchasePrice,
            salePrice: row.salePrice,
            wholesalePrice: row.wholesalePrice,
            extraPrices: {},
            variantsSummary: [],
            minStockDefault: row.minStockDefault,
            isGlobal,
            exclusiveBranchCode: isGlobal ? '' : row.exclusiveBranchCode,
            isActive: true,
          };
          writtenProductsById.set(productId, createdProd);
          if (effectiveSku) existingBySku.set(effectiveSku.toUpperCase(), createdProd);
          if (row.barcode) existingByBarcode.set(row.barcode, createdProd);
          existingByNameLower.set(row.name.toLowerCase(), createdProd);

          batch.set(doc(db, 'products', productId), {
            internalCode: effectiveSku,
            barcode: row.barcode,
            name: row.name,
            nameLower: row.name.toLowerCase(),
            description: row.description,
            categoryId: cat?.id ?? '',
            categoryName: cat?.name ?? row.categoryName,
            subCategoryName: row.subCategoryName,
            brandId: brand?.id ?? '',
            brandName: brand?.name ?? row.brandName,
            unitOfMeasure: row.unitOfMeasure,
            imageUrl: row.imageUrl,
            purchasePrice: row.purchasePrice,
            averageCost: row.purchasePrice,
            salePrice: row.salePrice,
            wholesalePrice: row.wholesalePrice,
            extraPrices: {},
            variantsSummary: [],
            minStockDefault: row.minStockDefault,
            isGlobal,
            exclusiveBranchCode: isGlobal ? '' : row.exclusiveBranchCode,
            isActive: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        batchWrittenIds.add(productId);
        ops++;

        // Sincronizar stock inicial / actualización en Inventario y Kardex si la fila incluye stock_inicial
        if (row.hasInitialStock) {
          if (!targetWarehouse || !balanceId) {
            rowErrors.push({
              rowNumber: row.rowNumber,
              sku: effectiveSku || '(sin SKU)',
              message: row.warehouseInput
                ? `Almacén "${row.warehouseInput}" no encontrado o sin acceso.`
                : 'No hay un almacén configurado para asignar el stock inicial.',
            });
          } else {
            const prevBal = balanceCache.get(balanceId) ?? null;
            const prevQty = prevBal ? prevBal.quantity : 0;
            const prevAvgCost = prevBal ? prevBal.averageCost : baseAverageCost;
            const newQty =
              prevBal && existingStockMode === 'add'
                ? Math.round((prevQty + row.initialStock) * 1000) / 1000
                : row.initialStock;
            const delta = Math.round((newQty - prevQty) * 1000) / 1000;
            const unitCost = nonNegNumber(row.purchasePrice > 0 ? row.purchasePrice : prevAvgCost);
            let newAvgCost = prevAvgCost;
            if (delta > 0 && unitCost > 0 && newQty > 0) {
              newAvgCost = Math.round(((prevQty * prevAvgCost + delta * unitCost) / newQty) * 1000) / 1000;
            }

            if (prevBal) {
              batch.update(doc(db, 'inventory_balances', balanceId), {
                productCode: effectiveSku,
                productName: truncate(row.name, 160),
                barcode: truncate(row.barcode, 64),
                quantity: newQty,
                minStock: nonNegInt(row.minStockDefault),
                averageCost: newAvgCost,
                updatedAt: serverTimestamp(),
              });
            } else {
              batch.set(doc(db, 'inventory_balances', balanceId), {
                branchId: targetWarehouse.branchId,
                branchCode: truncate(targetWarehouse.branchCode, 32),
                warehouseId: targetWarehouse.id,
                warehouseCode: truncate(targetWarehouse.code, 32),
                warehouseName: truncate(targetWarehouse.name, 100),
                productId,
                productCode: effectiveSku,
                productName: truncate(row.name, 160),
                barcode: truncate(row.barcode, 64),
                quantity: newQty,
                minStock: nonNegInt(row.minStockDefault),
                averageCost: newAvgCost,
                updatedAt: serverTimestamp(),
              });
            }
            batchWrittenIds.add(balanceId);
            ops++;

            balanceCache.set(balanceId, {
              branchId: targetWarehouse.branchId,
              branchCode: truncate(targetWarehouse.branchCode, 32),
              warehouseId: targetWarehouse.id,
              warehouseCode: truncate(targetWarehouse.code, 32),
              warehouseName: truncate(targetWarehouse.name, 100),
              productId,
              productCode: effectiveSku,
              productName: truncate(row.name, 160),
              barcode: truncate(row.barcode, 64),
              quantity: newQty,
              minStock: nonNegInt(row.minStockDefault),
              averageCost: newAvgCost,
            });

            if (delta !== 0) {
              const movRef = doc(collection(db, 'inventory_movements'));
              const isInitialEntry = !prevBal || prevQty === 0;
              const movType: InventoryMovementType = isInitialEntry && delta > 0
                ? 'entrada'
                : existingStockMode === 'add' && delta > 0
                  ? 'entrada'
                  : 'conteo_fisico';
              batch.set(movRef, {
                branchId: targetWarehouse.branchId,
                branchCode: truncate(targetWarehouse.branchCode, 32),
                warehouseId: targetWarehouse.id,
                warehouseCode: truncate(targetWarehouse.code, 32),
                productId,
                productCode: effectiveSku,
                productName: truncate(row.name, 160),
                movementType: movType,
                quantityDelta: delta,
                previousQuantity: prevQty,
                newQuantity: newQty,
                unitCost,
                referenceType: isInitialEntry ? 'stock_inicial' : 'importacion_excel',
                referenceId: movRef.id,
                notes: isInitialEntry
                  ? 'Stock inicial desde importación Excel'
                  : existingStockMode === 'add'
                    ? 'Ingreso de stock desde actualización Excel'
                    : 'Actualización de stock desde Excel',
                actorUid: params.actorUid,
                actorName: truncate(params.actorName, 120),
                createdAt: serverTimestamp(),
              });
              ops++;
            }

            stockSyncedCount++;
          }
        }
      } catch (rowErr) {
        if (
          rowErr instanceof Error &&
          (rowErr.message.includes('operationType') || rowErr.message.includes('Missing or insufficient permissions'))
        ) {
          throw rowErr;
        }
        rowErrors.push({
          rowNumber: row.rowNumber,
          sku: row.internalCode || '(sin SKU)',
          message: rowErr instanceof Error ? rowErr.message : 'Error preparando fila',
        });
      }
    }

    await commitCurrentBatch();

    processedCount = Math.min(validRows.length, idx + chunk.length);
    params.onProgress?.({
      processedCount,
      totalValidCount: validRows.length,
      createdCount,
      updatedCount,
      stockSyncedCount,
      currentChunk: Math.floor(idx / batchSize) + 1,
      totalChunks,
      rowErrors: [...rowErrors],
    });
    await yieldToMainThread();
  }

  markPosCatalogCacheStale();
  void bumpCatalogVersionSeal(params.actorUid);

  await recordAuditLog({
    actorUid: params.actorUid,
    actorName: params.actorName,
    module: 'productos',
    action: 'IMPORT_EXCEL_CATALOG',
    entityType: 'product_batch',
    entityId: `import_${Date.now()}`,
    branchCode: 'ALL',
    previousValues: {},
    newValues: {
      createdCount,
      updatedCount,
      stockSyncedCount,
      processedCount,
      pausedAtIndex,
      errorCount: rowErrors.length,
    },
    result: 'success',
    summary: `Importación masiva por lotes: ${createdCount} nuevos, ${updatedCount} actualizados, ${stockSyncedCount} saldos en inventario (${processedCount}/${validRows.length} filas).`,
  });

  return {
    createdCount,
    updatedCount,
    stockSyncedCount,
    processedCount,
    pausedAtIndex,
    rowErrors,
  };
}

export interface ReportCatalogSnapshot {
  products: Product[];
  balances: InventoryBalance[];
  productsTruncated: boolean;
  balancesTruncated: boolean;
}

async function fetchPaginatedQueryDocs<T>(params: {
  path: string;
  baseConstraints: QueryConstraint[];
  orderField: string;
  pageSize?: number;
  maxDocs?: number;
  mapDoc: (id: string, data: DocumentData) => T;
}): Promise<{ items: T[]; truncated: boolean }> {
  const pageSize = params.pageSize ?? 1000;
  const maxDocs = params.maxDocs ?? 15000;
  const items: T[] = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
  let truncated = false;

  while (items.length < maxDocs) {
    const remaining = Math.min(pageSize, maxDocs - items.length);
    const constraints: QueryConstraint[] = [
      ...params.baseConstraints,
      orderBy(params.orderField, 'asc'),
      ...(lastDoc ? [startAfter(lastDoc)] : []),
      limit(remaining),
    ];
    const snap = await getDocs(query(collection(db, params.path), ...constraints));
    for (const d of snap.docs) {
      items.push(params.mapDoc(d.id, d.data()));
    }
    if (snap.docs.length < remaining) {
      break;
    }
    lastDoc = snap.docs[snap.docs.length - 1];
    if (items.length >= maxDocs) {
      truncated = true;
      break;
    }
  }

  return { items, truncated };
}

export async function fetchAllCatalogAndBalancesForReport(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter: string;
}): Promise<ReportCatalogSnapshot> {
  const hasGlobalScope = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  const productsMap = new Map<string, Product>();
  const balancesMap = new Map<string, InventoryBalance>();
  let productsTruncated = false;
  let balancesTruncated = false;

  try {
    if (hasGlobalScope) {
      const prodRes = await fetchPaginatedQueryDocs<Product>({
        path: 'products',
        baseConstraints: [],
        orderField: 'nameLower',
        mapDoc: (id, data) => ({ id, ...(data as Omit<Product, 'id'>) }),
      });
      prodRes.items.forEach((p) => productsMap.set(p.id, p));
      productsTruncated = prodRes.truncated;
    } else {
      const globalProdRes = await fetchPaginatedQueryDocs<Product>({
        path: 'products',
        baseConstraints: [where('isGlobal', '==', true)],
        orderField: 'nameLower',
        mapDoc: (id, data) => ({ id, ...(data as Omit<Product, 'id'>) }),
      });
      globalProdRes.items.forEach((p) => productsMap.set(p.id, p));
      productsTruncated = globalProdRes.truncated;

      const targetBranches =
        params.branchFilter !== 'ALL'
          ? scopes.includes(params.branchFilter)
            ? [params.branchFilter]
            : []
          : scopes;

      for (const bCode of targetBranches) {
        const brProdRes = await fetchPaginatedQueryDocs<Product>({
          path: 'products',
          baseConstraints: [where('exclusiveBranchCode', '==', bCode)],
          orderField: 'nameLower',
          mapDoc: (id, data) => ({ id, ...(data as Omit<Product, 'id'>) }),
        });
        brProdRes.items.forEach((p) => productsMap.set(p.id, p));
        if (brProdRes.truncated) productsTruncated = true;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'products');
  }

  try {
    if (hasGlobalScope && params.branchFilter === 'ALL') {
      const balRes = await fetchPaginatedQueryDocs<InventoryBalance>({
        path: 'inventory_balances',
        baseConstraints: [],
        orderField: 'productName',
        mapDoc: (id, data) => ({ id, ...(data as Omit<InventoryBalance, 'id'>) }),
      });
      balRes.items.forEach((b) => balancesMap.set(b.id, b));
      balancesTruncated = balRes.truncated;
    } else {
      const targetBranches =
        params.branchFilter !== 'ALL'
          ? hasGlobalScope || scopes.includes(params.branchFilter)
            ? [params.branchFilter]
            : []
          : scopes;

      for (const bCode of targetBranches) {
        const balRes = await fetchPaginatedQueryDocs<InventoryBalance>({
          path: 'inventory_balances',
          baseConstraints: [where('branchCode', '==', bCode)],
          orderField: 'productName',
          mapDoc: (id, data) => ({ id, ...(data as Omit<InventoryBalance, 'id'>) }),
        });
        balRes.items.forEach((b) => balancesMap.set(b.id, b));
        if (balRes.truncated) balancesTruncated = true;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'inventory_balances');
  }

  const products = Array.from(productsMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name, 'es')
  );
  const balances = Array.from(balancesMap.values()).sort((a, b) =>
    a.productName.localeCompare(b.productName, 'es')
  );

  return { products, balances, productsTruncated, balancesTruncated };
}

export async function updateProductImageUrl(params: {
  product: Product;
  imageUrl: string;
}): Promise<Product> {
  const cleanUrl = (params.imageUrl || '').trim();
  if (cleanUrl && (cleanUrl.length > 500 || /^data:image\//i.test(cleanUrl) || !isSafeStoredMediaPath(cleanUrl))) {
    throw new Error('La imagen seleccionada debe estar almacenada en Railway.');
  }
  const prodRef = doc(db, 'products', params.product.id);
  try {
    await updateDoc(prodRef, {
      imageUrl: cleanUrl,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${params.product.id}`);
  }
  const updated: Product = {
    ...params.product,
    imageUrl: cleanUrl,
  };
  await upsertProductsInAllCachedCatalogs([updated]).catch(() => undefined);
  notifyErpRefreshed('products');
  return updated;
}

export async function fetchBalancesForProductIds(params: {
  productIds: string[];
  isAdminUser: boolean;
  branchScope: string[];
}): Promise<InventoryBalance[]> {
  const uniqueIds = Array.from(new Set(params.productIds.filter(Boolean)));
  if (uniqueIds.length === 0) return [];

  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobal && scopes.length === 0) return [];

  const byId = new Map<string, InventoryBalance>();
  const chunks: string[][] = [];
  for (let i = 0; i < uniqueIds.length; i += 30) {
    chunks.push(uniqueIds.slice(i, i + 30));
  }

  for (const chunk of chunks) {
    if (hasGlobal) {
      const snap = await getDocs(
        query(collection(db, 'inventory_balances'), where('productId', 'in', chunk), limit(300))
      );
      snap.docs.forEach((d) => {
        byId.set(d.id, { id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) });
      });
    } else {
      await Promise.all(
        scopes.map(async (bCode) => {
          const snap = await getDocs(
            query(
              collection(db, 'inventory_balances'),
              where('branchCode', '==', bCode),
              where('productId', 'in', chunk),
              limit(150)
            )
          );
          snap.docs.forEach((d) => {
            byId.set(d.id, { id: d.id, ...(d.data() as Omit<InventoryBalance, 'id'>) });
          });
        })
      );
    }
  }

  return Array.from(byId.values());
}

