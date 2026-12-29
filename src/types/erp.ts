import type { Timestamp } from 'firebase/firestore';
import {
  DEFAULT_POS_DEVICE_DESIGN,
  type PosDeviceDesignConfig,
} from '../lib/posLocalPrefs.ts';

export type ErpModuleId =
  | 'panel_admin'
  | 'sedes_cajas'
  | 'productos'
  | 'inventario'
  | 'pos_ventas'
  | 'compras'
  | 'facturacion_sunat'
  | 'reportes'
  | 'usuarios_roles'
  | 'auditoria';

export type ErpActionId =
  | 'ver'
  | 'crear'
  | 'editar'
  | 'desactivar'
  | 'autorizar'
  | 'anular'
  | 'exportar'
  | 'reportes';

export type RolePermissionsMap = Partial<Record<ErpModuleId, ErpActionId[]>>;

export type UserStatus = 'active' | 'blocked' | 'inactive';

export type ErpSectionGroupId =
  | 'sales_cash'
  | 'catalog'
  | 'inventory'
  | 'compras'
  | 'reports'
  | 'admin_hub';

export type RoleVisibleSectionsMap = Partial<Record<ErpSectionGroupId, string[]>>;

export interface ErpRole {
  id: string;
  name: string;
  description: string;
  permissions: RolePermissionsMap;
  visibleSections?: RoleVisibleSectionsMap;
  isSystem: boolean;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserProfile {
  uid: string;
  username: string;
  fullName: string;
  roleId: string;
  roleName: string;
  branchScope: string[];
  registerScope: string[];
  status: UserStatus;
  isSuperAdmin: boolean;
  mustChangePassword?: boolean;
  lastLoginAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserPrivatePII {
  email: string;
  dni: string;
  phone: string;
  notes: string;
  updatedAt?: Timestamp | null;
}

export interface SupervisorPin {
  uid: string;
  username: string;
  fullName: string;
  pinSalt: string;
  pinHash: string;
  isActive: boolean;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export interface UserSession {
  id: string;
  uid: string;
  userFullName: string;
  roleName: string;
  deviceLabel: string;
  status: 'active' | 'revoked' | 'ended';
  startedAt?: Timestamp | null;
  lastActivityAt?: Timestamp | null;
  revokedByUid?: string;
}

export interface AuditLogEntry {
  id: string;
  actorUid: string;
  actorName: string;
  module: string;
  action: string;
  entityType: string;
  entityId: string;
  branchCode: string;
  registerCode: string;
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  result: 'success' | 'denied' | 'error';
  summary: string;
  createdAt?: Timestamp | null;
}

export interface Branch {
  id: string;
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
  ticketTemplate?: TicketTemplateId;
  ticketPaperSize?: TicketPaperSize;
  cardSurchargeEnabled?: boolean;
  cardSurchargePercent?: number;
  isMain: boolean;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Warehouse {
  id: string;
  branchId: string;
  branchCode: string;
  code: string;
  name: string;
  locationNote: string;
  isPrimary: boolean;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type RegisterStatus = 'open' | 'closed' | 'disconnected' | 'inactive';

export interface CashRegister {
  id: string;
  branchId: string;
  branchCode: string;
  code: string;
  name: string;
  status: RegisterStatus;
  assignedUserUid: string;
  assignedUserName: string;
  isActive: boolean;
  lastHeartbeatAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type DocumentType = 'boleta' | 'factura' | 'nota_credito' | 'nota_debito' | 'ticket';

export interface DocumentSeries {
  id: string;
  branchId: string;
  branchCode: string;
  documentType: DocumentType;
  series: string;
  currentCorrelative: number;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  boleta: 'Boleta Electrónica',
  factura: 'Factura Electrónica',
  nota_credito: 'Nota de Crédito',
  nota_debito: 'Nota de Débito',
  ticket: 'Ticket Interno',
};

export interface Category {
  id: string;
  name: string;
  parentId: string;
  parentName: string;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Brand {
  id: string;
  name: string;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Product {
  id: string;
  internalCode: string;
  barcode: string;
  name: string;
  nameLower: string;
  description: string;
  categoryId: string;
  categoryName: string;
  subCategoryName: string;
  brandId: string;
  brandName: string;
  unitOfMeasure: string;
  imageUrl: string;
  purchasePrice: number;
  averageCost: number;
  salePrice: number;
  wholesalePrice: number;
  extraPrices: Record<string, number>;
  variantsSummary: string[];
  minStockDefault: number;
  isGlobal: boolean;
  exclusiveBranchCode: string;
  isActive: boolean;
  isPosFavorite?: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface BranchProductConfig {
  id: string;
  branchId: string;
  branchCode: string;
  productId: string;
  productCode: string;
  productName: string;
  isEnabled: boolean;
  salePrice: number;
  wholesalePrice: number;
  minStock: number;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export interface PriceHistoryEntry {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  branchCode: string;
  previousSalePrice: number;
  newSalePrice: number;
  previousPurchasePrice: number;
  newPurchasePrice: number;
  actorUid: string;
  actorName: string;
  reason: string;
  createdAt?: Timestamp | null;
}

export interface InventoryBalance {
  id: string;
  branchId: string;
  branchCode: string;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  productId: string;
  productCode: string;
  productName: string;
  barcode: string;
  quantity: number;
  reservedQuantity?: number;
  minStock: number;
  averageCost: number;
  updatedAt?: Timestamp | null;
}

export type InventoryMovementType =
  | 'entrada'
  | 'salida'
  | 'ajuste_positivo'
  | 'ajuste_negativo'
  | 'conteo_fisico'
  | 'transferencia_salida'
  | 'transferencia_entrada';

export interface InventoryMovement {
  id: string;
  branchId: string;
  branchCode: string;
  warehouseId: string;
  warehouseCode: string;
  productId: string;
  productCode: string;
  productName: string;
  movementType: InventoryMovementType;
  quantityDelta: number;
  previousQuantity: number;
  newQuantity: number;
  unitCost: number;
  referenceType: string;
  referenceId: string;
  notes: string;
  actorUid: string;
  actorName: string;
  createdAt?: Timestamp | null;
}

export type StockTransferStatus =
  | 'solicitada'
  | 'autorizada'
  | 'en_preparacion'
  | 'despachada'
  | 'recibida'
  | 'rechazada';

export interface StockTransferItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unitCost: number;
}

export interface StockTransfer {
  id: string;
  code: string;
  fromBranchId: string;
  fromBranchCode: string;
  fromWarehouseId: string;
  fromWarehouseCode: string;
  fromWarehouseName: string;
  toBranchId: string;
  toBranchCode: string;
  toWarehouseId: string;
  toWarehouseCode: string;
  toWarehouseName: string;
  status: StockTransferStatus;
  items: StockTransferItem[];
  notes: string;
  requestedByUid: string;
  requestedByName: string;
  authorizedByName: string;
  preparedByName: string;
  dispatchedByName: string;
  receivedByName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export const UNIT_OF_MEASURE_OPTIONS = [
  { code: 'UND', label: 'Unidad (UND)' },
  { code: 'CAJA', label: 'Caja (CAJA)' },
  { code: 'DOCENA', label: 'Docena (DOC)' },
  { code: 'PAQ', label: 'Paquete (PAQ)' },
  { code: 'SET', label: 'Set / Juego (SET)' },
  { code: 'KG', label: 'Kilogramo (KG)' },
  { code: 'LT', label: 'Litro (LT)' },
  { code: 'M', label: 'Metro (M)' },
];

export const INVENTORY_MOVEMENT_LABELS: Record<InventoryMovementType, string> = {
  entrada: 'Entrada de mercadería',
  salida: 'Salida manual',
  ajuste_positivo: 'Ajuste positivo (+)',
  ajuste_negativo: 'Ajuste negativo (-)',
  conteo_fisico: 'Conteo físico',
  transferencia_salida: 'Salida por transferencia',
  transferencia_entrada: 'Ingreso por transferencia',
};

export const TRANSFER_STATUS_LABELS: Record<StockTransferStatus, string> = {
  solicitada: 'Solicitada',
  autorizada: 'Autorizada',
  en_preparacion: 'En preparación',
  despachada: 'Despachada (En tránsito)',
  recibida: 'Recibida',
  rechazada: 'Rechazada',
};

export type CustomerDocType = 'dni' | 'ruc' | 'ce' | 'varios';
export type CustomerType = 'minorista' | 'mayorista' | 'corporativo';

export interface Customer {
  id: string;
  documentType: CustomerDocType;
  documentNumber: string;
  fullName: string;
  customerType?: CustomerType;
  address: string;
  phone: string;
  email: string;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CashSession {
  id: string;
  branchId: string;
  branchCode: string;
  registerId: string;
  registerCode: string;
  registerName: string;
  openedByUid: string;
  openedByName: string;
  openingAmount: number;
  expectedCash: number;
  declaredCash: number;
  differenceAmount: number;
  salesTotal: number;
  salesCount: number;
  cashSalesTotal: number;
  digitalSalesTotal: number;
  cardSalesTotal: number;
  cashInTotal: number;
  cashOutTotal: number;
  closingNotes: string;
  status: 'open' | 'closed';
  closedByUid?: string;
  closedByName?: string;
  openedAt?: Timestamp | null;
  closedAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type CashMovementType = 'income' | 'withdrawal';

export interface CashMovement {
  id: string;
  sessionId: string;
  branchId: string;
  branchCode: string;
  registerId: string;
  registerCode: string;
  type: CashMovementType;
  amount: number;
  reason: string;
  actorUid: string;
  actorName: string;
  authorizedByName: string;
  status?: 'active' | 'voided';
  voidReason?: string;
  voidedByUid?: string;
  voidedByName?: string;
  voidedAt?: Timestamp | null;
  createdAt?: Timestamp | null;
}

export type PaymentMethodType =
  | 'efectivo'
  | 'yape'
  | 'plin'
  | 'tarjeta_debito'
  | 'tarjeta_credito'
  | 'transferencia'
  | 'otros';

export const PAYMENT_METHOD_OPTIONS: {
  id: PaymentMethodType;
  label: string;
  bucket: 'cash' | 'digital' | 'card';
  requiresReference: boolean;
}[] = [
  { id: 'efectivo', label: 'Efectivo', bucket: 'cash', requiresReference: false },
  { id: 'yape', label: 'Yape', bucket: 'digital', requiresReference: true },
  { id: 'plin', label: 'Plin', bucket: 'digital', requiresReference: true },
  { id: 'tarjeta_debito', label: 'Tarjeta Débito', bucket: 'card', requiresReference: true },
  { id: 'tarjeta_credito', label: 'Tarjeta Crédito', bucket: 'card', requiresReference: true },
  { id: 'transferencia', label: 'Transferencia Bancaria', bucket: 'digital', requiresReference: true },
  { id: 'otros', label: 'Otros Medios', bucket: 'digital', requiresReference: false },
];

export interface SaleItem {
  productId: string;
  productCode: string;
  productName: string;
  unitOfMeasure: string;
  quantity: number;
  unitPrice: number;
  unitCostSnapshot: number;
  discountAmount: number;
  lineTotal: number;
}

export interface SalePayment {
  method: PaymentMethodType;
  amount: number;
  referenceCode: string;
}

export interface SaleRecord {
  id: string;
  idempotencyKey: string;
  branchId: string;
  branchCode: string;
  warehouseId: string;
  warehouseCode: string;
  registerId: string;
  registerCode: string;
  sessionId: string;
  documentType: 'boleta' | 'factura' | 'ticket';
  seriesId: string;
  series: string;
  correlative: number;
  fullNumber: string;
  customerId: string;
  customerDocType: string;
  customerDocNumber: string;
  customerName: string;
  sellerUid: string;
  sellerName: string;
  cashierUid: string;
  cashierName: string;
  items: SaleItem[];
  payments: SalePayment[];
  subtotal: number;
  discountTotal: number;
  cardSurcharge?: number;
  cardSurchargePercent?: number;
  taxTotal: number;
  total: number;
  cashReceived: number;
  changeAmount: number;
  discountAuthorizedBy: string;
  discountAuthorizedByUid?: string;
  emitterRuc?: string;
  emitterBusinessName?: string;
  advanceOrderId?: string;
  advanceOrderCode?: string;
  advanceDepositAmount?: number;
  advanceDepositMethod?: PaymentMethodType;
  status: 'completed' | 'voided';
  voidReason: string;
  voidedByUid: string;
  voidedByName: string;
  notes: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface HeldOrderItem {
  productId: string;
  productCode: string;
  productName: string;
  unitOfMeasure: string;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
}

export type HeldOrderKind = 'espera' | 'proforma' | 'pedido_adelanto';

export interface HeldOrderReservedItem {
  productId: string;
  quantity: number;
}

export interface HeldOrder {
  id: string;
  code: string;
  orderName?: string;
  orderKind?: HeldOrderKind;
  validityDays?: number;
  validUntilIso?: string;
  branchId: string;
  branchCode: string;
  sellerUid: string;
  sellerName: string;
  customerId?: string;
  customerDocType?: string;
  customerDocNumber: string;
  customerName: string;
  items: HeldOrderItem[];
  total: number;
  depositAmount?: number;
  depositMethod?: PaymentMethodType;
  depositReference?: string;
  depositCashSessionId?: string;
  depositRegisterCode?: string;
  depositPaidAtIso?: string;
  reserveStock?: boolean;
  warehouseId?: string;
  warehouseCode?: string;
  reservedItems?: HeldOrderReservedItem[];
  claimedSaleId?: string;
  notes: string;
  status: 'pending' | 'claimed' | 'cancelled';
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}


export const ERP_MODULES: { id: ErpModuleId; label: string; description: string }[] = [
  { id: 'panel_admin', label: 'Panel Ejecutivo', description: 'Dashboard consolidado y supervisión en vivo' },
  { id: 'sedes_cajas', label: 'Sedes y Cajas', description: 'Administración de sedes, almacenes y cajas' },
  { id: 'productos', label: 'Productos, Precios y Packs', description: 'Productos, marcas, packs y tarifas por sede' },
  { id: 'inventario', label: 'Inventario y Almacén', description: 'Kardex, ajustes, conteos y transferencias' },
  { id: 'pos_ventas', label: 'POS y Caja', description: 'Punto de venta, cobros, aperturas y cierres' },
  { id: 'compras', label: 'Compras', description: 'Compras nacionales, proveedores y órdenes' },
  { id: 'facturacion_sunat', label: 'Facturación SUNAT', description: 'Comprobantes electrónicos, PSE y notas' },
  { id: 'reportes', label: 'Reportes y Utilidad', description: 'Estadísticas de ventas, márgenes y exportaciones' },
  { id: 'usuarios_roles', label: 'Usuarios y Roles', description: 'Cuentas, permisos y bloqueo inmediato' },
  { id: 'auditoria', label: 'Auditoría y Seguridad', description: 'Bitácora inmutable y sesiones activas' },
];

export const ERP_ACTIONS: { id: ErpActionId; label: string }[] = [
  { id: 'ver', label: 'Ver' },
  { id: 'crear', label: 'Crear' },
  { id: 'editar', label: 'Editar' },
  { id: 'desactivar', label: 'Desactivar' },
  { id: 'autorizar', label: 'Autorizar' },
  { id: 'anular', label: 'Anular' },
  { id: 'exportar', label: 'Exportar' },
  { id: 'reportes', label: 'Reportes' },
];

export const BRANCH_SCOPE_OPTIONS = [
  { code: 'ALL', label: 'Todas las sedes (Corporativo)' },
  { code: 'SEDE-01', label: 'Sede Principal (4 cajas)' },
  { code: 'SEDE-02', label: 'Segunda Sede (3 cajas)' },
];

export const REGISTER_SCOPE_OPTIONS = [
  { code: 'ALL', label: 'Todas las cajas autorizadas', branchCode: 'ALL' },
  { code: 'CAJA-01', label: 'Caja 01 — Sede Principal', branchCode: 'SEDE-01' },
  { code: 'CAJA-02', label: 'Caja 02 — Sede Principal', branchCode: 'SEDE-01' },
  { code: 'CAJA-03', label: 'Caja 03 — Sede Principal', branchCode: 'SEDE-01' },
  { code: 'CAJA-04', label: 'Caja 04 — Sede Principal', branchCode: 'SEDE-01' },
  { code: 'CAJA-05', label: 'Caja 05 — Segunda Sede', branchCode: 'SEDE-02' },
  { code: 'CAJA-06', label: 'Caja 06 — Segunda Sede', branchCode: 'SEDE-02' },
  { code: 'CAJA-07', label: 'Caja 07 — Segunda Sede', branchCode: 'SEDE-02' },
];

export const INITIAL_ROLES_SEED: Omit<ErpRole, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'admin_general',
    name: 'Administrador General',
    description: 'Acceso total multi-sede, control de usuarios, cajas, auditoría y configuración global.',
    isSystem: true,
    isActive: true,
    permissions: {
      panel_admin: ['ver', 'crear', 'editar', 'desactivar', 'autorizar', 'anular', 'exportar', 'reportes'],
      sedes_cajas: ['ver', 'crear', 'editar', 'desactivar', 'autorizar', 'anular', 'exportar', 'reportes'],
      productos: ['ver', 'crear', 'editar', 'desactivar', 'autorizar', 'anular', 'exportar', 'reportes'],
      inventario: ['ver', 'crear', 'editar', 'desactivar', 'autorizar', 'anular', 'exportar', 'reportes'],
      pos_ventas: ['ver', 'crear', 'editar', 'desactivar', 'autorizar', 'anular', 'exportar', 'reportes'],
      compras: ['ver', 'crear', 'editar', 'desactivar', 'autorizar', 'anular', 'exportar', 'reportes'],
      facturacion_sunat: ['ver', 'crear', 'editar', 'desactivar', 'autorizar', 'anular', 'exportar', 'reportes'],
      reportes: ['ver', 'crear', 'editar', 'desactivar', 'autorizar', 'anular', 'exportar', 'reportes'],
      usuarios_roles: ['ver', 'crear', 'editar', 'desactivar', 'autorizar', 'anular', 'exportar', 'reportes'],
      auditoria: ['ver', 'exportar', 'reportes'],
    },
  },
  {
    id: 'admin_sede',
    name: 'Administrador de Sede',
    description: 'Supervisión completa de su sede asignada, cajas, inventario y reportes locales.',
    isSystem: true,
    isActive: true,
    permissions: {
      panel_admin: ['ver', 'reportes'],
      sedes_cajas: ['ver', 'editar', 'autorizar', 'reportes'],
      productos: ['ver', 'crear', 'editar', 'exportar'],
      inventario: ['ver', 'crear', 'editar', 'autorizar', 'exportar', 'reportes'],
      pos_ventas: ['ver', 'crear', 'editar', 'autorizar', 'anular', 'exportar', 'reportes'],
      compras: ['ver', 'crear', 'editar', 'autorizar'],
      facturacion_sunat: ['ver', 'crear', 'anular', 'exportar'],
      reportes: ['ver', 'exportar', 'reportes'],
      usuarios_roles: ['ver'],
      auditoria: ['ver'],
    },
  },
  {
    id: 'encargado',
    name: 'Encargado',
    description: 'Supervisión operativa de cajas en turno, autorizaciones de descuento, anulaciones y transferencias.',
    isSystem: true,
    isActive: true,
    permissions: {
      panel_admin: ['ver'],
      sedes_cajas: ['ver', 'autorizar'],
      productos: ['ver', 'editar'],
      inventario: ['ver', 'crear', 'autorizar', 'reportes'],
      pos_ventas: ['ver', 'crear', 'autorizar', 'anular', 'reportes'],
      facturacion_sunat: ['ver', 'crear', 'anular'],
      reportes: ['ver', 'reportes'],
    },
  },
  {
    id: 'cajero',
    name: 'Cajero',
    description: 'Operación de punto de venta, cobros multi-método, apertura y cierre de caja asignada.',
    isSystem: true,
    isActive: true,
    permissions: {
      pos_ventas: ['ver', 'crear'],
    },
  },
  {
    id: 'vendedor',
    name: 'Vendedor',
    description: 'Consulta de catálogo, precios y disponibilidad por sede; preparación de pedidos para caja.',
    isSystem: true,
    isActive: true,
    permissions: {
      productos: ['ver'],
      inventario: ['ver'],
      pos_ventas: ['ver', 'crear'],
    },
  },
  {
    id: 'almacenero',
    name: 'Almacenero',
    description: 'Recepción de mercadería, conteos físicos, ajustes solicitados y despacho de transferencias.',
    isSystem: true,
    isActive: true,
    permissions: {
      productos: ['ver', 'editar'],
      inventario: ['ver', 'crear', 'editar', 'exportar', 'reportes'],
      compras: ['ver', 'editar'],
    },
  },
  {
    id: 'administrativo',
    name: 'Personal Administrativo',
    description: 'Gestión de compras, proveedores, costos de importación, comprobantes SUNAT y reportes.',
    isSystem: true,
    isActive: true,
    permissions: {
      panel_admin: ['ver', 'reportes'],
      productos: ['ver', 'crear', 'editar', 'exportar'],
      inventario: ['ver', 'exportar', 'reportes'],
      compras: ['ver', 'crear', 'editar', 'exportar', 'reportes'],
      facturacion_sunat: ['ver', 'crear', 'exportar', 'reportes'],
      reportes: ['ver', 'exportar', 'reportes'],
    },
  },
  {
    id: 'contador',
    name: 'Contador',
    description: 'Acceso de solo lectura y exportación contable a Ventas, Compras, Facturación SUNAT y Reportes PLE sin operar caja POS.',
    isSystem: true,
    isActive: true,
    permissions: {
      panel_admin: ['ver'],
      productos: ['ver', 'exportar'],
      inventario: ['ver', 'exportar'],
      pos_ventas: ['ver', 'exportar'],
      compras: ['ver', 'exportar'],
      facturacion_sunat: ['ver', 'exportar'],
      reportes: ['ver', 'exportar', 'reportes'],
    },
  },
];

export const INTERNAL_AUTH_DOMAIN = 'erp-valladares.app';
export const INITIAL_ADMIN_USERNAME = 'admin';
export const BOOTSTRAPPED_ADMIN_EMAIL = `${INITIAL_ADMIN_USERNAME}@${INTERNAL_AUTH_DOMAIN}`;
export const OWNER_ADMIN_EMAIL = 'zonik202004@gmail.com';

// ============================================================
// ETAPA 5 & 6: PACKS, COMPRAS, IMPORTACIONES, SUNAT E INTERFAZ
// ============================================================

export interface ProductPackItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
}

export interface ProductPack {
  id: string;
  code: string;
  name: string;
  description: string;
  items: ProductPackItem[];
  packPrice: number;
  wholesalePackPrice: number;
  isGlobal: boolean;
  exclusiveBranchCode: string;
  isActive: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type SupplierDocType = 'ruc' | 'dni' | 'extranjero';

export interface Supplier {
  id: string;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type PurchaseOrderStatus = 'pendiente' | 'aprobada' | 'recibida' | 'anulada';

export interface PurchaseOrderItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  estimatedUnitCostPen: number;
}

export interface PurchaseOrder {
  id: string;
  code: string;
  supplierId: string;
  supplierName: string;
  branchId: string;
  branchCode: string;
  warehouseId: string;
  warehouseCode: string;
  status: PurchaseOrderStatus;
  items: PurchaseOrderItem[];
  totalEstimatedPen: number;
  notes: string;
  createdByUid: string;
  createdByName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PurchaseExtraCost {
  label: string;
  amountPen: number;
}

export interface PurchaseItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unitInvoiceCostOriginal: number;
  unitInvoiceCostPen: number;
  proratedExtraPerUnitPen: number;
  landedUnitCostPen: number;
  lineTotalPen: number;
  salePricePen?: number;
}

export interface PurchaseRecord {
  id: string;
  code: string;
  supplierId: string;
  supplierDocNumber: string;
  supplierName: string;
  branchId: string;
  branchCode: string;
  warehouseId: string;
  warehouseCode: string;
  purchaseType: 'nacional' | 'importacion';
  documentType: 'factura' | 'invoice' | 'boleta' | 'dua';
  documentNumber: string;
  currency: 'PEN' | 'USD';
  exchangeRate: number;
  prorationMethod: 'valor' | 'cantidad';
  extraCosts: PurchaseExtraCost[];
  items: PurchaseItem[];
  subtotalGoodsPen: number;
  extraCostsTotalPen: number;
  totalLandedPen: number;
  orderId: string;
  status: 'confirmada' | 'anulada';
  voidReason?: string;
  voidedByUid?: string;
  voidedByName?: string;
  notes: string;
  actorUid: string;
  actorName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SupplierReturnItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unitCostPen: number;
}

export interface SupplierReturn {
  id: string;
  code: string;
  purchaseId: string;
  purchaseCode: string;
  supplierId: string;
  supplierName: string;
  branchId: string;
  branchCode: string;
  warehouseId: string;
  warehouseCode: string;
  items: SupplierReturnItem[];
  totalPen: number;
  reason: string;
  actorUid: string;
  actorName: string;
  createdAt?: Timestamp | null;
}

export type SunatPseProvider =
  | 'sunat_beta'
  | 'sunat_prod'
  | 'nubefact_sandbox'
  | 'nubefact_prod'
  | 'interno';
export type SunatPseStatus =
  | 'pending_send'
  | 'sent_accepted'
  | 'observed'
  | 'rejected'
  | 'voided_communicated';

export const SUNAT_DOC_STATUS_LABELS: Record<SunatPseStatus, string> = {
  pending_send: 'Pendiente envío',
  sent_accepted: 'Aceptado SUNAT',
  observed: 'Observado',
  rejected: 'Rechazado',
  voided_communicated: 'Comunicado Baja',
};

export interface SunatDocumentRecord {
  id: string;
  saleId: string;
  branchId: string;
  branchCode: string;
  documentType: 'boleta' | 'factura' | 'nota_credito';
  series: string;
  correlative: number;
  fullNumber: string;
  customerDocType: string;
  customerDocNumber: string;
  customerName: string;
  total: number;
  taxTotal: number;
  pseProvider: SunatPseProvider;
  pseStatus: SunatPseStatus;
  pseMessage: string;
  pseHash: string;
  psePayloadJson: string;
  pdfUrl?: string;
  xmlUrl?: string;
  cdrUrl?: string;
  payloadUrl?: string;
  qrCodeString?: string;
  xmlBase64?: string;
  cdrBase64?: string;
  sunatCode?: string;
  emitterRuc?: string;
  emitterBusinessName?: string;
  relatedFullNumber: string;
  creditNoteReason: string;
  restocked: boolean;
  actorUid: string;
  actorName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type TicketTemplateId = 'classic' | 'modern' | 'compact' | 'detailed';
export type TicketPaperSize = '80mm' | '58mm' | 'a4';

export interface CompanySettings {
  ruc: string;
  businessName: string;
  tradeName: string;
  fiscalAddress: string;
  phone: string;
  email: string;
  ticketFooter: string;
  logoUrl: string;
  ticketTemplate?: TicketTemplateId;
  ticketPaperSize?: TicketPaperSize;
  cardSurchargeEnabled?: boolean;
  cardSurchargePercent?: number;
  allowNegativeStock?: boolean;
  maxDiscountWithoutPinPercent?: number;
  autoPrintReceiptOnSale?: boolean;
  allowManualUnitPriceEditInPos?: boolean;
  defaultPosDocumentType?: 'ticket' | 'boleta' | 'factura';
  pseProvider: SunatPseProvider;
  pseMode: 'sandbox' | 'produccion';
  pseEndpointUrl: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export function normalizeDefaultPosDocumentType(raw: unknown): 'ticket' | 'boleta' | 'factura' {
  const clean = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (clean === 'boleta' || clean === 'factura' || clean === 'ticket') {
    return clean;
  }
  return 'ticket';
}

export type UiAccentColor =
  | 'slate'
  | 'emerald'
  | 'blue'
  | 'indigo'
  | 'rose'
  | 'amber'
  | 'custom';
export type UiSidebarTheme = 'white' | 'soft_gray' | 'dark_slate' | 'glass_blur';
export type UiThemeMode = 'light' | 'dark' | 'auto';
export type UiCardStyle = 'pure_white' | 'soft_gray' | 'high_contrast' | 'accent_tint';
export type UiDensity = 'compact' | 'standard' | 'comfortable';
export type UiFontScale = 'normal' | 'large';
export type UiBorderRadius = 'sharp' | 'standard' | 'rounded';
export type UiPosGridColumns = 'auto' | '3' | '4' | '5' | '6';
export type UiPosCardSize = 'compact' | 'standard' | 'large';
export type UiPosTotalAnimation = 'combo' | 'counter' | 'floating_delta' | 'pulse_box';
export type UiPosTotalAnimationTarget = 'total' | 'cobrar_button' | 'both';
export type UiLoginDesign = 'glass_blur' | 'split_photo' | 'dark_aurora';
export type UiLoginWelcomeAnimation = 'typing' | 'fade_up' | 'word_reveal' | 'glow_slide';

export interface UiPreferences {
  accentColor: UiAccentColor;
  customAccentHex?: string;
  darkSidebarHoverHex?: string;
  sidebarTheme: UiSidebarTheme;
  sidebarBlurPx?: number;
  sidebarTransparency?: number;
  themeMode?: UiThemeMode;
  cardStyle?: UiCardStyle;
  interactiveHoverEffects?: boolean;
  density: UiDensity;
  fontScale: UiFontScale;
  borderRadius: UiBorderRadius;
  brandSubtitle: string;
  showClockLima: boolean;
  posGridColumns: UiPosGridColumns;
  posCardSize: UiPosCardSize;
  posTotalAnimation?: UiPosTotalAnimation;
  posTotalAnimationTarget?: UiPosTotalAnimationTarget;
  posDesignConfig?: PosDeviceDesignConfig;
  loginDesign?: UiLoginDesign;
  loginImageGlassUrl?: string;
  loginImageSplitUrl?: string;
  loginImageDarkUrl?: string;
  loginWelcomeEnabled?: boolean;
  loginWelcomeText?: string;
  loginWelcomeDynamicGreeting?: boolean;
  loginWelcomeAnimation?: UiLoginWelcomeAnimation;
  loginSupportText?: string;
  sleepPosEnabled?: boolean;
  sleepPosMinutes?: number;
  sleepAdminEnabled?: boolean;
  sleepAdminMinutes?: number;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export const DEFAULT_UI_PREFERENCES: Omit<UiPreferences, 'updatedByUid' | 'updatedAt'> = {
  accentColor: 'slate',
  customAccentHex: '#2563eb',
  darkSidebarHoverHex: '#1e293b',
  sidebarTheme: 'white',
  sidebarBlurPx: 16,
  sidebarTransparency: 35,
  themeMode: 'light',
  cardStyle: 'pure_white',
  interactiveHoverEffects: true,
  density: 'standard',
  fontScale: 'normal',
  borderRadius: 'standard',
  brandSubtitle: 'Plataforma Comercial Multi-Sede',
  showClockLima: true,
  posGridColumns: 'auto',
  posCardSize: 'large',
  posTotalAnimation: 'combo',
  posTotalAnimationTarget: 'total',
  posDesignConfig: { ...DEFAULT_POS_DEVICE_DESIGN },
  loginDesign: 'glass_blur',
  loginImageGlassUrl: '',
  loginImageSplitUrl: '',
  loginImageDarkUrl: '',
  loginWelcomeEnabled: true,
  loginWelcomeText: 'Hola, es un gusto verte de nuevo',
  loginWelcomeDynamicGreeting: true,
  loginWelcomeAnimation: 'typing',
  loginSupportText: 'Soporte técnico: Administración General',
  sleepPosEnabled: true,
  sleepPosMinutes: 15,
  sleepAdminEnabled: true,
  sleepAdminMinutes: 15,
};

export const DEFAULT_COMPANY_SETTINGS: Omit<CompanySettings, 'updatedByUid' | 'updatedAt'> = {
  ruc: '20613593692',
  businessName: 'IMPORTACIONES VERONICA VALLADARES S.A.C.',
  tradeName: 'Importaciones Verónica Valladares',
  fiscalAddress: 'AV. GRAU NRO. 273 LIMA - HUAURA - HUACHO',
  phone: '',
  email: 'ventas@importacionesvalladares.pe',
  ticketFooter: 'Gracias por su compra. Conserve su comprobante para cambios dentro de 7 días.',
  logoUrl: '',
  ticketTemplate: 'classic',
  ticketPaperSize: '80mm',
  cardSurchargeEnabled: true,
  cardSurchargePercent: 5,
  allowNegativeStock: false,
  maxDiscountWithoutPinPercent: 0,
  autoPrintReceiptOnSale: false,
  allowManualUnitPriceEditInPos: false,
  defaultPosDocumentType: 'ticket',
  pseProvider: 'sunat_beta',
  pseMode: 'sandbox',
  pseEndpointUrl: 'https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService',
};

export interface BranchFiscalPreset {
  code: string;
  name: string;
  ruc: string;
  businessName: string;
  tradeName: string;
  fiscalAddress: string;
  ubigeo: string;
  department: string;
  province: string;
  district: string;
  sunatEstablishmentCode: string;
}

export const MULTI_RUC_BRANCH_PRESETS: BranchFiscalPreset[] = [
  {
    code: 'SEDE-01',
    name: 'Sede Principal — Verónica Valladares S.A.C.',
    ruc: '20613593692',
    businessName: 'IMPORTACIONES VERONICA VALLADARES S.A.C.',
    tradeName: 'Importaciones Verónica Valladares',
    fiscalAddress: 'AV. GRAU NRO. 273 LIMA - HUAURA - HUACHO',
    ubigeo: '150801',
    department: 'LIMA',
    province: 'HUAURA',
    district: 'HUACHO',
    sunatEstablishmentCode: '0000',
  },
  {
    code: 'SEDE-02',
    name: 'Sede 2 — Inversiones Greitmy E.I.R.L.',
    ruc: '20616332920',
    businessName: 'INVERSIONES Y SERVICIOS GREITMY E.I.R.L.',
    tradeName: 'Inversiones y Servicios Greitmy',
    fiscalAddress: 'AV. GRAU NRO. 273 LIMA - HUAURA - HUACHO',
    ubigeo: '150801',
    department: 'LIMA',
    province: 'HUAURA',
    district: 'HUACHO',
    sunatEstablishmentCode: '0000',
  },
];

export interface ResolvedFiscalCompany extends CompanySettings {
  ubigeo: string;
  department: string;
  province: string;
  district: string;
  establishmentCode: string;
  ticketTemplate: TicketTemplateId;
  ticketPaperSize: TicketPaperSize;
}

export function resolveBranchFiscalCompany(
  branch: Branch | null | undefined,
  globalCompany: CompanySettings
): ResolvedFiscalCompany {
  const branchRuc = (branch?.ruc || '').replace(/\D/g, '');
  const hasValidBranchRuc = /^\d{11}$/.test(branchRuc);
  const businessName = (branch?.businessName || '').trim() || globalCompany.businessName;
  const tradeName =
    (branch?.tradeName || '').trim() ||
    (branch?.businessName || '').trim() ||
    globalCompany.tradeName ||
    businessName;
  const fiscalAddress =
    (branch?.fiscalAddress || '').trim() ||
    (branch?.address || '').trim() ||
    globalCompany.fiscalAddress;

  return {
    ...globalCompany,
    ruc: hasValidBranchRuc ? branchRuc : globalCompany.ruc,
    businessName,
    tradeName,
    fiscalAddress,
    phone: (branch?.phone || '').trim() || globalCompany.phone,
    email: (branch?.email || '').trim() || globalCompany.email,
    ticketFooter:
      branch?.ticketFooter !== undefined ? branch.ticketFooter : globalCompany.ticketFooter,
    logoUrl: (branch?.logoUrl || '').trim() || globalCompany.logoUrl || '',
    ticketTemplate: branch?.ticketTemplate || globalCompany.ticketTemplate || 'classic',
    ticketPaperSize: branch?.ticketPaperSize || globalCompany.ticketPaperSize || '80mm',
    cardSurchargeEnabled:
      typeof branch?.cardSurchargeEnabled === 'boolean'
        ? branch.cardSurchargeEnabled
        : globalCompany.cardSurchargeEnabled !== false,
    cardSurchargePercent:
      typeof branch?.cardSurchargePercent === 'number' && Number.isFinite(branch.cardSurchargePercent)
        ? Math.min(25, Math.max(0, branch.cardSurchargePercent))
        : typeof globalCompany.cardSurchargePercent === 'number' &&
            Number.isFinite(globalCompany.cardSurchargePercent)
          ? Math.min(25, Math.max(0, globalCompany.cardSurchargePercent))
          : 5,
    allowNegativeStock: Boolean(globalCompany.allowNegativeStock),
    maxDiscountWithoutPinPercent:
      typeof globalCompany.maxDiscountWithoutPinPercent === 'number' &&
      Number.isFinite(globalCompany.maxDiscountWithoutPinPercent)
        ? Math.min(100, Math.max(0, globalCompany.maxDiscountWithoutPinPercent))
        : 0,
    autoPrintReceiptOnSale: Boolean(globalCompany.autoPrintReceiptOnSale),
    allowManualUnitPriceEditInPos: Boolean(globalCompany.allowManualUnitPriceEditInPos),
    defaultPosDocumentType: normalizeDefaultPosDocumentType(globalCompany.defaultPosDocumentType),
    ubigeo: (branch?.ubigeo || '').replace(/\D/g, '').slice(0, 6) || '150801',
    department: (branch?.department || '').trim().toUpperCase() || 'LIMA',
    province: (branch?.province || '').trim().toUpperCase() || 'HUAURA',
    district: (branch?.district || '').trim().toUpperCase() || 'HUACHO',
    establishmentCode: (branch?.sunatEstablishmentCode || '').trim() || '0000',
  };
}

export type DiscountRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'used';

export interface DiscountRequest {
  id: string;
  branchId: string;
  branchCode: string;
  registerId: string;
  registerCode: string;
  requesterUid: string;
  requesterName: string;
  subtotal: number;
  lineDiscountTotal: number;
  globalDiscountAmount: number;
  requestedDiscountTotal: number;
  requestedDiscountPct: number;
  reason: string;
  itemsSummary: string;
  itemCount: number;
  status: DiscountRequestStatus;
  expiresAtMs: number;
  approvedMaxDiscount: number;
  respondedByUid: string;
  respondedByName: string;
  responseNote: string;
  usedSaleId: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}



