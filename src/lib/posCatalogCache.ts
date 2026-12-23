import type { BranchProductConfig, InventoryBalance, Product } from '../types/erp.ts';

const DB_NAME = 'erp_pos_catalog_db_v1';
const DB_VERSION = 1;
const STORE_CATALOGS = 'catalogs';
const STORE_BRANCH_DATA = 'branch_data';
const STALE_MARKER_KEY = 'erp_pos_catalog_stale_at_v1';

export interface PosCatalogCacheRecord {
  scopeKey: string;
  syncedAtMs: number;
  complete: boolean;
  products: Product[];
  catalogVersion?: number;
}

export interface PosBranchDataCacheRecord {
  branchKey: string; // `${branchCode}__${warehouseId}`
  syncedAtMs: number;
  balances: InventoryBalance[];
  branchConfigs: BranchProductConfig[];
}

function openCatalogDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CATALOGS)) {
          db.createObjectStore(STORE_CATALOGS, { keyPath: 'scopeKey' });
        }
        if (!db.objectStoreNames.contains(STORE_BRANCH_DATA)) {
          db.createObjectStore(STORE_BRANCH_DATA, { keyPath: 'branchKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function sanitizeProductForCache(p: Product): Product {
  return {
    id: p.id,
    internalCode: p.internalCode || '',
    barcode: p.barcode || '',
    name: p.name || '',
    nameLower: p.nameLower || (p.name || '').toLowerCase(),
    description: p.description || '',
    categoryId: p.categoryId || '',
    categoryName: p.categoryName || '',
    subCategoryName: p.subCategoryName || '',
    brandId: p.brandId || '',
    brandName: p.brandName || '',
    unitOfMeasure: p.unitOfMeasure || 'UND',
    imageUrl: p.imageUrl || '',
    purchasePrice: Number(p.purchasePrice) || 0,
    averageCost: Number(p.averageCost) || 0,
    salePrice: Number(p.salePrice) || 0,
    wholesalePrice: Number(p.wholesalePrice) || 0,
    extraPrices: p.extraPrices && typeof p.extraPrices === 'object' ? { ...p.extraPrices } : {},
    variantsSummary: Array.isArray(p.variantsSummary) ? [...p.variantsSummary] : [],
    minStockDefault: Number(p.minStockDefault) || 0,
    isGlobal: Boolean(p.isGlobal),
    exclusiveBranchCode: p.exclusiveBranchCode || '',
    isActive: Boolean(p.isActive),
    isPosFavorite: Boolean(p.isPosFavorite),
    createdAt: null,
    updatedAt: null,
  };
}

function sanitizeBalanceForCache(b: InventoryBalance): InventoryBalance {
  return {
    id: b.id,
    branchId: b.branchId || '',
    branchCode: b.branchCode || '',
    warehouseId: b.warehouseId || '',
    warehouseCode: b.warehouseCode || '',
    warehouseName: b.warehouseName || '',
    productId: b.productId || '',
    productCode: b.productCode || '',
    productName: b.productName || '',
    barcode: b.barcode || '',
    quantity: Number(b.quantity) || 0,
    reservedQuantity: Number(b.reservedQuantity ?? 0) || 0,
    minStock: Number(b.minStock) || 0,
    averageCost: Number(b.averageCost) || 0,
    updatedAt: null,
  };
}

function sanitizeConfigForCache(c: BranchProductConfig): BranchProductConfig {
  return {
    id: c.id,
    branchId: c.branchId || '',
    branchCode: c.branchCode || '',
    productId: c.productId || '',
    productCode: c.productCode || '',
    productName: c.productName || '',
    isEnabled: Boolean(c.isEnabled),
    salePrice: Number(c.salePrice) || 0,
    wholesalePrice: Number(c.wholesalePrice) || 0,
    minStock: Number(c.minStock) || 0,
    updatedByUid: c.updatedByUid || '',
    updatedAt: null,
  };
}

export function buildCatalogScopeKey(isAdminUser: boolean, branchScope: string[]): string {
  if (isAdminUser || branchScope.includes('ALL')) return 'ALL';
  const sorted = branchScope.filter(Boolean).slice().sort();
  return sorted.length > 0 ? `BRANCH_${sorted.join('_')}` : 'NONE';
}

export function markPosCatalogCacheStale(): void {
  try {
    window.localStorage.setItem(STALE_MARKER_KEY, String(Date.now()));
  } catch {
    // ignorar si storage está restringido
  }
}

export function getPosCatalogStaleAtMs(): number {
  try {
    const raw = window.localStorage.getItem(STALE_MARKER_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

export async function loadPosCatalogCache(
  scopeKey: string
): Promise<PosCatalogCacheRecord | null> {
  const db = await openCatalogDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_CATALOGS, 'readonly');
      const req = tx.objectStore(STORE_CATALOGS).get(scopeKey);
      req.onsuccess = () => resolve((req.result as PosCatalogCacheRecord) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export const CATALOG_CACHE_UPDATED_EVENT = 'erp:pos-catalog-cache-updated';
const CATALOG_CACHE_CHANNEL_NAME = 'erp_pos_catalog_broadcast_v1';

let catalogBroadcastChannel: BroadcastChannel | null = null;
let catalogBroadcastSubscribed = false;

function dispatchLocalCatalogCacheUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(CATALOG_CACHE_UPDATED_EVENT));
  } catch {
    // ignorar si CustomEvent no está disponible
  }
}

function getCatalogBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!catalogBroadcastChannel) {
    try {
      catalogBroadcastChannel = new BroadcastChannel(CATALOG_CACHE_CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  if (!catalogBroadcastSubscribed && catalogBroadcastChannel) {
    catalogBroadcastSubscribed = true;
    catalogBroadcastChannel.onmessage = () => {
      dispatchLocalCatalogCacheUpdated();
    };
  }
  return catalogBroadcastChannel;
}

if (typeof window !== 'undefined') {
  getCatalogBroadcastChannel();
}

function emitCatalogCacheUpdated(): void {
  dispatchLocalCatalogCacheUpdated();
  const ch = getCatalogBroadcastChannel();
  if (ch) {
    try {
      ch.postMessage({ at: Date.now() });
    } catch {
      // ignorar si el canal no está disponible
    }
  }
}

function productMatchesScopeKey(product: Product, scopeKey: string): boolean {
  if (scopeKey === 'ALL') return true;
  if (!scopeKey.startsWith('BRANCH_')) return false;
  if (product.isGlobal) return true;
  const rawScopes = scopeKey.slice('BRANCH_'.length);
  if (!rawScopes || !product.exclusiveBranchCode) return false;
  return rawScopes.split('_').includes(product.exclusiveBranchCode);
}

export async function savePosCatalogCache(record: PosCatalogCacheRecord): Promise<void> {
  const db = await openCatalogDb();
  if (!db) return;
  const cleanRecord: PosCatalogCacheRecord = {
    scopeKey: record.scopeKey,
    syncedAtMs: record.syncedAtMs,
    complete: record.complete,
    products: record.products.map(sanitizeProductForCache),
    ...(typeof record.catalogVersion === 'number' ? { catalogVersion: record.catalogVersion } : {}),
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CATALOGS, 'readwrite');
      tx.objectStore(STORE_CATALOGS).put(cleanRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitCatalogCacheUpdated();
}

export async function upsertProductsInAllCachedCatalogs(
  productsToUpsert: Product[]
): Promise<void> {
  if (productsToUpsert.length === 0) return;
  const cleanList = productsToUpsert.map(sanitizeProductForCache);
  const db = await openCatalogDb();
  if (!db) {
    emitCatalogCacheUpdated();
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CATALOGS, 'readwrite');
      const store = tx.objectStore(STORE_CATALOGS);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result as PosCatalogCacheRecord[]) || [];
        for (const rec of records) {
          const map = new Map<string, Product>();
          for (let i = 0; i < rec.products.length; i++) {
            const p = rec.products[i];
            map.set(p.id, p);
          }
          let changed = false;
          for (const prod of cleanList) {
            if (productMatchesScopeKey(prod, rec.scopeKey)) {
              map.set(prod.id, prod);
              changed = true;
            } else if (map.delete(prod.id)) {
              changed = true;
            }
          }
          if (changed) {
            store.put({
              scopeKey: rec.scopeKey,
              syncedAtMs: rec.syncedAtMs,
              complete: rec.complete,
              products: Array.from(map.values()),
              ...(typeof rec.catalogVersion === 'number'
                ? { catalogVersion: rec.catalogVersion }
                : {}),
            });
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitCatalogCacheUpdated();
}

export async function removeProductsFromAllCachedCatalogs(
  productIds: string[]
): Promise<void> {
  if (productIds.length === 0) return;
  const idSet = new Set(productIds);
  const db = await openCatalogDb();
  if (!db) {
    emitCatalogCacheUpdated();
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CATALOGS, 'readwrite');
      const store = tx.objectStore(STORE_CATALOGS);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result as PosCatalogCacheRecord[]) || [];
        for (const rec of records) {
          const filtered = rec.products.filter((p) => !idSet.has(p.id));
          if (filtered.length !== rec.products.length) {
            store.put({
              scopeKey: rec.scopeKey,
              syncedAtMs: rec.syncedAtMs,
              complete: rec.complete,
              products: filtered,
              ...(typeof rec.catalogVersion === 'number'
                ? { catalogVersion: rec.catalogVersion }
                : {}),
            });
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitCatalogCacheUpdated();
}

export async function clearAllPosCatalogCaches(): Promise<void> {
  const db = await openCatalogDb();
  if (!db) {
    emitCatalogCacheUpdated();
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CATALOGS, 'readwrite');
      tx.objectStore(STORE_CATALOGS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitCatalogCacheUpdated();
}

export async function loadPosBranchDataCache(
  branchCode: string,
  warehouseId: string
): Promise<PosBranchDataCacheRecord | null> {
  if (!branchCode || !warehouseId) return null;
  const db = await openCatalogDb();
  if (!db) return null;
  const branchKey = `${branchCode}__${warehouseId}`;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_BRANCH_DATA, 'readonly');
      const req = tx.objectStore(STORE_BRANCH_DATA).get(branchKey);
      req.onsuccess = () => resolve((req.result as PosBranchDataCacheRecord) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function savePosBranchDataCache(
  branchCode: string,
  warehouseId: string,
  data: { syncedAtMs: number; balances: InventoryBalance[]; branchConfigs: BranchProductConfig[] }
): Promise<void> {
  if (!branchCode || !warehouseId) return;
  const db = await openCatalogDb();
  if (!db) return;
  const cleanRecord: PosBranchDataCacheRecord = {
    branchKey: `${branchCode}__${warehouseId}`,
    syncedAtMs: data.syncedAtMs,
    balances: data.balances.map(sanitizeBalanceForCache),
    branchConfigs: data.branchConfigs.map(sanitizeConfigForCache),
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_BRANCH_DATA, 'readwrite');
      tx.objectStore(STORE_BRANCH_DATA).put(cleanRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
