import {
  collection,
  doc,
  endAt,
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
  startAt,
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
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors.ts';
import {
  DEFAULT_COMPANY_SETTINGS,
  PAYMENT_METHOD_OPTIONS,
  resolveBranchFiscalCompany,
  type Branch,
  type BranchProductConfig,
  type CashMovement,
  type CashMovementType,
  type CashRegister,
  type CashSession,
  type CompanySettings,
  type Customer,
  type CustomerDocType,
  type CustomerType,
  type DocumentSeries,
  type HeldOrder,
  type HeldOrderItem,
  type HeldOrderKind,
  type HeldOrderReservedItem,
  type InventoryBalance,
  type InventoryMovement,
  type PaymentMethodType,
  type Product,
  type ProductPack,
  type PurchaseRecord,
  type SaleItem,
  type SalePayment,
  type SaleRecord,
  type SunatDocumentRecord,
  type Warehouse,
} from '../types/erp.ts';
import {
  buildCatalogScopeKey,
  getPosCatalogStaleAtMs,
  loadPosBranchDataCache,
  loadPosCatalogCache,
  savePosBranchDataCache,
  savePosCatalogCache,
} from '../lib/posCatalogCache.ts';
import { normalizeSearchText } from '../lib/productSearch.ts';
import { recordAuditLog } from './erpStage1Service.ts';
import {
  fetchAllBranchBalancesForCache,
  fetchAllBranchConfigsForCache,
  fetchAllScopeProductsForCache,
  fetchBranchBalanceDeltasSince,
  fetchCatalogVersionSeal,
  fetchProductDeltasSince,
  searchProductsServer,
  type CatalogVersionSeal,
  type CursorPageResult,
} from './erpStage3Service.ts';

function sanitizeDocId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 128);
}

function truncate(raw: string, max: number): string {
  return raw.trim().slice(0, max);
}

function round2(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 100) / 100;
}

function round3(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 1000) / 1000;
}

function timestampToMs(value?: Timestamp | null): number {
  if (!value) return 0;
  try {
    return value.toMillis();
  } catch {
    return 0;
  }
}

// ============================================================
// SUSCRIPCIONES EN TIEMPO REAL — ETAPA 4
// ============================================================

export function subscribeCustomers(
  isAdminUser: boolean,
  onData: (items: Customer[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'customers';
  const q = isAdminUser
    ? query(collection(db, path), limit(300))
    : query(collection(db, path), where('isActive', '==', true), limit(300));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Customer, 'id'>) }));
      list.sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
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

export function subscribeCashSessions(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: CashSession[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'cash_sessions';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobal
    ? query(collection(db, path), orderBy('openedAt', 'desc'), limit(40))
    : scopes.length === 1
      ? query(collection(db, path), where('branchCode', '==', scopes[0]), orderBy('openedAt', 'desc'), limit(40))
      : query(collection(db, path), where('branchCode', 'in', scopes), limit(40));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CashSession, 'id'>) }));
      list.sort((a, b) => timestampToMs(b.openedAt) - timestampToMs(a.openedAt));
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

export async function fetchCashSessionsOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 40
): Promise<CashSession[]> {
  const path = 'cash_sessions';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (!hasGlobal && scopes.length === 0) return [];
  const safeLimit = Math.max(10, Math.min(120, maxItems));
  const q = hasGlobal
    ? query(collection(db, path), orderBy('openedAt', 'desc'), limit(safeLimit))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(safeLimit));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CashSession, 'id'>) }));
  list.sort((a, b) => timestampToMs(b.openedAt) - timestampToMs(a.openedAt));
  return list;
}

export async function fetchCashSessionsByDateRange(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter?: string;
  fromDate?: string;
  toDate?: string;
  pageSize?: number;
}): Promise<CashSession[]> {
  const path = 'cash_sessions';
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const selectedBranch =
    params.branchFilter && params.branchFilter !== 'ALL' ? params.branchFilter.trim() : '';
  if (!hasGlobal && scopes.length === 0) return [];
  if (selectedBranch && !hasGlobal && !scopes.includes(selectedBranch)) return [];

  const safeLimit = Math.max(10, Math.min(120, Math.trunc(params.pageSize ?? 20)));
  const startTs = params.fromDate ? limaDayStartTimestamp(params.fromDate) : null;
  const endTs = params.toDate ? limaDayEndTimestamp(params.toDate) : null;

  const constraints: QueryConstraint[] = [];
  if (selectedBranch) {
    constraints.push(where('branchCode', '==', selectedBranch));
  } else if (!hasGlobal) {
    constraints.push(scopes.length === 1 ? where('branchCode', '==', scopes[0]) : where('branchCode', 'in', scopes));
  }
  if (startTs) constraints.push(where('openedAt', '>=', startTs));
  if (endTs) constraints.push(where('openedAt', '<=', endTs));
  if (hasGlobal || selectedBranch || scopes.length === 1) {
    constraints.push(orderBy('openedAt', 'desc'));
  }
  constraints.push(limit(safeLimit));

  try {
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CashSession, 'id'>) }));
    list.sort((a, b) => timestampToMs(b.openedAt) - timestampToMs(a.openedAt));
    return list;
  } catch {
    const fallbackConstraints: QueryConstraint[] = [];
    if (selectedBranch) {
      fallbackConstraints.push(where('branchCode', '==', selectedBranch));
    } else if (!hasGlobal) {
      fallbackConstraints.push(where('branchCode', 'in', scopes));
    }
    fallbackConstraints.push(limit(Math.max(safeLimit, 60)));
    const snap = await getDocs(query(collection(db, path), ...fallbackConstraints));
    const startMs = startTs ? startTs.toMillis() : 0;
    const endMs = endTs ? endTs.toMillis() : Infinity;
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CashSession, 'id'>) }))
      .filter((s) => {
        const ms = timestampToMs(s.openedAt);
        return (!startTs || ms >= startMs) && (!endTs || ms <= endMs);
      })
      .sort((a, b) => timestampToMs(b.openedAt) - timestampToMs(a.openedAt))
      .slice(0, safeLimit);
  }
}

export function subscribeCashMovements(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: CashMovement[]) => void,
  onError: (err: Error) => void,
  onlyActorUid?: string
): Unsubscribe {
  const path = 'cash_movements';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const cleanActorUid = (onlyActorUid || '').trim();

  if (cleanActorUid && !isAdminUser) {
    const q = query(collection(db, path), where('actorUid', '==', cleanActorUid), limit(120));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CashMovement, 'id'>) }));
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

  if (!hasGlobal && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobal
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(120))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(120));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CashMovement, 'id'>) }));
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

export function subscribeSales(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: SaleRecord[]) => void,
  onError: (err: Error) => void,
  maxItems = 600
): Unsubscribe {
  const path = 'sales';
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
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SaleRecord, 'id'>) }));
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

export function subscribeHeldOrders(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: HeldOrder[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'held_orders';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobal
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(60))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(60));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<HeldOrder, 'id'>) }));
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

// ============================================================
// CLIENTES
// ============================================================

export async function saveCustomer(params: {
  actorUid: string;
  actorName: string;
  existing: Customer | null;
  documentType: CustomerDocType;
  documentNumber: string;
  fullName: string;
  customerType?: CustomerType;
  address: string;
  phone: string;
  email: string;
}): Promise<Customer> {
  const cleanDoc = truncate(params.documentNumber.replace(/\s+/g, ''), 20);
  const cleanName = truncate(params.fullName, 160);
  const customerType: CustomerType = params.customerType || 'minorista';
  if (!cleanDoc) throw new Error('Ingresa el número de documento del cliente.');
  if (cleanName.length < 2) throw new Error('Ingresa el nombre o razón social del cliente.');
  if (params.documentType === 'dni' && !/^\d{8}$/.test(cleanDoc)) {
    throw new Error('El DNI debe contener exactamente 8 dígitos numéricos.');
  }
  if (params.documentType === 'ruc' && !/^\d{11}$/.test(cleanDoc)) {
    throw new Error('El RUC debe contener exactamente 11 dígitos numéricos.');
  }

  const customerId = params.existing
    ? params.existing.id
    : sanitizeDocId(`cust_${params.documentType}_${cleanDoc}`);
  const path = `customers/${customerId}`;
  const customerRef = doc(db, 'customers', customerId);

  try {
    let shouldUpdate = Boolean(params.existing);
    if (!shouldUpdate) {
      const existingSnap = await getDoc(customerRef);
      shouldUpdate = existingSnap.exists();
    }

    if (shouldUpdate) {
      await updateDoc(customerRef, {
        documentType: params.documentType,
        documentNumber: cleanDoc,
        fullName: cleanName,
        customerType,
        address: truncate(params.address, 240),
        phone: truncate(params.phone, 30),
        email: truncate(params.email, 160),
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(customerRef, {
        documentType: params.documentType,
        documentNumber: cleanDoc,
        fullName: cleanName,
        customerType,
        address: truncate(params.address, 240),
        phone: truncate(params.phone, 30),
        email: truncate(params.email, 160),
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'pos_ventas',
      action: params.existing ? 'UPDATE_CUSTOMER' : 'CREATE_CUSTOMER',
      entityType: 'customer',
      entityId: customerId,
      branchCode: 'ALL',
      previousValues: {},
      newValues: { documentType: params.documentType, documentNumber: cleanDoc, fullName: cleanName, customerType },
      result: 'success',
      summary: `Cliente ${cleanDoc} — ${cleanName} (${customerType}) guardado en el directorio.`,
    });

    return {
      id: customerId,
      documentType: params.documentType,
      documentNumber: cleanDoc,
      fullName: cleanName,
      customerType,
      address: truncate(params.address, 240),
      phone: truncate(params.phone, 30),
      email: truncate(params.email, 160),
      isActive: true,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================
// CONTROL DE CAJAS (APERTURA, MOVIMIENTOS Y CIERRE)
// ============================================================

export async function openCashSession(params: {
  actorUid: string;
  actorName: string;
  branch: Branch;
  register: CashRegister;
  openingAmount: number;
}): Promise<string> {
  const openingAmount = round2(Math.max(0, Number(params.openingAmount) || 0));
  const sessionRef = doc(collection(db, 'cash_sessions'));
  const registerRef = doc(db, 'cash_registers', params.register.id);

  try {
    // Evitar únicamente duplicar turno abierto del MISMO usuario en la misma caja (acotado por branchCode para cumplir reglas)
    const branchSessionsSnap = await getDocs(
      query(
        collection(db, 'cash_sessions'),
        where('branchCode', '==', params.branch.code),
        orderBy('openedAt', 'desc'),
        limit(30)
      )
    );
    const hasOwnOpen = branchSessionsSnap.docs.some((snap) => {
      const data = snap.data() as Partial<CashSession>;
      return (
        data.registerId === params.register.id &&
        data.status === 'open' &&
        data.openedByUid === params.actorUid
      );
    });
    if (hasOwnOpen) {
      throw new Error(
        `Ya tienes un turno abierto en la caja ${params.register.code}. Cierra tu turno actual antes de abrir otro.`
      );
    }

    await runTransaction(db, async (tx) => {
      const regSnap = await tx.get(registerRef);
      if (!regSnap.exists()) {
        throw new Error('La caja registradora seleccionada no existe.');
      }
      const regData = regSnap.data() as Omit<CashRegister, 'id'>;
      if (!regData.isActive) {
        throw new Error('Esta caja registradora está desactivada.');
      }
      if (regData.status === 'disconnected') {
        throw new Error(
          `La caja ${regData.code} figura como desconectada. Regulariza su estado en Sedes y Cajas antes de abrir turno.`
        );
      }

      tx.set(sessionRef, {
        branchId: params.branch.id,
        branchCode: truncate(params.branch.code, 32),
        registerId: params.register.id,
        registerCode: truncate(params.register.code, 32),
        registerName: truncate(params.register.name, 100),
        openedByUid: params.actorUid,
        openedByName: truncate(params.actorName, 120),
        openingAmount,
        expectedCash: openingAmount,
        declaredCash: 0,
        differenceAmount: 0,
        salesTotal: 0,
        salesCount: 0,
        cashSalesTotal: 0,
        digitalSalesTotal: 0,
        cardSalesTotal: 0,
        cashInTotal: 0,
        cashOutTotal: 0,
        closingNotes: '',
        status: 'open',
        openedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const registerPatch: Record<string, unknown> = {
        status: 'open',
        updatedAt: serverTimestamp(),
      };
      if (regData.status === 'closed' || !regData.assignedUserUid) {
        registerPatch.assignedUserUid = params.actorUid;
        registerPatch.assignedUserName = truncate(params.actorName, 120);
      }
      tx.update(registerRef, registerPatch);
    });

    return sessionRef.id;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('caja') || error.message.includes('turnos') || error.message.includes('turno'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `cash_sessions/${sessionRef.id}`);
  }
}

export async function recordCashDrawerMovement(params: {
  actorUid: string;
  actorName: string;
  session: CashSession;
  type: CashMovementType;
  amount: number;
  reason: string;
  authorizedByName?: string;
}): Promise<void> {
  const amount = round2(Number(params.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('El monto del movimiento de efectivo debe ser mayor a cero.');
  }
  const cleanReason = truncate(params.reason, 240);
  if (cleanReason.length < 2) {
    throw new Error('Ingresa el motivo del ingreso o retiro de efectivo.');
  }

  const sessionRef = doc(db, 'cash_sessions', params.session.id);
  const movementRef = doc(collection(db, 'cash_movements'));

  try {
    await runTransaction(db, async (tx) => {
      const sSnap = await tx.get(sessionRef);
      if (!sSnap.exists()) throw new Error('Sesión de caja no encontrada.');
      const sData = sSnap.data() as Omit<CashSession, 'id'>;
      if (sData.status !== 'open') {
        throw new Error('La sesión de caja ya está cerrada. No se pueden registrar movimientos.');
      }

      const delta = params.type === 'income' ? amount : -amount;
      const newExpectedCash = round2(sData.expectedCash + delta);
      if (newExpectedCash < 0) {
        throw new Error(
          `Efectivo insuficiente en caja (${params.session.registerCode}): disponible S/ ${sData.expectedCash.toFixed(2)}, retiro S/ ${amount.toFixed(2)}.`
        );
      }

      tx.update(sessionRef, {
        expectedCash: newExpectedCash,
        cashInTotal: params.type === 'income' ? round2(sData.cashInTotal + amount) : sData.cashInTotal,
        cashOutTotal: params.type === 'withdrawal' ? round2(sData.cashOutTotal + amount) : sData.cashOutTotal,
        updatedAt: serverTimestamp(),
      });

      tx.set(movementRef, {
        sessionId: params.session.id,
        branchId: params.session.branchId,
        branchCode: params.session.branchCode,
        registerId: params.session.registerId,
        registerCode: params.session.registerCode,
        type: params.type,
        amount,
        reason: cleanReason,
        actorUid: params.actorUid,
        actorName: truncate(params.actorName, 120),
        authorizedByName: truncate(params.authorizedByName || params.actorName, 120),
        createdAt: serverTimestamp(),
      });
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'pos_ventas',
      action: params.type === 'income' ? 'CASH_INFLOW' : 'CASH_WITHDRAWAL',
      entityType: 'cash_movement',
      entityId: movementRef.id,
      branchCode: params.session.branchCode,
      registerCode: params.session.registerCode,
      previousValues: {},
      newValues: { type: params.type, amount, reason: cleanReason },
      result: 'success',
      summary: `${params.type === 'income' ? 'Ingreso' : 'Retiro'} en ${params.session.registerCode}: S/ ${amount.toFixed(2)} (${cleanReason}).`,
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('insuficiente') || error.message.includes('cerrada'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `cash_movements/${movementRef.id}`);
  }
}

export async function voidCashDrawerMovement(params: {
  actorUid: string;
  actorName: string;
  movement: CashMovement;
  voidReason: string;
}): Promise<{ sessionStatus: 'open' | 'closed'; newExpectedCash: number }> {
  const cleanReason = truncate(params.voidReason.trim(), 240);
  if (cleanReason.length < 3) {
    throw new Error('Ingresa el motivo de la anulación (mínimo 3 caracteres).');
  }

  const movementRef = doc(db, 'cash_movements', params.movement.id);
  const sessionRef = doc(db, 'cash_sessions', params.movement.sessionId);

  let resultSessionStatus: 'open' | 'closed' = 'open';
  let resultNewExpected = 0;

  try {
    await runTransaction(db, async (tx) => {
      const [mSnap, sSnap] = await Promise.all([tx.get(movementRef), tx.get(sessionRef)]);
      if (!mSnap.exists()) throw new Error('El movimiento de efectivo no existe.');
      const mData = mSnap.data() as Omit<CashMovement, 'id'>;
      if (mData.status === 'voided') {
        throw new Error('Este movimiento de efectivo ya fue anulado.');
      }
      if (!sSnap.exists()) throw new Error('La sesión de caja asociada no existe.');
      const sData = sSnap.data() as Omit<CashSession, 'id'>;

      const amount = round2(Number(mData.amount));
      const reverseDelta = mData.type === 'income' ? -amount : amount;
      const newExpectedCash = round2(sData.expectedCash + reverseDelta);
      if (sData.status === 'open' && newExpectedCash < 0) {
        throw new Error(
          `Efectivo insuficiente en caja (${sData.registerCode}) para anular este ingreso: disponible S/ ${sData.expectedCash.toFixed(2)}, ingreso a revertir S/ ${amount.toFixed(2)}.`
        );
      }

      const newCashInTotal =
        mData.type === 'income' ? round2(Math.max(0, sData.cashInTotal - amount)) : sData.cashInTotal;
      const newCashOutTotal =
        mData.type === 'withdrawal' ? round2(Math.max(0, sData.cashOutTotal - amount)) : sData.cashOutTotal;

      if (sData.status === 'open') {
        tx.update(sessionRef, {
          expectedCash: newExpectedCash,
          cashInTotal: newCashInTotal,
          cashOutTotal: newCashOutTotal,
          updatedAt: serverTimestamp(),
        });
      } else {
        const newDiff = round2(Number(sData.declaredCash || 0) - newExpectedCash);
        tx.update(sessionRef, {
          expectedCash: newExpectedCash,
          cashInTotal: newCashInTotal,
          cashOutTotal: newCashOutTotal,
          differenceAmount: newDiff,
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(movementRef, {
        status: 'voided',
        voidReason: cleanReason,
        voidedByUid: params.actorUid,
        voidedByName: truncate(params.actorName, 120),
        voidedAt: serverTimestamp(),
      });

      resultSessionStatus = sData.status;
      resultNewExpected = newExpectedCash;
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'pos_ventas',
      action: 'CASH_MOVEMENT_VOIDED',
      entityType: 'cash_movement',
      entityId: movementRef.id,
      branchCode: params.movement.branchCode,
      registerCode: params.movement.registerCode,
      previousValues: {
        type: params.movement.type,
        amount: params.movement.amount,
        reason: params.movement.reason,
        actorName: params.movement.actorName,
      },
      newValues: {
        status: 'voided',
        voidReason: cleanReason,
        sessionStatus: resultSessionStatus,
        newExpectedCash: resultNewExpected,
      },
      result: 'success',
      summary: `Anulado ${params.movement.type === 'income' ? 'ingreso' : 'retiro'} en ${params.movement.registerCode} por S/ ${params.movement.amount.toFixed(2)} (registrado por ${params.movement.actorName}). Motivo: ${cleanReason}.`,
    });

    return { sessionStatus: resultSessionStatus, newExpectedCash: resultNewExpected };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('ya fue anulado') ||
        error.message.includes('Efectivo insuficiente') ||
        error.message.includes('no existe'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `cash_movements/${movementRef.id}`);
  }
}

export async function closeCashSession(params: {
  actorUid: string;
  actorName: string;
  session: CashSession;
  declaredCash: number;
  closingNotes: string;
}): Promise<{ expectedCash: number; declaredCash: number; differenceAmount: number }> {
  const declaredCash = round2(Math.max(0, Number(params.declaredCash) || 0));
  const sessionRef = doc(db, 'cash_sessions', params.session.id);
  const registerRef = doc(db, 'cash_registers', params.session.registerId);

  let expectedCash = 0;
  let differenceAmount = 0;

  try {
    const siblingSessionsSnap = await getDocs(
      query(
        collection(db, 'cash_sessions'),
        where('branchCode', '==', params.session.branchCode),
        orderBy('openedAt', 'desc'),
        limit(30)
      )
    );
    const remainingOpen = siblingSessionsSnap.docs
      .filter((d) => d.id !== params.session.id)
      .map((d) => d.data() as Partial<CashSession>)
      .find((d) => d.registerId === params.session.registerId && d.status === 'open');

    await runTransaction(db, async (tx) => {
      const sSnap = await tx.get(sessionRef);
      if (!sSnap.exists()) throw new Error('Sesión de caja no encontrada.');
      const sData = sSnap.data() as Omit<CashSession, 'id'>;
      if (sData.status !== 'open') {
        throw new Error('Este turno de caja ya fue cerrado anteriormente.');
      }

      expectedCash = round2(sData.expectedCash);
      differenceAmount = round2(declaredCash - expectedCash);

      tx.update(sessionRef, {
        status: 'closed',
        expectedCash,
        declaredCash,
        differenceAmount,
        closingNotes: truncate(params.closingNotes, 300),
        closedByUid: params.actorUid,
        closedByName: truncate(params.actorName, 120),
        closedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (remainingOpen) {
        tx.update(registerRef, {
          status: 'open',
          assignedUserUid: remainingOpen.openedByUid || '',
          assignedUserName: truncate(remainingOpen.openedByName || '', 120),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(registerRef, {
          status: 'closed',
          assignedUserUid: '',
          assignedUserName: '',
          updatedAt: serverTimestamp(),
        });
      }
    });

    return { expectedCash, declaredCash, differenceAmount };
  } catch (error) {
    if (error instanceof Error && error.message.includes('cerrado')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `cash_sessions/${params.session.id}`);
  }
}

// ============================================================
// REGISTRO TRANSACCIONAL E IDEMPOTENTE DE VENTAS POS
// ============================================================

export interface CartSaleLineInput {
  product: Product;
  quantity: number;
  unitPrice: number;
  useWholesale?: boolean;
  useOffer?: boolean;
  discountAmount: number;
}

export interface CartPackSaleLineInput {
  pack: ProductPack;
  quantity: number;
  useWholesale?: boolean;
  discountAmount: number;
}

export interface SalePaymentInput {
  method: PaymentMethodType;
  amount: number;
  referenceCode: string;
}

export async function createPosSale(params: {
  idempotencyKey: string;
  actorUid: string;
  actorName: string;
  sellerUid: string;
  sellerName: string;
  branch: Branch;
  warehouse: Warehouse;
  register: CashRegister;
  session: CashSession;
  documentType: 'boleta' | 'factura' | 'ticket';
  series: DocumentSeries;
  customer: {
    id: string;
    documentType: string;
    documentNumber: string;
    fullName: string;
  };
  items: CartSaleLineInput[];
  packLines?: CartPackSaleLineInput[];
  payments: SalePaymentInput[];
  cashTenderedTotal: number;
  cardSurcharge?: number;
  globalDiscountAmount?: number;
  discountAuthorizedBy: string;
  discountAuthorizedByUid?: string;
  notes: string;
  heldOrderId?: string;
}): Promise<{ sale: SaleRecord; alreadyExisted: boolean }> {
  const validPacks = (params.packLines || []).filter((p) => p.quantity > 0);
  if (params.items.length === 0 && validPacks.length === 0) {
    throw new Error('Agrega al menos un producto o pack al carrito para cobrar.');
  }
  if (params.documentType === 'factura' && !/^\d{11}$/.test(params.customer.documentNumber)) {
    throw new Error('Para emitir Factura Electrónica el cliente debe contar con un RUC válido de 11 dígitos.');
  }

  const saleId = sanitizeDocId(params.idempotencyKey);
  const saleRef = doc(db, 'sales', saleId);
  const branchRef = doc(db, 'branches', params.branch.id);
  const sessionRef = doc(db, 'cash_sessions', params.session.id);
  const seriesRef = doc(db, 'document_series', params.series.id);
  const settingsRef = doc(db, 'company_settings', 'main');
  const heldRef = params.heldOrderId ? doc(db, 'held_orders', params.heldOrderId) : null;

  const sortedInputs = [...params.items]
    .filter((i) => i.quantity > 0)
    .slice(0, 60)
    .sort((a, b) => a.product.id.localeCompare(b.product.id));

  if (sortedInputs.length === 0 && validPacks.length === 0) {
    throw new Error('Las cantidades del carrito deben ser mayores a cero.');
  }

  let resultSale: SaleRecord | null = null;

  try {
    await runTransaction(db, async (tx) => {
      // 1-4B. Lecturas paralelas de idempotencia, sede, caja, serie, configuración, pedido en espera, packs y productos directos
      const directProductIds = Array.from(new Set(sortedInputs.map((l) => l.product.id))).sort();

      const readProductState = async (productId: string) => {
        const prodRef = doc(db, 'products', productId);
        const cfgId = sanitizeDocId(`${params.branch.code}_${productId}`);
        const cfgRef = doc(db, 'branch_product_configs', cfgId);
        const balId = sanitizeDocId(`${params.warehouse.id}_${productId}`);
        const balRef = doc(db, 'inventory_balances', balId);
        const [prodSnap, cfgSnap, balSnap] = await Promise.all([
          tx.get(prodRef),
          tx.get(cfgRef),
          tx.get(balRef),
        ]);
        return { productId, prodSnap, cfgSnap, balRef, balSnap };
      };

      const [
        branchSnap,
        sessionSnap,
        seriesSnap,
        settingsSnap,
        heldSnap,
        packSnaps,
        directProductSnaps,
      ] = await Promise.all([
        tx.get(branchRef),
        tx.get(sessionRef),
        tx.get(seriesRef),
        tx.get(settingsRef),
        heldRef ? tx.get(heldRef) : Promise.resolve(null),
        Promise.all(
          validPacks.map(async (pl) => {
            const packRef = doc(db, 'product_packs', pl.pack.id);
            const snap = await tx.get(packRef);
            return { pl, snap };
          })
        ),
        Promise.all(directProductIds.map((productId) => readProductState(productId))),
      ]);

      // 2. Verificar sesión de caja abierta
      if (!sessionSnap.exists()) {
        throw new Error('No se encontró la sesión de caja activa.');
      }
      const sessionData = sessionSnap.data() as Omit<CashSession, 'id'>;
      if (sessionData.status !== 'open' || sessionData.registerId !== params.register.id) {
        throw new Error('La caja seleccionada no tiene un turno abierto válido.');
      }

      // 3. Leer serie documental para reservar correlativo único
      if (!seriesSnap.exists()) {
        throw new Error('Serie documental no encontrada.');
      }
      const seriesData = seriesSnap.data() as Omit<DocumentSeries, 'id'>;
      if (!seriesData.isActive || seriesData.branchId !== params.branch.id) {
        throw new Error('La serie documental seleccionada no está activa para esta sede.');
      }
      const nextCorrelative = Math.trunc(seriesData.currentCorrelative) + 1;
      const fullNumber = `${seriesData.series}-${String(nextCorrelative).padStart(8, '0')}`;

      // 4. Si proviene de pedido en espera / proforma / pedido con adelanto, validar estado y reservas
      let heldData: Omit<HeldOrder, 'id'> | null = null;
      let advanceDepositAmount = 0;
      let advanceDepositMethod: PaymentMethodType | undefined;
      const reservedForThisOrderMap = new Map<string, number>();

      if (heldRef) {
        if (!heldSnap || !heldSnap.exists()) {
          throw new Error('El pedido en espera o proforma ya no existe.');
        }
        heldData = heldSnap.data() as Omit<HeldOrder, 'id'>;
        if (heldData.status !== 'pending' || heldData.branchId !== params.branch.id) {
          throw new Error('Este pedido ya fue cobrado o cancelado por otra caja.');
        }
        if (heldData.orderKind === 'pedido_adelanto') {
          advanceDepositAmount = round2(Math.max(0, Number(heldData.depositAmount) || 0));
          advanceDepositMethod = heldData.depositMethod;
          if (
            heldData.reserveStock &&
            heldData.warehouseId === params.warehouse.id &&
            Array.isArray(heldData.reservedItems)
          ) {
            for (const ri of heldData.reservedItems) {
              if (ri.productId && ri.quantity > 0) {
                reservedForThisOrderMap.set(
                  ri.productId,
                  round3((reservedForThisOrderMap.get(ri.productId) || 0) + ri.quantity)
                );
              }
            }
          }
        }
      }

      // 4B. Validar packs y detectar productos adicionales de packs no leídos aún
      const directSet = new Set(directProductIds);
      const extraPackProductIdsSet = new Set<string>();
      const resolvedPacks: { pl: CartPackSaleLineInput; packData: Omit<ProductPack, 'id'> }[] = [];
      for (const { pl, snap } of packSnaps) {
        if (!snap.exists()) {
          throw new Error(`El pack ${pl.pack.code} ya no existe.`);
        }
        const packData = snap.data() as Omit<ProductPack, 'id'>;
        if (!packData.isActive) {
          throw new Error(`El pack ${packData.code} (${packData.name}) está desactivado.`);
        }
        if (!packData.isGlobal && packData.exclusiveBranchCode !== params.branch.code) {
          throw new Error(`El pack ${packData.code} no está habilitado para ${params.branch.code}.`);
        }
        resolvedPacks.push({ pl, packData });
        for (const comp of packData.items) {
          if (!directSet.has(comp.productId)) {
            extraPackProductIdsSet.add(comp.productId);
          }
        }
      }

      const extraProductSnaps =
        extraPackProductIdsSet.size > 0
          ? await Promise.all(
              Array.from(extraPackProductIdsSet)
                .sort()
                .map((productId) => readProductState(productId))
            )
          : [];

      // 5. Consolidar reglas operativas, productos, tarifas por sede y saldos de almacén ANTES de cualquier escritura
      const settingsData: CompanySettings = settingsSnap.exists()
        ? { ...DEFAULT_COMPANY_SETTINGS, ...(settingsSnap.data() as CompanySettings) }
        : { ...DEFAULT_COMPANY_SETTINGS, updatedByUid: '' };
      const freshBranch: Branch = branchSnap.exists()
        ? { id: branchSnap.id, ...(branchSnap.data() as Omit<Branch, 'id'>) }
        : params.branch;
      const effectiveFiscalCompany = resolveBranchFiscalCompany(freshBranch, settingsData);
      const allowNegativeStock = Boolean(settingsData.allowNegativeStock);
      const allowManualUnitPrice = Boolean(settingsData.allowManualUnitPriceEditInPos);
      const maxDiscountWithoutPinPct = Math.min(
        100,
        Math.max(0, round2(Number(settingsData.maxDiscountWithoutPinPercent ?? 0) || 0))
      );

      const productStateMap = new Map<
        string,
        {
          prodData: Omit<Product, 'id'>;
          cfgData: Omit<BranchProductConfig, 'id'> | null;
          balRef: ReturnType<typeof doc>;
          balExists: boolean;
          prevQty: number;
          prevReserved: number;
          unitCostSnapshot: number;
          retailRate: number;
          wholesaleRate: number;
          offerRate: number;
        }
      >();

      for (const { productId, prodSnap, cfgSnap, balRef, balSnap } of [
        ...directProductSnaps,
        ...extraProductSnaps,
      ]) {
        if (!prodSnap.exists()) {
          throw new Error(`El producto ${productId} no existe en el catálogo central.`);
        }
        const prodData = prodSnap.data() as Omit<Product, 'id'>;
        const prodLabel = prodData.internalCode || prodData.name;
        if (!prodData.isActive) {
          throw new Error(`El producto ${prodLabel} (${prodData.name}) está desactivado.`);
        }
        if (!prodData.isGlobal && prodData.exclusiveBranchCode !== params.branch.code) {
          throw new Error(`El producto ${prodLabel} no está habilitado para ${params.branch.code}.`);
        }
        const cfgData = cfgSnap.exists() ? (cfgSnap.data() as Omit<BranchProductConfig, 'id'>) : null;
        if (cfgData && !cfgData.isEnabled) {
          throw new Error(`El producto ${prodLabel} fue deshabilitado en ${params.branch.code}.`);
        }
        const retailRate = cfgData && cfgData.salePrice > 0 ? cfgData.salePrice : prodData.salePrice;
        const wholesaleRate =
          cfgData && cfgData.wholesalePrice > 0 ? cfgData.wholesalePrice : prodData.wholesalePrice;
        const rawOffer = prodData.extraPrices ? Number(prodData.extraPrices.oferta) : 0;
        const offerRate = Number.isFinite(rawOffer) && rawOffer > 0 ? round2(rawOffer) : 0;
        const balData = balSnap.exists() ? (balSnap.data() as InventoryBalance) : null;
        const prevQty = balData ? balData.quantity : 0;
        const prevReserved = balData ? Math.max(0, Number(balData.reservedQuantity ?? 0)) : 0;
        const unitCostSnapshot = balData
          ? balData.averageCost
          : prodData.averageCost || prodData.purchasePrice;

        if (!balSnap.exists() && !allowNegativeStock) {
          throw new Error(
            `Stock insuficiente en ${params.warehouse.code} para ${prodLabel} (${prodData.name}): disponible 0.`
          );
        }

        productStateMap.set(productId, {
          prodData,
          cfgData,
          balRef,
          balExists: balSnap.exists(),
          prevQty,
          prevReserved,
          unitCostSnapshot,
          retailRate,
          wholesaleRate,
          offerRate,
        });
      }

      // 6. Construir líneas de venta y acumular consumo total de stock por producto
      let subtotal = 0;
      let discountTotal = 0;
      const saleItems: SaleItem[] = [];
      const qtyConsumedMap = new Map<string, number>();

      const addStockDemand = (productId: string, qty: number) => {
        qtyConsumedMap.set(productId, round3((qtyConsumedMap.get(productId) || 0) + qty));
      };

      for (const line of sortedInputs) {
        const st = productStateMap.get(line.product.id)!;
        const catalogPrice = round2(
          Math.max(
            0,
            line.useOffer && st.offerRate > 0
              ? st.offerRate
              : line.useWholesale && st.wholesaleRate > 0
                ? st.wholesaleRate
                : st.retailRate
          )
        );
        const authoritativePrice =
          allowManualUnitPrice && Number.isFinite(line.unitPrice) && line.unitPrice >= 0
            ? round2(line.unitPrice)
            : catalogPrice;
        const qty = round3(line.quantity);
        const grossLine = round2(qty * authoritativePrice);
        const lineDiscount = round2(Math.min(grossLine, Math.max(0, line.discountAmount)));
        const lineTotal = round2(grossLine - lineDiscount);

        subtotal = round2(subtotal + grossLine);
        discountTotal = round2(discountTotal + lineDiscount);
        addStockDemand(line.product.id, qty);

        saleItems.push({
          productId: line.product.id,
          productCode: st.prodData.internalCode,
          productName: truncate(st.prodData.name, 160),
          unitOfMeasure: truncate(st.prodData.unitOfMeasure || 'UND', 24),
          quantity: qty,
          unitPrice: authoritativePrice,
          unitCostSnapshot: round2(st.unitCostSnapshot),
          discountAmount: lineDiscount,
          lineTotal,
        });
      }

      // Expandir packs con precio autoritativo prorrateado entre sus SKUs componentes
      for (const { pl, packData } of resolvedPacks) {
        const packQty = round3(pl.quantity);
        const packUnitPrice = round2(
          Math.max(
            0,
            pl.useWholesale && packData.wholesalePackPrice > 0
              ? packData.wholesalePackPrice
              : packData.packPrice
          )
        );
        const packGross = round2(packQty * packUnitPrice);
        const packDiscount = round2(Math.min(packGross, Math.max(0, pl.discountAmount)));

        subtotal = round2(subtotal + packGross);
        discountTotal = round2(discountTotal + packDiscount);

        const compRefWeights = packData.items.map((comp) => {
          const st = productStateMap.get(comp.productId)!;
          return Math.max(0.01, st.retailRate * comp.quantity);
        });
        const totalRefWeight = compRefWeights.reduce((a, b) => a + b, 0) || 1;

        let grossAllocAcc = 0;
        let discAllocAcc = 0;
        packData.items.forEach((comp, idx) => {
          const st = productStateMap.get(comp.productId)!;
          const compTotalQty = round3(comp.quantity * packQty);
          addStockDemand(comp.productId, compTotalQty);

          const isLast = idx === packData.items.length - 1;
          const ratio = compRefWeights[idx] / totalRefWeight;
          const compGross = isLast ? round2(packGross - grossAllocAcc) : round2(packGross * ratio);
          const compDisc = isLast ? round2(packDiscount - discAllocAcc) : round2(packDiscount * ratio);
          grossAllocAcc = round2(grossAllocAcc + compGross);
          discAllocAcc = round2(discAllocAcc + compDisc);

          const compLineTotal = round2(compGross - compDisc);
          const compUnitPrice = compTotalQty > 0 ? round2(compGross / compTotalQty) : 0;

          saleItems.push({
            productId: comp.productId,
            productCode: st.prodData.internalCode,
            productName: truncate(`${st.prodData.name} [Pack ${packData.code}]`, 160),
            unitOfMeasure: truncate(st.prodData.unitOfMeasure || 'UND', 24),
            quantity: compTotalQty,
            unitPrice: compUnitPrice,
            unitCostSnapshot: round2(st.unitCostSnapshot),
            discountAmount: compDisc,
            lineTotal: compLineTotal,
          });
        });
      }

      // Verificar stock libre disponible descontando reservas de otros pedidos con adelanto (solo si está bloqueado stock 0)
      if (!allowNegativeStock) {
        for (const [productId, requiredQty] of qtyConsumedMap.entries()) {
          const st = productStateMap.get(productId)!;
          const reservedByOthers = Math.max(
            0,
            round3(st.prevReserved - (reservedForThisOrderMap.get(productId) || 0))
          );
          const freeQty = round3(st.prevQty - reservedByOthers);
          if (freeQty < requiredQty) {
            throw new Error(
              `Stock insuficiente en ${params.warehouse.code} para ${st.prodData.internalCode || st.prodData.name}: disponible libre ${Math.max(0, freeQty)}${reservedByOthers > 0 ? ` (reservado ${reservedByOthers})` : ''}, requerido ${requiredQty}.`
            );
          }
        }
      }

      // Prorratear descuento global de toda la venta proporcionalmente entre los ítems con saldo positivo
      const maxGlobalDiscount = round2(Math.max(0, subtotal - discountTotal));
      const appliedGlobalDiscount = round2(
        Math.min(maxGlobalDiscount, Math.max(0, Number(params.globalDiscountAmount) || 0))
      );
      if (appliedGlobalDiscount > 0 && saleItems.length > 0) {
        const totalEligible = saleItems.reduce((acc, item) => acc + Math.max(0, item.lineTotal), 0);
        const eligibleIndexes = saleItems
          .map((item, idx) => (item.lineTotal > 0 ? idx : -1))
          .filter((idx) => idx >= 0);
        if (totalEligible > 0 && eligibleIndexes.length > 0) {
          let allocated = 0;
          eligibleIndexes.forEach((itemIdx, pos) => {
            const item = saleItems[itemIdx];
            const isLast = pos === eligibleIndexes.length - 1;
            const share = isLast
              ? round2(appliedGlobalDiscount - allocated)
              : round2(
                  Math.min(
                    item.lineTotal,
                    appliedGlobalDiscount * (item.lineTotal / totalEligible)
                  )
                );
            const clampedShare = round2(Math.min(item.lineTotal, Math.max(0, share)));
            allocated = round2(allocated + clampedShare);
            item.discountAmount = round2(item.discountAmount + clampedShare);
            item.lineTotal = round2(item.lineTotal - clampedShare);
          });
          discountTotal = round2(discountTotal + allocated);
        }
      }

      const discountPct = subtotal > 0 ? round2((discountTotal / subtotal) * 100) : 0;
      const discountNeedsPin = discountTotal > 0 && discountPct > maxDiscountWithoutPinPct;
      if (discountNeedsPin && !params.discountAuthorizedBy.trim()) {
        throw new Error(
          `El descuento (${discountPct.toFixed(1)}%) supera el máximo directo permitido (${maxDiscountWithoutPinPct}%) y requiere PIN de supervisor.`
        );
      }

      const baseTotal = round2(subtotal - discountTotal);
      if (baseTotal <= 0) {
        throw new Error('El total de la venta debe ser mayor a S/ 0.00.');
      }

      // 7. Validar desglose de pagos multi-método, adelanto previo aplicado y recargo por tarjeta (global o por sede)
      const cleanPayments: SalePayment[] = params.payments
        .filter((p) => p.amount > 0)
        .slice(0, 6)
        .map((p) => ({
          method: p.method,
          amount: round2(p.amount),
          referenceCode: truncate(p.referenceCode || '', 40),
        }));

      const surchargeEnabled = effectiveFiscalCompany.cardSurchargeEnabled !== false;
      const configuredSurchargePct =
        typeof effectiveFiscalCompany.cardSurchargePercent === 'number' &&
        Number.isFinite(effectiveFiscalCompany.cardSurchargePercent)
          ? Math.min(25, Math.max(0, round2(effectiveFiscalCompany.cardSurchargePercent)))
          : 5;

      const cardPaymentTotal = round2(
        cleanPayments
          .filter((p) => p.method === 'tarjeta_debito' || p.method === 'tarjeta_credito')
          .reduce((acc, p) => acc + p.amount, 0)
      );
      const cardSurcharge = round2(Math.max(0, Number(params.cardSurcharge) || 0));
      if (cardSurcharge > 0 && !surchargeEnabled) {
        throw new Error('El recargo por pago con tarjeta está desactivado en la configuración de esta sede/empresa.');
      }
      if (cardSurcharge > 0 && cardPaymentTotal <= 0) {
        throw new Error('El recargo por tarjeta solo aplica cuando existe un pago con tarjeta.');
      }
      const maxAllowedSurcharge = round2(baseTotal * (configuredSurchargePct / 100) + 0.5);
      if (cardSurcharge > maxAllowedSurcharge) {
        throw new Error(
          `El recargo por tarjeta excede el límite configurado (${configuredSurchargePct}% redondeado).`
        );
      }
      const appliedCardSurchargePercent = cardSurcharge > 0 ? configuredSurchargePct : 0;

      const total = round2(baseTotal + cardSurcharge);
      if (params.documentType === 'boleta' && total >= 700) {
        const cleanDocNum = (params.customer.documentNumber || '').trim();
        const isUnidentified =
          params.customer.documentType === 'varios' ||
          cleanDocNum === '' ||
          cleanDocNum === '00000000' ||
          !/^[A-Za-z0-9]{8,12}$/.test(cleanDocNum);
        if (isUnidentified) {
          throw new Error(
            'Por normativa SUNAT, toda Boleta desde S/ 700.00 exige identificar al cliente con DNI, Carnet de Extranjería o RUC (no Clientes Varios).'
          );
        }
      }
      // IGV 18% desglosado conforme a normativa tributaria peruana sobre el 100% del comprobante
      const taxTotal = round2(total - total / 1.18);

      if (advanceDepositAmount > total + 0.01) {
        throw new Error(
          `El adelanto previo (S/ ${advanceDepositAmount.toFixed(2)}) supera el total del comprobante (S/ ${total.toFixed(2)}).`
        );
      }
      const remainingDue = round2(Math.max(0, total - advanceDepositAmount));

      if (cleanPayments.length === 0 && remainingDue > 0) {
        throw new Error('Registra al menos un medio de pago válido para cubrir el saldo.');
      }

      const sumPayments = round2(cleanPayments.reduce((acc, p) => acc + p.amount, 0));
      if (Math.abs(sumPayments - remainingDue) > 0.05) {
        throw new Error(
          advanceDepositAmount > 0
            ? `El saldo restante por cobrar (S/ ${remainingDue.toFixed(2)}) no coincide con los pagos aplicados (S/ ${sumPayments.toFixed(2)}).`
            : `La suma de los pagos aplicados (S/ ${sumPayments.toFixed(2)}) no coincide con el total autorizado en catálogo (S/ ${total.toFixed(2)}).`
        );
      }

      let cashSalesDelta = 0;
      let digitalSalesDelta = 0;
      let cardSalesDelta = 0;
      for (const p of cleanPayments) {
        const opt = PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method);
        if (opt?.bucket === 'cash') cashSalesDelta = round2(cashSalesDelta + p.amount);
        else if (opt?.bucket === 'card') cardSalesDelta = round2(cardSalesDelta + p.amount);
        else digitalSalesDelta = round2(digitalSalesDelta + p.amount);
      }

      const cashReceived =
        cashSalesDelta > 0
          ? round2(Math.max(cashSalesDelta, params.cashTenderedTotal || cashSalesDelta))
          : 0;
      const changeAmount = cashSalesDelta > 0 ? round2(Math.max(0, cashReceived - cashSalesDelta)) : 0;

      // 8. Ejecutar todas las escrituras atómicas: stock acumulado por producto (y liberación de reserva), kardex, correlativo, caja, held_order y venta
      for (const [productId, consumedQty] of qtyConsumedMap.entries()) {
        const st = productStateMap.get(productId)!;
        const newQty = round3(st.prevQty - consumedQty);
        const reservedToRelease = reservedForThisOrderMap.get(productId) || 0;

        if (st.balExists) {
          const balUpdate: Record<string, unknown> = {
            quantity: newQty,
            updatedAt: serverTimestamp(),
          };
          if (reservedToRelease > 0) {
            balUpdate.reservedQuantity = Math.max(0, round3(st.prevReserved - reservedToRelease));
          }
          tx.update(st.balRef, balUpdate);
        } else {
          tx.set(st.balRef, {
            branchId: params.branch.id,
            branchCode: truncate(params.branch.code, 32),
            warehouseId: params.warehouse.id,
            warehouseCode: truncate(params.warehouse.code, 32),
            warehouseName: truncate(params.warehouse.name, 100),
            productId,
            productCode: st.prodData.internalCode,
            productName: truncate(st.prodData.name, 160),
            barcode: st.prodData.barcode || '',
            quantity: newQty,
            reservedQuantity: 0,
            minStock: Math.trunc(st.prodData.minStockDefault || 0),
            averageCost: round2(st.unitCostSnapshot),
            updatedAt: serverTimestamp(),
          });
        }

        const movRef = doc(collection(db, 'inventory_movements'));
        tx.set(movRef, {
          branchId: params.branch.id,
          branchCode: truncate(params.branch.code, 32),
          warehouseId: params.warehouse.id,
          warehouseCode: truncate(params.warehouse.code, 32),
          productId,
          productCode: st.prodData.internalCode,
          productName: truncate(st.prodData.name, 160),
          movementType: 'salida',
          quantityDelta: -consumedQty,
          previousQuantity: st.prevQty,
          newQuantity: newQty,
          unitCost: round2(st.unitCostSnapshot),
          referenceType: 'venta_pos',
          referenceId: saleRef.id,
          notes: truncate(`Venta POS ${fullNumber} (${params.register.code})`, 300),
          actorUid: params.actorUid,
          actorName: truncate(params.actorName, 120),
          createdAt: serverTimestamp(),
        });
      }

      tx.update(seriesRef, {
        currentCorrelative: nextCorrelative,
        updatedAt: serverTimestamp(),
      });

      const collectedNow = round2(Math.max(0, total - advanceDepositAmount));
      tx.update(sessionRef, {
        expectedCash: round2(sessionData.expectedCash + cashSalesDelta),
        salesTotal: round2(sessionData.salesTotal + collectedNow),
        salesCount: Math.trunc(sessionData.salesCount) + 1,
        cashSalesTotal: round2(sessionData.cashSalesTotal + cashSalesDelta),
        digitalSalesTotal: round2(sessionData.digitalSalesTotal + digitalSalesDelta),
        cardSalesTotal: round2(sessionData.cardSalesTotal + cardSalesDelta),
        updatedAt: serverTimestamp(),
      });

      if (heldRef) {
        tx.update(heldRef, {
          status: 'claimed',
          claimedSaleId: saleRef.id,
          updatedAt: serverTimestamp(),
        });
      }

      const salePayload = {
        idempotencyKey: truncate(params.idempotencyKey, 64),
        branchId: params.branch.id,
        branchCode: truncate(params.branch.code, 32),
        warehouseId: params.warehouse.id,
        warehouseCode: truncate(params.warehouse.code, 32),
        registerId: params.register.id,
        registerCode: truncate(params.register.code, 32),
        sessionId: params.session.id,
        documentType: params.documentType,
        seriesId: params.series.id,
        series: seriesData.series,
        correlative: nextCorrelative,
        fullNumber,
        customerId: truncate(params.customer.id || '', 128),
        customerDocType: truncate(params.customer.documentType || 'varios', 16),
        customerDocNumber: truncate(params.customer.documentNumber || '00000000', 20),
        customerName: truncate(params.customer.fullName || 'Clientes Varios', 160),
        sellerUid: truncate(params.sellerUid || params.actorUid, 128),
        sellerName: truncate(params.sellerName || params.actorName, 120),
        cashierUid: params.actorUid,
        cashierName: truncate(params.actorName, 120),
        items: saleItems,
        payments: cleanPayments,
        subtotal,
        discountTotal,
        cardSurcharge,
        cardSurchargePercent: appliedCardSurchargePercent,
        taxTotal,
        total,
        cashReceived,
        changeAmount,
        discountAuthorizedBy:
          discountTotal > 0
            ? truncate(params.discountAuthorizedBy.trim() || `Directo (≤ ${maxDiscountWithoutPinPct}%)`, 120)
            : '',
        discountAuthorizedByUid:
          discountTotal > 0 && discountNeedsPin ? truncate(params.discountAuthorizedByUid || '', 128) : '',
        emitterRuc: truncate((params.branch.ruc || '').replace(/\D/g, ''), 11),
        emitterBusinessName: truncate(params.branch.businessName || params.branch.name || '', 160),
        ...(advanceDepositAmount > 0 && heldData
          ? {
              advanceOrderId: params.heldOrderId,
              advanceOrderCode: truncate(heldData.code, 32),
              advanceDepositAmount,
              ...(advanceDepositMethod ? { advanceDepositMethod } : {}),
            }
          : {}),
        status: 'completed' as const,
        voidReason: '',
        voidedByUid: '',
        voidedByName: '',
        notes: truncate(params.notes || '', 240),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      tx.set(saleRef, salePayload);

      resultSale = {
        id: saleRef.id,
        ...salePayload,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      };
    });

    if (!resultSale) {
      throw new Error('No se pudo confirmar la venta.');
    }

    return { sale: resultSale, alreadyExisted: false };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Stock insuficiente') ||
        error.message.includes('suma de los pagos') ||
        error.message.includes('saldo restante') ||
        error.message.includes('adelanto previo') ||
        error.message.includes('Factura') ||
        error.message.includes('turno abierto') ||
        error.message.includes('Serie') ||
        error.message.includes('pedido') ||
        error.message.includes('producto') ||
        error.message.includes('descuento'))
    ) {
      throw error;
    }
    try {
      const idemSnap = await getDocs(
        query(
          collection(db, 'sales'),
          where('branchCode', '==', truncate(params.branch.code, 32)),
          where('idempotencyKey', '==', truncate(params.idempotencyKey, 64)),
          limit(1)
        )
      );
      if (!idemSnap.empty) {
        const existingDoc = idemSnap.docs[0];
        if (heldRef) {
          try {
            await updateDoc(heldRef, {
              status: 'claimed',
              claimedSaleId: existingDoc.id,
              updatedAt: serverTimestamp(),
            });
          } catch {
            // Ya pudo haber sido marcado como cobrado o anulado
          }
        }
        return {
          sale: { id: existingDoc.id, ...(existingDoc.data() as Omit<SaleRecord, 'id'>) },
          alreadyExisted: true,
        };
      }
    } catch {
      // Continuar con el manejo estándar del error si la consulta de idempotencia falla
    }
    handleFirestoreError(error, OperationType.WRITE, `sales/${saleId}`);
  }
}

// ============================================================
// ANULACIÓN DE VENTA CON REVERSIÓN ATÓMICA DE STOCK
// ============================================================

export async function voidPosSale(params: {
  actorUid: string;
  actorName: string;
  sale: SaleRecord;
  voidReason: string;
}): Promise<void> {
  const cleanReason = truncate(params.voidReason, 240);
  if (cleanReason.length < 3) {
    throw new Error('Ingresa un motivo claro para anular la venta.');
  }

  const saleRef = doc(db, 'sales', params.sale.id);
  const sessionRef = doc(db, 'cash_sessions', params.sale.sessionId);

  try {
    await runTransaction(db, async (tx) => {
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) throw new Error('Venta no encontrada.');
      const saleData = saleSnap.data() as Omit<SaleRecord, 'id'>;
      if (saleData.status !== 'completed') {
        throw new Error('Esta venta ya fue anulada previamente.');
      }

      const sessionSnap = await tx.get(sessionRef);
      const sortedItems = [...saleData.items].sort((a, b) => a.productId.localeCompare(b.productId));

      const balReads = await Promise.all(
        sortedItems.map(async (item) => {
          const balId = sanitizeDocId(`${saleData.warehouseId}_${item.productId}`);
          const balRef = doc(db, 'inventory_balances', balId);
          const balSnap = await tx.get(balRef);
          return { item, balRef, balSnap };
        })
      );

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
            branchId: saleData.branchId,
            branchCode: saleData.branchCode,
            warehouseId: saleData.warehouseId,
            warehouseCode: saleData.warehouseCode,
            productId: item.productId,
            productCode: item.productCode,
            productName: item.productName,
            movementType: 'ajuste_positivo',
            quantityDelta: item.quantity,
            previousQuantity: prevQty,
            newQuantity: newQty,
            unitCost: item.unitCostSnapshot,
            referenceType: 'anulacion_venta',
            referenceId: params.sale.id,
            notes: truncate(`Reversión por anulación ${saleData.fullNumber}: ${cleanReason}`, 300),
            actorUid: params.actorUid,
            actorName: truncate(params.actorName, 120),
            createdAt: serverTimestamp(),
          });
        }
      }

      // Si el turno de caja aún sigue abierto, descontar montos de venta del resumen en curso
      if (sessionSnap.exists()) {
        const sData = sessionSnap.data() as Omit<CashSession, 'id'>;
        if (sData.status === 'open') {
          let cashAmt = 0;
          let digitalAmt = 0;
          let cardAmt = 0;
          for (const p of saleData.payments) {
            const opt = PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method);
            if (opt?.bucket === 'cash') cashAmt = round2(cashAmt + p.amount);
            else if (opt?.bucket === 'card') cardAmt = round2(cardAmt + p.amount);
            else digitalAmt = round2(digitalAmt + p.amount);
          }

          const collectedInSale = round2(
            Math.max(0, saleData.total - (Number(saleData.advanceDepositAmount) || 0))
          );
          tx.update(sessionRef, {
            expectedCash: round2(sData.expectedCash - cashAmt),
            salesTotal: round2(Math.max(0, sData.salesTotal - collectedInSale)),
            salesCount: Math.max(0, Math.trunc(sData.salesCount) - 1),
            cashSalesTotal: round2(Math.max(0, sData.cashSalesTotal - cashAmt)),
            digitalSalesTotal: round2(Math.max(0, sData.digitalSalesTotal - digitalAmt)),
            cardSalesTotal: round2(Math.max(0, sData.cardSalesTotal - cardAmt)),
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.update(saleRef, {
        status: 'voided',
        voidReason: cleanReason,
        voidedByUid: params.actorUid,
        voidedByName: truncate(params.actorName, 120),
        updatedAt: serverTimestamp(),
      });
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'pos_ventas',
      action: 'VOID_POS_SALE',
      entityType: 'sale',
      entityId: params.sale.id,
      branchCode: params.sale.branchCode,
      registerCode: params.sale.registerCode,
      previousValues: { status: 'completed', total: params.sale.total },
      newValues: { status: 'voided', voidReason: cleanReason },
      result: 'success',
      summary: `Anulación de venta ${params.sale.fullNumber} (S/ ${params.sale.total.toFixed(2)}) con reposición de stock.`,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('anulada')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `sales/${params.sale.id}`);
  }
}

// ============================================================
// PEDIDOS EN ESPERA, PROFORMAS Y PEDIDOS CON ADELANTO
// ============================================================

export async function toggleProductPosFavorite(params: {
  productId: string;
  isFavorite: boolean;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'products', params.productId), {
      isPosFavorite: params.isFavorite,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${params.productId}`);
  }
}

const USER_POS_FAVORITES_MAX = 500;

export async function fetchUserPosFavorites(uid: string): Promise<string[] | null> {
  if (!uid) return null;
  const ref = doc(db, 'users', uid, 'private', 'pos_favorites');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return [];
    const raw = (snap.data() as { productIds?: unknown }).productIds;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      .slice(0, USER_POS_FAVORITES_MAX);
  } catch {
    return null;
  }
}

export async function saveUserPosFavorites(uid: string, productIds: string[]): Promise<void> {
  if (!uid) return;
  const uniqueIds = Array.from(
    new Set(productIds.filter((id) => typeof id === 'string' && id.trim().length > 0))
  ).slice(0, USER_POS_FAVORITES_MAX);
  const path = `users/${uid}/private/pos_favorites`;
  try {
    await setDoc(doc(db, 'users', uid, 'private', 'pos_favorites'), {
      productIds: uniqueIds,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createHeldOrder(params: {
  actorUid: string;
  actorName: string;
  branch: Branch;
  orderKind?: HeldOrderKind;
  validityDays?: number;
  orderName?: string;
  customerId?: string;
  customerDocType?: string;
  customerDocNumber: string;
  customerName: string;
  items: HeldOrderItem[];
  notes: string;
  depositAmount?: number;
  depositMethod?: PaymentMethodType;
  depositReference?: string;
  reserveStock?: boolean;
  warehouse?: Warehouse | null;
  session?: CashSession | null;
}): Promise<HeldOrder> {
  if (params.items.length === 0) {
    throw new Error('Debes incluir al menos un producto.');
  }

  const orderKind: HeldOrderKind = params.orderKind || 'espera';
  const codePrefix =
    orderKind === 'proforma' ? 'PRO' : orderKind === 'pedido_adelanto' ? 'ANT' : 'PED';
  const code = `${codePrefix}-${Math.floor(1000 + Math.random() * 9000)}`;
  const cleanOrderName = truncate(params.orderName || '', 80);
  const ref = doc(collection(db, 'held_orders'));
  const cleanItems = params.items.slice(0, 60);
  const total = round2(
    cleanItems.reduce((acc, i) => acc + Math.max(0, i.quantity * i.unitPrice - i.discountAmount), 0)
  );
  if (total <= 0) {
    throw new Error('El importe total debe ser mayor a S/ 0.00.');
  }

  const validityDays =
    orderKind === 'proforma'
      ? Math.min(90, Math.max(1, Math.trunc(params.validityDays || 5)))
      : undefined;
  const validUntilIso =
    validityDays !== undefined
      ? new Date(Date.now() + validityDays * 86_400_000).toISOString()
      : undefined;

  const depositAmount =
    orderKind === 'pedido_adelanto'
      ? round2(Math.max(0, Number(params.depositAmount) || 0))
      : 0;
  const depositMethod: PaymentMethodType | undefined =
    orderKind === 'pedido_adelanto' ? params.depositMethod || 'efectivo' : undefined;
  const depositReference =
    orderKind === 'pedido_adelanto' ? truncate(params.depositReference || '', 64) : undefined;
  const shouldReserveStock =
    orderKind === 'pedido_adelanto' && Boolean(params.reserveStock) && Boolean(params.warehouse);

  if (orderKind === 'pedido_adelanto') {
    if (depositAmount <= 0) {
      throw new Error('Ingresa un monto de adelanto mayor a S/ 0.00.');
    }
    if (depositAmount >= total) {
      throw new Error(
        `El adelanto (S/ ${depositAmount.toFixed(2)}) debe ser menor al total del pedido (S/ ${total.toFixed(2)}). Si paga el 100%, emite directamente el comprobante en Cobrar.`
      );
    }
    if (!params.session) {
      throw new Error('Debes tener una caja registradora abierta para recibir un adelanto.');
    }
  }

  // Agrupar cantidades por producto si corresponde reservar stock
  const reservedItemsMap = new Map<string, number>();
  if (shouldReserveStock) {
    for (const item of cleanItems) {
      if (item.productId && item.quantity > 0) {
        reservedItemsMap.set(
          item.productId,
          round3((reservedItemsMap.get(item.productId) || 0) + item.quantity)
        );
      }
    }
  }
  const reservedItems: HeldOrderReservedItem[] = Array.from(reservedItemsMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([productId, quantity]) => ({ productId, quantity }));

  const depositPaidAtIso = orderKind === 'pedido_adelanto' ? new Date().toISOString() : undefined;

  try {
    const orderPayload: Omit<HeldOrder, 'id' | 'createdAt' | 'updatedAt'> = {
      code,
      orderName: cleanOrderName,
      orderKind,
      ...(validityDays !== undefined ? { validityDays, validUntilIso } : {}),
      branchId: params.branch.id,
      branchCode: truncate(params.branch.code, 32),
      sellerUid: params.actorUid,
      sellerName: truncate(params.actorName, 120),
      ...(params.customerId ? { customerId: truncate(params.customerId, 128) } : {}),
      ...(params.customerDocType ? { customerDocType: truncate(params.customerDocType, 16) } : {}),
      customerDocNumber: truncate(params.customerDocNumber || '00000000', 20),
      customerName: truncate(params.customerName || 'Clientes Varios', 160),
      items: cleanItems,
      total,
      ...(orderKind === 'pedido_adelanto' && params.session
        ? {
            depositAmount,
            depositMethod,
            depositReference: depositReference || '',
            depositCashSessionId: params.session.id,
            depositRegisterCode: truncate(params.session.registerCode, 32),
            depositPaidAtIso,
            reserveStock: shouldReserveStock,
            ...(shouldReserveStock && params.warehouse
              ? {
                  warehouseId: params.warehouse.id,
                  warehouseCode: truncate(params.warehouse.code, 32),
                  reservedItems,
                }
              : {}),
          }
        : {}),
      notes: truncate(params.notes, 240),
      status: 'pending',
    };

    if (orderKind === 'pedido_adelanto' && params.session) {
      const sessionRef = doc(db, 'cash_sessions', params.session.id);
      const warehouse = params.warehouse;

      await runTransaction(db, async (tx) => {
        const sSnap = await tx.get(sessionRef);
        if (!sSnap.exists()) throw new Error('Sesión de caja no encontrada.');
        const sData = sSnap.data() as Omit<CashSession, 'id'>;
        if (sData.status !== 'open') {
          throw new Error('La caja seleccionada no tiene un turno abierto para recibir el adelanto.');
        }

        const balReads =
          shouldReserveStock && warehouse
            ? await Promise.all(
                reservedItems.map(async (ri) => {
                  const balId = sanitizeDocId(`${warehouse.id}_${ri.productId}`);
                  const balRef = doc(db, 'inventory_balances', balId);
                  const balSnap = await tx.get(balRef);
                  return { ri, balRef, balSnap };
                })
              )
            : [];

        for (const { ri, balRef, balSnap } of balReads) {
          if (!balSnap.exists()) {
            throw new Error(`No hay existencia registrada en ${warehouse!.code} para reservar el producto.`);
          }
          const bal = balSnap.data() as InventoryBalance;
          const freeQty = round3(bal.quantity - Math.max(0, Number(bal.reservedQuantity ?? 0)));
          if (freeQty < ri.quantity) {
            throw new Error(
              `Stock libre insuficiente para reservar ${bal.productCode} (${bal.productName}): libre ${Math.max(0, freeQty)}, requerido ${ri.quantity}.`
            );
          }
          tx.update(balRef, {
            reservedQuantity: round3(Math.max(0, Number(bal.reservedQuantity ?? 0)) + ri.quantity),
            updatedAt: serverTimestamp(),
          });
        }

        // Si la seña ingresa en efectivo físico, se suma al efectivo esperado del turno y al registro de movimientos
        if (depositMethod === 'efectivo') {
          const methodLabel =
            PAYMENT_METHOD_OPTIONS.find((m) => m.id === depositMethod)?.label ?? depositMethod;
          tx.update(sessionRef, {
            expectedCash: round2(sData.expectedCash + depositAmount),
            cashInTotal: round2(sData.cashInTotal + depositAmount),
            updatedAt: serverTimestamp(),
          });

          const movRef = doc(collection(db, 'cash_movements'));
          tx.set(movRef, {
            sessionId: params.session!.id,
            branchId: params.session!.branchId,
            branchCode: params.session!.branchCode,
            registerId: params.session!.registerId,
            registerCode: params.session!.registerCode,
            type: 'income',
            amount: depositAmount,
            reason: truncate(
              `Adelanto Pedido ${code} (${methodLabel}) · ${params.customerName || 'Cliente'}${
                params.notes && params.notes.trim() ? ` — ${params.notes.trim()}` : ''
              }`,
              240
            ),
            actorUid: params.actorUid,
            actorName: truncate(params.actorName, 120),
            authorizedByName: truncate(params.actorName, 120),
            createdAt: serverTimestamp(),
          });
        }

        tx.set(ref, {
          ...orderPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    } else {
      await setDoc(ref, {
        ...orderPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    void recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'pos_ventas',
      action:
        orderKind === 'proforma'
          ? 'CREATE_PROFORMA'
          : orderKind === 'pedido_adelanto'
            ? 'CREATE_ADVANCE_ORDER'
            : 'CREATE_HELD_ORDER',
      entityType: 'held_order',
      entityId: ref.id,
      branchCode: params.branch.code,
      registerCode: params.session?.registerCode || '',
      previousValues: {},
      newValues: {
        code,
        orderKind,
        orderName: cleanOrderName,
        total,
        depositAmount,
        reserveStock: shouldReserveStock,
        items: cleanItems.length,
      },
      result: 'success',
      summary:
        orderKind === 'proforma'
          ? `Proforma ${code} por S/ ${total.toFixed(2)} (${validityDays} días) generada por ${params.actorName}.`
          : orderKind === 'pedido_adelanto'
            ? `Pedido con adelanto ${code}: Total S/ ${total.toFixed(2)}, Adelanto S/ ${depositAmount.toFixed(2)} (${depositMethod}).`
            : `Pedido en espera ${code}${cleanOrderName ? ` ("${cleanOrderName}")` : ''} creado por ${params.actorName} (${params.branch.code}).`,
    }).catch(() => undefined);

    return {
      id: ref.id,
      ...orderPayload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('adelanto') ||
        error.message.includes('Stock libre') ||
        error.message.includes('caja') ||
        error.message.includes('existencia'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, 'held_orders');
  }
}

export async function cancelHeldOrder(params: {
  actorUid: string;
  actorName: string;
  order: HeldOrder;
}): Promise<void> {
  const orderRef = doc(db, 'held_orders', params.order.id);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) return;
      const data = snap.data() as Omit<HeldOrder, 'id'>;
      if (data.status !== 'pending') return;

      if (data.reserveStock && data.warehouseId && Array.isArray(data.reservedItems)) {
        const sorted = [...data.reservedItems].sort((a, b) => a.productId.localeCompare(b.productId));
        const reads = await Promise.all(
          sorted.map(async (ri) => {
            const balId = sanitizeDocId(`${data.warehouseId}_${ri.productId}`);
            const balRef = doc(db, 'inventory_balances', balId);
            const balSnap = await tx.get(balRef);
            return { ri, balRef, balSnap };
          })
        );
        for (const { ri, balRef, balSnap } of reads) {
          if (balSnap.exists()) {
            const bal = balSnap.data() as InventoryBalance;
            const prevRes = Math.max(0, Number(bal.reservedQuantity ?? 0));
            tx.update(balRef, {
              reservedQuantity: Math.max(0, round3(prevRes - ri.quantity)),
              updatedAt: serverTimestamp(),
            });
          }
        }
      }

      tx.update(orderRef, {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `held_orders/${params.order.id}`);
  }
}

// ============================================================
// ETAPA 4.5 — BÚSQUEDA POS EN SERVIDOR, PAGINACIÓN Y HEARTBEAT
// ============================================================

export interface PosSearchProductHit {
  product: Product;
  effSalePrice: number;
  effWholesale: number;
  stock: number;
  reservedStock: number;
}

const POS_SEARCH_CACHE_TTL_MS = 45_000;
const posSearchMemoryCache = new Map<string, { ts: number; hits: PosSearchProductHit[] }>();

export async function searchPosProductsServer(params: {
  term: string;
  branchCode: string;
  warehouseId: string;
  isAdminUser: boolean;
  branchScope: string[];
  localConfigs?: Map<string, BranchProductConfig>;
  localStocks?: Map<string, number>;
  localReservedStocks?: Map<string, number>;
}): Promise<PosSearchProductHit[]> {
  const normTerm = normalizeSearchText(params.term);
  if (!normTerm) return [];
  const cacheKey = `${params.branchCode}__${params.warehouseId}__${normTerm}`;
  const cached = posSearchMemoryCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < POS_SEARCH_CACHE_TTL_MS) {
    return cached.hits.map((h) => {
      const hasStock = params.localStocks?.has(h.product.id);
      const hasRes = params.localReservedStocks?.has(h.product.id);
      return {
        ...h,
        stock: hasStock ? params.localStocks!.get(h.product.id)! : h.stock,
        reservedStock: hasRes ? params.localReservedStocks!.get(h.product.id)! : h.reservedStock,
      };
    });
  }

  const matches = await searchProductsServer({
    term: params.term,
    isAdminUser: params.isAdminUser,
    branchScope: params.branchScope,
    maxResults: 40,
  });

  const eligible = matches.filter(
    (p) => p.isActive && (p.isGlobal || p.exclusiveBranchCode === params.branchCode)
  );

  const enriched = await Promise.all(
    eligible.map(async (product): Promise<PosSearchProductHit | null> => {
      const localCfg = params.localConfigs?.get(product.id);
      const hasLocalStock = params.localStocks?.has(product.id) ?? false;

      const cfgId = sanitizeDocId(`${params.branchCode}_${product.id}`);
      const balId = sanitizeDocId(`${params.warehouseId}_${product.id}`);

      const [cfgSnap, balSnap] = await Promise.all([
        localCfg
          ? Promise.resolve(null)
          : getDoc(doc(db, 'branch_product_configs', cfgId)).catch(() => null),
        hasLocalStock
          ? Promise.resolve(null)
          : getDoc(doc(db, 'inventory_balances', balId)).catch(() => null),
      ]);

      const cfg =
        localCfg ??
        (cfgSnap && cfgSnap.exists() ? (cfgSnap.data() as Omit<BranchProductConfig, 'id'>) : null);
      if (cfg && !cfg.isEnabled) {
        return null;
      }

      const effSalePrice = cfg && cfg.salePrice > 0 ? cfg.salePrice : product.salePrice;
      const effWholesale = cfg && cfg.wholesalePrice > 0 ? cfg.wholesalePrice : product.wholesalePrice;

      let reservedStock = 0;
      let stock = 0;
      if (hasLocalStock) {
        stock = params.localStocks!.get(product.id)!;
        reservedStock = params.localReservedStocks?.get(product.id) ?? 0;
      } else {
        const balData = balSnap && balSnap.exists() ? (balSnap.data() as InventoryBalance) : null;
        reservedStock = balData ? Math.max(0, Number(balData.reservedQuantity ?? 0)) : 0;
        stock = balData ? round3(balData.quantity - reservedStock) : 0;
      }

      return {
        product,
        effSalePrice,
        effWholesale,
        stock,
        reservedStock,
      };
    })
  );

  const finalHits = enriched.filter((x): x is PosSearchProductHit => x !== null);
  if (posSearchMemoryCache.size > 60) {
    const oldestKey = posSearchMemoryCache.keys().next().value;
    if (oldestKey) posSearchMemoryCache.delete(oldestKey);
  }
  posSearchMemoryCache.set(cacheKey, { ts: Date.now(), hits: finalHits });
  return finalHits;
}

const ADMIN_CATALOG_DELTA_TTL_MS = 15 * 60 * 1000; // 15 min (admin)
const CATALOG_FULL_TTL_MS = 2 * 60 * 60 * 1000; // 2 horas (cajeros)
const BRANCH_DATA_TTL_MS = 2 * 60 * 60 * 1000; // 2 horas

export async function syncPosCatalogSnapshot(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branchCode: string;
  warehouseId: string;
  forceFull?: boolean;
  incrementalRefresh?: boolean;
  knownSeal?: CatalogVersionSeal | null;
}): Promise<{
  products: Product[];
  balances: InventoryBalance[];
  branchConfigs: BranchProductConfig[];
  complete: boolean;
  noChanges?: boolean;
  updatedCount?: number;
  updatedBalanceCount?: number;
  usedFullSync?: boolean;
  catalogVersion?: number;
}> {
  const scopeKey = buildCatalogScopeKey(params.isAdminUser, params.branchScope);
  const now = Date.now();
  const staleAt = getPosCatalogStaleAtMs();

  const [cachedCatalog, cachedBranch] = await Promise.all([
    loadPosCatalogCache(scopeKey),
    loadPosBranchDataCache(params.branchCode, params.warehouseId),
  ]);

  const hasCompleteCache =
    Boolean(cachedCatalog) && cachedCatalog!.complete && cachedCatalog!.products.length > 0;
  const catalogTtlMs = params.isAdminUser ? ADMIN_CATALOG_DELTA_TTL_MS : CATALOG_FULL_TTL_MS;

  const catalogFresh =
    !params.forceFull &&
    !params.incrementalRefresh &&
    hasCompleteCache &&
    now - cachedCatalog!.syncedAtMs < catalogTtlMs &&
    cachedCatalog!.syncedAtMs >= staleAt;

  const branchFresh =
    !params.forceFull &&
    Boolean(cachedBranch) &&
    now - cachedBranch!.syncedAtMs < BRANCH_DATA_TTL_MS &&
    cachedBranch!.syncedAtMs >= staleAt;

  let products: Product[] = cachedCatalog?.products ?? [];
  let complete = cachedCatalog?.complete ?? false;
  let noChanges = false;
  let updatedCount = 0;
  let usedFullSync = false;
  let resolvedCatalogVersion = cachedCatalog?.catalogVersion;

  if (!catalogFresh) {
    const canDeltaSync =
      !params.forceFull &&
      hasCompleteCache &&
      now - cachedCatalog!.syncedAtMs < 24 * 60 * 60 * 1000;

    let didFullFetch = false;

    if (canDeltaSync) {
      // Usa el sello ya recibido por escucha ligera (0 lecturas extra) o lee 1 solo documento
      const seal =
        params.knownSeal !== undefined ? params.knownSeal : await fetchCatalogVersionSeal();
      if (
        seal &&
        cachedCatalog!.catalogVersion === seal.version &&
        cachedCatalog!.syncedAtMs >= staleAt
      ) {
        noChanges = true;
        updatedCount = 0;
        resolvedCatalogVersion = seal.version;
        await savePosCatalogCache({
          scopeKey,
          syncedAtMs: Date.now(),
          complete: true,
          products,
          catalogVersion: resolvedCatalogVersion,
        });
      } else {
        try {
          const deltas = await fetchProductDeltasSince(
            cachedCatalog!.syncedAtMs,
            params.isAdminUser,
            params.branchScope
          );
          if (deltas.length < 450) {
            const mergedMap = new Map<string, Product>();
            cachedCatalog!.products.forEach((p) => mergedMap.set(p.id, p));
            deltas.forEach((d) => mergedMap.set(d.id, d));
            products = Array.from(mergedMap.values());
            complete = true;
            updatedCount = deltas.length;
            noChanges = deltas.length === 0;
            resolvedCatalogVersion = seal?.version ?? cachedCatalog!.catalogVersion;
            await savePosCatalogCache({
              scopeKey,
              syncedAtMs: Date.now(),
              complete,
              products,
              catalogVersion: resolvedCatalogVersion,
            });
          } else {
            didFullFetch = true;
          }
        } catch {
          // Si la consulta incremental requiere índice adicional o falla, recargar catálogo completo
          didFullFetch = true;
        }
      }
    } else {
      didFullFetch = true;
    }

    if (didFullFetch) {
      const [full, seal] = await Promise.all([
        fetchAllScopeProductsForCache({
          isAdminUser: params.isAdminUser,
          branchScope: params.branchScope,
        }),
        params.knownSeal !== undefined
          ? Promise.resolve(params.knownSeal)
          : fetchCatalogVersionSeal().catch(() => null),
      ]);
      products = full.products;
      complete = full.complete;
      usedFullSync = true;
      updatedCount = products.length;
      noChanges = false;
      resolvedCatalogVersion = seal?.version;
      await savePosCatalogCache({
        scopeKey,
        syncedAtMs: Date.now(),
        complete,
        products,
        catalogVersion: resolvedCatalogVersion,
      });
    }
  } else {
    noChanges = true;
  }

  let balances: InventoryBalance[] = cachedBranch?.balances ?? [];
  let branchConfigs: BranchProductConfig[] = cachedBranch?.branchConfigs ?? [];
  let updatedBalanceCount = 0;

  if (!branchFresh && params.branchCode && params.warehouseId) {
    const [allBranchBalances, allConfigs] = await Promise.all([
      fetchAllBranchBalancesForCache({ branchCode: params.branchCode }),
      fetchAllBranchConfigsForCache({ branchCode: params.branchCode }),
    ]);
    balances = allBranchBalances.filter((b) => b.warehouseId === params.warehouseId);
    branchConfigs = allConfigs;
    await savePosBranchDataCache(params.branchCode, params.warehouseId, {
      syncedAtMs: Date.now(),
      balances,
      branchConfigs,
    });
  } else if (
    branchFresh &&
    cachedBranch &&
    params.branchCode &&
    params.warehouseId &&
    (params.incrementalRefresh || params.knownSeal !== undefined) &&
    (!noChanges || usedFullSync || params.incrementalRefresh)
  ) {
    // Descarga únicamente los saldos modificados en esta sede (compras, ajustes de stock, traslados)
    try {
      const balanceDeltas = await fetchBranchBalanceDeltasSince(
        params.branchCode,
        cachedBranch.syncedAtMs
      );
      const warehouseDeltas = balanceDeltas.filter((b) => b.warehouseId === params.warehouseId);
      if (warehouseDeltas.length > 0 && balanceDeltas.length < 450) {
        const balMap = new Map<string, InventoryBalance>();
        cachedBranch.balances.forEach((b) => balMap.set(b.productId, b));
        warehouseDeltas.forEach((b) => balMap.set(b.productId, b));
        balances = Array.from(balMap.values());
        updatedBalanceCount = warehouseDeltas.length;
        noChanges = false;
        await savePosBranchDataCache(params.branchCode, params.warehouseId, {
          syncedAtMs: Date.now(),
          balances,
          branchConfigs,
        });
      }
    } catch {
      // Fallback silencioso si la consulta incremental de saldos aún requiere índice
    }
  }

  return {
    products,
    balances,
    branchConfigs,
    complete,
    noChanges,
    updatedCount,
    updatedBalanceCount,
    usedFullSync,
    catalogVersion: resolvedCatalogVersion,
  };
}

export async function getCollectionCountScoped(params: {
  collectionName: 'sales' | 'customers';
  isAdminUser: boolean;
  branchScope: string[];
}): Promise<number> {
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  if (params.collectionName === 'customers') {
    const q = hasGlobal
      ? query(collection(db, 'customers'))
      : query(collection(db, 'customers'), where('isActive', '==', true));
    const snap = await getCountFromServer(q);
    return snap.data().count;
  }

  if (hasGlobal) {
    const snap = await getCountFromServer(collection(db, 'sales'));
    return snap.data().count;
  }
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  if (scopes.length === 0) return 0;
  const snap = await getCountFromServer(
    query(collection(db, 'sales'), where('branchCode', 'in', scopes))
  );
  return snap.data().count;
}

function limaDayStartTimestamp(dateStr: string): Timestamp | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const d = new Date(`${dateStr}T00:00:00-05:00`);
  return Number.isNaN(d.getTime()) ? null : Timestamp.fromDate(d);
}

function limaDayEndTimestamp(dateStr: string): Timestamp | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const d = new Date(`${dateStr}T23:59:59.999-05:00`);
  return Number.isNaN(d.getTime()) ? null : Timestamp.fromDate(d);
}

export async function fetchSalesPage(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter?: string;
  fromDate?: string;
  toDate?: string;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CursorPageResult<SaleRecord>> {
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

  const startTs = params.fromDate ? limaDayStartTimestamp(params.fromDate) : null;
  const endTs = params.toDate ? limaDayEndTimestamp(params.toDate) : null;
  if (startTs) constraints.push(where('createdAt', '>=', startTs));
  if (endTs) constraints.push(where('createdAt', '<=', endTs));

  constraints.push(orderBy('createdAt', 'desc'));
  if (params.cursor) constraints.push(startAfter(params.cursor));
  constraints.push(limit(pageSize));

  const snap = await getDocs(query(collection(db, 'sales'), ...constraints));
  return {
    items: snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SaleRecord, 'id'>) })),
    nextCursor: snap.docs[snap.docs.length - 1] ?? null,
    hasMore: snap.docs.length === pageSize,
  };
}

export async function searchSalesServer(params: {
  term: string;
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter?: string;
  maxResults?: number;
}): Promise<SaleRecord[]> {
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
  const byId = new Map<string, SaleRecord>();

  const addDocs = (docs: QueryDocumentSnapshot<DocumentData>[]) => {
    docs.forEach((d) => {
      if (byId.has(d.id)) return;
      const data = { id: d.id, ...(d.data() as Omit<SaleRecord, 'id'>) };
      if (selectedBranch && data.branchCode !== selectedBranch) return;
      byId.set(d.id, data);
    });
  };

  const withScope = (extra: QueryConstraint[]): QueryConstraint[] => {
    if (selectedBranch) return [where('branchCode', '==', selectedBranch), ...extra];
    return hasGlobal ? extra : [where('branchCode', 'in', scopes), ...extra];
  };

  const tasks: Promise<void>[] = [];

  // 1. Código Serie-Correlativo (ej. B001-5, B001-00000005, F001-12)
  const docMatch = upper.match(/^([A-Z0-9]{3,5})-(\d{1,8})$/);
  if (docMatch) {
    const [, ser, numStr] = docMatch;
    const numVal = parseInt(numStr, 10);
    const padded = `${ser}-${String(numVal).padStart(8, '0')}`;
    const rawNum = `${ser}-${numVal}`;
    const candidates = Array.from(new Set([padded, rawNum, upper]));
    for (const candidate of candidates) {
      tasks.push(
        getDocs(query(collection(db, 'sales'), ...withScope([where('fullNumber', '==', candidate), limit(10)])))
          .then((s) => addDocs(s.docs))
          .catch(() => undefined)
      );
    }
  } else if (/^[A-Z]{1,2}\d{2,3}-?$/.test(upper) && hasGlobal) {
    // Prefijo de serie (solo admin para evitar índice compuesto)
    tasks.push(
      getDocs(
        query(
          collection(db, 'sales'),
          where('fullNumber', '>=', upper),
          where('fullNumber', '<=', `${upper}\uf8ff`),
          limit(maxResults)
        )
      )
        .then((s) => addDocs(s.docs))
        .catch(() => undefined)
    );
  }

  // 2. Número correlativo puro (ej. 5, 12, 00000012)
  if (/^\d{1,8}$/.test(cleanDigits)) {
    const numVal = parseInt(cleanDigits, 10);
    if (Number.isFinite(numVal) && numVal > 0) {
      tasks.push(
        getDocs(query(collection(db, 'sales'), ...withScope([where('correlative', '==', numVal), limit(maxResults)])))
          .then((s) => addDocs(s.docs))
          .catch(() => undefined)
      );
    }
  }

  // 3. DNI / RUC / CE exacto
  if (/^\d{6,12}$/.test(cleanDigits)) {
    tasks.push(
      getDocs(
        query(collection(db, 'sales'), ...withScope([where('customerDocNumber', '==', cleanDigits), limit(maxResults)]))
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
            collection(db, 'sales'),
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
    .sort((a, b) => {
      const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return bm - am;
    })
    .slice(0, maxResults);
}

export async function fetchSalesBySessionId(params: {
  sessionId: string;
  branchCode: string;
  isAdminUser: boolean;
  branchScope: string[];
  maxResults?: number;
}): Promise<SaleRecord[]> {
  const cleanSessionId = params.sessionId.trim();
  if (!cleanSessionId) return [];
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  if (!hasGlobal && !params.branchCode) return [];

  const maxResults = params.maxResults ?? 2000;
  const constraints: QueryConstraint[] = [];
  if (!hasGlobal) {
    constraints.push(where('branchCode', '==', params.branchCode));
  }
  constraints.push(where('sessionId', '==', cleanSessionId));
  constraints.push(limit(maxResults));

  const snap = await getDocs(query(collection(db, 'sales'), ...constraints));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<SaleRecord, 'id'>) }))
    .sort((a, b) => {
      const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return bm - am;
    });
}

export async function fetchCashMovementsBySessionId(params: {
  sessionId: string;
  branchCode: string;
  isAdminUser: boolean;
  branchScope: string[];
  maxResults?: number;
}): Promise<CashMovement[]> {
  const cleanSessionId = params.sessionId.trim();
  if (!cleanSessionId) return [];
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  if (!hasGlobal && !params.branchCode) return [];

  const maxResults = params.maxResults ?? 300;
  const constraints: QueryConstraint[] = [];
  if (!hasGlobal) {
    constraints.push(where('branchCode', '==', params.branchCode));
  }
  constraints.push(where('sessionId', '==', cleanSessionId));
  constraints.push(limit(maxResults));

  const snap = await getDocs(query(collection(db, 'cash_movements'), ...constraints));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<CashMovement, 'id'>) }))
    .sort((a, b) => {
      const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return am - bm;
    });
}

export async function fetchCashMovementsPage(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter?: string;
  onlyActorUid?: string;
  fromDate?: string;
  toDate?: string;
  pageSize?: number;
}): Promise<CashMovement[]> {
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const scopes = params.branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);
  const selectedBranch =
    params.branchFilter && params.branchFilter !== 'ALL' ? params.branchFilter.trim() : '';
  const cleanActorUid = (params.onlyActorUid || '').trim();
  const pageSize = Math.max(10, Math.min(200, Math.trunc(params.pageSize ?? 20)));
  const startTs = params.fromDate ? limaDayStartTimestamp(params.fromDate) : null;
  const endTs = params.toDate ? limaDayEndTimestamp(params.toDate) : null;

  const constraints: QueryConstraint[] = [];
  if (cleanActorUid && !params.isAdminUser) {
    constraints.push(where('actorUid', '==', cleanActorUid));
  } else if (selectedBranch) {
    if (!hasGlobal && !scopes.includes(selectedBranch)) return [];
    constraints.push(where('branchCode', '==', selectedBranch));
  } else if (!hasGlobal) {
    if (scopes.length === 0) return [];
    constraints.push(where('branchCode', 'in', scopes));
  }

  if (startTs) constraints.push(where('createdAt', '>=', startTs));
  if (endTs) constraints.push(where('createdAt', '<=', endTs));

  if (hasGlobal || (selectedBranch && !cleanActorUid)) {
    constraints.push(orderBy('createdAt', 'desc'));
  }
  constraints.push(limit(pageSize));

  try {
    const snap = await getDocs(query(collection(db, 'cash_movements'), ...constraints));
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CashMovement, 'id'>) }));
    list.sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
    return list;
  } catch {
    // Fallback sin orderBy compuesto si falta algún índice secundario
    const fallbackConstraints: QueryConstraint[] = [];
    if (cleanActorUid && !params.isAdminUser) {
      fallbackConstraints.push(where('actorUid', '==', cleanActorUid));
    } else if (selectedBranch) {
      fallbackConstraints.push(where('branchCode', '==', selectedBranch));
    } else if (!hasGlobal && scopes.length > 0) {
      fallbackConstraints.push(where('branchCode', 'in', scopes));
    }
    fallbackConstraints.push(limit(pageSize));
    const snap = await getDocs(query(collection(db, 'cash_movements'), ...fallbackConstraints));
    const startMs = startTs ? startTs.toMillis() : 0;
    const endMs = endTs ? endTs.toMillis() : Infinity;
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CashMovement, 'id'>) }))
      .filter((m) => {
        const ms = timestampToMs(m.createdAt);
        return (!startTs || ms >= startMs) && (!endTs || ms <= endMs);
      })
      .sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
  }
}

export async function fetchSalesSnapshotOnce(
  isAdminUser: boolean,
  branchScope: string[],
  maxItems = 80
): Promise<SaleRecord[]> {
  const page = await fetchSalesPage({
    isAdminUser,
    branchScope,
    pageSize: Math.max(20, Math.min(400, maxItems)),
  });
  return page.items;
}

export async function fetchSaleById(saleId: string): Promise<SaleRecord | null> {
  const cleanId = saleId.trim();
  if (!cleanId) return null;
  try {
    const snap = await getDoc(doc(db, 'sales', cleanId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<SaleRecord, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `sales/${cleanId}`);
  }
}

export async function fetchCustomersSnapshotOnce(
  isAdminUser: boolean,
  maxItems = 250
): Promise<Customer[]> {
  const page = await fetchCustomersPage({
    isAdminUser,
    pageSize: Math.max(50, Math.min(500, maxItems)),
  });
  return page.items;
}

export async function fetchCustomersPage(params: {
  isAdminUser: boolean;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CursorPageResult<Customer>> {
  const pageSize = params.pageSize ?? 20;
  const constraints: QueryConstraint[] = [];
  if (!params.isAdminUser) {
    constraints.push(where('isActive', '==', true));
  }
  constraints.push(orderBy('fullName', 'asc'));
  if (params.cursor) constraints.push(startAfter(params.cursor));
  constraints.push(limit(pageSize));

  const snap = await getDocs(query(collection(db, 'customers'), ...constraints));
  return {
    items: snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Customer, 'id'>) })),
    nextCursor: snap.docs[snap.docs.length - 1] ?? null,
    hasMore: snap.docs.length === pageSize,
  };
}

export async function updateRegisterHeartbeat(
  registerId: string,
  recoverToOpen = false
): Promise<void> {
  if (!registerId) return;
  try {
    await updateDoc(doc(db, 'cash_registers', registerId), {
      ...(recoverToOpen ? { status: 'open' as const } : {}),
      lastHeartbeatAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // El latido de caja es silencioso para no interrumpir la operación en caso de microcortes
  }
}

export async function reconnectCashRegister(params: {
  register: CashRegister;
  openSession?: { openedByUid: string; openedByName: string } | null;
  actorUid?: string;
  actorName?: string;
}): Promise<'open' | 'closed'> {
  if (!params.register.isActive) {
    throw new Error('Esta caja registradora está deshabilitada.');
  }
  const nextStatus: 'open' | 'closed' = params.openSession ? 'open' : 'closed';
  const regRef = doc(db, 'cash_registers', params.register.id);

  try {
    await updateDoc(regRef, {
      status: nextStatus,
      assignedUserUid: params.openSession
        ? params.openSession.openedByUid || params.register.assignedUserUid || params.actorUid || ''
        : '',
      assignedUserName: params.openSession
        ? truncate(
            params.openSession.openedByName ||
              params.register.assignedUserName ||
              params.actorName ||
              '',
            120
          )
        : '',
      lastHeartbeatAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (params.actorUid && params.actorName) {
      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'RECONNECT_REGISTER',
        entityType: 'cash_register',
        entityId: params.register.id,
        branchCode: params.register.branchCode,
        registerCode: params.register.code,
        previousValues: { status: params.register.status },
        newValues: { status: nextStatus },
        result: 'success',
        summary: `Caja ${params.register.code} (${params.register.branchCode}) regularizada a "${nextStatus}".`,
      });
    }
    return nextStatus;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cash_registers/${params.register.id}`);
  }
}

export async function markRegisterDisconnected(params: {
  register: CashRegister;
  actorUid?: string;
  actorName?: string;
  reason?: string;
}): Promise<void> {
  if (params.register.status === 'closed' || !params.register.isActive) return;
  const regRef = doc(db, 'cash_registers', params.register.id);
  try {
    await updateDoc(regRef, {
      status: 'disconnected',
      updatedAt: serverTimestamp(),
    });

    if (params.actorUid && params.actorName) {
      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'MARK_REGISTER_DISCONNECTED',
        entityType: 'cash_register',
        entityId: params.register.id,
        branchCode: params.register.branchCode,
        registerCode: params.register.code,
        previousValues: { status: params.register.status },
        newValues: { status: 'disconnected' },
        result: 'success',
        summary:
          params.reason ||
          `Caja ${params.register.code} (${params.register.branchCode}) marcada como desconectada.`,
      });
    }
  } catch {
    // Si la conexión ya cayó completamente, evitar rechazo sin capturar
  }
}

export interface ReportPeriodFetchResult {
  sales: SaleRecord[];
  purchases: PurchaseRecord[];
  cashSessions: CashSession[];
  movements: InventoryMovement[];
  sunatDocuments: SunatDocumentRecord[];
  truncated: boolean;
}

async function fetchCollectionInLimaRange<T>(params: {
  collectionName: string;
  dateField: string;
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter: string;
  startTs: Timestamp | null;
  endTs: Timestamp | null;
  maxDocs?: number;
  ignorePermissionError?: boolean;
}): Promise<{ items: T[]; truncated: boolean }> {
  const maxDocs = params.maxDocs ?? 8000;
  const pageSize = 1000;
  const hasGlobal = params.isAdminUser || params.branchScope.includes('ALL');
  const authorizedScopes = params.branchScope.filter((s) => s && s !== 'ALL');

  const targetBranches: Array<string | null> =
    params.branchFilter !== 'ALL'
      ? [params.branchFilter]
      : hasGlobal
        ? [null]
        : authorizedScopes;

  if (targetBranches.length === 0) {
    return { items: [], truncated: false };
  }

  const runForBranch = async (branchCode: string | null) => {
    const out: Array<T & { id: string }> = [];
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
    let truncated = false;

    while (out.length < maxDocs) {
      const remaining = maxDocs - out.length;
      const batchLimit = Math.min(pageSize, remaining);
      const constraints: QueryConstraint[] = [];
      if (branchCode) constraints.push(where('branchCode', '==', branchCode));
      if (params.startTs) constraints.push(where(params.dateField, '>=', params.startTs));
      if (params.endTs) constraints.push(where(params.dateField, '<=', params.endTs));
      constraints.push(orderBy(params.dateField, 'desc'));
      if (cursor) constraints.push(startAfter(cursor));
      constraints.push(limit(batchLimit));

      const snap = await getDocs(query(collection(db, params.collectionName), ...constraints));
      for (const d of snap.docs) {
        out.push({ id: d.id, ...(d.data() as T) });
      }
      if (snap.docs.length < batchLimit) break;
      cursor = snap.docs[snap.docs.length - 1] ?? null;
      if (!cursor) break;
      if (out.length >= maxDocs) {
        truncated = true;
        break;
      }
    }
    return { items: out, truncated };
  };

  try {
    const perBranch = await Promise.all(targetBranches.map((b) => runForBranch(b)));
    const combined = perBranch.flatMap((r) => r.items) as T[];
    const truncated = perBranch.some((r) => r.truncated);
    return { items: combined, truncated };
  } catch (err) {
    if (params.ignorePermissionError) {
      return { items: [], truncated: false };
    }
    throw err;
  }
}

export async function fetchReportPeriodData(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branchFilter: string;
  fromDate: string;
  toDate: string;
}): Promise<ReportPeriodFetchResult> {
  const startTs = params.fromDate
    ? Timestamp.fromDate(new Date(`${params.fromDate}T00:00:00.000-05:00`))
    : null;
  const endTs = params.toDate
    ? Timestamp.fromDate(new Date(`${params.toDate}T23:59:59.999-05:00`))
    : null;

  const [salesRes, purchasesRes, sessionsRes, movementsRes, sunatRes] = await Promise.all([
    fetchCollectionInLimaRange<Omit<SaleRecord, 'id'>>({
      collectionName: 'sales',
      dateField: 'createdAt',
      isAdminUser: params.isAdminUser,
      branchScope: params.branchScope,
      branchFilter: params.branchFilter,
      startTs,
      endTs,
      maxDocs: 10000,
    }),
    fetchCollectionInLimaRange<Omit<PurchaseRecord, 'id'>>({
      collectionName: 'purchases',
      dateField: 'createdAt',
      isAdminUser: params.isAdminUser,
      branchScope: params.branchScope,
      branchFilter: params.branchFilter,
      startTs,
      endTs,
      maxDocs: 5000,
      ignorePermissionError: true,
    }),
    fetchCollectionInLimaRange<Omit<CashSession, 'id'>>({
      collectionName: 'cash_sessions',
      dateField: 'openedAt',
      isAdminUser: params.isAdminUser,
      branchScope: params.branchScope,
      branchFilter: params.branchFilter,
      startTs,
      endTs,
      maxDocs: 3000,
    }),
    fetchCollectionInLimaRange<Omit<InventoryMovement, 'id'>>({
      collectionName: 'inventory_movements',
      dateField: 'createdAt',
      isAdminUser: params.isAdminUser,
      branchScope: params.branchScope,
      branchFilter: params.branchFilter,
      startTs,
      endTs,
      maxDocs: 8000,
    }),
    fetchCollectionInLimaRange<Omit<SunatDocumentRecord, 'id'>>({
      collectionName: 'sunat_documents',
      dateField: 'createdAt',
      isAdminUser: params.isAdminUser,
      branchScope: params.branchScope,
      branchFilter: params.branchFilter,
      startTs,
      endTs,
      maxDocs: 10000,
      ignorePermissionError: true,
    }),
  ]);

  const tsMs = (v?: { toMillis?: () => number } | null) => v?.toMillis?.() ?? 0;

  return {
    sales: (salesRes.items as SaleRecord[]).sort((a, b) => tsMs(b.createdAt) - tsMs(a.createdAt)),
    purchases: (purchasesRes.items as PurchaseRecord[]).sort(
      (a, b) => tsMs(b.createdAt) - tsMs(a.createdAt)
    ),
    cashSessions: (sessionsRes.items as CashSession[]).sort(
      (a, b) => tsMs(b.openedAt) - tsMs(a.openedAt)
    ),
    movements: (movementsRes.items as InventoryMovement[]).sort(
      (a, b) => tsMs(b.createdAt) - tsMs(a.createdAt)
    ),
    sunatDocuments: (sunatRes.items as SunatDocumentRecord[]).sort(
      (a, b) => tsMs(b.createdAt) - tsMs(a.createdAt)
    ),
    truncated:
      salesRes.truncated ||
      purchasesRes.truncated ||
      sessionsRes.truncated ||
      movementsRes.truncated ||
      sunatRes.truncated,
  };
}

// ============================================================
// IMPORTACIÓN Y EXPORTACIÓN EXCEL DE CLIENTES (FORMATO 14 COLUMNAS)
// ============================================================

export interface ParsedImportCustomerRow {
  rowNumber: number;
  documentType: CustomerDocType;
  rawDocumentType: string;
  documentNumber: string;
  fullName: string;
  commercialName: string;
  internalCode: string;
  customerType: CustomerType;
  email: string;
  phone: string;
  ubigeo: string;
  department: string;
  province: string;
  district: string;
  zone: string;
  seller: string;
  observation: string;
  address: string;
  error?: string;
}

export interface CustomerImportProgress {
  processedCount: number;
  totalValidCount: number;
  currentChunk: number;
  totalChunks: number;
  createdCount: number;
  updatedCount: number;
}

function normalizeSpreadsheetHeader(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function parseCustomerCsvLines(text: string): string[][] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line) => {
    const separator = line.includes(';') && !line.includes(',') ? ';' : ',';
    return line.split(separator).map((cell) => cell.replace(/^"|"$/g, '').trim());
  });
}

function mapSpreadsheetCustomerDocType(
  rawDocType: string,
  cleanDocNumber: string
): CustomerDocType | null {
  const norm = rawDocType
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (!norm) {
    if (/^\d{11}$/.test(cleanDocNumber)) return 'ruc';
    if (/^\d{8}$/.test(cleanDocNumber)) return 'dni';
    return cleanDocNumber ? 'varios' : null;
  }

  // Verificar primero variantes "sin ruc" / "doc.trib..." porque contienen "ruc"
  if (
    norm.includes('sin.ruc') ||
    norm.includes('sin ruc') ||
    norm.includes('sin_ruc') ||
    norm.includes('doc.trib') ||
    norm.includes('no.dom') ||
    norm.includes('varios') ||
    norm === '0' ||
    norm === '-'
  ) {
    return 'varios';
  }
  if (norm === '1' || norm.includes('dni') || norm.includes('libreta')) {
    return 'dni';
  }
  if (norm === '6' || norm.includes('ruc')) {
    return 'ruc';
  }
  if (
    norm === '4' ||
    norm === '7' ||
    norm === 'ce' ||
    norm.includes('c.e') ||
    norm.includes('carnet') ||
    norm.includes('extranjer') ||
    norm.includes('pasaporte') ||
    norm.includes('ptp')
  ) {
    return 'ce';
  }

  return null;
}

function formatCustomerDocTypeForExcel(docType: CustomerDocType): string {
  switch (docType) {
    case 'dni':
      return 'DNI';
    case 'ruc':
      return 'RUC';
    case 'ce':
      return 'CE';
    case 'varios':
    default:
      return 'Doc.trib.no.dom.sin.ruc';
  }
}

function buildCustomerAddressFromColumns(params: {
  directAddress: string;
  district: string;
  province: string;
  department: string;
  ubigeo: string;
}): string {
  const geoParts = [params.district, params.province, params.department]
    .map((p) => p.trim())
    .filter(Boolean);
  const geoStr = geoParts.join(', ');
  const base = [params.directAddress.trim(), geoStr].filter(Boolean).join(' — ');
  const withUbigeo = params.ubigeo
    ? base
      ? `${base} (Ubigeo: ${params.ubigeo})`
      : `Ubigeo: ${params.ubigeo}`
    : base;
  return truncate(withUbigeo, 240);
}

function extractCustomerGeoForExcel(address: string): {
  ubigeo: string;
  department: string;
  province: string;
  district: string;
  extraAddress: string;
} {
  const raw = (address || '').trim();
  if (!raw) {
    return { ubigeo: '', department: '', province: '', district: '', extraAddress: '' };
  }

  let ubigeo = '';
  let remainder = raw;
  const ubigeoMatch = remainder.match(/\(?\s*Ubigeo:\s*(\d{5,6})\s*\)?/i);
  if (ubigeoMatch) {
    ubigeo = ubigeoMatch[1].padStart(6, '0');
    remainder = remainder.replace(ubigeoMatch[0], '').trim();
  }

  let extraAddress = '';
  if (remainder.includes(' — ')) {
    const parts = remainder.split(' — ');
    extraAddress = parts[0]?.trim() || '';
    remainder = parts.slice(1).join(' — ').trim();
  }

  const segments = remainder
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 3 && !/\d/.test(segments[0])) {
    return {
      ubigeo,
      district: segments[0],
      province: segments[1],
      department: segments[2],
      extraAddress,
    };
  }

  return {
    ubigeo,
    department: '',
    province: '',
    district: '',
    extraAddress: remainder || extraAddress,
  };
}

export async function parseCustomersSpreadsheetFile(
  file: File
): Promise<ParsedImportCustomerRow[]> {
  let rawRows: unknown[][];

  if (file.name.toLowerCase().endsWith('.csv')) {
    const text = await file.text();
    rawRows = parseCustomerCsvLines(text);
  } else {
    rawRows = await readSheet(file);
  }

  if (rawRows.length < 2) {
    throw new Error(
      'El archivo debe contener la fila de encabezados y al menos una fila de cliente.'
    );
  }

  const headers = rawRows[0].map(normalizeSpreadsheetHeader);
  const colIndex = (candidates: string[]): number =>
    headers.findIndex((h) => candidates.includes(h));

  const idxDocType = colIndex([
    'tipo_de_documento',
    'tipo_documento',
    'tipo_doc',
    'documento_tipo',
  ]);
  const idxDocNumber = colIndex([
    'numero_de_documento',
    'numero_documento',
    'num_documento',
    'documento',
    'nro_documento',
    'dni_ruc',
  ]);
  const idxName = colIndex([
    'nombre',
    'razon_social',
    'nombre_o_razon_social',
    'nombre_completo',
    'cliente',
  ]);
  const idxCommercial = colIndex(['nombre_comercial', 'comercial']);
  const idxInternalCode = colIndex(['codigo_interno', 'codigo']);
  const idxEmail = colIndex(['correo', 'email', 'correo_electronico']);
  const idxPhone = colIndex(['telefono', 'celular', 'telefono_celular']);
  const idxUbigeo = colIndex(['ubigeo']);
  const idxDepartment = colIndex(['departamento', 'region']);
  const idxProvince = colIndex(['provincia']);
  const idxDistrict = colIndex(['distrito']);
  const idxZone = colIndex(['zona']);
  const idxSeller = colIndex(['vendedor']);
  const idxObservation = colIndex(['observacion', 'observaciones', 'notas']);
  const idxDirectAddress = colIndex(['direccion', 'domicilio']);
  const idxCustomerType = colIndex(['tipo_de_cliente', 'tipo_cliente', 'segmento', 'tarifa']);

  if (idxDocNumber === -1 || (idxName === -1 && idxCommercial === -1)) {
    throw new Error(
      'Faltan columnas obligatorias en el Excel. Debe incluir al menos "Número de documento" y "Nombre".'
    );
  }

  const results: ParsedImportCustomerRow[] = [];

  for (let i = 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === '')) {
      continue;
    }

    const getCell = (idx: number): string =>
      idx >= 0 && row[idx] !== null && row[idx] !== undefined ? String(row[idx]).trim() : '';

    const rawDocType = getCell(idxDocType);
    let cleanDoc = truncate(getCell(idxDocNumber).replace(/\s+/g, ''), 20);
    const resolvedDocType = mapSpreadsheetCustomerDocType(rawDocType, cleanDoc);

    // Si Excel guardó DNI o Ubigeo como número y eliminó el cero inicial, reconstruirlo
    if (resolvedDocType === 'dni' && /^\d{6,7}$/.test(cleanDoc)) {
      cleanDoc = cleanDoc.padStart(8, '0');
    }

    const rawName = truncate(getCell(idxName), 160);
    const commercialName = truncate(getCell(idxCommercial), 160);
    const fullName = rawName || commercialName;

    let ubigeo = truncate(getCell(idxUbigeo).replace(/\s+/g, ''), 10);
    if (/^\d{5}$/.test(ubigeo)) {
      ubigeo = ubigeo.padStart(6, '0');
    }

    const department = truncate(getCell(idxDepartment), 60);
    const province = truncate(getCell(idxProvince), 60);
    const district = truncate(getCell(idxDistrict), 60);
    const directAddress = truncate(getCell(idxDirectAddress), 160);
    const address = buildCustomerAddressFromColumns({
      directAddress,
      district,
      province,
      department,
      ubigeo,
    });

    const rawSegment = getCell(idxCustomerType).toLowerCase();
    const customerType: CustomerType =
      rawSegment === 'mayorista'
        ? 'mayorista'
        : rawSegment === 'corporativo'
          ? 'corporativo'
          : 'minorista';

    let rowError: string | undefined;
    if (!resolvedDocType) {
      rowError = `Tipo de documento no reconocido (${rawDocType || 'vacío'})`;
    } else if (!cleanDoc) {
      rowError = 'Número de documento vacío';
    } else if (resolvedDocType === 'dni' && !/^\d{8}$/.test(cleanDoc)) {
      rowError = `DNI inválido (${cleanDoc}, debe tener 8 dígitos)`;
    } else if (resolvedDocType === 'ruc' && !/^\d{11}$/.test(cleanDoc)) {
      rowError = `RUC inválido (${cleanDoc}, debe tener 11 dígitos)`;
    } else if (fullName.length < 2) {
      rowError = 'Nombre o razón social vacío (mín. 2 caracteres)';
    }

    results.push({
      rowNumber: i + 1,
      documentType: resolvedDocType ?? 'varios',
      rawDocumentType: rawDocType,
      documentNumber: cleanDoc,
      fullName,
      commercialName,
      internalCode: truncate(getCell(idxInternalCode), 40),
      customerType,
      email: truncate(getCell(idxEmail), 160),
      phone: truncate(getCell(idxPhone), 30),
      ubigeo,
      department,
      province,
      district,
      zone: truncate(getCell(idxZone), 60),
      seller: truncate(getCell(idxSeller), 100),
      observation: truncate(getCell(idxObservation), 160),
      address,
      error: rowError,
    });
  }

  return results;
}

export async function importCustomersBatch(params: {
  actorUid: string;
  actorName: string;
  rows: ParsedImportCustomerRow[];
  existingCustomers: Customer[];
  onProgress?: (progress: CustomerImportProgress) => void;
}): Promise<{
  createdCount: number;
  updatedCount: number;
  dedupedCount: number;
  savedCustomers: Customer[];
}> {
  const validRows = params.rows.filter((r) => !r.error);
  if (validRows.length === 0) {
    throw new Error('No hay filas válidas de clientes para importar.');
  }

  // Deduplicar filas repetidas dentro del mismo Excel por tipo+número de documento
  const dedupMap = new Map<string, ParsedImportCustomerRow>();
  for (const row of validRows) {
    const id = sanitizeDocId(`cust_${row.documentType}_${row.documentNumber}`);
    dedupMap.set(id, row);
  }
  const uniqueRows = Array.from(dedupMap.entries());
  const dedupedCount = validRows.length - uniqueRows.length;

  const existingById = new Map(params.existingCustomers.map((c) => [c.id, c]));
  const existingByDocKey = new Map(
    params.existingCustomers.map((c) => [`${c.documentType}:${c.documentNumber}`, c])
  );

  const CHUNK_SIZE = 200;
  const totalChunks = Math.max(1, Math.ceil(uniqueRows.length / CHUNK_SIZE));
  let createdCount = 0;
  let updatedCount = 0;
  let processedCount = 0;
  const savedCustomers: Customer[] = [];

  for (let cIdx = 0; cIdx < totalChunks; cIdx++) {
    const slice = uniqueRows.slice(cIdx * CHUNK_SIZE, (cIdx + 1) * CHUNK_SIZE);

    // Verificar contra Firestore los IDs que no estén ya cargados en memoria para decidir set vs update
    const resolvedTargets = await Promise.all(
      slice.map(async ([defaultId, row]) => {
        const legacyOrLoaded =
          existingById.get(defaultId) ??
          existingByDocKey.get(`${row.documentType}:${row.documentNumber}`);
        if (legacyOrLoaded) {
          return { customerId: legacyOrLoaded.id, exists: true, existing: legacyOrLoaded, row };
        }
        const snap = await getDoc(doc(db, 'customers', defaultId));
        return {
          customerId: defaultId,
          exists: snap.exists(),
          existing: snap.exists() ? ({ id: snap.id, ...(snap.data() as Omit<Customer, 'id'>) }) : null,
          row,
        };
      })
    );

    const batch = writeBatch(db);
    for (const target of resolvedTargets) {
      const ref = doc(db, 'customers', target.customerId);
      const { row } = target;
      // Conservar segmento mayorista/corporativo si el cliente ya lo tenía asignado
      const finalCustomerType =
        target.existing?.customerType && target.existing.customerType !== 'minorista'
          ? target.existing.customerType
          : row.customerType;

      if (target.exists) {
        updatedCount++;
        batch.update(ref, {
          documentType: row.documentType,
          documentNumber: row.documentNumber,
          fullName: row.fullName,
          customerType: finalCustomerType,
          address: row.address || target.existing?.address || '',
          phone: row.phone || target.existing?.phone || '',
          email: row.email || target.existing?.email || '',
          isActive: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        createdCount++;
        batch.set(ref, {
          documentType: row.documentType,
          documentNumber: row.documentNumber,
          fullName: row.fullName,
          customerType: finalCustomerType,
          address: row.address,
          phone: row.phone,
          email: row.email,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      savedCustomers.push({
        id: target.customerId,
        documentType: row.documentType,
        documentNumber: row.documentNumber,
        fullName: row.fullName,
        customerType: finalCustomerType,
        address: row.address || target.existing?.address || '',
        phone: row.phone || target.existing?.phone || '',
        email: row.email || target.existing?.email || '',
        isActive: true,
      });
    }

    await batch.commit();
    processedCount += slice.length;
    params.onProgress?.({
      processedCount,
      totalValidCount: uniqueRows.length,
      currentChunk: cIdx + 1,
      totalChunks,
      createdCount,
      updatedCount,
    });
  }

  await recordAuditLog({
    actorUid: params.actorUid,
    actorName: params.actorName,
    module: 'pos_ventas',
    action: 'IMPORT_CUSTOMERS',
    entityType: 'customer_batch',
    entityId: `cust_import_${Date.now()}`,
    branchCode: 'ALL',
    previousValues: {},
    newValues: { createdCount, updatedCount, totalImported: uniqueRows.length, dedupedCount },
    result: 'success',
    summary: `Importación masiva de clientes desde Excel: ${createdCount} nuevos, ${updatedCount} actualizados.`,
  });

  return { createdCount, updatedCount, dedupedCount, savedCustomers };
}

export async function fetchAllCustomersForExport(isAdminUser: boolean): Promise<Customer[]> {
  const out: Customer[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  const maxDocs = 10000;

  while (out.length < maxDocs) {
    const page = await fetchCustomersPage({
      isAdminUser,
      pageSize: 500,
      cursor,
    });
    out.push(...page.items);
    if (!page.hasMore || !page.nextCursor) break;
    cursor = page.nextCursor;
  }

  return out;
}

const CUSTOMER_EXCEL_HEADERS: SheetData[number] = [
  { value: 'Tipo de documento', fontWeight: 'bold' },
  { value: 'Número de documento', fontWeight: 'bold' },
  { value: 'Nombre', fontWeight: 'bold' },
  { value: 'Nombre comercial', fontWeight: 'bold' },
  { value: 'Código interno', fontWeight: 'bold' },
  { value: 'Correo', fontWeight: 'bold' },
  { value: 'Teléfono', fontWeight: 'bold' },
  { value: 'Ubigeo', fontWeight: 'bold' },
  { value: 'Departamento', fontWeight: 'bold' },
  { value: 'Provincia', fontWeight: 'bold' },
  { value: 'Distrito', fontWeight: 'bold' },
  { value: 'Zona', fontWeight: 'bold' },
  { value: 'Vendedor', fontWeight: 'bold' },
  { value: 'Observacion', fontWeight: 'bold' },
];

export async function downloadCustomersImportTemplateExcel(): Promise<void> {
  const rows: SheetData = [
    CUSTOMER_EXCEL_HEADERS,
    [
      'Doc.trib.no.dom.sin.ruc',
      '99999999',
      'Clientes - Varios',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ],
    [
      'DNI',
      '76279491',
      'RIVERA VALLADARES, HARUMY XIOMARA',
      '',
      '',
      '',
      '999888777',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ],
    [
      'RUC',
      '20613593692',
      'IMPORTACIONES VERONICA VALLADARES S.A.C.',
      '',
      '',
      'ventas@empresa.pe',
      '',
      '150806',
      'LIMA',
      'Huaura',
      'Huaura',
      '',
      '',
      '',
    ],
  ];

  await writeXlsxFile(rows, { sheet: 'Clientes' }).toFile(
    'plantilla_clientes_veronica_valladares.xlsx'
  );
}

export async function exportCustomersExcel(customers: Customer[]): Promise<void> {
  const rows: SheetData = [
    CUSTOMER_EXCEL_HEADERS,
    ...customers.map((c) => {
      const geo = extractCustomerGeoForExcel(c.address || '');
      return [
        formatCustomerDocTypeForExcel(c.documentType),
        c.documentNumber || '',
        c.fullName || '',
        '',
        '',
        c.email || '',
        c.phone || '',
        geo.ubigeo,
        geo.department,
        geo.province,
        geo.district,
        '',
        '',
        geo.extraAddress,
      ];
    }),
  ];

  await writeXlsxFile(rows, { sheet: 'Clientes' }).toFile(
    `clientes_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function fetchCustomerById(customerId: string): Promise<Customer | null> {
  if (!customerId || customerId === 'varios') return null;
  try {
    const snap = await getDoc(doc(db, 'customers', customerId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<Customer, 'id'>) };
  } catch {
    return null;
  }
}

export async function fetchProductById(productId: string): Promise<Product | null> {
  const cleanId = (productId || '').trim();
  if (!cleanId) return null;
  try {
    const snap = await getDoc(doc(db, 'products', cleanId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<Product, 'id'>) };
  } catch {
    return null;
  }
}

export async function searchCustomersServer(params: {
  term: string;
  isAdminUser: boolean;
  maxResults?: number;
}): Promise<Customer[]> {
  const cleanTerm = params.term.trim();
  if (cleanTerm.length < 2) return [];
  const maxResults = params.maxResults ?? 20;
  const byId = new Map<string, Customer>();
  const cleanDigits = cleanTerm.replace(/\s+/g, '');

  const tasks: Promise<void>[] = [];

  // 1. Búsqueda directa por ID determinístico (funciona para cualquier rol sin índice)
  if (/^\d{6,12}$/.test(cleanDigits)) {
    const candidateIds: string[] = [];
    if (cleanDigits.length === 8) {
      candidateIds.push(sanitizeDocId(`cust_dni_${cleanDigits}`));
      candidateIds.push(sanitizeDocId(`cust_ce_${cleanDigits}`));
    } else if (cleanDigits.length === 11) {
      candidateIds.push(sanitizeDocId(`cust_ruc_${cleanDigits}`));
    } else {
      candidateIds.push(sanitizeDocId(`cust_dni_${cleanDigits.padStart(8, '0')}`));
      candidateIds.push(sanitizeDocId(`cust_ce_${cleanDigits}`));
      candidateIds.push(sanitizeDocId(`cust_varios_${cleanDigits}`));
    }

    tasks.push(
      ...candidateIds.map(async (id) => {
        try {
          const snap = await getDoc(doc(db, 'customers', id));
          if (snap.exists()) {
            const c: Customer = { id: snap.id, ...(snap.data() as Omit<Customer, 'id'>) };
            if (c.isActive !== false) byId.set(c.id, c);
          }
        } catch {
          // Ignorar lecturas fallidas individuales
        }
      })
    );
  }

  // 2. Búsqueda por prefijo de documento para administradores (índice simple automático)
  if (params.isAdminUser && /^\d{3,}$/.test(cleanDigits)) {
    tasks.push(
      getDocs(
        query(
          collection(db, 'customers'),
          where('documentNumber', '>=', cleanDigits),
          where('documentNumber', '<=', `${cleanDigits}\uf8ff`),
          limit(maxResults)
        )
      )
        .then((snap) => {
          snap.docs.forEach((d) => {
            const c: Customer = { id: d.id, ...(d.data() as Omit<Customer, 'id'>) };
            if (c.isActive !== false) byId.set(c.id, c);
          });
        })
        .catch(() => undefined)
    );
  }

  // 3. Búsqueda por prefijo de nombre usando índice compuesto desplegado (isActive, fullName)
  if (/[a-zA-ZáéíóúñÁÉÍÓÚÑ]/.test(cleanTerm)) {
    const upper = cleanTerm.toUpperCase();
    const title = cleanTerm.charAt(0).toUpperCase() + cleanTerm.slice(1);
    const prefixes = Array.from(new Set([upper, title]));

    for (const prefix of prefixes) {
      tasks.push(
        getDocs(
          query(
            collection(db, 'customers'),
            where('isActive', '==', true),
            orderBy('fullName', 'asc'),
            startAt(prefix),
            endAt(`${prefix}\uf8ff`),
            limit(maxResults)
          )
        )
          .then((snap) => {
            snap.docs.forEach((d) => {
              byId.set(d.id, { id: d.id, ...(d.data() as Omit<Customer, 'id'>) });
            });
          })
          .catch(() => undefined)
      );
    }
  }

  await Promise.all(tasks);

  return Array.from(byId.values())
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'))
    .slice(0, maxResults);
}




