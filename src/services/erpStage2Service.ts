import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase.ts';
import { notifyErpRefreshed } from '../lib/erpRefreshBus.ts';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors.ts';
import {
  MULTI_RUC_BRANCH_PRESETS,
  type Branch,
  type CashRegister,
  type DocumentSeries,
  type DocumentType,
  type RegisterStatus,
  type Warehouse,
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
    const p1 = MULTI_RUC_BRANCH_PRESETS[0];
    const p2 = MULTI_RUC_BRANCH_PRESETS[1];
    const branchBatch = writeBatch(db);
    branchBatch.set(doc(db, 'branches', 'sede_01'), {
      code: 'SEDE-01',
      name: p1.name,
      address: p1.fiscalAddress,
      phone: '',
      sunatEstablishmentCode: p1.sunatEstablishmentCode,
      ruc: p1.ruc,
      businessName: p1.businessName,
      tradeName: p1.tradeName,
      fiscalAddress: p1.fiscalAddress,
      ubigeo: p1.ubigeo,
      department: p1.department,
      province: p1.province,
      district: p1.district,
      isMain: true,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    branchBatch.set(doc(db, 'branches', 'sede_02'), {
      code: 'SEDE-02',
      name: p2.name,
      address: p2.fiscalAddress,
      phone: '',
      sunatEstablishmentCode: p2.sunatEstablishmentCode,
      ruc: p2.ruc,
      businessName: p2.businessName,
      tradeName: p2.tradeName,
      fiscalAddress: p2.fiscalAddress,
      ubigeo: p2.ubigeo,
      department: p2.department,
      province: p2.province,
      district: p2.district,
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

    notifyErpRefreshed('org');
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
  ruc?: string;
  businessName?: string;
  tradeName?: string;
  fiscalAddress?: string;
  ubigeo?: string;
  department?: string;
  province?: string;
  district?: string;
  email?: string;
  ticketFooter?: string;
  logoUrl?: string;
  ticketTemplate?: Branch['ticketTemplate'];
  ticketPaperSize?: Branch['ticketPaperSize'];
  cardSurchargeEnabled?: boolean;
  cardSurchargePercent?: number;
  isMain: boolean;
  isActive: boolean;
}): Promise<void> {
  const cleanCode = sanitizeCodeId(params.code);
  const branchId = params.existing ? params.existing.id : sanitizeDocId(cleanCode);
  const path = `branches/${branchId}`;
  const cleanRuc = (params.ruc ?? '').replace(/\D/g, '');
  if (cleanRuc !== '' && cleanRuc.length !== 11) {
    throw new Error('El RUC de la sede debe tener exactamente 11 dígitos numéricos (o dejarse vacío).');
  }
  const cleanUbigeo = (params.ubigeo ?? '').replace(/\D/g, '').slice(0, 6);

  const resolvedEmail = params.email !== undefined ? params.email : (params.existing?.email ?? '');
  const resolvedFooter =
    params.ticketFooter !== undefined ? params.ticketFooter : (params.existing?.ticketFooter ?? '');
  const resolvedLogoUrl =
    params.logoUrl !== undefined ? params.logoUrl : (params.existing?.logoUrl ?? '');
  const resolvedTemplate =
    params.ticketTemplate ?? params.existing?.ticketTemplate;
  const resolvedPaperSize =
    params.ticketPaperSize ?? params.existing?.ticketPaperSize;
  const resolvedSurchargeEnabled =
    typeof params.cardSurchargeEnabled === 'boolean'
      ? params.cardSurchargeEnabled
      : params.existing?.cardSurchargeEnabled;
  const resolvedSurchargePercent =
    typeof params.cardSurchargePercent === 'number'
      ? params.cardSurchargePercent
      : params.existing?.cardSurchargePercent;

  const fiscalFields: Record<string, unknown> = {
    ruc: cleanRuc,
    businessName: truncate(params.businessName ?? '', 160),
    tradeName: truncate(params.tradeName ?? '', 160),
    fiscalAddress: truncate(params.fiscalAddress || params.address, 240),
    ubigeo: cleanUbigeo || '150801',
    department: truncate((params.department ?? 'LIMA').toUpperCase(), 60),
    province: truncate((params.province ?? 'HUAURA').toUpperCase(), 60),
    district: truncate((params.district ?? 'HUACHO').toUpperCase(), 60),
    email: truncate(resolvedEmail, 160),
    ticketFooter: truncate(resolvedFooter, 300),
    logoUrl: /^data:image\//i.test(resolvedLogoUrl) ? '' : truncate(resolvedLogoUrl, 500),
    ...(resolvedTemplate ? { ticketTemplate: resolvedTemplate } : {}),
    ...(resolvedPaperSize ? { ticketPaperSize: resolvedPaperSize } : {}),
    ...(typeof resolvedSurchargeEnabled === 'boolean'
      ? { cardSurchargeEnabled: resolvedSurchargeEnabled }
      : {}),
    ...(typeof resolvedSurchargePercent === 'number' && Number.isFinite(resolvedSurchargePercent)
      ? { cardSurchargePercent: Math.min(25, Math.max(0, resolvedSurchargePercent)) }
      : {}),
  };

  try {
    if (params.existing) {
      await updateDoc(doc(db, 'branches', branchId), {
        name: truncate(params.name, 100),
        address: truncate(params.address, 200),
        phone: truncate(params.phone, 30),
        sunatEstablishmentCode: truncate(params.sunatEstablishmentCode || '0000', 10),
        ...fiscalFields,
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
        previousValues: { name: params.existing.name, ruc: params.existing.ruc || '', isActive: params.existing.isActive },
        newValues: { name: params.name, ruc: cleanRuc, isActive: params.isActive },
        result: 'success',
        summary: `Actualización de sede ${cleanCode} (${params.name}${cleanRuc ? ` · RUC ${cleanRuc}` : ''}).`,
      });
    } else {
      await setDoc(doc(db, 'branches', branchId), {
        code: truncate(cleanCode, 32),
        name: truncate(params.name, 100),
        address: truncate(params.address, 200),
        phone: truncate(params.phone, 30),
        sunatEstablishmentCode: truncate(params.sunatEstablishmentCode || '0000', 10),
        ...fiscalFields,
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
        newValues: { code: cleanCode, name: params.name, ruc: cleanRuc },
        result: 'success',
        summary: `Creación de nueva sede ${cleanCode} (${params.name}${cleanRuc ? ` · RUC ${cleanRuc}` : ''}).`,
      });
    }
    notifyErpRefreshed('org');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function applyMultiRucBranchPresets(params: {
  actorUid: string;
  actorName: string;
  branches: Branch[];
}): Promise<number> {
  const batch = writeBatch(db);
  let updatedCount = 0;

  for (let i = 0; i < MULTI_RUC_BRANCH_PRESETS.length; i++) {
    const preset = MULTI_RUC_BRANCH_PRESETS[i];
    const target =
      params.branches.find((b) => b.code === preset.code) ||
      params.branches[i];
    if (!target) continue;

    batch.update(doc(db, 'branches', target.id), {
      name: truncate(preset.name, 100),
      address: truncate(preset.fiscalAddress, 200),
      sunatEstablishmentCode: preset.sunatEstablishmentCode,
      ruc: preset.ruc,
      businessName: preset.businessName,
      tradeName: preset.tradeName,
      fiscalAddress: preset.fiscalAddress,
      ubigeo: preset.ubigeo,
      department: preset.department,
      province: preset.province,
      district: preset.district,
      updatedAt: serverTimestamp(),
    });
    updatedCount += 1;
  }

  if (updatedCount === 0) {
    throw new Error('No se encontraron sedes activas para asignar los RUC.');
  }

  try {
    await batch.commit();
    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'sedes_cajas',
      action: 'APPLY_MULTI_RUC_PRESETS',
      entityType: 'branch',
      entityId: 'multi_ruc',
      branchCode: 'ALL',
      previousValues: {},
      newValues: {
        sede1: MULTI_RUC_BRANCH_PRESETS[0].ruc,
        sede2: MULTI_RUC_BRANCH_PRESETS[1].ruc,
      },
      result: 'success',
      summary: 'Configuración fiscal Multi-RUC aplicada a Sede 1 (20613593692) y Sede 2 (20616332920).',
    });
    notifyErpRefreshed('org');
    return updatedCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'branches');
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
    notifyErpRefreshed('org');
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
    notifyErpRefreshed('org');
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
    notifyErpRefreshed('org');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface DocumentSeriesBatchItemInput {
  documentType: DocumentType;
  series: string;
  currentCorrelative: number;
  isActive: boolean;
}

export async function saveDocumentSeriesBatch(params: {
  actorUid: string;
  actorName: string;
  branchId: string;
  branchCode: string;
  items: DocumentSeriesBatchItemInput[];
}): Promise<{ created: number; updated: number; seriesCodes: string[] }> {
  const normalizedMap = new Map<string, DocumentSeriesBatchItemInput & { cleanSeries: string; seriesId: string }>();
  for (const rawItem of params.items) {
    const cleanSeries = rawItem.series.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanSeries.length < 2) {
      throw new Error(`La serie "${rawItem.series || rawItem.documentType}" debe tener al menos 2 caracteres alfanuméricos.`);
    }
    const seriesId = sanitizeDocId(`${params.branchCode}_${rawItem.documentType}_${cleanSeries}`);
    normalizedMap.set(seriesId, {
      ...rawItem,
      cleanSeries: truncate(cleanSeries, 10),
      currentCorrelative: Math.max(0, Math.floor(Number(rawItem.currentCorrelative) || 0)),
      seriesId,
    });
  }

  const entries = Array.from(normalizedMap.values());
  if (entries.length === 0) {
    throw new Error('Selecciona al menos un tipo de comprobante para guardar.');
  }

  try {
    const existingSnaps = await Promise.all(
      entries.map((entry) => getDoc(doc(db, 'document_series', entry.seriesId)))
    );

    const batch = writeBatch(db);
    let created = 0;
    let updated = 0;

    entries.forEach((entry, idx) => {
      const ref = doc(db, 'document_series', entry.seriesId);
      if (existingSnaps[idx].exists()) {
        batch.update(ref, {
          currentCorrelative: entry.currentCorrelative,
          isActive: entry.isActive,
          updatedAt: serverTimestamp(),
        });
        updated += 1;
      } else {
        batch.set(ref, {
          branchId: params.branchId,
          branchCode: truncate(params.branchCode, 32),
          documentType: entry.documentType,
          series: entry.cleanSeries,
          currentCorrelative: entry.currentCorrelative,
          isActive: entry.isActive,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        created += 1;
      }
    });

    await batch.commit();

    const seriesCodes = entries.map((e) => e.cleanSeries);
    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'sedes_cajas',
      action: 'SAVE_SERIES_BATCH',
      entityType: 'document_series',
      entityId: `${params.branchCode}_batch`,
      branchCode: params.branchCode,
      previousValues: {},
      newValues: {
        created,
        updated,
        series: seriesCodes,
      },
      result: 'success',
      summary: `Configuración múltiple de ${seriesCodes.length} series en ${params.branchCode}: ${seriesCodes.join(', ')}.`,
    });

    notifyErpRefreshed('org');
    return { created, updated, seriesCodes };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'document_series/batch');
  }
}

export async function deleteDocumentSeries(params: {
  actorUid: string;
  actorName: string;
  seriesRecord: DocumentSeries;
}): Promise<void> {
  const { seriesRecord } = params;
  const path = `document_series/${seriesRecord.id}`;

  try {
    const [salesSnap, sunatSnap] = await Promise.all([
      getDocs(query(collection(db, 'sales'), where('series', '==', seriesRecord.series), limit(25))),
      getDocs(query(collection(db, 'sunat_documents'), where('series', '==', seriesRecord.series), limit(25))),
    ]);

    const usedInSales = salesSnap.docs.some((d) => {
      const data = d.data() as { branchId?: string; documentType?: string };
      return data.branchId === seriesRecord.branchId && data.documentType === seriesRecord.documentType;
    });
    const usedInSunat = sunatSnap.docs.some((d) => {
      const data = d.data() as { branchId?: string; documentType?: string };
      return data.branchId === seriesRecord.branchId && data.documentType === seriesRecord.documentType;
    });

    if (usedInSales || usedInSunat) {
      throw new Error(
        `No se puede eliminar la serie ${seriesRecord.series} porque ya tiene comprobantes o ventas registradas en este sistema. Déjala como Inactiva.`
      );
    }

    await deleteDoc(doc(db, 'document_series', seriesRecord.id));

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'sedes_cajas',
      action: 'DELETE_SERIES',
      entityType: 'document_series',
      entityId: seriesRecord.id,
      branchCode: seriesRecord.branchCode,
      previousValues: {
        series: seriesRecord.series,
        documentType: seriesRecord.documentType,
        currentCorrelative: seriesRecord.currentCorrelative,
        isActive: seriesRecord.isActive,
      },
      newValues: {},
      result: 'success',
      summary: `Serie documental ${seriesRecord.series} (${seriesRecord.branchCode}) eliminada.`,
    });
    notifyErpRefreshed('org');
  } catch (error) {
    if (error instanceof Error && error.message.includes('No se puede eliminar')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchBranchesOnce(isAdminUser: boolean): Promise<Branch[]> {
  const q = isAdminUser
    ? query(collection(db, 'branches'), limit(100))
    : query(collection(db, 'branches'), where('isActive', '==', true), limit(100));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Branch, 'id'>) }));
  list.sort((a, b) => a.code.localeCompare(b.code, 'es'));
  return list;
}

export async function fetchWarehousesOnce(isAdminUser: boolean): Promise<Warehouse[]> {
  const q = isAdminUser
    ? query(collection(db, 'warehouses'), limit(150))
    : query(collection(db, 'warehouses'), where('isActive', '==', true), limit(150));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Warehouse, 'id'>) }));
  list.sort((a, b) => a.code.localeCompare(b.code, 'es'));
  return list;
}

export async function fetchCashRegistersOnce(isAdminUser: boolean): Promise<CashRegister[]> {
  const q = isAdminUser
    ? query(collection(db, 'cash_registers'), limit(200))
    : query(collection(db, 'cash_registers'), where('isActive', '==', true), limit(200));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CashRegister, 'id'>) }));
  list.sort((a, b) => a.code.localeCompare(b.code, 'es'));
  return list;
}

export async function fetchDocumentSeriesOnce(isAdminUser: boolean): Promise<DocumentSeries[]> {
  const q = isAdminUser
    ? query(collection(db, 'document_series'), limit(200))
    : query(collection(db, 'document_series'), where('isActive', '==', true), limit(200));
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DocumentSeries, 'id'>) }));
  list.sort((a, b) => a.series.localeCompare(b.series, 'es'));
  return list;
}
