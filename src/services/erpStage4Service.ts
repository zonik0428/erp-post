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
import { db } from '../lib/firebase.ts';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors.ts';
import {
  PAYMENT_METHOD_OPTIONS,
  type Branch,
  type BranchProductConfig,
  type CashMovement,
  type CashMovementType,
  type CashRegister,
  type CashSession,
  type Customer,
  type CustomerDocType,
  type CustomerType,
  type DocumentSeries,
  type HeldOrder,
  type HeldOrderItem,
  type InventoryBalance,
  type InventoryMovement,
  type PaymentMethodType,
  type Product,
  type ProductPack,
  type PurchaseRecord,
  type SaleItem,
  type SalePayment,
  type SaleRecord,
  type Warehouse,
} from '../types/erp.ts';
import { recordAuditLog } from './erpStage1Service.ts';
import { searchProductsServer, type CursorPageResult } from './erpStage3Service.ts';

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
    ? query(collection(db, path), orderBy('openedAt', 'desc'), limit(200))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(200));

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

export function subscribeCashMovements(
  isAdminUser: boolean,
  branchScope: string[],
  onData: (items: CashMovement[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'cash_movements';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobal
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(250))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(250));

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
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'sales';
  const hasGlobal = isAdminUser || branchScope.includes('ALL');
  const scopes = branchScope.filter((s) => s && s !== 'ALL').slice(0, 10);

  if (!hasGlobal && scopes.length === 0) {
    onData([]);
    return () => {};
  }

  const q = hasGlobal
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(300))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(300));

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
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(150))
    : query(collection(db, path), where('branchCode', 'in', scopes), limit(150));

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
    await runTransaction(db, async (tx) => {
      const regSnap = await tx.get(registerRef);
      if (!regSnap.exists()) {
        throw new Error('La caja registradora seleccionada no existe.');
      }
      const regData = regSnap.data() as Omit<CashRegister, 'id'>;
      if (!regData.isActive) {
        throw new Error('Esta caja registradora está desactivada.');
      }
      if (regData.status !== 'closed') {
        throw new Error(
          `La caja ${regData.code} ya se encuentra en estado "${regData.status}". No se permiten dos turnos abiertos simultáneos.`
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

      tx.update(registerRef, {
        status: 'open',
        assignedUserUid: params.actorUid,
        assignedUserName: truncate(params.actorName, 120),
        updatedAt: serverTimestamp(),
      });
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'pos_ventas',
      action: 'OPEN_CASH_SESSION',
      entityType: 'cash_session',
      entityId: sessionRef.id,
      branchCode: params.branch.code,
      registerCode: params.register.code,
      previousValues: { registerStatus: 'closed' },
      newValues: { openingAmount, status: 'open' },
      result: 'success',
      summary: `Apertura de ${params.register.code} (${params.branch.code}) con fondo inicial S/ ${openingAmount.toFixed(2)}.`,
    });

    return sessionRef.id;
  } catch (error) {
    if (error instanceof Error && (error.message.includes('caja') || error.message.includes('turnos'))) {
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

      tx.update(registerRef, {
        status: 'closed',
        assignedUserUid: '',
        assignedUserName: '',
        updatedAt: serverTimestamp(),
      });
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'pos_ventas',
      action: 'CLOSE_CASH_SESSION',
      entityType: 'cash_session',
      entityId: params.session.id,
      branchCode: params.session.branchCode,
      registerCode: params.session.registerCode,
      previousValues: { status: 'open', expectedCash },
      newValues: { status: 'closed', declaredCash, differenceAmount },
      result: 'success',
      summary: `Cierre de ${params.session.registerCode}: esperado S/ ${expectedCash.toFixed(2)}, declarado S/ ${declaredCash.toFixed(2)}, diferencia S/ ${differenceAmount.toFixed(2)}.`,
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

  let alreadyExisted = false;
  let resultSale: SaleRecord | null = null;

  try {
    await runTransaction(db, async (tx) => {
      // 1-4B. Lecturas paralelas de idempotencia, caja, serie, configuración, pedido en espera, packs y productos directos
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
        existingSnap,
        sessionSnap,
        seriesSnap,
        settingsSnap,
        heldSnap,
        packSnaps,
        directProductSnaps,
      ] = await Promise.all([
        tx.get(saleRef),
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

      // 1. Verificación de idempotencia ante doble clic o reintento de red
      if (existingSnap.exists()) {
        alreadyExisted = true;
        resultSale = { id: existingSnap.id, ...(existingSnap.data() as Omit<SaleRecord, 'id'>) };
        return;
      }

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

      // 4. Si proviene de pedido en espera, validar estado
      if (heldRef) {
        if (!heldSnap || !heldSnap.exists()) {
          throw new Error('El pedido en espera ya no existe.');
        }
        const heldData = heldSnap.data() as Omit<HeldOrder, 'id'>;
        if (heldData.status !== 'pending' || heldData.branchId !== params.branch.id) {
          throw new Error('Este pedido en espera ya fue cobrado o cancelado por otra caja.');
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

      // 5. Consolidar productos, tarifas por sede y saldos de almacén ANTES de cualquier escritura
      const productStateMap = new Map<
        string,
        {
          prodData: Omit<Product, 'id'>;
          cfgData: Omit<BranchProductConfig, 'id'> | null;
          balRef: ReturnType<typeof doc>;
          prevQty: number;
          unitCostSnapshot: number;
          retailRate: number;
          wholesaleRate: number;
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
        if (!prodData.isActive) {
          throw new Error(`El producto ${prodData.internalCode} (${prodData.name}) está desactivado.`);
        }
        if (!prodData.isGlobal && prodData.exclusiveBranchCode !== params.branch.code) {
          throw new Error(`El producto ${prodData.internalCode} no está habilitado para ${params.branch.code}.`);
        }
        const cfgData = cfgSnap.exists() ? (cfgSnap.data() as Omit<BranchProductConfig, 'id'>) : null;
        if (cfgData && !cfgData.isEnabled) {
          throw new Error(`El producto ${prodData.internalCode} fue deshabilitado en ${params.branch.code}.`);
        }
        const retailRate = cfgData && cfgData.salePrice > 0 ? cfgData.salePrice : prodData.salePrice;
        const wholesaleRate =
          cfgData && cfgData.wholesalePrice > 0 ? cfgData.wholesalePrice : prodData.wholesalePrice;
        const prevQty = balSnap.exists() ? (balSnap.data() as InventoryBalance).quantity : 0;
        const unitCostSnapshot = balSnap.exists()
          ? (balSnap.data() as InventoryBalance).averageCost
          : prodData.averageCost || prodData.purchasePrice;

        if (!balSnap.exists()) {
          throw new Error(
            `Stock insuficiente en ${params.warehouse.code} para ${prodData.internalCode} (${prodData.name}): disponible 0.`
          );
        }

        productStateMap.set(productId, {
          prodData,
          cfgData,
          balRef,
          prevQty,
          unitCostSnapshot,
          retailRate,
          wholesaleRate,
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
        const authoritativePrice = round2(
          Math.max(0, line.useWholesale && st.wholesaleRate > 0 ? st.wholesaleRate : st.retailRate)
        );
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

      // Verificar stock total requerido por cada producto único
      for (const [productId, requiredQty] of qtyConsumedMap.entries()) {
        const st = productStateMap.get(productId)!;
        if (st.prevQty < requiredQty) {
          throw new Error(
            `Stock insuficiente en ${params.warehouse.code} para ${st.prodData.internalCode} (${st.prodData.name}): disponible ${st.prevQty}, requerido ${requiredQty}.`
          );
        }
      }

      if (discountTotal > 0 && !params.discountAuthorizedBy.trim()) {
        throw new Error('Toda venta con descuento requiere autorización de supervisor verificada.');
      }

      const baseTotal = round2(subtotal - discountTotal);
      if (baseTotal <= 0) {
        throw new Error('El total de la venta debe ser mayor a S/ 0.00.');
      }

      // 7. Validar desglose de pagos multi-método y recargo configurable por tarjeta
      const cleanPayments: SalePayment[] = params.payments
        .filter((p) => p.amount > 0)
        .slice(0, 6)
        .map((p) => ({
          method: p.method,
          amount: round2(p.amount),
          referenceCode: truncate(p.referenceCode || '', 40),
        }));

      if (cleanPayments.length === 0) {
        throw new Error('Registra al menos un medio de pago válido.');
      }

      const settingsData = settingsSnap.exists()
        ? (settingsSnap.data() as { cardSurchargeEnabled?: boolean; cardSurchargePercent?: number })
        : null;
      const surchargeEnabled = settingsData ? settingsData.cardSurchargeEnabled !== false : true;
      const configuredSurchargePct =
        settingsData && typeof settingsData.cardSurchargePercent === 'number' && Number.isFinite(settingsData.cardSurchargePercent)
          ? Math.min(25, Math.max(0, round2(settingsData.cardSurchargePercent)))
          : 5;

      const cardPaymentTotal = round2(
        cleanPayments
          .filter((p) => p.method === 'tarjeta_debito' || p.method === 'tarjeta_credito')
          .reduce((acc, p) => acc + p.amount, 0)
      );
      const cardSurcharge = round2(Math.max(0, Number(params.cardSurcharge) || 0));
      if (cardSurcharge > 0 && !surchargeEnabled) {
        throw new Error('El recargo por pago con tarjeta está desactivado en la configuración de la empresa.');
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
      // IGV 18% desglosado conforme a normativa tributaria peruana
      const taxTotal = round2(total - total / 1.18);

      const sumPayments = round2(cleanPayments.reduce((acc, p) => acc + p.amount, 0));
      if (Math.abs(sumPayments - total) > 0.05) {
        throw new Error(
          `La suma de los pagos aplicados (S/ ${sumPayments.toFixed(2)}) no coincide con el total autorizado en catálogo (S/ ${total.toFixed(2)}).`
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

      // 8. Ejecutar todas las escrituras atómicas: stock acumulado por producto, kardex, correlativo, caja, held_order y venta
      for (const [productId, consumedQty] of qtyConsumedMap.entries()) {
        const st = productStateMap.get(productId)!;
        const newQty = round3(st.prevQty - consumedQty);

        tx.update(st.balRef, {
          quantity: newQty,
          updatedAt: serverTimestamp(),
        });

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

      tx.update(sessionRef, {
        expectedCash: round2(sessionData.expectedCash + cashSalesDelta),
        salesTotal: round2(sessionData.salesTotal + total),
        salesCount: Math.trunc(sessionData.salesCount) + 1,
        cashSalesTotal: round2(sessionData.cashSalesTotal + cashSalesDelta),
        digitalSalesTotal: round2(sessionData.digitalSalesTotal + digitalSalesDelta),
        cardSalesTotal: round2(sessionData.cardSalesTotal + cardSalesDelta),
        updatedAt: serverTimestamp(),
      });

      if (heldRef) {
        tx.update(heldRef, {
          status: 'claimed',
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
        discountAuthorizedBy: truncate(params.discountAuthorizedBy || '', 120),
        discountAuthorizedByUid: truncate(params.discountAuthorizedByUid || '', 128),
        emitterRuc: truncate((params.branch.ruc || '').replace(/\D/g, ''), 11),
        emitterBusinessName: truncate(params.branch.businessName || params.branch.name || '', 160),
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

    if (!alreadyExisted && resultSale) {
      const finalizedSale = resultSale as SaleRecord;

      // Registrar auditoría en segundo plano para no retrasar la emisión del comprobante en POS
      void recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'pos_ventas',
        action: 'CREATE_POS_SALE',
        entityType: 'sale',
        entityId: finalizedSale.id,
        branchCode: params.branch.code,
        registerCode: params.register.code,
        previousValues: {},
        newValues: {
          fullNumber: finalizedSale.fullNumber,
          total: finalizedSale.total,
          itemCount: finalizedSale.items.length,
          discountTotal: finalizedSale.discountTotal,
          discountAuthorizedByUid: finalizedSale.discountAuthorizedByUid || '',
        },
        result: 'success',
        summary: `Venta POS ${finalizedSale.fullNumber} por S/ ${finalizedSale.total.toFixed(2)} en ${params.register.code}.`,
      }).catch(() => undefined);
    }

    if (!resultSale) {
      throw new Error('No se pudo confirmar la venta.');
    }

    return { sale: resultSale, alreadyExisted };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Stock insuficiente') ||
        error.message.includes('suma de los pagos') ||
        error.message.includes('Factura') ||
        error.message.includes('turno abierto') ||
        error.message.includes('Serie') ||
        error.message.includes('pedido en espera') ||
        error.message.includes('producto') ||
        error.message.includes('descuento'))
    ) {
      throw error;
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

          tx.update(sessionRef, {
            expectedCash: round2(sData.expectedCash - cashAmt),
            salesTotal: round2(Math.max(0, sData.salesTotal - saleData.total)),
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
// PEDIDOS EN ESPERA / PREVENTAS DE VENDEDOR
// ============================================================

export async function createHeldOrder(params: {
  actorUid: string;
  actorName: string;
  branch: Branch;
  orderName?: string;
  customerDocNumber: string;
  customerName: string;
  items: HeldOrderItem[];
  notes: string;
}): Promise<string> {
  if (params.items.length === 0) {
    throw new Error('El pedido en espera debe incluir al menos un producto.');
  }
  const code = `PED-${Math.floor(1000 + Math.random() * 9000)}`;
  const cleanOrderName = truncate(params.orderName || '', 80);
  const ref = doc(collection(db, 'held_orders'));
  const total = round2(
    params.items.reduce((acc, i) => acc + Math.max(0, i.quantity * i.unitPrice - i.discountAmount), 0)
  );

  try {
    await setDoc(ref, {
      code,
      orderName: cleanOrderName,
      branchId: params.branch.id,
      branchCode: truncate(params.branch.code, 32),
      sellerUid: params.actorUid,
      sellerName: truncate(params.actorName, 120),
      customerDocNumber: truncate(params.customerDocNumber || '00000000', 20),
      customerName: truncate(params.customerName || 'Clientes Varios', 160),
      items: params.items.slice(0, 60),
      total,
      notes: truncate(params.notes, 240),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'pos_ventas',
      action: 'CREATE_HELD_ORDER',
      entityType: 'held_order',
      entityId: ref.id,
      branchCode: params.branch.code,
      previousValues: {},
      newValues: { code, orderName: cleanOrderName, total, items: params.items.length },
      result: 'success',
      summary: `Pedido en espera ${code}${cleanOrderName ? ` ("${cleanOrderName}")` : ''} creado por ${params.actorName} (${params.branch.code}).`,
    });

    return code;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'held_orders');
  }
}

export async function cancelHeldOrder(params: {
  actorUid: string;
  actorName: string;
  order: HeldOrder;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'held_orders', params.order.id), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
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
}

export async function searchPosProductsServer(params: {
  term: string;
  branchCode: string;
  warehouseId: string;
  isAdminUser: boolean;
  branchScope: string[];
}): Promise<PosSearchProductHit[]> {
  const matches = await searchProductsServer({
    term: params.term,
    isAdminUser: params.isAdminUser,
    branchScope: params.branchScope,
    maxResults: 30,
  });

  const eligible = matches.filter(
    (p) => p.isActive && (p.isGlobal || p.exclusiveBranchCode === params.branchCode)
  );

  const enriched = await Promise.all(
    eligible.map(async (product) => {
      const cfgId = sanitizeDocId(`${params.branchCode}_${product.id}`);
      const balId = sanitizeDocId(`${params.warehouseId}_${product.id}`);
      const [cfgSnap, balSnap] = await Promise.all([
        getDoc(doc(db, 'branch_product_configs', cfgId)).catch(() => null),
        getDoc(doc(db, 'inventory_balances', balId)).catch(() => null),
      ]);

      const cfg = cfgSnap && cfgSnap.exists() ? (cfgSnap.data() as Omit<BranchProductConfig, 'id'>) : null;
      if (cfg && !cfg.isEnabled) {
        return null;
      }

      const effSalePrice = cfg && cfg.salePrice > 0 ? cfg.salePrice : product.salePrice;
      const effWholesale = cfg && cfg.wholesalePrice > 0 ? cfg.wholesalePrice : product.wholesalePrice;
      const stock = balSnap && balSnap.exists() ? (balSnap.data() as InventoryBalance).quantity : 0;

      return {
        product,
        effSalePrice,
        effWholesale,
        stock,
      };
    })
  );

  return enriched.filter((x): x is PosSearchProductHit => x !== null);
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

export async function fetchSalesPage(params: {
  isAdminUser: boolean;
  branchScope: string[];
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CursorPageResult<SaleRecord>> {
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

  const snap = await getDocs(query(collection(db, 'sales'), ...constraints));
  return {
    items: snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SaleRecord, 'id'>) })),
    nextCursor: snap.docs[snap.docs.length - 1] ?? null,
    hasMore: snap.docs.length === pageSize,
  };
}

export async function fetchCustomersPage(params: {
  isAdminUser: boolean;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CursorPageResult<Customer>> {
  const pageSize = params.pageSize ?? 50;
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

export async function updateRegisterHeartbeat(registerId: string): Promise<void> {
  if (!registerId) return;
  try {
    await updateDoc(doc(db, 'cash_registers', registerId), {
      lastHeartbeatAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // El latido de caja es silencioso para no interrumpir la operación en caso de microcortes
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

  const [salesRes, purchasesRes, sessionsRes, movementsRes] = await Promise.all([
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
    truncated:
      salesRes.truncated ||
      purchasesRes.truncated ||
      sessionsRes.truncated ||
      movementsRes.truncated,
  };
}


