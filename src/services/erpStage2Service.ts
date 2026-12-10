import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  doc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase.ts';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors.ts';
import type {
  Branch,
  CashRegister,
  DocumentSeries,
  DocumentType,
  RegisterStatus,
  Warehouse,
} from '../types/erp.ts';
import { recordAuditLog } from './erpStage1Service.ts';

function sanitizeCodeId(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_');
}

function sanitizeDocId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 128);
}

function truncate(raw: string, max: number): string {
  return raw.trim().slice(0, max);
}

export function subscribeBranches(
  isAdminUser: boolean,
  onData: (branches: Branch[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'branches';
  const q = isAdminUser
    ? query(collection(db, path), limit(100))
    : query(collection(db, path), where('isActive', '==', true), limit(100));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Branch, 'id'>) }));
      list.sort((a, b) => a.code.localeCompare(b.code, 'es'));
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

export function subscribeWarehouses(
  isAdminUser: boolean,
  onData: (warehouses: Warehouse[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'warehouses';
  const q = isAdminUser
    ? query(collection(db, path), limit(150))
    : query(collection(db, path), where('isActive', '==', true), limit(150));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Warehouse, 'id'>) }));
      list.sort((a, b) => a.code.localeCompare(b.code, 'es'));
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

export function subscribeCashRegisters(
  isAdminUser: boolean,
  onData: (registers: CashRegister[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'cash_registers';
  const q = isAdminUser
    ? query(collection(db, path), limit(200))
    : query(collection(db, path), where('isActive', '==', true), limit(200));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CashRegister, 'id'>) }));
      list.sort((a, b) => a.code.localeCompare(b.code, 'es'));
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

export function subscribeDocumentSeries(
  isAdminUser: boolean,
  onData: (series: DocumentSeries[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'document_series';
  const q = isAdminUser
    ? query(collection(db, path), limit(200))
    : query(collection(db, path), where('isActive', '==', true), limit(200));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DocumentSeries, 'id'>) }));
      list.sort((a, b) => a.series.localeCompare(b.series, 'es'));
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

export async function initializeBaseOrganizationStructure(actorUid: string, actorName: string): Promise<boolean> {
  const existingBranches = await getDocs(query(collection(db, 'branches'), limit(1)));
  if (!existingBranches.empty) {
    return false;
  }

  try {
    // Paso 1: Crear las 2 sedes físicas primero para que existan antes de validar foreign keys en reglas
    const branchBatch = writeBatch(db);
    branchBatch.set(doc(db, 'branches', 'sede_01'), {
      code: 'SEDE-01',
      name: 'Sede Principal',
      address: 'Av. Principal Comercial — Sede Matriz',
      phone: '',
      sunatEstablishmentCode: '0000',
      isMain: true,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    branchBatch.set(doc(db, 'branches', 'sede_02'), {
      code: 'SEDE-02',
      name: 'Segunda Sede',
      address: 'Sucursal Comercial 2',
      phone: '',
      sunatEstablishmentCode: '0001',
      isMain: false,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await branchBatch.commit();

    // Paso 2: Crear almacenes iniciales, 7 cajas registradoras y series base por sede
    const detailBatch = writeBatch(db);

    detailBatch.set(doc(db, 'warehouses', 'alm_01_principal'), {
      branchId: 'sede_01',
      branchCode: 'SEDE-01',
      code: 'ALM-01',
      name: 'Almacén Central — Sede Principal',
      locationNote: 'Piso 1 y depósito principal',
      isPrimary: true,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    detailBatch.set(doc(db, 'warehouses', 'alm_02_sucursal'), {
      branchId: 'sede_02',
      branchCode: 'SEDE-02',
      code: 'ALM-02',
      name: 'Almacén — Segunda Sede',
      locationNote: 'Depósito interno sucursal',
      isPrimary: true,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const registersSeed = [
      { id: 'caja_01', branchId: 'sede_01', branchCode: 'SEDE-01', code: 'CAJA-01', name: 'Caja 01 — Principal' },
      { id: 'caja_02', branchId: 'sede_01', branchCode: 'SEDE-01', code: 'CAJA-02', name: 'Caja 02 — Principal' },
      { id: 'caja_03', branchId: 'sede_01', branchCode: 'SEDE-01', code: 'CAJA-03', name: 'Caja 03 — Principal' },
      { id: 'caja_04', branchId: 'sede_01', branchCode: 'SEDE-01', code: 'CAJA-04', name: 'Caja 04 — Principal' },
      { id: 'caja_05', branchId: 'sede_02', branchCode: 'SEDE-02', code: 'CAJA-05', name: 'Caja 05 — Segunda Sede' },
      { id: 'caja_06', branchId: 'sede_02', branchCode: 'SEDE-02', code: 'CAJA-06', name: 'Caja 06 — Segunda Sede' },
      { id: 'caja_07', branchId: 'sede_02', branchCode: 'SEDE-02', code: 'CAJA-07', name: 'Caja 07 — Segunda Sede' },
    ];

    for (const reg of registersSeed) {
      detailBatch.set(doc(db, 'cash_registers', reg.id), {
        branchId: reg.branchId,
        branchCode: reg.branchCode,
        code: reg.code,
        name: reg.name,
        status: 'closed',
        assignedUserUid: '',
        assignedUserName: '',
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const seriesSeed: { id: string; branchId: string; branchCode: string; documentType: DocumentType; series: string }[] = [
      { id: 'ser_s1_b001', branchId: 'sede_01', branchCode: 'SEDE-01', documentType: 'boleta', series: 'B001' },
      { id: 'ser_s1_f001', branchId: 'sede_01', branchCode: 'SEDE-01', documentType: 'factura', series: 'F001' },
      { id: 'ser_s1_t001', branchId: 'sede_01', branchCode: 'SEDE-01', documentType: 'ticket', series: 'T001' },
      { id: 'ser_s2_b002', branchId: 'sede_02', branchCode: 'SEDE-02', documentType: 'boleta', series: 'B002' },
      { id: 'ser_s2_f002', branchId: 'sede_02', branchCode: 'SEDE-02', documentType: 'factura', series: 'F002' },
      { id: 'ser_s2_t002', branchId: 'sede_02', branchCode: 'SEDE-02', documentType: 'ticket', series: 'T002' },
    ];

    for (const s of seriesSeed) {
      detailBatch.set(doc(db, 'document_series', s.id), {
        branchId: s.branchId,
        branchCode: s.branchCode,
        documentType: s.documentType,
        series: s.series,
        currentCorrelative: 0,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await detailBatch.commit();

    await recordAuditLog({
      actorUid,
      actorName,
      module: 'sedes_cajas',
      action: 'INIT_ORGANIZATION',
      entityType: 'organization',
      entityId: 'initial_2_branches_7_registers',
      branchCode: 'ALL',
      registerCode: 'ALL',
      previousValues: {},
      newValues: { branches: 2, warehouses: 2, registers: 7, series: 6 },
      result: 'success',
      summary: 'Inicialización de estructura base: 2 sedes, 2 almacenes, 7 cajas y 6 series documentales.',
    });

    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'branches');
  }
}

export async function saveBranch(params: {
  actorUid: string;
  actorName: string;
  existing: Branch | null;
  code: string;
  name: string;
  address: string;
  phone: string;
  sunatEstablishmentCode: string;
  isMain: boolean;
  isActive: boolean;
}): Promise<void> {
  const cleanCode = sanitizeCodeId(params.code);
  const branchId = params.existing ? params.existing.id : sanitizeDocId(cleanCode);
  const path = `branches/${branchId}`;

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'branches', branchId), {
        name: truncate(params.name, 100),
        address: truncate(params.address, 200),
        phone: truncate(params.phone, 30),
        sunatEstablishmentCode: truncate(params.sunatEstablishmentCode, 10),
        isMain: params.isMain,
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'UPDATE_BRANCH',
        entityType: 'branch',
        entityId: branchId,
        branchCode: cleanCode,
        previousValues: { name: params.existing.name, isActive: params.existing.isActive },
        newValues: { name: params.name, isActive: params.isActive },
        result: 'success',
        summary: `Actualización de sede ${cleanCode} (${params.name}).`,
      });
    } else {
      await setDoc(doc(db, 'branches', branchId), {
        code: truncate(cleanCode, 32),
        name: truncate(params.name, 100),
        address: truncate(params.address, 200),
        phone: truncate(params.phone, 30),
        sunatEstablishmentCode: truncate(params.sunatEstablishmentCode || '0000', 10),
        isMain: params.isMain,
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'CREATE_BRANCH',
        entityType: 'branch',
        entityId: branchId,
        branchCode: cleanCode,
        previousValues: {},
        newValues: { code: cleanCode, name: params.name },
        result: 'success',
        summary: `Creación de nueva sede ${cleanCode} (${params.name}).`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveWarehouse(params: {
  actorUid: string;
  actorName: string;
  existing: Warehouse | null;
  branchId: string;
  branchCode: string;
  code: string;
  name: string;
  locationNote: string;
  isPrimary: boolean;
  isActive: boolean;
}): Promise<void> {
  const cleanCode = sanitizeCodeId(params.code);
  const warehouseId = params.existing ? params.existing.id : sanitizeDocId(`${params.branchCode}_${cleanCode}`);
  const path = `warehouses/${warehouseId}`;

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'warehouses', warehouseId), {
        name: truncate(params.name, 100),
        locationNote: truncate(params.locationNote, 160),
        isPrimary: params.isPrimary,
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'UPDATE_WAREHOUSE',
        entityType: 'warehouse',
        entityId: warehouseId,
        branchCode: params.branchCode,
        previousValues: { name: params.existing.name, isActive: params.existing.isActive },
        newValues: { name: params.name, isActive: params.isActive },
        result: 'success',
        summary: `Actualización de almacén ${params.existing.code} (${params.name}).`,
      });
    } else {
      await setDoc(doc(db, 'warehouses', warehouseId), {
        branchId: params.branchId,
        branchCode: truncate(params.branchCode, 32),
        code: truncate(cleanCode, 32),
        name: truncate(params.name, 100),
        locationNote: truncate(params.locationNote, 160),
        isPrimary: params.isPrimary,
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'CREATE_WAREHOUSE',
        entityType: 'warehouse',
        entityId: warehouseId,
        branchCode: params.branchCode,
        previousValues: {},
        newValues: { code: cleanCode, name: params.name, branchCode: params.branchCode },
        result: 'success',
        summary: `Nuevo almacén ${cleanCode} creado en sede ${params.branchCode}.`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCashRegister(params: {
  actorUid: string;
  actorName: string;
  existing: CashRegister | null;
  branchId: string;
  branchCode: string;
  code: string;
  name: string;
  status: RegisterStatus;
  assignedUserUid: string;
  assignedUserName: string;
  isActive: boolean;
}): Promise<void> {
  const cleanCode = sanitizeCodeId(params.code);
  const registerId = params.existing ? params.existing.id : sanitizeDocId(`${params.branchCode}_${cleanCode}`);
  const path = `cash_registers/${registerId}`;

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'cash_registers', registerId), {
        name: truncate(params.name, 100),
        status: params.status,
        assignedUserUid: truncate(params.assignedUserUid, 128),
        assignedUserName: truncate(params.assignedUserName, 120),
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'UPDATE_REGISTER',
        entityType: 'cash_register',
        entityId: registerId,
        branchCode: params.branchCode,
        registerCode: params.existing.code,
        previousValues: {
          name: params.existing.name,
          assignedUserName: params.existing.assignedUserName,
          isActive: params.existing.isActive,
        },
        newValues: {
          name: params.name,
          assignedUserName: params.assignedUserName,
          isActive: params.isActive,
        },
        result: 'success',
        summary: `Actualización de caja ${params.existing.code} (${params.name}).`,
      });
    } else {
      await setDoc(doc(db, 'cash_registers', registerId), {
        branchId: params.branchId,
        branchCode: truncate(params.branchCode, 32),
        code: truncate(cleanCode, 32),
        name: truncate(params.name, 100),
        status: params.status,
        assignedUserUid: truncate(params.assignedUserUid, 128),
        assignedUserName: truncate(params.assignedUserName, 120),
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'CREATE_REGISTER',
        entityType: 'cash_register',
        entityId: registerId,
        branchCode: params.branchCode,
        registerCode: cleanCode,
        previousValues: {},
        newValues: { code: cleanCode, name: params.name, assignedUserName: params.assignedUserName },
        result: 'success',
        summary: `Nueva caja registradora ${cleanCode} creada en sede ${params.branchCode}.`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveDocumentSeries(params: {
  actorUid: string;
  actorName: string;
  existing: DocumentSeries | null;
  branchId: string;
  branchCode: string;
  documentType: DocumentType;
  series: string;
  currentCorrelative: number;
  isActive: boolean;
}): Promise<void> {
  const cleanSeries = params.series.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const seriesId = params.existing
    ? params.existing.id
    : sanitizeDocId(`${params.branchCode}_${params.documentType}_${cleanSeries}`);
  const path = `document_series/${seriesId}`;

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'document_series', seriesId), {
        currentCorrelative: Math.max(0, Math.floor(params.currentCorrelative)),
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'UPDATE_SERIES',
        entityType: 'document_series',
        entityId: seriesId,
        branchCode: params.branchCode,
        previousValues: {
          currentCorrelative: params.existing.currentCorrelative,
          isActive: params.existing.isActive,
        },
        newValues: {
          currentCorrelative: params.currentCorrelative,
          isActive: params.isActive,
        },
        result: 'success',
        summary: `Actualización de serie ${params.existing.series} (${params.branchCode}).`,
      });
    } else {
      await setDoc(doc(db, 'document_series', seriesId), {
        branchId: params.branchId,
        branchCode: truncate(params.branchCode, 32),
        documentType: params.documentType,
        series: truncate(cleanSeries, 10),
        currentCorrelative: Math.max(0, Math.floor(params.currentCorrelative)),
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'sedes_cajas',
        action: 'CREATE_SERIES',
        entityType: 'document_series',
        entityId: seriesId,
        branchCode: params.branchCode,
        previousValues: {},
        newValues: { documentType: params.documentType, series: cleanSeries },
        result: 'success',
        summary: `Serie documental ${cleanSeries} (${params.documentType}) creada en sede ${params.branchCode}.`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
