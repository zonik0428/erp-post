import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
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
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { sha256Hex } from '../lib/authUtils.ts';
import { auth, db } from '../lib/firebase.ts';
import { notifyErpRefreshed } from '../lib/erpRefreshBus.ts';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors.ts';
import {
  extractLoginAppearance,
  LOGIN_APPEARANCE_CACHE_KEY,
  normalizeLoginDesign,
  normalizeLoginWelcomeAnimation,
  sanitizeLoginImageUrl,
  sanitizeLoginSupportText,
  sanitizeLoginWelcomeText,
  writeLoginAppearanceCache,
  type LoginAppearanceSettings,
} from '../lib/loginAppearance.ts';
import {
  markPosCatalogCacheStale,
  upsertProductsInAllCachedCatalogs,
} from '../lib/posCatalogCache.ts';
import { sanitizePosDeviceDesign } from '../lib/posLocalPrefs.ts';
import { fetchStoredSunatPayloadText } from '../lib/sunatDownloads.ts';
import { fetchSaleById } from './erpStage4Service.ts';
import {
  DEFAULT_COMPANY_SETTINGS,
  DEFAULT_UI_PREFERENCES,
  PAYMENT_METHOD_OPTIONS,
  normalizeDefaultPosDocumentType,
  resolveBranchFiscalCompany,
  type Branch,
  type CashSession,
  type CompanySettings,
  type DocumentSeries,
  type InventoryBalance,
  type Product,
  type ProductPack,
  type ProductPackItem,
  type PurchaseExtraCost,
  type PurchaseItem,
  type PurchaseOrder,
  type PurchaseOrderItem,
  type PurchaseOrderStatus,
  type PurchaseRecord,
  type ResolvedFiscalCompany,
  type SaleRecord,
  type SunatDocumentRecord,
  type SunatPseStatus,
  type Supplier,
  type SupplierDocType,
  type SupplierReturn,
  type SupplierReturnItem,
  type TicketPaperSize,
  type TicketTemplateId,
  type UiPreferences,
  type Warehouse,
} from '../types/erp.ts';
import { recordAuditLog } from './erpStage1Service.ts';
import { bumpCatalogVersionSeal } from './erpStage3Service.ts';

function sanitizeDocId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 128);
}

function truncate(raw: string, max: number): string {
  return (raw || '').trim().slice(0, max);
}

function round2(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 100) / 100;
}

function round3(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 1000) / 1000;
}

function round4(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 10000) / 10000;
}

function timestampToMs(value?: Timestamp | null): number {
  if (!value) return 0;
  try {
    return value.toMillis();
  } catch {
    return 0;
  }
}

export async function computeDeterministicHash(input: string): Promise<string> {
  const hex = await sha256Hex(input);
  return hex.slice(0, 40).toUpperCase();
}

// ============================================================
// SUSCRIPCIONES EN TIEMPO REAL — ETAPA 5 & 6
// ============================================================

export function subscribeProductPacks(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: ProductPack[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'product_packs';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const q = hasGlobal
    ? query(collection(db, path), limit(200))
    : query(collection(db, path), where('isGlobal', '==', true), limit(200));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProductPack, 'id'>) }));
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

export function subscribeSuppliers(
  onData: (items: Supplier[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'suppliers';
  const q = query(collection(db, path), limit(250));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Supplier, 'id'>) }));
      list.sort((a, b) => a.businessName.localeCompare(b.businessName, 'es'));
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

export function subscribePurchaseOrders(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: PurchaseOrder[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'purchase_orders';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobal
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(150))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(150));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseOrder, 'id'>) }));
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

export function subscribePurchases(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: PurchaseRecord[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'purchases';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobal
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(200))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(200));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseRecord, 'id'>) }));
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

export function subscribeSupplierReturns(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: SupplierReturn[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'supplier_returns';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobal
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(150))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(150));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupplierReturn, 'id'>) }));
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

export function subscribeSunatDocuments(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: SunatDocumentRecord[]) => void,
  onError: (err: Error) => void,
  maxItems = 600
): Unsubscribe {
  const path = 'sunat_documents';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const safeLimit = Math.max(50, Math.min(1000, Math.trunc(maxItems) || 600));

  if (!hasGlobal && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobal
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(safeLimit))
    : scopes.length === 1
      ? query(collection(db, path), where('branchCode', '==', scopes[0]), orderBy('createdAt', 'desc'), limit(safeLimit))
      : query(collection(db, path), where('branchCode', 'in', scopes), limit(safeLimit));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SunatDocumentRecord, 'id'>) }));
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

export async function countSunatDocumentsScoped(params: {
  isAdminUser: boolean;
  branchScope: string[];
}): Promise<number> {
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  if (hasGlobal) {
    const snap = await getCountFromServer(collection(db, 'sunat_documents'));
    return snap.data().count;
  }
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (scopes.length === 0) return 0;
  const snap = await getCountFromServer(
    query(collection(db, 'sunat_documents'), where('branchCode', 'in', scopes))
  );
  return snap.data().count;
}

function sunatLimaDayStartTimestamp(dateStr: string): Timestamp | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const d = new Date(`${dateStr}T00:00:00-05:00`);
  return Number.isNaN(d.getTime()) ? null : Timestamp.fromDate(d);
}

function sunatLimaDayEndTimestamp(dateStr: string): Timestamp | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const d = new Date(`${dateStr}T23:59:59.999-05:00`);
  return Number.isNaN(d.getTime()) ? null : Timestamp.fromDate(d);
}

export async function fetchSunatDocumentsPage(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter?: string;
  fromDate?: string;
  toDate?: string;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<{
  items: SunatDocumentRecord[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const pageSize = params.pageSize ?? 20;
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const selectedBranch =
    params.branchFilter && params.branchFilter !== 'ALL' ? params.branchFilter.trim() : '';

  if (!hasGlobal && scopes.length === 0) {
    return { items: [], nextCursor: null, hasMore: false };
  }
  if (selectedBranch && !hasGlobal && !scopes.includes(selectedBranch)) {
    return { items: [], nextCursor: null, hasMore: false };
  }

  const constraints: QueryConstraint[] = [];
  if (selectedBranch) {
    constraints.push(where('branchCode', '==', selectedBranch));
  } else if (!hasGlobal) {
    constraints.push(where('branchCode', 'in', scopes));
  }

  const startTs = params.fromDate ? sunatLimaDayStartTimestamp(params.fromDate) : null;
  const endTs = params.toDate ? sunatLimaDayEndTimestamp(params.toDate) : null;
  if (startTs) constraints.push(where('createdAt', '>=', startTs));
  if (endTs) constraints.push(where('createdAt', '<=', endTs));

  constraints.push(orderBy('createdAt', 'desc'));
  if (params.cursor) constraints.push(startAfter(params.cursor));
  constraints.push(limit(pageSize));

  const snap = await getDocs(query(collection(db, 'sunat_documents'), ...constraints));
  return {
    items: snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SunatDocumentRecord, 'id'>) })),
    nextCursor: snap.docs[snap.docs.length - 1] ?? null,
    hasMore: snap.docs.length === pageSize,
  };
}

export async function fetchPendingSunatDocuments(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter?: string;
  maxResults?: number;
}): Promise<SunatDocumentRecord[]> {
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const selectedBranch =
    params.branchFilter && params.branchFilter !== 'ALL' ? params.branchFilter.trim() : '';

  if (!hasGlobal && scopes.length === 0) return [];
  if (selectedBranch && !hasGlobal && !scopes.includes(selectedBranch)) return [];

  const maxResults = Math.max(20, Math.min(300, Math.trunc(params.maxResults ?? 150)));
  const constraints: QueryConstraint[] = [];
  if (selectedBranch) {
    constraints.push(where('branchCode', '==', selectedBranch));
  } else if (!hasGlobal) {
    constraints.push(where('branchCode', 'in', scopes));
  }
  constraints.push(where('pseStatus', 'in', ['pending_send', 'observed', 'rejected']));
  constraints.push(limit(maxResults));

  const snap = await getDocs(query(collection(db, 'sunat_documents'), ...constraints));
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SunatDocumentRecord, 'id'>) }));
  list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
  return list;
}

export async function fetchSunatDocumentsByFilter(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter?: string;
  statusFilter?: string;
  docTypeFilter?: string;
  fromDate?: string;
  toDate?: string;
  maxResults?: number;
}): Promise<SunatDocumentRecord[]> {
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const selectedBranch =
    params.branchFilter && params.branchFilter !== 'ALL' ? params.branchFilter.trim() : '';

  if (!hasGlobal && scopes.length === 0) return [];
  if (selectedBranch && !hasGlobal && !scopes.includes(selectedBranch)) return [];

  const maxResults = Math.max(20, Math.min(200, Math.trunc(params.maxResults ?? 120)));
  const constraints: QueryConstraint[] = [];
  if (selectedBranch) {
    constraints.push(where('branchCode', '==', selectedBranch));
  } else if (!hasGlobal) {
    constraints.push(where('branchCode', 'in', scopes));
  }

  const statusVal = params.statusFilter && params.statusFilter !== 'all' ? params.statusFilter : '';
  const docTypeVal = params.docTypeFilter && params.docTypeFilter !== 'all' ? params.docTypeFilter : '';

  if (statusVal) {
    constraints.push(where('pseStatus', '==', statusVal));
  } else if (docTypeVal) {
    constraints.push(where('documentType', '==', docTypeVal));
  }
  constraints.push(limit(maxResults));

  const startMs = params.fromDate ? (sunatLimaDayStartTimestamp(params.fromDate)?.toMillis() ?? 0) : 0;
  const endMs = params.toDate ? (sunatLimaDayEndTimestamp(params.toDate)?.toMillis() ?? Infinity) : Infinity;

  const snap = await getDocs(query(collection(db, 'sunat_documents'), ...constraints));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<SunatDocumentRecord, 'id'>) }))
    .filter((d) => {
      if (statusVal && docTypeVal && d.documentType !== docTypeVal) return false;
      const ms = timestampToMs(d.createdAt);
      if (startMs && ms < startMs) return false;
      if (endMs < Infinity && ms > endMs) return false;
      return true;
    })
    .sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
}

export async function fetchSunatSnapshotOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 250
): Promise<SunatDocumentRecord[]> {
  const page = await fetchSunatDocumentsPage({
    isAdminUser,
    branchScope,
    pageSize: Math.max(50, Math.min(500, maxItems)),
  });
  return page.items;
}

export async function fetchProductPacksOnce(
  isAdminUser: boolean,
  branchScope: string[]
): Promise<ProductPack[]> {
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const q = hasGlobal
    ? query(collection(db, 'product_packs'), limit(200))
    : query(collection(db, 'product_packs'), where('isGlobal', '==', true), limit(200));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProductPack, 'id'>) }));
  list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return list;
}

export async function fetchSuppliersOnce(): Promise<Supplier[]> {
  const snap = await getDocs(query(collection(db, 'suppliers'), limit(250)));
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Supplier, 'id'>) }));
  list.sort((a, b) => a.businessName.localeCompare(b.businessName, 'es'));
  return list;
}

export async function fetchPurchaseOrdersOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 150
): Promise<PurchaseOrder[]> {
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobal && scopes.length === 0) return [];
  const safeLimit = Math.max(20, Math.min(250, maxItems));
  const q = hasGlobal
    ? query(collection(db, 'purchase_orders'), orderBy('createdAt', 'desc'), limit(safeLimit))
    : query(collection(db, 'purchase_orders'), where('branchCode', 'in', scopes), limit(safeLimit));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseOrder, 'id'>) }));
  list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
  return list;
}

export async function fetchPurchasesOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 200
): Promise<PurchaseRecord[]> {
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobal && scopes.length === 0) return [];
  const safeLimit = Math.max(20, Math.min(300, maxItems));
  const q = hasGlobal
    ? query(collection(db, 'purchases'), orderBy('createdAt', 'desc'), limit(safeLimit))
    : query(collection(db, 'purchases'), where('branchCode', 'in', scopes), limit(safeLimit));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseRecord, 'id'>) }));
  list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
  return list;
}

export async function fetchSupplierReturnsOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 150
): Promise<SupplierReturn[]> {
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobal && scopes.length === 0) return [];
  const safeLimit = Math.max(20, Math.min(250, maxItems));
  const q = hasGlobal
    ? query(collection(db, 'supplier_returns'), orderBy('createdAt', 'desc'), limit(safeLimit))
    : query(collection(db, 'supplier_returns'), where('branchCode', 'in', scopes), limit(safeLimit));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupplierReturn, 'id'>) }));
  list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
  return list;
}

export async function searchSunatDocumentsServer(params: {
  term: string;
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter?: string;
  maxResults?: number;
}): Promise<SunatDocumentRecord[]> {
  const cleanTerm = params.term.trim();
  if (!cleanTerm) return [];
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const selectedBranch =
    params.branchFilter && params.branchFilter !== 'ALL' ? params.branchFilter.trim() : '';

  if (!hasGlobal && scopes.length === 0) return [];
  if (selectedBranch && !hasGlobal && !scopes.includes(selectedBranch)) return [];

  const maxResults = params.maxResults ?? 60;
  const upper = cleanTerm.toUpperCase().replace(/\s+/g, '');
  const cleanDigits = cleanTerm.replace(/\s+/g, '');
  const byId = new Map<string, SunatDocumentRecord>();

  const addDocs = (docs: QueryDocumentSnapshot<DocumentData>[]) => {
    docs.forEach((d) => {
      if (byId.has(d.id)) return;
      const data = { id: d.id, ...(d.data() as Omit<SunatDocumentRecord, 'id'>) };
      if (selectedBranch && data.branchCode !== selectedBranch) return;
      byId.set(d.id, data);
    });
  };

  const withScope = (extra: QueryConstraint[]): QueryConstraint[] => {
    if (selectedBranch) return [where('branchCode', '==', selectedBranch), ...extra];
    return hasGlobal ? extra : [where('branchCode', 'in', scopes), ...extra];
  };

  const tasks: Promise<void>[] = [];

  // 1. Código Serie-Correlativo (ej. B001-2, B001-00000002, FC01-1) + referencia de NC
  const docMatch = upper.match(/^([A-Z0-9]{3,5})-(\d{1,8})$/);
  if (docMatch) {
    const [, ser, numStr] = docMatch;
    const numVal = parseInt(numStr, 10);
    const padded = `${ser}-${String(numVal).padStart(8, '0')}`;
    const rawNum = `${ser}-${numVal}`;
    const candidates = Array.from(new Set([padded, rawNum, upper]));
    for (const candidate of candidates) {
      tasks.push(
        getDocs(
          query(collection(db, 'sunat_documents'), ...withScope([where('fullNumber', '==', candidate), limit(10)]))
        )
          .then((s) => addDocs(s.docs))
          .catch(() => undefined),
        getDocs(
          query(
            collection(db, 'sunat_documents'),
            ...withScope([where('relatedFullNumber', '==', candidate), limit(10)])
          )
        )
          .then((s) => addDocs(s.docs))
          .catch(() => undefined)
      );
    }
  } else if (/^[A-Z]{1,2}\d{2,3}-?$/.test(upper) && hasGlobal) {
    tasks.push(
      getDocs(
        query(
          collection(db, 'sunat_documents'),
          where('fullNumber', '>=', upper),
          where('fullNumber', '<=', `${upper}\uf8ff`),
          limit(maxResults)
        )
      )
        .then((s) => addDocs(s.docs))
        .catch(() => undefined)
    );
  }

  // 2. Correlativo puro
  if (/^\d{1,8}$/.test(cleanDigits)) {
    const numVal = parseInt(cleanDigits, 10);
    if (Number.isFinite(numVal) && numVal > 0) {
      tasks.push(
        getDocs(
          query(collection(db, 'sunat_documents'), ...withScope([where('correlative', '==', numVal), limit(maxResults)]))
        )
          .then((s) => addDocs(s.docs))
          .catch(() => undefined)
      );
    }
  }

  // 3. DNI / RUC / CE exacto
  if (/^\d{6,12}$/.test(cleanDigits)) {
    tasks.push(
      getDocs(
        query(
          collection(db, 'sunat_documents'),
          ...withScope([where('customerDocNumber', '==', cleanDigits), limit(maxResults)])
        )
      )
        .then((s) => addDocs(s.docs))
        .catch(() => undefined)
    );
  }

  // 4. Prefijo de nombre de cliente (admin / alcance global)
  if (hasGlobal && !docMatch && /[a-zA-ZáéíóúñÁÉÍÓÚÑ]/.test(cleanTerm) && cleanTerm.length >= 2) {
    const upperName = cleanTerm.toUpperCase();
    const titleName = cleanTerm.charAt(0).toUpperCase() + cleanTerm.slice(1);
    const prefixes = Array.from(new Set([upperName, titleName]));
    for (const prefix of prefixes) {
      tasks.push(
        getDocs(
          query(
            collection(db, 'sunat_documents'),
            where('customerName', '>=', prefix),
            where('customerName', '<=', `${prefix}\uf8ff`),
            limit(maxResults)
          )
        )
          .then((s) => addDocs(s.docs))
          .catch(() => undefined)
      );
    }
  }

  await Promise.all(tasks);

  return Array.from(byId.values())
    .sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt))
    .slice(0, maxResults);
}

export function subscribeCompanySettings(
  onData: (settings: CompanySettings) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const ref = doc(db, 'company_settings', 'main');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onData({
          ...DEFAULT_COMPANY_SETTINGS,
          ...(snap.data() as CompanySettings),
        });
      } else {
        onData({ ...DEFAULT_COMPANY_SETTINGS, updatedByUid: '' });
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, 'company_settings/main');
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

const UI_PREFS_LOCAL_OVERRIDE_KEY = 'erp_ui_prefs_local_override_v1';
const UI_PREFS_REMOTE_CACHE_KEY = 'erp_ui_prefs_remote_cache_v1';
const UI_PREFS_LOCAL_EVENT = 'erp-ui-prefs-local-updated';

interface LocalUiPrefsOverride {
  savedAtMs: number;
  fields: Partial<Omit<UiPreferences, 'updatedByUid' | 'updatedAt'>>;
}

export function readCachedUiPreferences(): UiPreferences {
  const base: UiPreferences = { ...DEFAULT_UI_PREFERENCES, updatedByUid: '' };
  if (typeof window === 'undefined' || !window.localStorage) return base;
  try {
    const raw = window.localStorage.getItem(UI_PREFS_REMOTE_CACHE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Omit<UiPreferences, 'updatedAt'>>;
    if (!parsed || typeof parsed !== 'object') return base;
    return {
      ...base,
      ...parsed,
      updatedByUid: typeof parsed.updatedByUid === 'string' ? parsed.updatedByUid : '',
      updatedAt: undefined,
    };
  } catch {
    return base;
  }
}

function writeCachedUiPreferences(prefs: UiPreferences): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const { updatedAt: _ignoreUpdatedAt, ...serializable } = prefs;
    void _ignoreUpdatedAt;
    const serialized = JSON.stringify(serializable);
    if (window.localStorage.getItem(UI_PREFS_REMOTE_CACHE_KEY) === serialized) return;
    window.localStorage.setItem(UI_PREFS_REMOTE_CACHE_KEY, serialized);
  } catch {
    // Ignorar cuotas de almacenamiento local.
  }
}

function readLocalUiPrefsOverride(): LocalUiPrefsOverride | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(UI_PREFS_LOCAL_OVERRIDE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalUiPrefsOverride>;
    if (!parsed || typeof parsed !== 'object' || !parsed.fields || typeof parsed.fields !== 'object') {
      return null;
    }
    return {
      savedAtMs: typeof parsed.savedAtMs === 'number' ? parsed.savedAtMs : 0,
      fields: parsed.fields,
    };
  } catch {
    return null;
  }
}

function writeLocalUiPrefsOverride(
  fields: Partial<Omit<UiPreferences, 'updatedByUid' | 'updatedAt'>>
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload: LocalUiPrefsOverride = {
      savedAtMs: Date.now(),
      fields,
    };
    window.localStorage.setItem(UI_PREFS_LOCAL_OVERRIDE_KEY, JSON.stringify(payload));
    window.dispatchEvent(new Event(UI_PREFS_LOCAL_EVENT));
  } catch {
    // Ignorar cuotas de almacenamiento del navegador.
  }
}

function clearLocalUiPrefsOverride(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (window.localStorage.getItem(UI_PREFS_LOCAL_OVERRIDE_KEY) !== null) {
      window.localStorage.removeItem(UI_PREFS_LOCAL_OVERRIDE_KEY);
    }
  } catch {
    // Ignorar error de acceso a localStorage.
  }
}

function isFirestorePermissionDenied(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'permission-denied' ||
    code === 'firestore/permission-denied' ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('permission-denied')
  );
}

export function subscribeUiPreferences(
  onData: (prefs: UiPreferences) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const ref = doc(db, 'company_settings', 'ui_preferences');
  let latestRemote: UiPreferences = readCachedUiPreferences();

  const emitMerged = () => {
    const localOverride = readLocalUiPrefsOverride();
    if (!localOverride) {
      writeLoginAppearanceCache(latestRemote);
      writeCachedUiPreferences(latestRemote);
      onData(latestRemote);
      return;
    }
    const remoteMs = timestampToMs(latestRemote.updatedAt);
    const hasCloudCustomFields =
      typeof latestRemote.customAccentHex === 'string' ||
      typeof latestRemote.darkSidebarHoverHex === 'string' ||
      typeof latestRemote.sidebarBlurPx === 'number' ||
      typeof latestRemote.sidebarTransparency === 'number' ||
      typeof latestRemote.loginDesign === 'string' ||
      typeof latestRemote.loginWelcomeEnabled === 'boolean' ||
      typeof latestRemote.loginWelcomeText === 'string' ||
      typeof latestRemote.loginWelcomeDynamicGreeting === 'boolean' ||
      typeof latestRemote.loginWelcomeAnimation === 'string' ||
      typeof latestRemote.loginSupportText === 'string' ||
      typeof latestRemote.sleepPosEnabled === 'boolean' ||
      typeof latestRemote.sleepAdminEnabled === 'boolean' ||
      Boolean(latestRemote.posDesignConfig);
    if (hasCloudCustomFields && remoteMs > localOverride.savedAtMs + 2000) {
      clearLocalUiPrefsOverride();
      writeLoginAppearanceCache(latestRemote);
      writeCachedUiPreferences(latestRemote);
      onData(latestRemote);
      return;
    }
    const merged: UiPreferences = {
      ...latestRemote,
      ...localOverride.fields,
    };
    writeLoginAppearanceCache(merged);
    writeCachedUiPreferences(merged);
    onData(merged);
  };

  const onLocalUpdate = () => emitMerged();
  if (typeof window !== 'undefined') {
    window.addEventListener(UI_PREFS_LOCAL_EVENT, onLocalUpdate);
  }

  const unsubSnapshot = onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        latestRemote = {
          ...DEFAULT_UI_PREFERENCES,
          ...(snap.data() as UiPreferences),
        };
      } else {
        latestRemote = { ...DEFAULT_UI_PREFERENCES, updatedByUid: '' };
      }
      emitMerged();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, 'company_settings/ui_preferences');
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );

  return () => {
    unsubSnapshot();
    if (typeof window !== 'undefined') {
      window.removeEventListener(UI_PREFS_LOCAL_EVENT, onLocalUpdate);
    }
  };
}

interface FirestoreRestStringValue {
  stringValue?: string;
  booleanValue?: boolean;
}

function parsePublicLoginBrandingRestFields(
  fields: Record<string, FirestoreRestStringValue> | undefined
): LoginAppearanceSettings | null {
  if (!fields || typeof fields !== 'object') return null;
  return extractLoginAppearance({
    loginDesign: fields.loginDesign?.stringValue as LoginAppearanceSettings['loginDesign'] | undefined,
    loginImageGlassUrl: fields.loginImageGlassUrl?.stringValue,
    loginImageSplitUrl: fields.loginImageSplitUrl?.stringValue,
    loginImageDarkUrl: fields.loginImageDarkUrl?.stringValue,
    loginWelcomeEnabled: fields.loginWelcomeEnabled?.booleanValue,
    loginWelcomeText: fields.loginWelcomeText?.stringValue,
    loginWelcomeDynamicGreeting: fields.loginWelcomeDynamicGreeting?.booleanValue,
    loginWelcomeAnimation: fields.loginWelcomeAnimation?.stringValue as
      | LoginAppearanceSettings['loginWelcomeAnimation']
      | undefined,
    loginSupportText: fields.loginSupportText?.stringValue,
  });
}

export function subscribePublicLoginBranding(
  onData: (appearance: LoginAppearanceSettings) => void
): Unsubscribe {
  let active = true;
  let receivedSnapshot = false;
  const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;

  // En pestaña incógnito o dispositivo nuevo (sin caché local), consulta REST directa en paralelo
  // para evitar esperar ~2-3s al handshake inicial WebChannel de Firestore.
  const hasLocalCache = (() => {
    try {
      return typeof window !== 'undefined' && Boolean(window.localStorage.getItem(LOGIN_APPEARANCE_CACHE_KEY));
    } catch {
      return false;
    }
  })();

  if (!hasLocalCache && typeof fetch === 'function' && firebaseConfig.projectId) {
    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/public_branding/login`;
    const timer =
      abortController && typeof window !== 'undefined'
        ? window.setTimeout(() => abortController.abort(), 3500)
        : null;
    void fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: abortController?.signal,
    })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((json: { fields?: Record<string, FirestoreRestStringValue> } | null) => {
        if (!active || receivedSnapshot || !json?.fields) return;
        const extracted = parsePublicLoginBrandingRestFields(json.fields);
        if (!extracted) return;
        writeLoginAppearanceCache(extracted);
        onData(extracted);
      })
      .catch(() => {
        // Fallback silencioso: el listener onSnapshot resolverá la carga.
      })
      .finally(() => {
        if (timer !== null && typeof window !== 'undefined') {
          window.clearTimeout(timer);
        }
      });
  }

  const ref = doc(db, 'public_branding', 'login');
  const unsub = onSnapshot(
    ref,
    (snap) => {
      receivedSnapshot = true;
      if (!snap.exists()) return;
      const extracted = extractLoginAppearance(snap.data() as Partial<LoginAppearanceSettings>);
      writeLoginAppearanceCache(extracted);
      onData(extracted);
    },
    () => {
      // Si public_branding/login aún no está habilitado en Firestore Rules, mantener caché local sin bloquear el login.
    }
  );

  return () => {
    active = false;
    abortController?.abort();
    unsub();
  };
}

export async function syncPublicLoginBranding(params: {
  actorUid: string;
  appearance: LoginAppearanceSettings;
}): Promise<boolean> {
  const effectiveUid = auth.currentUser?.uid || params.actorUid;
  if (!effectiveUid) return false;
  const clean = extractLoginAppearance(params.appearance);
  try {
    await setDoc(doc(db, 'public_branding', 'login'), {
      ...clean,
      updatedByUid: effectiveUid,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    if (isFirestorePermissionDenied(err)) {
      console.warn('Firestore rechazó public_branding/login (publica firestore.rules):', err);
      return false;
    }
    throw err;
  }
}

export async function ensurePublicLoginBrandingBackfilled(params: {
  actorUid: string;
  prefs: UiPreferences;
}): Promise<void> {
  const effectiveUid = auth.currentUser?.uid || params.actorUid;
  if (!effectiveUid) return;
  try {
    const publicRef = doc(db, 'public_branding', 'login');
    const snap = await getDoc(publicRef);
    if (snap.exists()) return;
    const appearance = extractLoginAppearance(params.prefs);
    await setDoc(publicRef, {
      ...appearance,
      updatedByUid: effectiveUid,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Silencioso: si aún faltan reglas o red, se reintentará al guardar desde Configuración.
  }
}

// ============================================================
// PACKS / CONJUNTOS / PROMOCIONES
// ============================================================

export async function saveProductPack(params: {
  actorUid: string;
  actorName: string;
  existing: ProductPack | null;
  code: string;
  name: string;
  description: string;
  items: ProductPackItem[];
  packPrice: number;
  wholesalePackPrice: number;
  isGlobal: boolean;
  exclusiveBranchCode: string;
  isActive: boolean;
}): Promise<string> {
  const cleanCode = params.code.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 48);
  const cleanName = truncate(params.name, 160);
  if (cleanCode.length < 2) throw new Error('El código del pack debe tener al menos 2 caracteres válidos (A-Z, 0-9, ., _, -).');
  if (cleanName.length < 2) throw new Error('Ingresa un nombre válido para el pack o promoción.');
  if (params.items.length === 0) throw new Error('Agrega al menos un producto dentro del pack.');

  const cleanItems: ProductPackItem[] = params.items.slice(0, 20).map((it) => ({
    productId: it.productId,
    productCode: truncate(it.productCode, 48),
    productName: truncate(it.productName, 160),
    quantity: Math.max(0.01, round3(Number(it.quantity) || 1)),
  }));

  const packId = params.existing ? params.existing.id : sanitizeDocId(`pack_${cleanCode}`);
  const packPrice = round2(Math.max(0, Number(params.packPrice) || 0));
  const wholesalePackPrice = round2(Math.max(0, Number(params.wholesalePackPrice) || packPrice));
  const path = `product_packs/${packId}`;

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'product_packs', packId), {
        name: cleanName,
        description: truncate(params.description, 300),
        items: cleanItems,
        packPrice,
        wholesalePackPrice,
        isGlobal: params.isGlobal,
        exclusiveBranchCode: params.isGlobal ? '' : truncate(params.exclusiveBranchCode, 32),
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'product_packs', packId), {
        code: cleanCode,
        name: cleanName,
        description: truncate(params.description, 300),
        items: cleanItems,
        packPrice,
        wholesalePackPrice,
        isGlobal: params.isGlobal,
        exclusiveBranchCode: params.isGlobal ? '' : truncate(params.exclusiveBranchCode, 32),
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'productos',
      action: params.existing ? 'UPDATE_PRODUCT_PACK' : 'CREATE_PRODUCT_PACK',
      entityType: 'product_pack',
      entityId: packId,
      branchCode: params.isGlobal ? 'ALL' : params.exclusiveBranchCode,
      previousValues: {},
      newValues: { code: cleanCode, packPrice, itemsCount: cleanItems.length, isActive: params.isActive },
      result: 'success',
      summary: `Pack ${cleanCode} — ${cleanName} (${cleanItems.length} componentes, S/ ${packPrice.toFixed(2)}).`,
    });

    notifyErpRefreshed('catalog_meta');
    return packId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================
// PROVEEDORES Y ÓRDENES DE COMPRA
// ============================================================

export async function saveSupplier(params: {
  actorUid: string;
  actorName: string;
  existing: Supplier | null;
  documentType: SupplierDocType;
  documentNumber: string;
  businessName: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  paymentTerms: string;
  notes: string;
  isActive: boolean;
}): Promise<string> {
  const cleanDoc = truncate(params.documentNumber.replace(/\s+/g, ''), 30);
  const cleanName = truncate(params.businessName, 160);
  if (cleanDoc.length < 3) throw new Error('Ingresa un RUC, DNI o Tax ID válido (mínimo 3 caracteres).');
  if (cleanName.length < 2) throw new Error('Ingresa la razón social del proveedor.');
  if (params.documentType === 'ruc' && !/^\d{11}$/.test(cleanDoc)) {
    throw new Error('El RUC del proveedor debe tener 11 dígitos.');
  }

  const supplierId = params.existing
    ? params.existing.id
    : sanitizeDocId(`sup_${params.documentType}_${cleanDoc}`);
  const path = `suppliers/${supplierId}`;

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'suppliers', supplierId), {
        documentType: params.documentType,
        documentNumber: cleanDoc,
        businessName: cleanName,
        contactName: truncate(params.contactName, 120),
        phone: truncate(params.phone, 30),
        email: truncate(params.email, 160),
        address: truncate(params.address, 240),
        paymentTerms: truncate(params.paymentTerms, 100),
        notes: truncate(params.notes, 300),
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'suppliers', supplierId), {
        documentType: params.documentType,
        documentNumber: cleanDoc,
        businessName: cleanName,
        contactName: truncate(params.contactName, 120),
        phone: truncate(params.phone, 30),
        email: truncate(params.email, 160),
        address: truncate(params.address, 240),
        paymentTerms: truncate(params.paymentTerms, 100),
        notes: truncate(params.notes, 300),
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'compras',
      action: params.existing ? 'UPDATE_SUPPLIER' : 'CREATE_SUPPLIER',
      entityType: 'supplier',
      entityId: supplierId,
      branchCode: 'ALL',
      previousValues: {},
      newValues: { documentNumber: cleanDoc, businessName: cleanName, isActive: params.isActive },
      result: 'success',
      summary: `Proveedor ${cleanDoc} — ${cleanName} guardado.`,
    });

    notifyErpRefreshed('compras');
    return supplierId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createPurchaseOrder(params: {
  actorUid: string;
  actorName: string;
  supplier: Supplier;
  branch: Branch;
  warehouse: Warehouse;
  items: PurchaseOrderItem[];
  notes: string;
}): Promise<string> {
  if (params.items.length === 0) {
    throw new Error('Agrega al menos un producto a la orden de compra.');
  }
  const cleanItems = params.items.slice(0, 60).map((it) => ({
    productId: it.productId,
    productCode: truncate(it.productCode, 48),
    productName: truncate(it.productName, 160),
    quantity: Math.max(0.01, round3(it.quantity)),
    estimatedUnitCostPen: Math.max(0, round4(it.estimatedUnitCostPen)),
  }));
  const totalEstimatedPen = round2(
    cleanItems.reduce((acc, it) => acc + it.quantity * it.estimatedUnitCostPen, 0)
  );
  const code = `OC-${Date.now().toString().slice(-6)}`;
  const orderRef = doc(collection(db, 'purchase_orders'));

  try {
    await setDoc(orderRef, {
      code,
      supplierId: params.supplier.id,
      supplierName: truncate(params.supplier.businessName, 160),
      branchId: params.branch.id,
      branchCode: truncate(params.branch.code, 32),
      warehouseId: params.warehouse.id,
      warehouseCode: truncate(params.warehouse.code, 32),
      status: 'pendiente',
      items: cleanItems,
      totalEstimatedPen,
      notes: truncate(params.notes, 300),
      createdByUid: params.actorUid,
      createdByName: truncate(params.actorName, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'compras',
      action: 'CREATE_PURCHASE_ORDER',
      entityType: 'purchase_order',
      entityId: orderRef.id,
      branchCode: params.branch.code,
      previousValues: {},
      newValues: { code, supplierName: params.supplier.businessName, totalEstimatedPen },
      result: 'success',
      summary: `Orden de compra ${code} emitida a ${params.supplier.businessName} (S/ ${totalEstimatedPen.toFixed(2)}).`,
    });

    notifyErpRefreshed('compras');
    return code;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'purchase_orders');
  }
}

export async function updatePurchaseOrderStatus(params: {
  actorUid: string;
  actorName: string;
  order: PurchaseOrder;
  status: PurchaseOrderStatus;
  notes?: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'purchase_orders', params.order.id), {
      status: params.status,
      notes: truncate(params.notes ?? params.order.notes, 300),
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'compras',
      action: 'UPDATE_PURCHASE_ORDER_STATUS',
      entityType: 'purchase_order',
      entityId: params.order.id,
      branchCode: params.order.branchCode,
      previousValues: { status: params.order.status },
      newValues: { status: params.status },
      result: 'success',
      summary: `Orden ${params.order.code} actualizada a estado "${params.status}".`,
    });
    notifyErpRefreshed('compras');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `purchase_orders/${params.order.id}`);
  }
}

// ============================================================
// COMPRAS NACIONALES / IMPORTACIÓN CON PRORRATEO DE COSTOS
// ============================================================

export interface ProrationLineInput {
  product: Product;
  quantity: number;
  unitInvoiceCostOriginal: number;
  salePricePen?: number;
  productName?: string;
}

export interface ProrationPreviewResult {
  items: PurchaseItem[];
  subtotalGoodsPen: number;
  extraCostsTotalPen: number;
  totalLandedPen: number;
  projectedSalesPen: number;
  estimatedProfitPen: number;
  profitMarginPct: number;
}

export function computePurchaseProration(params: {
  lines: ProrationLineInput[];
  currency: 'PEN' | 'USD';
  exchangeRate: number;
  prorationMethod: 'valor' | 'cantidad';
  extraCosts: PurchaseExtraCost[];
}): ProrationPreviewResult {
  const fx = params.currency === 'USD' ? Math.max(0.01, Number(params.exchangeRate) || 1) : 1;
  const cleanExtra = params.extraCosts.filter((c) => c.amountPen > 0);
  const extraCostsTotalPen = round2(cleanExtra.reduce((acc, c) => acc + Number(c.amountPen || 0), 0));

  const validLines = params.lines.filter((l) => l.quantity > 0);
  const baseGoods = validLines.map((l) => {
    const qty = round3(l.quantity);
    const unitOrig = round4(Math.max(0, l.unitInvoiceCostOriginal));
    const unitPen = round4(unitOrig * fx);
    const baseLinePen = round2(qty * unitPen);
    const rawSale =
      l.salePricePen !== undefined && Number.isFinite(l.salePricePen)
        ? l.salePricePen
        : l.product.salePrice;
    const salePricePen = round2(Math.max(0, rawSale));
    return { l, qty, unitOrig, unitPen, baseLinePen, salePricePen };
  });

  const subtotalGoodsPen = round2(baseGoods.reduce((acc, r) => acc + r.baseLinePen, 0));
  const totalQty = round3(baseGoods.reduce((acc, r) => acc + r.qty, 0));

  let allocatedExtraAcc = 0;
  const items: PurchaseItem[] = baseGoods.map((row, idx) => {
    let lineExtraPen = 0;
    if (extraCostsTotalPen > 0) {
      if (idx === baseGoods.length - 1) {
        lineExtraPen = round2(Math.max(0, extraCostsTotalPen - allocatedExtraAcc));
      } else {
        const share =
          params.prorationMethod === 'valor' && subtotalGoodsPen > 0
            ? row.baseLinePen / subtotalGoodsPen
            : totalQty > 0
              ? row.qty / totalQty
              : 1 / baseGoods.length;
        lineExtraPen = round2(extraCostsTotalPen * share);
        allocatedExtraAcc = round2(allocatedExtraAcc + lineExtraPen);
      }
    }

    const proratedExtraPerUnitPen = row.qty > 0 ? round4(lineExtraPen / row.qty) : 0;
    const landedUnitCostPen = round4(row.unitPen + proratedExtraPerUnitPen);
    const lineTotalPen = round2(row.baseLinePen + lineExtraPen);

    const effectiveName = truncate(row.l.productName ?? row.l.product.name, 160) || row.l.product.name;

    return {
      productId: row.l.product.id,
      productCode: row.l.product.internalCode,
      productName: effectiveName,
      quantity: row.qty,
      unitInvoiceCostOriginal: row.unitOrig,
      unitInvoiceCostPen: row.unitPen,
      proratedExtraPerUnitPen,
      landedUnitCostPen,
      lineTotalPen,
      salePricePen: row.salePricePen,
    };
  });

  const totalLandedPen = round2(subtotalGoodsPen + extraCostsTotalPen);
  const projectedSalesPen = round2(
    items.reduce((acc, it) => acc + it.quantity * (it.salePricePen ?? 0), 0)
  );
  const estimatedProfitPen = round2(projectedSalesPen - totalLandedPen);
  const profitMarginPct =
    projectedSalesPen > 0 ? round2((estimatedProfitPen / projectedSalesPen) * 100) : 0;

  return {
    items,
    subtotalGoodsPen,
    extraCostsTotalPen,
    totalLandedPen,
    projectedSalesPen,
    estimatedProfitPen,
    profitMarginPct,
  };
}

export async function confirmPurchaseWithProration(params: {
  actorUid: string;
  actorName: string;
  supplier: Supplier;
  branch: Branch;
  warehouse: Warehouse;
  purchaseType: 'nacional' | 'importacion';
  documentType: 'factura' | 'invoice' | 'boleta' | 'dua';
  documentNumber: string;
  currency: 'PEN' | 'USD';
  exchangeRate: number;
  prorationMethod: 'valor' | 'cantidad';
  extraCosts: PurchaseExtraCost[];
  lines: ProrationLineInput[];
  orderId?: string;
  notes: string;
  canUpdateCatalogSalePrice?: boolean;
}): Promise<PurchaseRecord> {
  if (params.lines.length === 0) {
    throw new Error('Agrega al menos un producto en el comprobante de compra.');
  }
  const cleanDocNum = truncate(params.documentNumber, 40);
  if (cleanDocNum.length < 2) {
    throw new Error('Ingresa el número de factura, invoice o DUA de compra.');
  }

  const computed = computePurchaseProration({
    lines: params.lines,
    currency: params.currency,
    exchangeRate: params.exchangeRate,
    prorationMethod: params.prorationMethod,
    extraCosts: params.extraCosts,
  });

  if (computed.items.length === 0) {
    throw new Error('Las cantidades de compra deben ser mayores a cero.');
  }

  const cleanExtraCosts = params.extraCosts
    .filter((c) => c.label.trim() && c.amountPen > 0)
    .slice(0, 15)
    .map((c) => ({ label: truncate(c.label, 80), amountPen: round2(c.amountPen) }));

  // Consolidar cantidades por productId por si se repitió un producto en el formulario
  const mergedItemsMap = new Map<string, PurchaseItem>();
  for (const it of computed.items) {
    const prev = mergedItemsMap.get(it.productId);
    if (!prev) {
      mergedItemsMap.set(it.productId, { ...it });
    } else {
      const totalQty = round3(prev.quantity + it.quantity);
      const totalLine = round2(prev.lineTotalPen + it.lineTotalPen);
      const landedAvg = totalQty > 0 ? round4(totalLine / totalQty) : it.landedUnitCostPen;
      mergedItemsMap.set(it.productId, {
        ...prev,
        quantity: totalQty,
        landedUnitCostPen: landedAvg,
        lineTotalPen: totalLine,
        salePricePen: it.salePricePen ?? prev.salePricePen,
      });
    }
  }
  // Preservar el orden exacto en que fueron agregados en el formulario (más recientes primero)
  const finalItems = Array.from(mergedItemsMap.values());
  const readOrderItems = [...finalItems].sort((a, b) =>
    a.productId.localeCompare(b.productId)
  );

  const code = `${params.purchaseType === 'importacion' ? 'IMP' : 'CMP'}-${Date.now().toString().slice(-6)}`;
  const purchaseRef = doc(collection(db, 'purchases'));
  const orderRef = params.orderId ? doc(db, 'purchase_orders', params.orderId) : null;
  const renamedForBalances: { productId: string; newName: string }[] = [];
  const updatedCatalogProducts: Product[] = [];
  const lineProductById = new Map(params.lines.map((l) => [l.product.id, l.product]));

  try {
    await runTransaction(db, async (tx) => {
      const reads = await Promise.all(
        readOrderItems.map(async (item) => {
          const prodRef = doc(db, 'products', item.productId);
          const balId = sanitizeDocId(`${params.warehouse.id}_${item.productId}`);
          const balRef = doc(db, 'inventory_balances', balId);
          const [prodSnap, balSnap] = await Promise.all([tx.get(prodRef), tx.get(balRef)]);
          return { item, prodRef, prodSnap, balRef, balSnap };
        })
      );

      let orderExists = false;
      if (orderRef) {
        const ordSnap = await tx.get(orderRef);
        orderExists = ordSnap.exists() && (ordSnap.data() as PurchaseOrder).status !== 'anulada';
      }

      for (const { item, prodRef, prodSnap, balRef, balSnap } of reads) {
        if (!prodSnap.exists()) {
          throw new Error(`Producto ${item.productCode} no existe en el catálogo.`);
        }
        const prodData = prodSnap.data() as Omit<Product, 'id'>;
        const landedRounded = round2(item.landedUnitCostPen);

        // Determinar si se actualiza nombre y/o precio de venta en el producto maestro
        const requestedName = truncate(item.productName, 160);
        const shouldUpdateName =
          Boolean(params.canUpdateCatalogSalePrice) &&
          requestedName.length >= 2 &&
          requestedName !== prodData.name;
        const effectiveProductName = shouldUpdateName ? requestedName : prodData.name;
        item.productName = effectiveProductName;

        const requestedSalePrice =
          typeof item.salePricePen === 'number' && Number.isFinite(item.salePricePen)
            ? round2(Math.max(0, item.salePricePen))
            : prodData.salePrice;
        const shouldUpdateSalePrice =
          Boolean(params.canUpdateCatalogSalePrice) &&
          Math.abs(prodData.salePrice - requestedSalePrice) >= 0.01;
        const effectiveNewSalePrice = shouldUpdateSalePrice
          ? requestedSalePrice
          : prodData.salePrice;

        const prevQty = balSnap.exists() ? (balSnap.data() as InventoryBalance).quantity : 0;
        const wasNegative = prevQty < 0;
        const baseQty = wasNegative ? 0 : prevQty;
        const prevAvg = balSnap.exists()
          ? (balSnap.data() as InventoryBalance).averageCost
          : prodData.averageCost || prodData.purchasePrice;
        const newQty = round3(baseQty + item.quantity);
        const newAvgCost =
          newQty > 0
            ? round2((baseQty * prevAvg + item.quantity * item.landedUnitCostPen) / newQty)
            : landedRounded;

        if (balSnap.exists()) {
          tx.update(balRef, {
            productCode: prodData.internalCode,
            productName: effectiveProductName,
            barcode: prodData.barcode || '',
            quantity: newQty,
            minStock: Math.trunc((balSnap.data() as InventoryBalance).minStock),
            averageCost: newAvgCost,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(balRef, {
            branchId: params.branch.id,
            branchCode: truncate(params.branch.code, 32),
            warehouseId: params.warehouse.id,
            warehouseCode: truncate(params.warehouse.code, 32),
            warehouseName: truncate(params.warehouse.name, 100),
            productId: item.productId,
            productCode: prodData.internalCode,
            productName: effectiveProductName,
            barcode: prodData.barcode || '',
            quantity: newQty,
            minStock: Math.trunc(prodData.minStockDefault || 0),
            averageCost: newAvgCost,
            updatedAt: serverTimestamp(),
          });
        }

        // Actualizar costo de compra, costo promedio ponderado y (si tiene permiso) nombre / precio de venta
        tx.update(prodRef, {
          purchasePrice: landedRounded,
          averageCost: newAvgCost,
          ...(shouldUpdateSalePrice ? { salePrice: effectiveNewSalePrice } : {}),
          ...(shouldUpdateName
            ? { name: effectiveProductName, nameLower: effectiveProductName.toLowerCase() }
            : {}),
          updatedAt: serverTimestamp(),
        });

        if (shouldUpdateName) {
          renamedForBalances.push({ productId: item.productId, newName: effectiveProductName });
        }

        const baseProd = lineProductById.get(item.productId);
        if (baseProd) {
          updatedCatalogProducts.push({
            ...baseProd,
            name: effectiveProductName,
            nameLower: effectiveProductName.toLowerCase(),
            purchasePrice: landedRounded,
            averageCost: newAvgCost,
            salePrice: effectiveNewSalePrice,
          });
        }

        if (
          Math.abs(prodData.purchasePrice - landedRounded) >= 0.01 ||
          shouldUpdateSalePrice
        ) {
          const histRef = doc(collection(db, 'price_history'));
          tx.set(histRef, {
            productId: item.productId,
            productCode: prodData.internalCode,
            productName: effectiveProductName,
            branchCode: truncate(params.branch.code, 32),
            previousSalePrice: prodData.salePrice,
            newSalePrice: effectiveNewSalePrice,
            previousPurchasePrice: prodData.purchasePrice,
            newPurchasePrice: landedRounded,
            actorUid: params.actorUid,
            actorName: truncate(params.actorName, 120),
            reason: truncate(
              shouldUpdateSalePrice
                ? `Compra ${code} (${params.purchaseType}) costo aterrizado y P. Venta actualizado`
                : `Compra ${code} (${params.purchaseType}) costo aterrizado`,
              200
            ),
            createdAt: serverTimestamp(),
          });
        }

        const movRef = doc(collection(db, 'inventory_movements'));
        tx.set(movRef, {
          branchId: params.branch.id,
          branchCode: truncate(params.branch.code, 32),
          warehouseId: params.warehouse.id,
          warehouseCode: truncate(params.warehouse.code, 32),
          productId: item.productId,
          productCode: prodData.internalCode,
          productName: effectiveProductName,
          movementType: 'entrada',
          quantityDelta: round3(newQty - prevQty),
          previousQuantity: prevQty,
          newQuantity: newQty,
          unitCost: landedRounded,
          referenceType: params.purchaseType === 'importacion' ? 'compra_importacion' : 'compra_nacional',
          referenceId: purchaseRef.id,
          notes: truncate(
            `${code} · ${params.supplier.businessName} (${cleanDocNum})${
              wasNegative ? ` · stock negativo ${prevQty} normalizado a 0` : ''
            }`,
            300
          ),
          actorUid: params.actorUid,
          actorName: truncate(params.actorName, 120),
          createdAt: serverTimestamp(),
        });
      }

      if (orderRef && orderExists) {
        tx.update(orderRef, {
          status: 'recibida',
          notes: truncate(`Recibida con compra ${code}`, 300),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(purchaseRef, {
        code,
        supplierId: params.supplier.id,
        supplierDocNumber: truncate(params.supplier.documentNumber, 30),
        supplierName: truncate(params.supplier.businessName, 160),
        branchId: params.branch.id,
        branchCode: truncate(params.branch.code, 32),
        warehouseId: params.warehouse.id,
        warehouseCode: truncate(params.warehouse.code, 32),
        purchaseType: params.purchaseType,
        documentType: params.documentType,
        documentNumber: cleanDocNum,
        currency: params.currency,
        exchangeRate: params.currency === 'USD' ? round4(Math.max(0.01, params.exchangeRate)) : 1,
        prorationMethod: params.prorationMethod,
        extraCosts: cleanExtraCosts,
        items: finalItems,
        subtotalGoodsPen: computed.subtotalGoodsPen,
        extraCostsTotalPen: computed.extraCostsTotalPen,
        totalLandedPen: computed.totalLandedPen,
        orderId: params.orderId || '',
        status: 'confirmada',
        notes: truncate(params.notes, 300),
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    if (renamedForBalances.length > 0) {
      await Promise.all(
        renamedForBalances.map(async ({ productId, newName }) => {
          try {
            const snap = await getDocs(
              query(
                collection(db, 'inventory_balances'),
                where('productId', '==', productId),
                limit(50)
              )
            );
            await Promise.all(
              snap.docs.map((d) => {
                const data = d.data() as InventoryBalance;
                if (data.warehouseId === params.warehouse.id || data.productName === newName) {
                  return Promise.resolve();
                }
                return updateDoc(d.ref, {
                  productName: newName,
                  updatedAt: serverTimestamp(),
                });
              })
            );
          } catch {
            // ignorar si un usuario sin alcance global no puede ver balances de otras sedes
          }
        })
      );
    }

    if (updatedCatalogProducts.length > 0) {
      markPosCatalogCacheStale();
      void bumpCatalogVersionSeal(params.actorUid);
      await upsertProductsInAllCachedCatalogs(updatedCatalogProducts).catch(() => undefined);
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'compras',
      action: 'CONFIRM_PURCHASE',
      entityType: 'purchase',
      entityId: purchaseRef.id,
      branchCode: params.branch.code,
      previousValues: {},
      newValues: {
        code,
        purchaseType: params.purchaseType,
        totalLandedPen: computed.totalLandedPen,
        extraCostsTotalPen: computed.extraCostsTotalPen,
        itemsCount: finalItems.length,
      },
      result: 'success',
      summary: `Compra ${code} (${params.purchaseType}) ingresada a ${params.warehouse.code} por S/ ${computed.totalLandedPen.toFixed(2)}.`,
    });

    notifyErpRefreshed('compras');
    notifyErpRefreshed('inventory');
    return {
      id: purchaseRef.id,
      code,
      supplierId: params.supplier.id,
      supplierDocNumber: params.supplier.documentNumber,
      supplierName: params.supplier.businessName,
      branchId: params.branch.id,
      branchCode: params.branch.code,
      warehouseId: params.warehouse.id,
      warehouseCode: params.warehouse.code,
      purchaseType: params.purchaseType,
      documentType: params.documentType,
      documentNumber: cleanDocNum,
      currency: params.currency,
      exchangeRate: params.currency === 'USD' ? round4(params.exchangeRate) : 1,
      prorationMethod: params.prorationMethod,
      extraCosts: cleanExtraCosts,
      items: finalItems,
      subtotalGoodsPen: computed.subtotalGoodsPen,
      extraCostsTotalPen: computed.extraCostsTotalPen,
      totalLandedPen: computed.totalLandedPen,
      orderId: params.orderId || '',
      status: 'confirmada',
      notes: truncate(params.notes, 300),
      actorUid: params.actorUid,
      actorName: params.actorName,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('no existe en el catálogo')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, 'purchases');
  }
}

export async function voidConfirmedPurchase(params: {
  actorUid: string;
  actorName: string;
  purchase: PurchaseRecord;
  reason: string;
  hasSupplierReturns?: boolean;
}): Promise<void> {
  const cleanReason = truncate(params.reason, 240);
  if (cleanReason.length < 4) {
    throw new Error('Ingresa un motivo válido de anulación (mínimo 4 caracteres).');
  }
  if (params.purchase.status === 'anulada') {
    throw new Error(`La compra ${params.purchase.code} ya fue anulada previamente.`);
  }
  if (params.hasSupplierReturns) {
    throw new Error(
      `La compra ${params.purchase.code} tiene devoluciones a proveedor registradas y no puede anularse por completo.`
    );
  }

  const purchaseRef = doc(db, 'purchases', params.purchase.id);
  const orderRef = params.purchase.orderId
    ? doc(db, 'purchase_orders', params.purchase.orderId)
    : null;

  try {
    await runTransaction(db, async (tx) => {
      const purchaseSnap = await tx.get(purchaseRef);
      if (!purchaseSnap.exists()) {
        throw new Error('El comprobante de compra no existe.');
      }
      const latestPurchase = purchaseSnap.data() as PurchaseRecord;
      if (latestPurchase.status === 'anulada') {
        throw new Error(`La compra ${latestPurchase.code} ya fue anulada previamente.`);
      }

      const sortedItems = [...latestPurchase.items].sort((a, b) =>
        a.productId.localeCompare(b.productId)
      );

      const reads = await Promise.all(
        sortedItems.map(async (item) => {
          const prodRef = doc(db, 'products', item.productId);
          const balId = sanitizeDocId(`${latestPurchase.warehouseId}_${item.productId}`);
          const balRef = doc(db, 'inventory_balances', balId);
          const [prodSnap, balSnap] = await Promise.all([tx.get(prodRef), tx.get(balRef)]);
          return { item, prodRef, prodSnap, balRef, balSnap };
        })
      );

      let orderShouldReopen = false;
      if (orderRef) {
        const ordSnap = await tx.get(orderRef);
        if (ordSnap.exists() && (ordSnap.data() as PurchaseOrder).status === 'recibida') {
          orderShouldReopen = true;
        }
      }

      for (const { item, prodRef, prodSnap, balRef, balSnap } of reads) {
        const prevQty = balSnap.exists() ? (balSnap.data() as InventoryBalance).quantity : 0;
        if (!balSnap.exists() || prevQty < item.quantity) {
          throw new Error(
            `Stock insuficiente en ${latestPurchase.warehouseCode} para anular ${item.productCode} (stock actual ${prevQty}, ingreso de compra ${item.quantity}).`
          );
        }
        const prevAvg = balSnap.exists() ? (balSnap.data() as InventoryBalance).averageCost : 0;
        const newQty = round3(prevQty - item.quantity);

        let revertedAvg = prevAvg;
        if (newQty > 0) {
          const remainingVal = prevQty * prevAvg - item.quantity * item.landedUnitCostPen;
          if (remainingVal >= 0) {
            revertedAvg = round2(remainingVal / newQty);
          }
        }

        tx.update(balRef, {
          quantity: newQty,
          averageCost: Math.max(0, revertedAvg),
          updatedAt: serverTimestamp(),
        });

        if (prodSnap.exists()) {
          const prodData = prodSnap.data() as Product;
          tx.update(prodRef, {
            purchasePrice: prodData.purchasePrice,
            averageCost: Math.max(0, revertedAvg > 0 ? revertedAvg : prodData.averageCost),
            updatedAt: serverTimestamp(),
          });
        }

        const movRef = doc(collection(db, 'inventory_movements'));
        tx.set(movRef, {
          branchId: latestPurchase.branchId,
          branchCode: latestPurchase.branchCode,
          warehouseId: latestPurchase.warehouseId,
          warehouseCode: latestPurchase.warehouseCode,
          productId: item.productId,
          productCode: item.productCode,
          productName: truncate(item.productName, 160),
          movementType: 'ajuste_negativo',
          quantityDelta: -item.quantity,
          previousQuantity: prevQty,
          newQuantity: newQty,
          unitCost: round2(item.landedUnitCostPen),
          referenceType: 'anulacion_compra',
          referenceId: params.purchase.id,
          notes: truncate(`Anulación ${latestPurchase.code}: ${cleanReason}`, 300),
          actorUid: params.actorUid,
          actorName: truncate(params.actorName, 120),
          createdAt: serverTimestamp(),
        });
      }

      if (orderRef && orderShouldReopen) {
        tx.update(orderRef, {
          status: 'aprobada',
          notes: truncate(`Reabierta por anulación de compra ${latestPurchase.code}`, 300),
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(purchaseRef, {
        status: 'anulada',
        voidReason: cleanReason,
        voidedByUid: params.actorUid,
        voidedByName: truncate(params.actorName, 120),
        updatedAt: serverTimestamp(),
      });
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'compras',
      action: 'VOID_PURCHASE',
      entityType: 'purchase',
      entityId: params.purchase.id,
      branchCode: params.purchase.branchCode,
      previousValues: { status: 'confirmada', totalLandedPen: params.purchase.totalLandedPen },
      newValues: { status: 'anulada', voidReason: cleanReason },
      result: 'success',
      summary: `Compra ${params.purchase.code} anulada con reversión de stock en ${params.purchase.warehouseCode}: ${cleanReason}`,
    });
    notifyErpRefreshed('compras');
    notifyErpRefreshed('inventory');
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Stock insuficiente') ||
        error.message.includes('anulada previamente') ||
        error.message.includes('no existe'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `purchases/${params.purchase.id}`);
  }
}

export async function replaceConfirmedPurchase(params: {
  actorUid: string;
  actorName: string;
  originalPurchase: PurchaseRecord;
  supplier: Supplier;
  branch: Branch;
  warehouse: Warehouse;
  purchaseType: 'nacional' | 'importacion';
  documentType: 'factura' | 'invoice' | 'boleta' | 'dua';
  documentNumber: string;
  currency: 'PEN' | 'USD';
  exchangeRate: number;
  prorationMethod: 'valor' | 'cantidad';
  extraCosts: PurchaseExtraCost[];
  lines: ProrationLineInput[];
  notes: string;
  canUpdateCatalogSalePrice?: boolean;
  hasSupplierReturns?: boolean;
}): Promise<PurchaseRecord> {
  if (params.originalPurchase.status === 'anulada') {
    throw new Error(`La compra ${params.originalPurchase.code} ya fue anulada y no puede editarse.`);
  }
  if (params.hasSupplierReturns) {
    throw new Error(
      `La compra ${params.originalPurchase.code} tiene devoluciones a proveedor y no puede editarse.`
    );
  }
  if (params.lines.length === 0) {
    throw new Error('Agrega al menos un producto para guardar la compra.');
  }
  const cleanDocNum = truncate(params.documentNumber, 40);
  if (cleanDocNum.length < 2) {
    throw new Error('Ingresa el número de comprobante de compra.');
  }

  const computed = computePurchaseProration({
    lines: params.lines,
    currency: params.currency,
    exchangeRate: params.exchangeRate,
    prorationMethod: params.prorationMethod,
    extraCosts: params.extraCosts,
  });

  if (computed.items.length === 0) {
    throw new Error('Las cantidades de compra deben ser mayores a cero.');
  }

  const cleanExtraCosts = params.extraCosts
    .filter((c) => c.label.trim() && c.amountPen > 0)
    .slice(0, 15)
    .map((c) => ({ label: truncate(c.label, 80), amountPen: round2(c.amountPen) }));

  const mergedNewMap = new Map<string, PurchaseItem>();
  for (const it of computed.items) {
    const prev = mergedNewMap.get(it.productId);
    if (!prev) {
      mergedNewMap.set(it.productId, { ...it });
    } else {
      const totalQty = round3(prev.quantity + it.quantity);
      const totalLine = round2(prev.lineTotalPen + it.lineTotalPen);
      const landedAvg = totalQty > 0 ? round4(totalLine / totalQty) : it.landedUnitCostPen;
      mergedNewMap.set(it.productId, {
        ...prev,
        quantity: totalQty,
        landedUnitCostPen: landedAvg,
        lineTotalPen: totalLine,
        salePricePen: it.salePricePen ?? prev.salePricePen,
      });
    }
  }
  // Preservar el orden exacto en que fueron agregados/editados en el formulario (más recientes primero)
  const finalItems = Array.from(mergedNewMap.values());

  const oldPurchaseRef = doc(db, 'purchases', params.originalPurchase.id);
  const newPurchaseRef = doc(collection(db, 'purchases'));
  const newCode = params.originalPurchase.code;
  const renamedForBalances: { productId: string; newName: string }[] = [];
  const updatedCatalogProducts: Product[] = [];
  const lineProductById = new Map(params.lines.map((l) => [l.product.id, l.product]));
  const sameWarehouse = params.warehouse.id === params.originalPurchase.warehouseId;

  try {
    await runTransaction(db, async (tx) => {
      const oldSnap = await tx.get(oldPurchaseRef);
      if (!oldSnap.exists()) {
        throw new Error('La compra original no existe.');
      }
      const latestOld = oldSnap.data() as PurchaseRecord;
      if (latestOld.status === 'anulada') {
        throw new Error(`La compra ${latestOld.code} ya fue anulada o reemplazada.`);
      }

      const oldItemMap = new Map<string, PurchaseItem>();
      for (const oi of latestOld.items) {
        const prev = oldItemMap.get(oi.productId);
        if (!prev) {
          oldItemMap.set(oi.productId, { ...oi });
        } else {
          const tq = round3(prev.quantity + oi.quantity);
          const tl = round2(prev.lineTotalPen + oi.lineTotalPen);
          oldItemMap.set(oi.productId, {
            ...prev,
            quantity: tq,
            lineTotalPen: tl,
            landedUnitCostPen: tq > 0 ? round4(tl / tq) : oi.landedUnitCostPen,
          });
        }
      }

      const allProductIds = Array.from(
        new Set([...Array.from(oldItemMap.keys()), ...Array.from(mergedNewMap.keys())])
      ).sort();

      const reads = await Promise.all(
        allProductIds.map(async (pid) => {
          const prodRef = doc(db, 'products', pid);
          const oldBalRef = doc(
            db,
            'inventory_balances',
            sanitizeDocId(`${latestOld.warehouseId}_${pid}`)
          );
          const newBalRef = sameWarehouse
            ? oldBalRef
            : doc(db, 'inventory_balances', sanitizeDocId(`${params.warehouse.id}_${pid}`));
          const [prodSnap, oldBalSnap, newBalSnap] = await Promise.all([
            tx.get(prodRef),
            tx.get(oldBalRef),
            sameWarehouse ? Promise.resolve(null) : tx.get(newBalRef),
          ]);
          return {
            productId: pid,
            prodRef,
            prodSnap,
            oldBalRef,
            oldBalSnap,
            newBalRef,
            newBalSnap: sameWarehouse ? oldBalSnap : newBalSnap!,
          };
        })
      );

      for (const entry of reads) {
        const { productId, prodRef, prodSnap, oldBalRef, oldBalSnap, newBalRef, newBalSnap } = entry;
        const oldIt = oldItemMap.get(productId);
        const newIt = mergedNewMap.get(productId);
        const oldQty = oldIt ? oldIt.quantity : 0;
        const newQty = newIt ? newIt.quantity : 0;

        if (newIt && !prodSnap.exists()) {
          throw new Error(`El producto ${newIt.productCode || productId} no existe en el catálogo.`);
        }

        const prodData = prodSnap.exists() ? (prodSnap.data() as Omit<Product, 'id'>) : null;
        const requestedName = newIt ? truncate(newIt.productName, 160) : '';
        const shouldUpdateName = Boolean(
          prodData &&
            newIt &&
            params.canUpdateCatalogSalePrice &&
            requestedName.length >= 2 &&
            requestedName !== prodData.name
        );
        const effectiveProductName = shouldUpdateName
          ? requestedName
          : prodData?.name || newIt?.productName || oldIt?.productName || '';
        if (newIt) newIt.productName = effectiveProductName;

        const requestedSalePrice =
          newIt && typeof newIt.salePricePen === 'number' && Number.isFinite(newIt.salePricePen)
            ? round2(Math.max(0, newIt.salePricePen))
            : prodData?.salePrice ?? 0;
        const shouldUpdateSalePrice = Boolean(
          prodData &&
            newIt &&
            params.canUpdateCatalogSalePrice &&
            Math.abs(prodData.salePrice - requestedSalePrice) >= 0.01
        );
        const effectiveNewSalePrice = shouldUpdateSalePrice
          ? requestedSalePrice
          : prodData?.salePrice ?? 0;

        const landedRounded = newIt ? round2(newIt.landedUnitCostPen) : 0;
        let finalAvgForProduct = prodData?.averageCost || prodData?.purchasePrice || 0;

        if (sameWarehouse) {
          const prevQty = oldBalSnap.exists() ? (oldBalSnap.data() as InventoryBalance).quantity : 0;
          const prevAvg = oldBalSnap.exists()
            ? (oldBalSnap.data() as InventoryBalance).averageCost
            : prodData?.averageCost || prodData?.purchasePrice || 0;
          const qtyDelta = round3(newQty - oldQty);
          const normalizedFromNegative = qtyDelta > 0 && prevQty < 0;
          const baseQty = normalizedFromNegative ? 0 : prevQty;
          const nextQty = round3(baseQty + qtyDelta);
          const effectiveDelta = round3(nextQty - prevQty);
          if (qtyDelta < 0 && nextQty < 0) {
            const label =
              prodData?.internalCode ||
              newIt?.productCode ||
              oldIt?.productCode ||
              prodData?.name ||
              productId;
            throw new Error(
              `Stock insuficiente en ${params.warehouse.code} para reducir ${label} (actual ${prevQty}, ajuste ${qtyDelta}).`
            );
          }

          let nextAvg = prevAvg;
          const oldVal = oldIt ? oldIt.quantity * oldIt.landedUnitCostPen : 0;
          const newVal = newIt ? newIt.quantity * newIt.landedUnitCostPen : 0;
          if (normalizedFromNegative) {
            nextAvg = landedRounded;
          } else if (nextQty > 0) {
            const remVal = baseQty * prevAvg - oldVal + newVal;
            if (remVal >= 0) nextAvg = round2(remVal / nextQty);
            else if (newIt) nextAvg = landedRounded;
          } else if (newIt) {
            nextAvg = landedRounded;
          }
          finalAvgForProduct = nextAvg;

          if (oldBalSnap.exists()) {
            tx.update(oldBalRef, {
              productCode: prodData?.internalCode || oldIt?.productCode || '',
              productName: effectiveProductName,
              barcode: prodData?.barcode || '',
              quantity: nextQty,
              minStock: Math.trunc((oldBalSnap.data() as InventoryBalance).minStock),
              averageCost: Math.max(0, nextAvg),
              updatedAt: serverTimestamp(),
            });
          } else if (newIt) {
            tx.set(oldBalRef, {
              branchId: params.branch.id,
              branchCode: truncate(params.branch.code, 32),
              warehouseId: params.warehouse.id,
              warehouseCode: truncate(params.warehouse.code, 32),
              warehouseName: truncate(params.warehouse.name, 100),
              productId,
              productCode: prodData?.internalCode || newIt.productCode,
              productName: effectiveProductName,
              barcode: prodData?.barcode || '',
              quantity: nextQty,
              minStock: Math.trunc(prodData?.minStockDefault || 0),
              averageCost: Math.max(0, nextAvg),
              updatedAt: serverTimestamp(),
            });
          }

          if (Math.abs(effectiveDelta) >= 0.001) {
            const movRef = doc(collection(db, 'inventory_movements'));
            tx.set(movRef, {
              branchId: params.branch.id,
              branchCode: truncate(params.branch.code, 32),
              warehouseId: params.warehouse.id,
              warehouseCode: truncate(params.warehouse.code, 32),
              productId,
              productCode: prodData?.internalCode || newIt?.productCode || oldIt?.productCode || '',
              productName: effectiveProductName,
              movementType: effectiveDelta > 0 ? 'entrada' : 'ajuste_negativo',
              quantityDelta: effectiveDelta,
              previousQuantity: prevQty,
              newQuantity: nextQty,
              unitCost: newIt ? landedRounded : round2(oldIt?.landedUnitCostPen || 0),
              referenceType: params.purchaseType === 'importacion' ? 'compra_importacion' : 'compra_nacional',
              referenceId: newPurchaseRef.id,
              notes: truncate(
                `Edición ${latestOld.code}${
                  normalizedFromNegative ? ` · stock negativo ${prevQty} normalizado a 0` : ''
                }`,
                300
              ),
              actorUid: params.actorUid,
              actorName: truncate(params.actorName, 120),
              createdAt: serverTimestamp(),
            });
          }
        } else {
          // Cambio de almacén: revertir del almacén anterior y sumar al nuevo
          if (oldIt) {
            const oldWhQty = oldBalSnap.exists() ? (oldBalSnap.data() as InventoryBalance).quantity : 0;
            if (!oldBalSnap.exists() || oldWhQty < oldQty) {
              throw new Error(
                `Stock insuficiente en ${latestOld.warehouseCode} para mover ${oldIt.productCode} (actual ${oldWhQty}, compra original ${oldQty}).`
              );
            }
            const oldWhAvg = oldBalSnap.exists() ? (oldBalSnap.data() as InventoryBalance).averageCost : 0;
            const nextOldQty = round3(oldWhQty - oldQty);
            let revOldAvg = oldWhAvg;
            if (nextOldQty > 0) {
              const remVal = oldWhQty * oldWhAvg - oldQty * oldIt.landedUnitCostPen;
              if (remVal >= 0) revOldAvg = round2(remVal / nextOldQty);
            }
            tx.update(oldBalRef, {
              quantity: nextOldQty,
              averageCost: Math.max(0, revOldAvg),
              updatedAt: serverTimestamp(),
            });
            const revMovRef = doc(collection(db, 'inventory_movements'));
            tx.set(revMovRef, {
              branchId: latestOld.branchId,
              branchCode: latestOld.branchCode,
              warehouseId: latestOld.warehouseId,
              warehouseCode: latestOld.warehouseCode,
              productId,
              productCode: oldIt.productCode,
              productName: truncate(oldIt.productName, 160),
              movementType: 'ajuste_negativo',
              quantityDelta: -oldQty,
              previousQuantity: oldWhQty,
              newQuantity: nextOldQty,
              unitCost: round2(oldIt.landedUnitCostPen),
              referenceType: 'anulacion_compra',
              referenceId: params.originalPurchase.id,
              notes: truncate(`Edición ${latestOld.code} (cambio de almacén)`, 300),
              actorUid: params.actorUid,
              actorName: truncate(params.actorName, 120),
              createdAt: serverTimestamp(),
            });
          }

          if (newIt) {
            const newWhPrevQty = newBalSnap.exists()
              ? (newBalSnap.data() as InventoryBalance).quantity
              : 0;
            const wasNewWhNegative = newWhPrevQty < 0;
            const newWhBaseQty = wasNewWhNegative ? 0 : newWhPrevQty;
            const newWhPrevAvg = newBalSnap.exists()
              ? (newBalSnap.data() as InventoryBalance).averageCost
              : prodData?.averageCost || prodData?.purchasePrice || 0;
            const newWhNextQty = round3(newWhBaseQty + newQty);
            const newWhNextAvg =
              newWhNextQty > 0
                ? round2((newWhBaseQty * newWhPrevAvg + newQty * newIt.landedUnitCostPen) / newWhNextQty)
                : landedRounded;
            finalAvgForProduct = newWhNextAvg;

            if (newBalSnap.exists()) {
              tx.update(newBalRef, {
                productCode: prodData?.internalCode || newIt.productCode,
                productName: effectiveProductName,
                barcode: prodData?.barcode || '',
                quantity: newWhNextQty,
                minStock: Math.trunc((newBalSnap.data() as InventoryBalance).minStock),
                averageCost: Math.max(0, newWhNextAvg),
                updatedAt: serverTimestamp(),
              });
            } else {
              tx.set(newBalRef, {
                branchId: params.branch.id,
                branchCode: truncate(params.branch.code, 32),
                warehouseId: params.warehouse.id,
                warehouseCode: truncate(params.warehouse.code, 32),
                warehouseName: truncate(params.warehouse.name, 100),
                productId,
                productCode: prodData?.internalCode || newIt.productCode,
                productName: effectiveProductName,
                barcode: prodData?.barcode || '',
                quantity: newWhNextQty,
                minStock: Math.trunc(prodData?.minStockDefault || 0),
                averageCost: Math.max(0, newWhNextAvg),
                updatedAt: serverTimestamp(),
              });
            }
            const inMovRef = doc(collection(db, 'inventory_movements'));
            tx.set(inMovRef, {
              branchId: params.branch.id,
              branchCode: truncate(params.branch.code, 32),
              warehouseId: params.warehouse.id,
              warehouseCode: truncate(params.warehouse.code, 32),
              productId,
              productCode: prodData?.internalCode || newIt.productCode,
              productName: effectiveProductName,
              movementType: 'entrada',
              quantityDelta: round3(newWhNextQty - newWhPrevQty),
              previousQuantity: newWhPrevQty,
              newQuantity: newWhNextQty,
              unitCost: landedRounded,
              referenceType: params.purchaseType === 'importacion' ? 'compra_importacion' : 'compra_nacional',
              referenceId: newPurchaseRef.id,
              notes: truncate(
                `Edición ${latestOld.code}${
                  wasNewWhNegative ? ` · stock negativo ${newWhPrevQty} normalizado a 0` : ''
                }`,
                300
              ),
              actorUid: params.actorUid,
              actorName: truncate(params.actorName, 120),
              createdAt: serverTimestamp(),
            });
          }
        }

        if (prodData && newIt) {
          tx.update(prodRef, {
            purchasePrice: landedRounded,
            averageCost: Math.max(0, finalAvgForProduct),
            ...(shouldUpdateSalePrice ? { salePrice: effectiveNewSalePrice } : {}),
            ...(shouldUpdateName
              ? { name: effectiveProductName, nameLower: effectiveProductName.toLowerCase() }
              : {}),
            updatedAt: serverTimestamp(),
          });

          if (shouldUpdateName) {
            renamedForBalances.push({ productId, newName: effectiveProductName });
          }

          const baseProd = lineProductById.get(productId);
          if (baseProd) {
            updatedCatalogProducts.push({
              ...baseProd,
              name: effectiveProductName,
              nameLower: effectiveProductName.toLowerCase(),
              purchasePrice: landedRounded,
              averageCost: Math.max(0, finalAvgForProduct),
              salePrice: effectiveNewSalePrice,
            });
          }

          if (Math.abs(prodData.purchasePrice - landedRounded) >= 0.01 || shouldUpdateSalePrice) {
            const histRef = doc(collection(db, 'price_history'));
            tx.set(histRef, {
              productId,
              productCode: prodData.internalCode,
              productName: effectiveProductName,
              branchCode: truncate(params.branch.code, 32),
              previousSalePrice: prodData.salePrice,
              newSalePrice: effectiveNewSalePrice,
              previousPurchasePrice: prodData.purchasePrice,
              newPurchasePrice: landedRounded,
              actorUid: params.actorUid,
              actorName: truncate(params.actorName, 120),
              reason: truncate(
                shouldUpdateSalePrice
                  ? `Edición compra ${latestOld.code} (costo y P. Venta)`
                  : `Edición compra ${latestOld.code}`,
                200
              ),
              createdAt: serverTimestamp(),
            });
          }
        }
      }

      // Reemplazar compra original (compatible con reglas desplegadas: solo status -> anulada)
      tx.update(oldPurchaseRef, {
        status: 'anulada',
        voidReason: truncate(`Editada y reemplazada por ${newCode} (${newPurchaseRef.id.slice(0, 8)})`, 240),
        voidedByUid: params.actorUid,
        voidedByName: truncate(params.actorName, 120),
        updatedAt: serverTimestamp(),
      });

      const mergedNotes = params.notes.trim();
      tx.set(newPurchaseRef, {
        code: newCode,
        supplierId: params.supplier.id,
        supplierDocNumber: truncate(params.supplier.documentNumber, 30),
        supplierName: truncate(params.supplier.businessName, 160),
        branchId: params.branch.id,
        branchCode: truncate(params.branch.code, 32),
        warehouseId: params.warehouse.id,
        warehouseCode: truncate(params.warehouse.code, 32),
        purchaseType: params.purchaseType,
        documentType: params.documentType,
        documentNumber: cleanDocNum,
        currency: params.currency,
        exchangeRate: params.currency === 'USD' ? round4(Math.max(0.01, params.exchangeRate)) : 1,
        prorationMethod: params.prorationMethod,
        extraCosts: cleanExtraCosts,
        items: finalItems,
        subtotalGoodsPen: computed.subtotalGoodsPen,
        extraCostsTotalPen: computed.extraCostsTotalPen,
        totalLandedPen: computed.totalLandedPen,
        orderId: latestOld.orderId || '',
        status: 'confirmada',
        notes: truncate(mergedNotes, 300),
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    if (renamedForBalances.length > 0) {
      await Promise.all(
        renamedForBalances.map(async ({ productId, newName }) => {
          try {
            const snap = await getDocs(
              query(
                collection(db, 'inventory_balances'),
                where('productId', '==', productId),
                limit(50)
              )
            );
            await Promise.all(
              snap.docs.map((d) => {
                const data = d.data() as InventoryBalance;
                if (data.warehouseId === params.warehouse.id || data.productName === newName) {
                  return Promise.resolve();
                }
                return updateDoc(d.ref, {
                  productName: newName,
                  updatedAt: serverTimestamp(),
                });
              })
            );
          } catch {
            // ignorar si un usuario sin alcance global no puede ver balances de otras sedes
          }
        })
      );
    }

    if (updatedCatalogProducts.length > 0) {
      markPosCatalogCacheStale();
      void bumpCatalogVersionSeal(params.actorUid);
      await upsertProductsInAllCachedCatalogs(updatedCatalogProducts).catch(() => undefined);
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'compras',
      action: 'EDIT_PURCHASE',
      entityType: 'purchase',
      entityId: newPurchaseRef.id,
      branchCode: params.branch.code,
      previousValues: {
        replacedCode: params.originalPurchase.code,
        totalLandedPen: params.originalPurchase.totalLandedPen,
      },
      newValues: {
        code: newCode,
        totalLandedPen: computed.totalLandedPen,
        itemsCount: finalItems.length,
      },
      result: 'success',
      summary: `Compra ${newCode} editada (S/ ${computed.totalLandedPen.toFixed(2)}).`,
    });

    notifyErpRefreshed('compras');
    notifyErpRefreshed('inventory');
    return {
      id: newPurchaseRef.id,
      code: newCode,
      supplierId: params.supplier.id,
      supplierDocNumber: params.supplier.documentNumber,
      supplierName: params.supplier.businessName,
      branchId: params.branch.id,
      branchCode: params.branch.code,
      warehouseId: params.warehouse.id,
      warehouseCode: params.warehouse.code,
      purchaseType: params.purchaseType,
      documentType: params.documentType,
      documentNumber: cleanDocNum,
      currency: params.currency,
      exchangeRate: params.currency === 'USD' ? round4(params.exchangeRate) : 1,
      prorationMethod: params.prorationMethod,
      extraCosts: cleanExtraCosts,
      items: finalItems,
      subtotalGoodsPen: computed.subtotalGoodsPen,
      extraCostsTotalPen: computed.extraCostsTotalPen,
      totalLandedPen: computed.totalLandedPen,
      orderId: params.originalPurchase.orderId || '',
      status: 'confirmada',
      notes: truncate(params.notes.trim(), 300),
      actorUid: params.actorUid,
      actorName: params.actorName,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Stock insuficiente') ||
        error.message.includes('ya fue anulada') ||
        error.message.includes('no existe'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, 'purchases');
  }
}

export async function createSupplierReturn(params: {
  actorUid: string;
  actorName: string;
  purchase: PurchaseRecord;
  items: SupplierReturnItem[];
  reason: string;
}): Promise<string> {
  const cleanReason = truncate(params.reason, 300);
  if (cleanReason.length < 3) {
    throw new Error('Ingresa el motivo de devolución al proveedor (mínimo 3 caracteres).');
  }
  const validItems = params.items.filter((i) => i.quantity > 0).slice(0, 40);
  if (validItems.length === 0) {
    throw new Error('Selecciona al menos un ítem con cantidad mayor a cero para devolver.');
  }

  const totalPen = round2(validItems.reduce((acc, i) => acc + i.quantity * i.unitCostPen, 0));
  const code = `DEV-${Date.now().toString().slice(-6)}`;
  const retRef = doc(collection(db, 'supplier_returns'));

  try {
    await runTransaction(db, async (tx) => {
      const sorted = [...validItems].sort((a, b) => a.productId.localeCompare(b.productId));
      const reads = await Promise.all(
        sorted.map(async (item) => {
          const balId = sanitizeDocId(`${params.purchase.warehouseId}_${item.productId}`);
          const balRef = doc(db, 'inventory_balances', balId);
          const balSnap = await tx.get(balRef);
          return { item, balRef, balSnap };
        })
      );

      for (const { item, balRef, balSnap } of reads) {
        const prevQty = balSnap.exists() ? (balSnap.data() as InventoryBalance).quantity : 0;
        if (!balSnap.exists() || prevQty < item.quantity) {
          throw new Error(
            `Stock insuficiente en ${params.purchase.warehouseCode} para devolver ${item.productCode} (disponible ${prevQty}, devolver ${item.quantity}).`
          );
        }
        const newQty = round3(prevQty - item.quantity);
        tx.update(balRef, {
          quantity: newQty,
          updatedAt: serverTimestamp(),
        });

        const movRef = doc(collection(db, 'inventory_movements'));
        tx.set(movRef, {
          branchId: params.purchase.branchId,
          branchCode: params.purchase.branchCode,
          warehouseId: params.purchase.warehouseId,
          warehouseCode: params.purchase.warehouseCode,
          productId: item.productId,
          productCode: item.productCode,
          productName: item.productName,
          movementType: 'salida',
          quantityDelta: -item.quantity,
          previousQuantity: prevQty,
          newQuantity: newQty,
          unitCost: round2(item.unitCostPen),
          referenceType: 'devolucion_proveedor',
          referenceId: retRef.id,
          notes: truncate(`${code} · Devolución de compra ${params.purchase.code}: ${cleanReason}`, 300),
          actorUid: params.actorUid,
          actorName: truncate(params.actorName, 120),
          createdAt: serverTimestamp(),
        });
      }

      tx.set(retRef, {
        code,
        purchaseId: params.purchase.id,
        purchaseCode: params.purchase.code,
        supplierId: params.purchase.supplierId,
        supplierName: params.purchase.supplierName,
        branchId: params.purchase.branchId,
        branchCode: params.purchase.branchCode,
        warehouseId: params.purchase.warehouseId,
        warehouseCode: params.purchase.warehouseCode,
        items: sorted,
        totalPen,
        reason: cleanReason,
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        createdAt: serverTimestamp(),
      });
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'compras',
      action: 'CREATE_SUPPLIER_RETURN',
      entityType: 'supplier_return',
      entityId: retRef.id,
      branchCode: params.purchase.branchCode,
      previousValues: {},
      newValues: { code, purchaseCode: params.purchase.code, totalPen },
      result: 'success',
      summary: `Devolución a proveedor ${code} (${params.purchase.supplierName}) por S/ ${totalPen.toFixed(2)}.`,
    });

    notifyErpRefreshed('compras');
    notifyErpRefreshed('inventory');
    return code;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Stock insuficiente')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, 'supplier_returns');
  }
}

// ============================================================
// FACTURACIÓN ELECTRÓNICA SUNAT (ADAPTADOR PSE + NOTAS DE CRÉDITO)
// ============================================================

export function buildNubefactPayload(params: {
  company: Pick<CompanySettings, 'ruc' | 'businessName' | 'fiscalAddress'>;
  documentType: 'boleta' | 'factura' | 'nota_credito';
  series: string;
  correlative: number;
  customerDocType: string;
  customerDocNumber: string;
  customerName: string;
  customerAddress?: string;
  customerEmail?: string;
  items: SaleRecord['items'];
  total: number;
  taxTotal: number;
  notes?: string;
  relatedDoc?: { documentType: 'boleta' | 'factura'; series: string; correlative: number; reason: string };
}): Record<string, unknown> {
  const tipoDeComprobante =
    params.documentType === 'factura' ? 1 : params.documentType === 'boleta' ? 2 : 3;
  const clienteTipoDoc: number | string =
    params.customerDocType === 'ruc'
      ? 6
      : params.customerDocType === 'dni'
        ? 1
        : params.customerDocType === 'ce'
          ? 4
          : '-';

  const limaParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(new Date());
  const dayP = limaParts.find((p) => p.type === 'day')?.value ?? '01';
  const monthP = limaParts.find((p) => p.type === 'month')?.value ?? '01';
  const yearP = limaParts.find((p) => p.type === 'year')?.value ?? '2026';
  const fechaEmision = `${dayP}-${monthP}-${yearP}`;

  const builtItems = params.items.map((it) => {
    const qty = Math.max(0.001, round3(it.quantity));
    const lineTotal = round2(Math.max(0.01, it.lineTotal));
    const precioUnitarioNet = round4(lineTotal / qty);
    const valorUnitario = round4(precioUnitarioNet / 1.18);
    const subtotalItem = round2(lineTotal / 1.18);
    const igvItem = round2(lineTotal - subtotalItem);
    return {
      unidad_de_medida: it.unitOfMeasure === 'KG' ? 'KGM' : 'NIU',
      codigo: it.productCode,
      descripcion: it.productName,
      cantidad: qty,
      valor_unitario: valorUnitario,
      precio_unitario: round2(precioUnitarioNet),
      descuento: '',
      subtotal: subtotalItem,
      tipo_de_igv: 1,
      igv: igvItem,
      total: lineTotal,
    };
  });

  const totalGravada = round2(builtItems.reduce((acc, it) => acc + it.subtotal, 0));
  const totalIgv = round2(builtItems.reduce((acc, it) => acc + it.igv, 0));
  const totalConIgv = round2(totalGravada + totalIgv);

  const payload: Record<string, unknown> = {
    operacion: 'generar_comprobante',
    tipo_de_comprobante: tipoDeComprobante,
    serie: params.series,
    numero: params.correlative,
    sunat_transaction: 1,
    cliente_tipo_de_documento: clienteTipoDoc,
    cliente_numero_de_documento: clienteTipoDoc === '-' ? '00000000' : params.customerDocNumber,
    cliente_denominacion: params.customerName,
    cliente_direccion: truncate(params.customerAddress || '-', 200),
    cliente_email: truncate(params.customerEmail || '', 160),
    fecha_de_emision: fechaEmision,
    moneda: 1,
    porcentaje_de_igv: 18.0,
    total_gravada: totalGravada,
    total_igv: totalIgv,
    total: totalConIgv,
    enviar_automaticamente_a_la_sunat: true,
    enviar_automaticamente_al_cliente: false,
    formato_de_pdf: 'TICKET',
    ...(params.notes?.trim() ? { observaciones: truncate(params.notes, 240) } : {}),
    items: builtItems,
  };

  if (params.documentType === 'nota_credito' && params.relatedDoc) {
    payload.documento_que_se_modifica_tipo = params.relatedDoc.documentType === 'factura' ? 1 : 2;
    payload.documento_que_se_modifica_serie = params.relatedDoc.series;
    payload.documento_que_se_modifica_numero = params.relatedDoc.correlative;
    payload.tipo_de_nota_de_credito = 1;
    payload.motivo = params.relatedDoc.reason;
  }

  return payload;
}

function shouldTransmitToExternalPse(company: CompanySettings): boolean {
  if (company.pseProvider === 'interno') return false;
  if (company.pseProvider === 'sunat_beta' || company.pseProvider === 'sunat_prod') return true;
  const url = (company.pseEndpointUrl || '').trim();
  if (company.pseMode === 'produccion') return true;
  return url.startsWith('https://') && !url.includes('demo-homologacion');
}

export function buildSunatDirectPayload(params: {
  company: Pick<CompanySettings, 'ruc' | 'businessName' | 'tradeName' | 'fiscalAddress'> &
    Partial<Pick<ResolvedFiscalCompany, 'ubigeo' | 'department' | 'province' | 'district' | 'establishmentCode'>>;
  documentType: 'boleta' | 'factura' | 'nota_credito';
  series: string;
  correlative: number;
  customerDocType: string;
  customerDocNumber: string;
  customerName: string;
  customerAddress?: string;
  items: SaleRecord['items'];
  relatedDoc?: { documentType: 'boleta' | 'factura'; series: string; correlative: number; reason: string };
}): Record<string, unknown> {
  return {
    documentType: params.documentType,
    series: params.series,
    correlative: params.correlative,
    company: {
      ruc: params.company.ruc,
      businessName: params.company.businessName,
      tradeName: params.company.tradeName || params.company.businessName,
      fiscalAddress: params.company.fiscalAddress || 'AV. GRAU NRO. 273 LIMA - HUAURA - HUACHO',
      ubigeo: params.company.ubigeo || '150801',
      department: params.company.department || 'LIMA',
      province: params.company.province || 'HUAURA',
      district: params.company.district || 'HUACHO',
      establishmentCode: params.company.establishmentCode || '0000',
    },
    customer: {
      docType: params.customerDocType,
      docNumber: params.customerDocNumber,
      name: params.customerName,
      address: truncate(params.customerAddress || '-', 200),
    },
    items: params.items.map((it) => ({
      code: it.productCode,
      unit: it.unitOfMeasure === 'KG' ? 'KGM' : 'NIU',
      description: it.productName,
      quantity: Math.max(0.001, round3(it.quantity)),
      lineTotal: round2(Math.max(0.01, it.lineTotal)),
    })),
    ...(params.relatedDoc ? { relatedDoc: params.relatedDoc } : {}),
  };
}

export interface SunatServerRucStatus {
  ruc: string;
  hasCert: boolean;
  hasSolCreds: boolean;
}

export interface SunatServerStorageStatus {
  isPersistentMount: boolean;
  xmlFiles: number;
  cdrFiles: number;
  payloadFiles: number;
  mediaFiles: number;
  sunatBytes: number;
  mediaBytes: number;
  totalBytes: number;
}

export interface SunatServerStatus {
  greenterReady: boolean;
  hasCert: boolean;
  hasSolCreds: boolean;
  rucMasked: string;
  hasNubefactToken: boolean;
  configuredRucs: SunatServerRucStatus[];
  storage?: SunatServerStorageStatus;
}

export async function fetchSunatServerStatus(): Promise<SunatServerStatus | null> {
  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) return null;
    const res = await fetch('/api/sunat/status', {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean } & Partial<SunatServerStatus>;
    if (!data.ok) return null;
    const configuredRucs = Array.isArray(data.configuredRucs)
      ? data.configuredRucs
          .filter((item): item is SunatServerRucStatus => Boolean(item && typeof item.ruc === 'string'))
          .map((item) => ({
            ruc: item.ruc,
            hasCert: Boolean(item.hasCert),
            hasSolCreds: Boolean(item.hasSolCreds),
          }))
      : [];
    const storage =
      data.storage && typeof data.storage === 'object'
        ? {
            isPersistentMount: Boolean(data.storage.isPersistentMount),
            xmlFiles: Number(data.storage.xmlFiles) || 0,
            cdrFiles: Number(data.storage.cdrFiles) || 0,
            payloadFiles: Number(data.storage.payloadFiles) || 0,
            mediaFiles: Number(data.storage.mediaFiles) || 0,
            sunatBytes: Number(data.storage.sunatBytes) || 0,
            mediaBytes: Number(data.storage.mediaBytes) || 0,
            totalBytes: Number(data.storage.totalBytes) || 0,
          }
        : undefined;
    return {
      greenterReady: Boolean(data.greenterReady),
      hasCert: Boolean(data.hasCert),
      hasSolCreds: Boolean(data.hasSolCreds),
      rucMasked: typeof data.rucMasked === 'string' ? data.rucMasked : '',
      hasNubefactToken: Boolean(data.hasNubefactToken),
      configuredRucs,
      storage,
    };
  } catch {
    return null;
  }
}

export async function storeSunatPayloadOnServer(baseName: string, jsonText: string): Promise<string> {
  const cleanJson = (jsonText || '').trim();
  if (!cleanJson || cleanJson.length > 210_000) return '';

  let refreshedToken = false;
  let lastReason = '';

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const idToken = await auth.currentUser?.getIdToken(refreshedToken && attempt > 0);
      if (!idToken) return '';
      const res = await fetch('/api/sunat/store-payload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ baseName, jsonText: cleanJson }),
      });
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean; payloadUrl?: string };
        if (
          body.ok &&
          typeof body.payloadUrl === 'string' &&
          body.payloadUrl.startsWith('/api/sunat/file?')
        ) {
          return body.payloadUrl;
        }
        lastReason = 'Respuesta sin payloadUrl válido';
      } else {
        lastReason = `HTTP ${res.status}`;
        if (res.status === 401 && !refreshedToken && attempt < 2) {
          refreshedToken = true;
          continue;
        }
        if (res.status === 400 || res.status === 403) {
          break;
        }
      }
    } catch (err) {
      lastReason = err instanceof Error ? err.message : 'Error de red';
    }

    if (attempt < 2) {
      await new Promise((resolve) => window.setTimeout(resolve, attempt === 0 ? 350 : 800));
    }
  }

  console.warn(`No se pudo guardar JSON SUNAT en Railway (${baseName}): ${lastReason}`);
  return '';
}

export async function migrateSunatBlobToServer(params: {
  kind: 'xml' | 'cdr' | 'payload';
  baseName: string;
  content: string;
}): Promise<{ url: string; bytes: number }> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error('Sesión expirada. Vuelve a iniciar sesión para migrar.');
  }
  const res = await fetch('/api/sunat/migrate-blob', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  let body: { ok?: boolean; url?: string; bytes?: number; error?: string } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    body = {};
  }
  if (!res.ok || !body.ok || typeof body.url !== 'string' || !body.url.startsWith('/api/sunat/file?')) {
    throw new Error(body.error || `Error guardando ${params.kind.toUpperCase()} en Railway (HTTP ${res.status}).`);
  }
  return { url: body.url, bytes: Number(body.bytes) || 0 };
}

interface SunatProxyEmitResult {
  pseStatus: SunatPseStatus;
  pseMessage: string;
  pseHash: string;
  pdfUrl: string;
  xmlUrl: string;
  cdrUrl: string;
  payloadUrl: string;
  qrCodeString: string;
  xmlBase64: string;
  cdrBase64: string;
  sunatCode: string;
}

async function sendPayloadToSunatProxy(params: {
  provider: CompanySettings['pseProvider'];
  endpointUrl: string;
  payloadObj: Record<string, unknown>;
  directPayload?: Record<string, unknown>;
  fallbackHash: string;
}): Promise<SunatProxyEmitResult> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    return {
      pseStatus: 'pending_send',
      pseMessage: 'Sesión expirada; vuelve a iniciar sesión y usa Reenviar en Facturación SUNAT.',
      pseHash: params.fallbackHash,
      pdfUrl: '',
      xmlUrl: '',
      cdrUrl: '',
      payloadUrl: '',
      qrCodeString: '',
      xmlBase64: '',
      cdrBase64: '',
      sunatCode: '',
    };
  }

  try {
    const res = await fetch('/api/sunat/emit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        provider: params.provider,
        endpointUrl: params.endpointUrl,
        payload: params.payloadObj,
        directPayload: params.directPayload,
      }),
    });

    let body: {
      ok?: boolean;
      missingToken?: boolean;
      pseStatus?: SunatPseStatus;
      pseMessage?: string;
      error?: string;
      hash?: string;
      pdfUrl?: string;
      xmlUrl?: string;
      cdrUrl?: string;
      payloadUrl?: string;
      qrCodeString?: string;
      xmlBase64?: string;
      cdrBase64?: string;
      sunatCode?: string;
    } = {};

    try {
      body = (await res.json()) as typeof body;
    } catch {
      body = {};
    }

    if (body.ok) {
      return {
        pseStatus: body.pseStatus || 'sent_accepted',
        pseMessage: truncate(body.pseMessage || 'Aceptado por SUNAT.', 300),
        pseHash: truncate(body.hash || params.fallbackHash, 128),
        pdfUrl: truncate(body.pdfUrl || '', 500),
        xmlUrl: truncate(body.xmlUrl || '', 500),
        cdrUrl: truncate(body.cdrUrl || '', 500),
        payloadUrl: truncate(body.payloadUrl || '', 500),
        qrCodeString: truncate(body.qrCodeString || '', 600),
        xmlBase64: body.xmlUrl ? '' : (body.xmlBase64 || '').slice(0, 60000),
        cdrBase64: body.cdrUrl ? '' : (body.cdrBase64 || '').slice(0, 40000),
        sunatCode: truncate(body.sunatCode || '0', 16),
      };
    }

    const errMsg = body.pseMessage || body.error || `Error HTTP ${res.status} al transmitir a SUNAT.`;
    return {
      pseStatus: body.missingToken || res.status >= 500 ? 'pending_send' : body.pseStatus || 'observed',
      pseMessage: truncate(errMsg, 300),
      pseHash: truncate(body.hash || params.fallbackHash, 128),
      pdfUrl: '',
      xmlUrl: truncate(body.xmlUrl || '', 500),
      cdrUrl: '',
      payloadUrl: truncate(body.payloadUrl || '', 500),
      qrCodeString: truncate(body.qrCodeString || '', 600),
      xmlBase64: body.xmlUrl ? '' : (body.xmlBase64 || '').slice(0, 60000),
      cdrBase64: '',
      sunatCode: truncate(body.sunatCode || '', 16),
    };
  } catch {
    return {
      pseStatus: 'pending_send',
      pseMessage: 'No se pudo contactar al servidor SUNAT. Reintenta con Reenviar en Facturación SUNAT.',
      pseHash: params.fallbackHash,
      pdfUrl: '',
      xmlUrl: '',
      cdrUrl: '',
      payloadUrl: '',
      qrCodeString: '',
      xmlBase64: '',
      cdrBase64: '',
      sunatCode: '',
    };
  }
}

function buildDirectPayloadFromStoredJson(
  payloadJson: string,
  docRecord: SunatDocumentRecord,
  company: ResolvedFiscalCompany
): Record<string, unknown> {
  const companyBlock = {
    ruc: company.ruc,
    businessName: company.businessName,
    tradeName: company.tradeName || company.businessName,
    fiscalAddress: company.fiscalAddress || 'AV. GRAU NRO. 273 LIMA - HUAURA - HUACHO',
    ubigeo: company.ubigeo || '150801',
    department: company.department || 'LIMA',
    province: company.province || 'HUAURA',
    district: company.district || 'HUACHO',
    establishmentCode: company.establishmentCode || '0000',
  };

  try {
    const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
    if (parsed && typeof parsed.directPayload === 'object' && parsed.directPayload !== null) {
      const storedDirect = parsed.directPayload as Record<string, unknown>;
      return {
        ...storedDirect,
        company: companyBlock,
      };
    }
    const itemsRaw = Array.isArray(parsed.items) ? (parsed.items as Array<Record<string, unknown>>) : [];
    const mappedItems = itemsRaw.map((it) => ({
      code: String(it.codigo || 'PROD'),
      unit: String(it.unidad_de_medida || 'NIU'),
      description: String(it.descripcion || 'PRODUCTO'),
      quantity: Number(it.cantidad || 1),
      lineTotal: Number(it.total || 0),
    }));
    const docType = docRecord.documentType;
    return {
      documentType: docType,
      series: docRecord.series,
      correlative: docRecord.correlative,
      company: companyBlock,
      customer: {
        docType: docRecord.customerDocType,
        docNumber: docRecord.customerDocNumber,
        name: docRecord.customerName,
        address: String(parsed.cliente_direccion || '-'),
      },
      items: mappedItems,
      ...(docType === 'nota_credito' && parsed.documento_que_se_modifica_serie
        ? {
            relatedDoc: {
              documentType: Number(parsed.documento_que_se_modifica_tipo) === 1 ? 'factura' : 'boleta',
              series: String(parsed.documento_que_se_modifica_serie),
              correlative: Number(parsed.documento_que_se_modifica_numero || 1),
              reason: String(parsed.motivo || docRecord.creditNoteReason || 'ANULACION'),
            },
          }
        : {}),
    };
  } catch {
    return {
      documentType: docRecord.documentType,
      series: docRecord.series,
      correlative: docRecord.correlative,
      company: companyBlock,
      customer: {
        docType: docRecord.customerDocType,
        docNumber: docRecord.customerDocNumber,
        name: docRecord.customerName,
        address: '-',
      },
      items: [
        {
          code: 'ITEM',
          unit: 'NIU',
          description: `Comprobante ${docRecord.fullNumber}`,
          quantity: 1,
          lineTotal: docRecord.total,
        },
      ],
    };
  }
}

export async function emitSunatDocumentForSale(params: {
  sale: SaleRecord;
  company: CompanySettings;
  branch?: Branch | null;
  actorUid: string;
  actorName: string;
}): Promise<SunatDocumentRecord | null> {
  if (params.sale.documentType === 'ticket') return null;

  const sunatDocId = sanitizeDocId(`sunat_${params.sale.id}`);
  const ref = doc(db, 'sunat_documents', sunatDocId);

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as Omit<SunatDocumentRecord, 'id'>;
      if (existingData.pseStatus === 'sent_accepted' || existingData.pseStatus === 'voided_communicated') {
        return { id: existingSnap.id, ...existingData };
      }
    }
  } catch {
    // Continuar solo si no fue posible verificar previamente el documento.
  }

  const effectiveCompany = resolveBranchFiscalCompany(params.branch, params.company);
  const docType = params.sale.documentType as 'boleta' | 'factura';
  const cardFee = round2(params.sale.cardSurcharge || 0);
  const cardPct =
    typeof params.sale.cardSurchargePercent === 'number' && params.sale.cardSurchargePercent > 0
      ? params.sale.cardSurchargePercent
      : 5;
  const sunatItems: SaleRecord['items'] =
    cardFee > 0
      ? [
          ...params.sale.items,
          {
            productId: `recargo_tarjeta_${String(cardPct).replace('.', '_')}`,
            productCode: 'REC-TARJ',
            productName: `Recargo ${cardPct}% por pago con tarjeta (redondeado)`,
            unitOfMeasure: 'UND',
            quantity: 1,
            unitPrice: cardFee,
            unitCostSnapshot: 0,
            discountAmount: 0,
            lineTotal: cardFee,
          },
        ]
      : params.sale.items;

  const payloadObj = buildNubefactPayload({
    company: effectiveCompany,
    documentType: docType,
    series: params.sale.series,
    correlative: params.sale.correlative,
    customerDocType: params.sale.customerDocType,
    customerDocNumber: params.sale.customerDocNumber,
    customerName: params.sale.customerName,
    items: sunatItems,
    total: params.sale.total,
    taxTotal: params.sale.taxTotal,
    notes: params.sale.notes,
  });

  const directPayload = buildSunatDirectPayload({
    company: effectiveCompany,
    documentType: docType,
    series: params.sale.series,
    correlative: params.sale.correlative,
    customerDocType: params.sale.customerDocType,
    customerDocNumber: params.sale.customerDocNumber,
    customerName: params.sale.customerName,
    items: sunatItems,
  });

  const fullPayloadJson = JSON.stringify(payloadObj, null, 2);
  const payloadJson = fullPayloadJson.slice(0, 19800);
  const fallbackHash = await computeDeterministicHash(
    `${effectiveCompany.ruc}|${params.sale.fullNumber}|${params.sale.total}|${params.sale.customerDocNumber}`
  );

  let pseStatus: SunatPseStatus = 'sent_accepted';
  let pseMessage =
    effectiveCompany.pseProvider === 'interno'
      ? 'Comprobante registrado internamente (sin transmisión externa).'
      : `Simulación local (${effectiveCompany.pseProvider}). Configura tu conexión SUNAT para envío real.`;
  let pseHash = fallbackHash;
  let pdfUrl = '';
  let xmlUrl = '';
  let cdrUrl = '';
  let payloadUrl = '';
  let qrCodeString = '';
  let xmlBase64 = '';
  let cdrBase64 = '';
  let sunatCode = '';

  if (shouldTransmitToExternalPse(effectiveCompany)) {
    const proxyRes = await sendPayloadToSunatProxy({
      provider: effectiveCompany.pseProvider,
      endpointUrl: effectiveCompany.pseEndpointUrl,
      payloadObj,
      directPayload,
      fallbackHash,
    });
    pseStatus = proxyRes.pseStatus;
    pseMessage = proxyRes.pseMessage;
    pseHash = proxyRes.pseHash;
    pdfUrl = proxyRes.pdfUrl;
    xmlUrl = proxyRes.xmlUrl;
    cdrUrl = proxyRes.cdrUrl;
    payloadUrl = proxyRes.payloadUrl;
    qrCodeString = proxyRes.qrCodeString;
    xmlBase64 = proxyRes.xmlBase64;
    cdrBase64 = proxyRes.cdrBase64;
    sunatCode = proxyRes.sunatCode;
  }

  if (!payloadUrl) {
    payloadUrl = await storeSunatPayloadOnServer(
      `${effectiveCompany.ruc}-${params.sale.fullNumber}-${Date.now().toString(36)}`,
      fullPayloadJson.length <= 198_000 ? fullPayloadJson : ''
    );
  }

  const storedPayloadJson = payloadUrl ? '' : payloadJson;
  const storedXmlBase64 = xmlUrl ? '' : xmlBase64;
  const storedCdrBase64 = cdrUrl ? '' : cdrBase64;

  try {
    await setDoc(ref, {
      saleId: params.sale.id,
      branchId: params.sale.branchId,
      branchCode: params.sale.branchCode,
      documentType: docType,
      series: params.sale.series,
      correlative: params.sale.correlative,
      fullNumber: params.sale.fullNumber,
      customerDocType: params.sale.customerDocType,
      customerDocNumber: params.sale.customerDocNumber,
      customerName: params.sale.customerName,
      total: params.sale.total,
      taxTotal: params.sale.taxTotal,
      pseProvider: effectiveCompany.pseProvider,
      pseStatus,
      pseMessage: truncate(pseMessage, 300),
      pseHash,
      psePayloadJson: storedPayloadJson,
      pdfUrl,
      xmlUrl,
      cdrUrl,
      ...(payloadUrl ? { payloadUrl } : {}),
      qrCodeString,
      xmlBase64: storedXmlBase64,
      cdrBase64: storedCdrBase64,
      sunatCode,
      emitterRuc: effectiveCompany.ruc,
      emitterBusinessName: truncate(effectiveCompany.businessName, 160),
      relatedFullNumber: '',
      creditNoteReason: '',
      restocked: false,
      actorUid: params.actorUid,
      actorName: truncate(params.actorName, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      id: sunatDocId,
      saleId: params.sale.id,
      branchId: params.sale.branchId,
      branchCode: params.sale.branchCode,
      documentType: docType,
      series: params.sale.series,
      correlative: params.sale.correlative,
      fullNumber: params.sale.fullNumber,
      customerDocType: params.sale.customerDocType,
      customerDocNumber: params.sale.customerDocNumber,
      customerName: params.sale.customerName,
      total: params.sale.total,
      taxTotal: params.sale.taxTotal,
      pseProvider: effectiveCompany.pseProvider,
      pseStatus,
      pseMessage,
      pseHash,
      psePayloadJson: storedPayloadJson,
      pdfUrl,
      xmlUrl,
      cdrUrl,
      ...(payloadUrl ? { payloadUrl } : {}),
      qrCodeString,
      xmlBase64: storedXmlBase64,
      cdrBase64: storedCdrBase64,
      sunatCode,
      emitterRuc: effectiveCompany.ruc,
      emitterBusinessName: truncate(effectiveCompany.businessName, 160),
      relatedFullNumber: '',
      creditNoteReason: '',
      restocked: false,
      actorUid: params.actorUid,
      actorName: params.actorName,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `sunat_documents/${sunatDocId}`);
  }
}

export async function resendSunatDocument(params: {
  docRecord: SunatDocumentRecord;
  company: CompanySettings;
  branch?: Branch | null;
  actorUid: string;
  actorName: string;
}): Promise<{
  pseStatus: SunatPseStatus;
  pseMessage: string;
  xmlUrl?: string;
  cdrUrl?: string;
  payloadUrl?: string;
}> {
  const effectiveCompany = resolveBranchFiscalCompany(params.branch, params.company);
  const fallbackHash =
    params.docRecord.pseHash ||
    (await computeDeterministicHash(
      `${effectiveCompany.ruc}|${params.docRecord.fullNumber}|${params.docRecord.total}`
    ));

  let pseStatus: SunatPseStatus = 'sent_accepted';
  let pseMessage = `Validado en simulación local (${effectiveCompany.pseProvider}) · ${new Date().toLocaleTimeString('es-PE', { timeZone: 'America/Lima' })}.`;
  let pseHash = fallbackHash;
  let pdfUrl = params.docRecord.pdfUrl || '';
  let xmlUrl = params.docRecord.xmlUrl || '';
  let cdrUrl = params.docRecord.cdrUrl || '';
  let payloadUrl = params.docRecord.payloadUrl || '';
  let qrCodeString = params.docRecord.qrCodeString || '';
  let xmlBase64 = xmlUrl ? '' : params.docRecord.xmlBase64 || '';
  let cdrBase64 = cdrUrl ? '' : params.docRecord.cdrBase64 || '';
  let sunatCode = params.docRecord.sunatCode || '';

  if (shouldTransmitToExternalPse(effectiveCompany)) {
    let resolvedPayloadJson = (params.docRecord.psePayloadJson || '').trim();
    if (!resolvedPayloadJson && payloadUrl) {
      try {
        resolvedPayloadJson = await fetchStoredSunatPayloadText(payloadUrl);
      } catch {
        resolvedPayloadJson = '';
      }
    }

    let payloadObj: Record<string, unknown> | null = null;
    if (resolvedPayloadJson) {
      try {
        payloadObj = JSON.parse(resolvedPayloadJson) as Record<string, unknown>;
      } catch {
        payloadObj = null;
      }
    }

    if (!payloadObj && params.docRecord.saleId && params.docRecord.documentType !== 'nota_credito') {
      const linkedSale = await fetchSaleById(params.docRecord.saleId);
      if (linkedSale) {
        payloadObj = buildNubefactPayload({
          company: effectiveCompany,
          documentType: params.docRecord.documentType,
          series: params.docRecord.series,
          correlative: params.docRecord.correlative,
          customerDocType: linkedSale.customerDocType,
          customerDocNumber: linkedSale.customerDocNumber,
          customerName: linkedSale.customerName,
          items: linkedSale.items,
          total: linkedSale.total,
          taxTotal: linkedSale.taxTotal,
          notes: linkedSale.notes,
        });
        resolvedPayloadJson = JSON.stringify(payloadObj, null, 2);
      }
    }

    if (!payloadObj) {
      throw new Error('No se encontró el JSON guardado de este comprobante para reenviar.');
    }

    const directPayload = buildDirectPayloadFromStoredJson(
      resolvedPayloadJson,
      params.docRecord,
      effectiveCompany
    );

    const proxyRes = await sendPayloadToSunatProxy({
      provider: effectiveCompany.pseProvider,
      endpointUrl: effectiveCompany.pseEndpointUrl,
      payloadObj,
      directPayload,
      fallbackHash,
    });
    pseStatus = proxyRes.pseStatus;
    pseMessage = proxyRes.pseMessage;
    pseHash = proxyRes.pseHash;
    if (proxyRes.pdfUrl) pdfUrl = proxyRes.pdfUrl;
    if (proxyRes.xmlUrl) {
      xmlUrl = proxyRes.xmlUrl;
      xmlBase64 = '';
    } else if (proxyRes.xmlBase64) {
      xmlBase64 = proxyRes.xmlBase64;
    }
    if (proxyRes.cdrUrl) {
      cdrUrl = proxyRes.cdrUrl;
      cdrBase64 = '';
    } else if (proxyRes.cdrBase64) {
      cdrBase64 = proxyRes.cdrBase64;
    }
    if (proxyRes.payloadUrl) payloadUrl = proxyRes.payloadUrl;
    if (proxyRes.qrCodeString) qrCodeString = proxyRes.qrCodeString;
    if (proxyRes.sunatCode) sunatCode = proxyRes.sunatCode;
  }

  try {
    await updateDoc(doc(db, 'sunat_documents', params.docRecord.id), {
      pseStatus,
      pseMessage: truncate(pseMessage, 300),
      pseHash,
      pdfUrl,
      xmlUrl,
      cdrUrl,
      ...(payloadUrl ? { payloadUrl, psePayloadJson: '' } : {}),
      qrCodeString,
      xmlBase64,
      cdrBase64,
      sunatCode,
      emitterRuc: effectiveCompany.ruc,
      emitterBusinessName: truncate(effectiveCompany.businessName, 160),
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'facturacion_sunat',
      action: 'RESEND_SUNAT_DOCUMENT',
      entityType: 'sunat_document',
      entityId: params.docRecord.id,
      branchCode: params.docRecord.branchCode,
      previousValues: { pseStatus: params.docRecord.pseStatus },
      newValues: { pseStatus, pseMessage, emitterRuc: effectiveCompany.ruc },
      result: pseStatus === 'sent_accepted' ? 'success' : 'error',
      summary: `Reenvío SUNAT de ${params.docRecord.fullNumber} (${effectiveCompany.ruc}): ${pseStatus}.`,
    });

    return {
      pseStatus,
      pseMessage,
      ...(xmlUrl ? { xmlUrl } : {}),
      ...(cdrUrl ? { cdrUrl } : {}),
      ...(payloadUrl ? { payloadUrl } : {}),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sunat_documents/${params.docRecord.id}`);
  }
}

export interface CreditNoteIssueResult {
  fullNumber: string;
  cashSessionReverted: boolean;
  saleAlreadyVoided: boolean;
  pseStatus: SunatPseStatus;
  pseMessage: string;
}

export async function issueSunatCreditNote(params: {
  actorUid: string;
  actorName: string;
  sale: SaleRecord;
  creditSeries: DocumentSeries;
  company: CompanySettings;
  branch?: Branch | null;
  reason: string;
  restockItems: boolean;
  originalSunatDoc?: SunatDocumentRecord | null;
}): Promise<CreditNoteIssueResult> {
  if (params.sale.documentType === 'ticket') {
    throw new Error('Solo las Boletas y Facturas Electrónicas generan Nota de Crédito SUNAT.');
  }
  const cleanReason = truncate(params.reason, 240);
  if (cleanReason.length < 4) {
    throw new Error('Ingresa el motivo de la Nota de Crédito (mínimo 4 caracteres).');
  }

  const expectedPrefix = params.sale.documentType === 'factura' ? 'F' : 'B';
  const effectiveCompany = resolveBranchFiscalCompany(params.branch, params.company);
  const seriesRef = doc(db, 'document_series', params.creditSeries.id);
  const saleRef = doc(db, 'sales', params.sale.id);
  const sessionRef = doc(db, 'cash_sessions', params.sale.sessionId);
  const ncRef = doc(collection(db, 'sunat_documents'));
  const origDocRef = params.originalSunatDoc
    ? doc(db, 'sunat_documents', params.originalSunatDoc.id)
    : null;

  const cardFee = round2(params.sale.cardSurcharge || 0);
  const cardPct =
    typeof params.sale.cardSurchargePercent === 'number' && params.sale.cardSurchargePercent > 0
      ? params.sale.cardSurchargePercent
      : 5;
  const creditItems: SaleRecord['items'] =
    cardFee > 0
      ? [
          ...params.sale.items,
          {
            productId: `recargo_tarjeta_${String(cardPct).replace('.', '_')}`,
            productCode: 'REC-TARJ',
            productName: `Recargo ${cardPct}% por pago con tarjeta (redondeado)`,
            unitOfMeasure: 'UND',
            quantity: 1,
            unitPrice: cardFee,
            unitCostSnapshot: 0,
            discountAmount: 0,
            lineTotal: cardFee,
          },
        ]
      : params.sale.items;

  let ncFullNumber = '';
  let ncPayloadObj: Record<string, unknown> | null = null;
  let ncDirectPayload: Record<string, unknown> | null = null;
  let preHash = '';
  let cashSessionReverted = false;
  let saleAlreadyVoided = false;
  let finalPseStatus: SunatPseStatus = 'sent_accepted';
  let finalPseMessage = '';

  try {
    preHash = await computeDeterministicHash(
      `NC|${effectiveCompany.ruc}|${params.sale.fullNumber}|${params.sale.total}|${Date.now()}`
    );

    await runTransaction(db, async (tx) => {
      const seriesSnap = await tx.get(seriesRef);
      if (!seriesSnap.exists()) throw new Error('Serie de Nota de Crédito no encontrada.');
      const sData = seriesSnap.data() as Omit<DocumentSeries, 'id'>;
      if (!sData.isActive || sData.branchId !== params.sale.branchId || sData.documentType !== 'nota_credito') {
        throw new Error('La serie seleccionada no corresponde a Nota de Crédito activa de esta sede.');
      }
      if (!sData.series.toUpperCase().startsWith(expectedPrefix)) {
        throw new Error(
          `Para anular una ${params.sale.documentType === 'factura' ? 'Factura' : 'Boleta'}, la serie de Nota de Crédito debe empezar con "${expectedPrefix}" (ej. ${expectedPrefix}C08).`
        );
      }

      const [saleSnap, sessionSnap, origSnap] = await Promise.all([
        tx.get(saleRef),
        tx.get(sessionRef),
        origDocRef ? tx.get(origDocRef) : Promise.resolve(null),
      ]);

      if (origSnap && origSnap.exists()) {
        const origData = origSnap.data() as Omit<SunatDocumentRecord, 'id'>;
        if (origData.pseStatus === 'voided_communicated') {
          throw new Error('Este comprobante ya fue anulado previamente con una Nota de Crédito.');
        }
      }

      const saleData = saleSnap.exists() ? (saleSnap.data() as Omit<SaleRecord, 'id'>) : null;
      saleAlreadyVoided = Boolean(saleData && saleData.status === 'voided');

      const sortedItems = [...params.sale.items].sort((a, b) => a.productId.localeCompare(b.productId));
      const balReads =
        params.restockItems && !saleAlreadyVoided
          ? await Promise.all(
              sortedItems.map(async (item) => {
                const balId = sanitizeDocId(`${params.sale.warehouseId}_${item.productId}`);
                const balRef = doc(db, 'inventory_balances', balId);
                const balSnap = await tx.get(balRef);
                return { item, balRef, balSnap };
              })
            )
          : [];

      const nextCorrelative = Math.trunc(sData.currentCorrelative) + 1;
      ncFullNumber = `${sData.series}-${String(nextCorrelative).padStart(8, '0')}`;

      const relatedDoc = {
        documentType: params.sale.documentType as 'boleta' | 'factura',
        series: params.sale.series,
        correlative: params.sale.correlative,
        reason: cleanReason,
      };

      const payloadObj = buildNubefactPayload({
        company: effectiveCompany,
        documentType: 'nota_credito',
        series: sData.series,
        correlative: nextCorrelative,
        customerDocType: params.sale.customerDocType,
        customerDocNumber: params.sale.customerDocNumber,
        customerName: params.sale.customerName,
        items: creditItems,
        total: params.sale.total,
        taxTotal: params.sale.taxTotal,
        relatedDoc,
      });
      ncPayloadObj = payloadObj;

      ncDirectPayload = buildSunatDirectPayload({
        company: effectiveCompany,
        documentType: 'nota_credito',
        series: sData.series,
        correlative: nextCorrelative,
        customerDocType: params.sale.customerDocType,
        customerDocNumber: params.sale.customerDocNumber,
        customerName: params.sale.customerName,
        items: creditItems,
        relatedDoc,
      });

      if (origDocRef && origSnap && origSnap.exists()) {
        tx.update(origDocRef, {
          pseStatus: 'voided_communicated',
          pseMessage: truncate(`Anulado con Nota de Crédito ${ncFullNumber}`, 300),
          updatedAt: serverTimestamp(),
        });
      }

      if (saleData && !saleAlreadyVoided) {
        tx.update(saleRef, {
          status: 'voided',
          voidReason: truncate(`NC ${ncFullNumber}: ${cleanReason}`, 240),
          voidedByUid: params.actorUid,
          voidedByName: truncate(params.actorName, 120),
          updatedAt: serverTimestamp(),
        });

        if (sessionSnap.exists()) {
          const cashData = sessionSnap.data() as Omit<CashSession, 'id'>;
          if (cashData.status === 'open') {
            let cashAmt = 0;
            let digitalAmt = 0;
            let cardAmt = 0;
            for (const p of saleData.payments) {
              const opt = PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method);
              if (opt?.bucket === 'cash') cashAmt = round2(cashAmt + p.amount);
              else if (opt?.bucket === 'card') cardAmt = round2(cardAmt + p.amount);
              else digitalAmt = round2(digitalAmt + p.amount);
            }
            tx.update(sessionRef, {
              expectedCash: round2(cashData.expectedCash - cashAmt),
              salesTotal: round2(Math.max(0, cashData.salesTotal - saleData.total)),
              salesCount: Math.max(0, Math.trunc(cashData.salesCount) - 1),
              cashSalesTotal: round2(Math.max(0, cashData.cashSalesTotal - cashAmt)),
              digitalSalesTotal: round2(Math.max(0, cashData.digitalSalesTotal - digitalAmt)),
              cardSalesTotal: round2(Math.max(0, cashData.cardSalesTotal - cardAmt)),
              updatedAt: serverTimestamp(),
            });
            cashSessionReverted = true;
          }
        }
      }

      if (params.restockItems && !saleAlreadyVoided) {
        for (const { item, balRef, balSnap } of balReads) {
          if (balSnap.exists()) {
            const prevQty = (balSnap.data() as InventoryBalance).quantity;
            const newQty = round3(prevQty + item.quantity);
            tx.update(balRef, {
              quantity: newQty,
              updatedAt: serverTimestamp(),
            });

            const movRef = doc(collection(db, 'inventory_movements'));
            tx.set(movRef, {
              branchId: params.sale.branchId,
              branchCode: params.sale.branchCode,
              warehouseId: params.sale.warehouseId,
              warehouseCode: params.sale.warehouseCode,
              productId: item.productId,
              productCode: item.productCode,
              productName: item.productName,
              movementType: 'entrada',
              quantityDelta: item.quantity,
              previousQuantity: prevQty,
              newQuantity: newQty,
              unitCost: item.unitCostSnapshot,
              referenceType: 'nota_credito_sunat',
              referenceId: ncRef.id,
              notes: truncate(`Reingreso por NC ${ncFullNumber} (ref. ${params.sale.fullNumber})`, 300),
              actorUid: params.actorUid,
              actorName: truncate(params.actorName, 120),
              createdAt: serverTimestamp(),
            });
          }
        }
      }

      tx.update(seriesRef, {
        currentCorrelative: nextCorrelative,
        updatedAt: serverTimestamp(),
      });

      const willTransmit = shouldTransmitToExternalPse(effectiveCompany);
      finalPseStatus = willTransmit ? 'pending_send' : 'sent_accepted';
      finalPseMessage = willTransmit
        ? 'Transmitiendo Nota de Crédito a SUNAT...'
        : `Nota de Crédito ${ncFullNumber} generada (${effectiveCompany.pseProvider}).`;

      tx.set(ncRef, {
        saleId: params.sale.id,
        branchId: params.sale.branchId,
        branchCode: params.sale.branchCode,
        documentType: 'nota_credito',
        series: sData.series,
        correlative: nextCorrelative,
        fullNumber: ncFullNumber,
        customerDocType: params.sale.customerDocType,
        customerDocNumber: params.sale.customerDocNumber,
        customerName: params.sale.customerName,
        total: params.sale.total,
        taxTotal: params.sale.taxTotal,
        pseProvider: effectiveCompany.pseProvider,
        pseStatus: finalPseStatus,
        pseMessage: finalPseMessage,
        pseHash: preHash,
        psePayloadJson: '',
        pdfUrl: '',
        xmlUrl: '',
        cdrUrl: '',
        qrCodeString: '',
        xmlBase64: '',
        cdrBase64: '',
        sunatCode: '',
        emitterRuc: effectiveCompany.ruc,
        emitterBusinessName: truncate(effectiveCompany.businessName, 160),
        relatedFullNumber: params.sale.fullNumber,
        creditNoteReason: cleanReason,
        restocked: params.restockItems && !saleAlreadyVoided,
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    if (ncPayloadObj) {
      const fullNcPayloadJson = JSON.stringify(ncPayloadObj, null, 2);
      const ncPayloadJson = fullNcPayloadJson.slice(0, 19800);
      const ncUploadJson = fullNcPayloadJson.length <= 198_000 ? fullNcPayloadJson : '';
      if (shouldTransmitToExternalPse(effectiveCompany)) {
        const proxyRes = await sendPayloadToSunatProxy({
          provider: effectiveCompany.pseProvider,
          endpointUrl: effectiveCompany.pseEndpointUrl,
          payloadObj: ncPayloadObj,
          directPayload: ncDirectPayload || undefined,
          fallbackHash: preHash,
        });
        finalPseStatus = proxyRes.pseStatus;
        finalPseMessage = proxyRes.pseMessage;
        const ncPayloadUrl =
          proxyRes.payloadUrl ||
          (await storeSunatPayloadOnServer(
            `${effectiveCompany.ruc}-${ncFullNumber}-${Date.now().toString(36)}`,
            ncUploadJson
          ));
        await updateDoc(ncRef, {
          pseStatus: proxyRes.pseStatus,
          pseMessage: truncate(proxyRes.pseMessage, 300),
          pseHash: proxyRes.pseHash,
          pdfUrl: proxyRes.pdfUrl,
          xmlUrl: proxyRes.xmlUrl,
          cdrUrl: proxyRes.cdrUrl,
          ...(ncPayloadUrl ? { payloadUrl: ncPayloadUrl, psePayloadJson: '' } : { psePayloadJson: ncPayloadJson }),
          qrCodeString: proxyRes.qrCodeString,
          xmlBase64: proxyRes.xmlUrl ? '' : proxyRes.xmlBase64,
          cdrBase64: proxyRes.cdrUrl ? '' : proxyRes.cdrBase64,
          sunatCode: proxyRes.sunatCode,
          updatedAt: serverTimestamp(),
        });
      } else {
        const ncPayloadUrl = await storeSunatPayloadOnServer(
          `${effectiveCompany.ruc}-${ncFullNumber}-${Date.now().toString(36)}`,
          ncUploadJson
        );
        await updateDoc(ncRef, {
          ...(ncPayloadUrl ? { payloadUrl: ncPayloadUrl, psePayloadJson: '' } : { psePayloadJson: ncPayloadJson }),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'facturacion_sunat',
      action: 'ISSUE_CREDIT_NOTE',
      entityType: 'sunat_document',
      entityId: ncRef.id,
      branchCode: params.sale.branchCode,
      previousValues: { relatedFullNumber: params.sale.fullNumber },
      newValues: {
        fullNumber: ncFullNumber,
        total: params.sale.total,
        restocked: params.restockItems && !saleAlreadyVoided,
        cashSessionReverted,
        emitterRuc: effectiveCompany.ruc,
      },
      result: 'success',
      summary: `Nota de Crédito ${ncFullNumber} (${effectiveCompany.ruc}) emitida contra ${params.sale.fullNumber} (${params.restockItems && !saleAlreadyVoided ? 'con reingreso de stock' : 'sin movimiento adicional de stock'}${cashSessionReverted ? ', caja abierta ajustada' : ''}).`,
    });

    return {
      fullNumber: ncFullNumber,
      cashSessionReverted,
      saleAlreadyVoided,
      pseStatus: finalPseStatus,
      pseMessage: finalPseMessage,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Nota de Crédito') ||
        error.message.includes('La serie seleccionada') ||
        error.message.includes('Para anular') ||
        error.message.includes('anulado previamente') ||
        error.message.includes('Solo las Boletas'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, 'sunat_documents');
  }
}

// ============================================================
// CONFIGURACIÓN DE EMPRESA Y PERSONALIZACIÓN DE INTERFAZ
// ============================================================

export async function saveCompanySettings(params: {
  actorUid: string;
  actorName: string;
  settings: Omit<CompanySettings, 'updatedByUid' | 'updatedAt'>;
}): Promise<void> {
  const cleanRuc = params.settings.ruc.replace(/\D/g, '');
  if (!/^\d{11}$/.test(cleanRuc)) {
    throw new Error('El RUC de la empresa debe tener exactamente 11 dígitos numéricos.');
  }
  if (params.settings.businessName.trim().length < 2) {
    throw new Error('Ingresa la Razón Social de la empresa.');
  }

  const cardSurchargeEnabled = params.settings.cardSurchargeEnabled !== false;
  const cardSurchargePercent = round2(
    Math.min(25, Math.max(0, Number(params.settings.cardSurchargePercent ?? 5) || 0))
  );
  const allowNegativeStock = Boolean(params.settings.allowNegativeStock);
  const maxDiscountWithoutPinPercent = round2(
    Math.min(100, Math.max(0, Number(params.settings.maxDiscountWithoutPinPercent ?? 0) || 0))
  );
  const autoPrintReceiptOnSale = Boolean(params.settings.autoPrintReceiptOnSale);
  const allowManualUnitPriceEditInPos = Boolean(params.settings.allowManualUnitPriceEditInPos);
  const defaultPosDocumentType = normalizeDefaultPosDocumentType(
    params.settings.defaultPosDocumentType
  );

  try {
    await setDoc(doc(db, 'company_settings', 'main'), {
      ruc: cleanRuc,
      businessName: truncate(params.settings.businessName, 160),
      tradeName: truncate(params.settings.tradeName || params.settings.businessName, 160),
      fiscalAddress: truncate(params.settings.fiscalAddress, 240),
      phone: truncate(params.settings.phone, 30),
      email: truncate(params.settings.email, 160),
      ticketFooter: truncate(params.settings.ticketFooter, 300),
      logoUrl: (() => {
        const cleanLogo = (params.settings.logoUrl || '').trim();
        if (/^data:image\//i.test(cleanLogo)) {
          throw new Error('El logo debe subirse al servidor (Railway) y no guardarse en base64.');
        }
        return truncate(cleanLogo, 500);
      })(),
      ticketTemplate: params.settings.ticketTemplate || 'classic',
      ticketPaperSize: params.settings.ticketPaperSize || '80mm',
      cardSurchargeEnabled,
      cardSurchargePercent,
      allowNegativeStock,
      maxDiscountWithoutPinPercent,
      autoPrintReceiptOnSale,
      allowManualUnitPriceEditInPos,
      defaultPosDocumentType,
      pseProvider: params.settings.pseProvider,
      pseMode: params.settings.pseMode,
      pseEndpointUrl: truncate(params.settings.pseEndpointUrl, 300),
      updatedByUid: params.actorUid,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'panel_admin',
      action: 'UPDATE_COMPANY_SETTINGS',
      entityType: 'company_settings',
      entityId: 'main',
      branchCode: 'ALL',
      previousValues: {},
      newValues: {
        ruc: cleanRuc,
        pseProvider: params.settings.pseProvider,
        pseMode: params.settings.pseMode,
        ticketTemplate: params.settings.ticketTemplate || 'classic',
        ticketPaperSize: params.settings.ticketPaperSize || '80mm',
        cardSurchargeEnabled,
        cardSurchargePercent,
        allowNegativeStock,
        maxDiscountWithoutPinPercent,
        autoPrintReceiptOnSale,
        allowManualUnitPriceEditInPos,
        defaultPosDocumentType,
      },
      result: 'success',
      summary: `Configuración operativa y empresa actualizada (RUC ${cleanRuc}, doc POS=${defaultPosDocumentType}, tarjeta ${cardSurchargeEnabled ? `${cardSurchargePercent}%` : 'off'}, stock0=${allowNegativeStock ? 'libre' : 'bloqueado'}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'company_settings/main');
  }
}

export async function saveBranchCardSurchargeRule(params: {
  actorUid: string;
  actorName: string;
  branch: Branch;
  cardSurchargeEnabled: boolean;
  cardSurchargePercent: number;
}): Promise<void> {
  const cleanPct = round2(Math.min(25, Math.max(0, Number(params.cardSurchargePercent) || 0)));
  try {
    await updateDoc(doc(db, 'branches', params.branch.id), {
      cardSurchargeEnabled: params.cardSurchargeEnabled,
      cardSurchargePercent: cleanPct,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'panel_admin',
      action: 'UPDATE_BRANCH_CARD_SURCHARGE',
      entityType: 'branch',
      entityId: params.branch.id,
      branchCode: params.branch.code,
      previousValues: {
        cardSurchargeEnabled: params.branch.cardSurchargeEnabled,
        cardSurchargePercent: params.branch.cardSurchargePercent,
      },
      newValues: {
        cardSurchargeEnabled: params.cardSurchargeEnabled,
        cardSurchargePercent: cleanPct,
      },
      result: 'success',
      summary: `Regla de recargo con tarjeta en sede ${params.branch.code}: ${params.cardSurchargeEnabled ? `${cleanPct}%` : 'desactivado'}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `branches/${params.branch.id}`);
  }
}

export async function saveBranchCompanyAndTicket(params: {
  actorUid: string;
  actorName: string;
  branch: Branch;
  ruc: string;
  businessName: string;
  tradeName: string;
  fiscalAddress: string;
  phone: string;
  email: string;
  sunatEstablishmentCode: string;
  ticketFooter: string;
  logoUrl?: string;
  ticketTemplate: TicketTemplateId;
  ticketPaperSize: TicketPaperSize;
  globalCompanyForMainSync?: CompanySettings;
  applyLogoToAllBranches?: boolean;
  applyDesignToAllBranches?: boolean;
  allBranches?: Branch[];
}): Promise<void> {
  const cleanRuc = params.ruc.replace(/\D/g, '');
  if (!/^\d{11}$/.test(cleanRuc)) {
    throw new Error('El RUC de la sede debe tener exactamente 11 dígitos numéricos.');
  }
  if (params.businessName.trim().length < 2) {
    throw new Error('Ingresa la Razón Social de la sede.');
  }

  const cleanBusinessName = truncate(params.businessName, 160);
  const cleanTradeName = truncate(params.tradeName || params.businessName, 160);
  const cleanFiscalAddress = truncate(params.fiscalAddress, 240);
  const cleanPhone = truncate(params.phone, 30);
  const cleanEmail = truncate(params.email, 160);
  const cleanEstCode = (params.sunatEstablishmentCode || '0000').replace(/\D/g, '').slice(0, 8) || '0000';
  const cleanFooter = truncate(params.ticketFooter, 300);
  const rawLogoCandidate =
    params.logoUrl !== undefined
      ? params.logoUrl.trim()
      : (params.branch.logoUrl || params.globalCompanyForMainSync?.logoUrl || '').trim();
  if (/^data:image\//i.test(rawLogoCandidate)) {
    throw new Error('El logo debe subirse al servidor (Railway) y no guardarse en base64.');
  }
  const resolvedLogoUrl = truncate(rawLogoCandidate, 500);

  try {
    await updateDoc(doc(db, 'branches', params.branch.id), {
      ruc: cleanRuc,
      businessName: cleanBusinessName,
      tradeName: cleanTradeName,
      fiscalAddress: cleanFiscalAddress,
      address: cleanFiscalAddress || params.branch.address,
      phone: cleanPhone,
      email: cleanEmail,
      sunatEstablishmentCode: cleanEstCode,
      ticketFooter: cleanFooter,
      logoUrl: resolvedLogoUrl,
      ticketTemplate: params.ticketTemplate,
      ticketPaperSize: params.ticketPaperSize,
      updatedAt: serverTimestamp(),
    });

    if ((params.applyLogoToAllBranches || params.applyDesignToAllBranches) && Array.isArray(params.allBranches)) {
      const otherBranches = params.allBranches.filter((b) => b.id !== params.branch.id);
      for (const other of otherBranches) {
        const patch: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (params.applyLogoToAllBranches) {
          patch.logoUrl = resolvedLogoUrl;
        }
        if (params.applyDesignToAllBranches) {
          patch.ticketFooter = cleanFooter;
          patch.ticketTemplate = params.ticketTemplate;
          patch.ticketPaperSize = params.ticketPaperSize;
        }
        await updateDoc(doc(db, 'branches', other.id), patch);
      }
    }

    if (params.globalCompanyForMainSync && (params.branch.isMain || params.applyLogoToAllBranches || params.applyDesignToAllBranches)) {
      const baseGlobal = params.globalCompanyForMainSync;
      await setDoc(doc(db, 'company_settings', 'main'), {
        ruc: params.branch.isMain ? cleanRuc : baseGlobal.ruc,
        businessName: params.branch.isMain ? cleanBusinessName : baseGlobal.businessName,
        tradeName: params.branch.isMain ? cleanTradeName : baseGlobal.tradeName,
        fiscalAddress: params.branch.isMain ? cleanFiscalAddress : baseGlobal.fiscalAddress,
        phone: params.branch.isMain ? cleanPhone : baseGlobal.phone,
        email: params.branch.isMain ? cleanEmail : baseGlobal.email,
        ticketFooter:
          params.branch.isMain || params.applyDesignToAllBranches
            ? cleanFooter
            : baseGlobal.ticketFooter,
        logoUrl:
          params.branch.isMain || params.applyLogoToAllBranches
            ? resolvedLogoUrl
            : baseGlobal.logoUrl,
        ticketTemplate:
          params.branch.isMain || params.applyDesignToAllBranches
            ? params.ticketTemplate
            : baseGlobal.ticketTemplate || 'classic',
        ticketPaperSize:
          params.branch.isMain || params.applyDesignToAllBranches
            ? params.ticketPaperSize
            : baseGlobal.ticketPaperSize || '80mm',
        cardSurchargeEnabled: baseGlobal.cardSurchargeEnabled !== false,
        cardSurchargePercent:
          typeof baseGlobal.cardSurchargePercent === 'number'
            ? baseGlobal.cardSurchargePercent
            : 5,
        allowNegativeStock: Boolean(baseGlobal.allowNegativeStock),
        maxDiscountWithoutPinPercent:
          typeof baseGlobal.maxDiscountWithoutPinPercent === 'number'
            ? baseGlobal.maxDiscountWithoutPinPercent
            : 0,
        autoPrintReceiptOnSale: Boolean(baseGlobal.autoPrintReceiptOnSale),
        allowManualUnitPriceEditInPos: Boolean(baseGlobal.allowManualUnitPriceEditInPos),
        defaultPosDocumentType: normalizeDefaultPosDocumentType(baseGlobal.defaultPosDocumentType),
        pseProvider: baseGlobal.pseProvider,
        pseMode: baseGlobal.pseMode,
        pseEndpointUrl: truncate(baseGlobal.pseEndpointUrl || '', 300),
        updatedByUid: params.actorUid,
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'panel_admin',
      action: 'UPDATE_BRANCH_COMPANY_TICKET',
      entityType: 'branch',
      entityId: params.branch.id,
      branchCode: params.applyLogoToAllBranches || params.applyDesignToAllBranches ? 'ALL' : params.branch.code,
      previousValues: {
        ruc: params.branch.ruc || '',
        ticketTemplate: params.branch.ticketTemplate || 'classic',
        ticketPaperSize: params.branch.ticketPaperSize || '80mm',
      },
      newValues: {
        ruc: cleanRuc,
        businessName: cleanBusinessName,
        ticketTemplate: params.ticketTemplate,
        ticketPaperSize: params.ticketPaperSize,
        applyLogoToAllBranches: Boolean(params.applyLogoToAllBranches),
        applyDesignToAllBranches: Boolean(params.applyDesignToAllBranches),
      },
      result: 'success',
      summary: `Empresa y formato de ticket actualizados para sede ${params.branch.code}${params.applyLogoToAllBranches ? ' (logo sincronizado en todas las sedes)' : ''} (RUC ${cleanRuc}, ${params.ticketTemplate}, ${params.ticketPaperSize}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `branches/${params.branch.id}`);
  }
}

function normalizeHexColor(value: string | undefined, fallback: string): string {
  const clean = (value || '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(clean)) return clean;
  return fallback;
}

export async function saveUiPreferences(params: {
  actorUid: string;
  actorName: string;
  prefs: Omit<UiPreferences, 'updatedByUid' | 'updatedAt'>;
}): Promise<{ cloudSyncedAll: boolean; publicLoginSynced: boolean }> {
  const themeMode = params.prefs.themeMode || DEFAULT_UI_PREFERENCES.themeMode || 'light';
  const cardStyle = params.prefs.cardStyle || DEFAULT_UI_PREFERENCES.cardStyle || 'pure_white';
  const interactiveHoverEffects = params.prefs.interactiveHoverEffects !== false;
  const customAccentHex = normalizeHexColor(
    params.prefs.customAccentHex,
    DEFAULT_UI_PREFERENCES.customAccentHex || '#2563eb'
  );
  const darkSidebarHoverHex = normalizeHexColor(
    params.prefs.darkSidebarHoverHex,
    DEFAULT_UI_PREFERENCES.darkSidebarHoverHex || '#1e293b'
  );
  const sidebarBlurPx = Math.max(
    0,
    Math.min(
      32,
      Math.round(
        typeof params.prefs.sidebarBlurPx === 'number' && Number.isFinite(params.prefs.sidebarBlurPx)
          ? params.prefs.sidebarBlurPx
          : (DEFAULT_UI_PREFERENCES.sidebarBlurPx ?? 16)
      )
    )
  );
  const sidebarTransparency = Math.max(
    10,
    Math.min(
      85,
      Math.round(
        typeof params.prefs.sidebarTransparency === 'number' &&
          Number.isFinite(params.prefs.sidebarTransparency)
          ? params.prefs.sidebarTransparency
          : (DEFAULT_UI_PREFERENCES.sidebarTransparency ?? 35)
      )
    )
  );
  const cleanSubtitle = truncate(params.prefs.brandSubtitle || 'Plataforma Comercial Multi-Sede', 80);
  const posGridColumns = params.prefs.posGridColumns || DEFAULT_UI_PREFERENCES.posGridColumns;
  const posCardSize = params.prefs.posCardSize || DEFAULT_UI_PREFERENCES.posCardSize;
  const posTotalAnimation =
    params.prefs.posTotalAnimation === 'counter' ||
    params.prefs.posTotalAnimation === 'floating_delta' ||
    params.prefs.posTotalAnimation === 'pulse_box' ||
    params.prefs.posTotalAnimation === 'combo'
      ? params.prefs.posTotalAnimation
      : 'combo';
  const posTotalAnimationTarget =
    params.prefs.posTotalAnimationTarget === 'total' ||
    params.prefs.posTotalAnimationTarget === 'cobrar_button' ||
    params.prefs.posTotalAnimationTarget === 'both'
      ? params.prefs.posTotalAnimationTarget
      : 'total';
  const cleanPosDesign = sanitizePosDeviceDesign(params.prefs.posDesignConfig);
  const posDesignConfig = {
    designPreset: cleanPosDesign.designPreset,
    borderColorMode: cleanPosDesign.borderColorMode,
    customBorderHex: cleanPosDesign.customBorderHex,
    borderWidthMode: cleanPosDesign.borderWidthMode,
    micaBlurStrength: cleanPosDesign.micaBlurStrength,
    hoverColorMode: cleanPosDesign.hoverColorMode,
    customHoverHex: cleanPosDesign.customHoverHex,
    cardShadowMode: cleanPosDesign.cardShadowMode,
    showWaves: cleanPosDesign.showWaves,
    waveColor1: cleanPosDesign.waveColor1,
    waveColor2: cleanPosDesign.waveColor2,
    waveColor3: cleanPosDesign.waveColor3,
    cobrarGradientStart: cleanPosDesign.cobrarGradientStart,
    cobrarGradientMid: cleanPosDesign.cobrarGradientMid,
    cobrarGradientEnd: cleanPosDesign.cobrarGradientEnd,
    cobrarIdleAnimation: cleanPosDesign.cobrarIdleAnimation,
    modalEntranceAnim: cleanPosDesign.modalEntranceAnim,
    lightweightMode: cleanPosDesign.lightweightMode,
    contrastPolish: cleanPosDesign.contrastPolish,
    itemAddedFeedback: cleanPosDesign.itemAddedFeedback,
  };
  const loginDesign = normalizeLoginDesign(params.prefs.loginDesign);
  const cleanLoginUrl = (val: unknown): string => {
    const sanitized = sanitizeLoginImageUrl(val);
    if (/^data:image\//i.test(sanitized)) {
      throw new Error('Las imágenes de login deben subirse al servidor (Railway) y no guardarse en base64.');
    }
    return truncate(sanitized, 500);
  };
  const loginImageGlassUrl = cleanLoginUrl(params.prefs.loginImageGlassUrl);
  const loginImageSplitUrl = cleanLoginUrl(params.prefs.loginImageSplitUrl);
  const loginImageDarkUrl = cleanLoginUrl(params.prefs.loginImageDarkUrl);
  const loginWelcomeEnabled = params.prefs.loginWelcomeEnabled !== false;
  const loginWelcomeText = sanitizeLoginWelcomeText(params.prefs.loginWelcomeText);
  const loginWelcomeDynamicGreeting = params.prefs.loginWelcomeDynamicGreeting !== false;
  const loginWelcomeAnimation = normalizeLoginWelcomeAnimation(params.prefs.loginWelcomeAnimation);
  const loginSupportText =
    typeof params.prefs.loginSupportText === 'string'
      ? sanitizeLoginSupportText(params.prefs.loginSupportText)
      : DEFAULT_UI_PREFERENCES.loginSupportText || '';
  const sleepPosEnabled = params.prefs.sleepPosEnabled !== false;
  const sleepPosMinutes = Math.max(
    1,
    Math.min(
      240,
      Math.round(
        typeof params.prefs.sleepPosMinutes === 'number' && Number.isFinite(params.prefs.sleepPosMinutes)
          ? params.prefs.sleepPosMinutes
          : (DEFAULT_UI_PREFERENCES.sleepPosMinutes ?? 15)
      )
    )
  );
  const sleepAdminEnabled = params.prefs.sleepAdminEnabled !== false;
  const sleepAdminMinutes = Math.max(
    1,
    Math.min(
      240,
      Math.round(
        typeof params.prefs.sleepAdminMinutes === 'number' && Number.isFinite(params.prefs.sleepAdminMinutes)
          ? params.prefs.sleepAdminMinutes
          : (DEFAULT_UI_PREFERENCES.sleepAdminMinutes ?? 15)
      )
    )
  );

  const loginBrandingPayload: LoginAppearanceSettings = {
    loginDesign,
    loginImageGlassUrl,
    loginImageSplitUrl,
    loginImageDarkUrl,
    loginWelcomeEnabled,
    loginWelcomeText,
    loginWelcomeDynamicGreeting,
    loginWelcomeAnimation,
    loginSupportText,
  };

  writeLoginAppearanceCache(loginBrandingPayload);

  const effectiveUid = auth.currentUser?.uid || params.actorUid;
  const ref = doc(db, 'company_settings', 'ui_preferences');
  const fullPayload = {
    accentColor: params.prefs.accentColor,
    customAccentHex,
    darkSidebarHoverHex,
    sidebarTheme: params.prefs.sidebarTheme,
    sidebarBlurPx,
    sidebarTransparency,
    themeMode,
    cardStyle,
    interactiveHoverEffects,
    density: params.prefs.density,
    fontScale: params.prefs.fontScale,
    borderRadius: params.prefs.borderRadius,
    brandSubtitle: cleanSubtitle,
    showClockLima: Boolean(params.prefs.showClockLima),
    posGridColumns,
    posCardSize,
    posTotalAnimation,
    posTotalAnimationTarget,
    posDesignConfig,
    loginDesign,
    loginImageGlassUrl,
    loginImageSplitUrl,
    loginImageDarkUrl,
    loginWelcomeEnabled,
    loginWelcomeText,
    loginWelcomeDynamicGreeting,
    loginWelcomeAnimation,
    loginSupportText,
    sleepPosEnabled,
    sleepPosMinutes,
    sleepAdminEnabled,
    sleepAdminMinutes,
    updatedByUid: effectiveUid,
    updatedAt: serverTimestamp(),
  };

  const legacyAccentColor =
    params.prefs.accentColor === 'custom' ? 'blue' : params.prefs.accentColor;
  const legacySidebarTheme =
    params.prefs.sidebarTheme === 'glass_blur' ? 'white' : params.prefs.sidebarTheme;

  const legacyPayload = {
    accentColor: legacyAccentColor,
    sidebarTheme: legacySidebarTheme,
    themeMode,
    cardStyle,
    interactiveHoverEffects,
    density: params.prefs.density,
    fontScale: params.prefs.fontScale,
    borderRadius: params.prefs.borderRadius,
    brandSubtitle: cleanSubtitle,
    showClockLima: Boolean(params.prefs.showClockLima),
    posGridColumns,
    posCardSize,
    updatedByUid: effectiveUid,
    updatedAt: serverTimestamp(),
  };

  const minimalPayload = {
    accentColor: legacyAccentColor,
    sidebarTheme: legacySidebarTheme,
    density: params.prefs.density,
    fontScale: params.prefs.fontScale,
    borderRadius: params.prefs.borderRadius,
    brandSubtitle: cleanSubtitle,
    showClockLima: Boolean(params.prefs.showClockLima),
    updatedByUid: effectiveUid,
    updatedAt: serverTimestamp(),
  };

  let cloudSyncedAll = true;
  let publicLoginSynced = false;
  try {
    try {
      await setDoc(ref, fullPayload);
      clearLocalUiPrefsOverride();
    } catch (firstErr) {
      if (!isFirestorePermissionDenied(firstErr)) {
        throw firstErr;
      }
      console.warn('Firestore rechazó company_settings/ui_preferences (publica firestore.rules):', firstErr);
      cloudSyncedAll = false;
      try {
        await setDoc(ref, legacyPayload);
        writeLocalUiPrefsOverride({
          accentColor: params.prefs.accentColor,
          customAccentHex,
          darkSidebarHoverHex,
          sidebarTheme: params.prefs.sidebarTheme,
          sidebarBlurPx,
          sidebarTransparency,
          posTotalAnimation,
          posTotalAnimationTarget,
          posDesignConfig,
          loginDesign,
          loginImageGlassUrl,
          loginImageSplitUrl,
          loginImageDarkUrl,
          loginWelcomeEnabled,
          loginWelcomeText,
          loginWelcomeDynamicGreeting,
          loginWelcomeAnimation,
          loginSupportText,
          sleepPosEnabled,
          sleepPosMinutes,
          sleepAdminEnabled,
          sleepAdminMinutes,
        });
      } catch (secondErr) {
        if (!isFirestorePermissionDenied(secondErr)) {
          throw secondErr;
        }
        await setDoc(ref, minimalPayload);
        writeLocalUiPrefsOverride({
          accentColor: params.prefs.accentColor,
          customAccentHex,
          darkSidebarHoverHex,
          sidebarTheme: params.prefs.sidebarTheme,
          sidebarBlurPx,
          sidebarTransparency,
          themeMode,
          cardStyle,
          interactiveHoverEffects,
          posGridColumns,
          posCardSize,
          posTotalAnimation,
          posTotalAnimationTarget,
          posDesignConfig,
          loginDesign,
          loginImageGlassUrl,
          loginImageSplitUrl,
          loginImageDarkUrl,
          loginWelcomeEnabled,
          loginWelcomeText,
          loginWelcomeDynamicGreeting,
          loginWelcomeAnimation,
          loginSupportText,
          sleepPosEnabled,
          sleepPosMinutes,
          sleepAdminEnabled,
          sleepAdminMinutes,
        });
      }
    }

    publicLoginSynced = await syncPublicLoginBranding({
      actorUid: effectiveUid,
      appearance: loginBrandingPayload,
    });

    return { cloudSyncedAll, publicLoginSynced };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'company_settings/ui_preferences');
  }
}
