/**
 * Especificación de pruebas de seguridad (Dirty Dozen + Etapa 4.5) para Firestore Rules.
 * Define los vectores adversariales verificados por las reglas en firestore.rules
 * y comprobados de forma automatizada desde scripts/verify-security.ts.
 */

export interface SecurityVector {
  id: string;
  title: string;
  collection: string;
  operation: 'create' | 'update' | 'delete' | 'get' | 'list';
  expected: 'PERMISSION_DENIED';
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_VECTORS: SecurityVector[] = [
  {
    id: 'DD-01',
    title: 'Escalamiento de privilegios en creación de perfil',
    collection: 'users/cajero_uid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { roleId: 'admin_general', isSuperAdmin: true, status: 'active' },
  },
  {
    id: 'DD-02',
    title: 'Auto-reactivación de cuenta bloqueada',
    collection: 'users/blocked_uid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'active' },
  },
  {
    id: 'DD-03',
    title: 'Shadow update con campo fantasma en usuario',
    collection: 'users/cajero_uid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { bypassAudit: true },
  },
  {
    id: 'DD-04',
    title: 'Suplantación de actorUid en bitácora de auditoría',
    collection: 'audit_logs/log_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { actorUid: 'admin_uid_ajeno', action: 'void_sale' },
  },
  {
    id: 'DD-05',
    title: 'Alteración o eliminación de registro de auditoría',
    collection: 'audit_logs/log_001',
    operation: 'delete',
    expected: 'PERMISSION_DENIED',
    payload: {},
  },
  {
    id: 'DD-06',
    title: 'Lectura cruzada de PII de otro trabajador',
    collection: 'users/otro_uid/private/pii',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: {},
  },
  {
    id: 'DD-07',
    title: 'List scraping de usuarios sin rol administrador',
    collection: 'users',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    payload: {},
  },
  {
    id: 'DD-08',
    title: 'Inyección de ID malformado en roles',
    collection: 'roles/..admin$invalid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { name: 'HackRole' },
  },
  {
    id: 'DD-09',
    title: 'Timestamp manipulado en auditoría',
    collection: 'audit_logs/log_time_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 'DD-10',
    title: 'Payload bomb en branchScope (> 20 sedes)',
    collection: 'users/cajero_uid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { branchScopeCount: 25 },
  },
  {
    id: 'DD-11',
    title: 'Usuario corto inválido o escritura en staff_invites deshabilitada',
    collection: 'staff_invites/legacy_invite',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { username: 'Admin Con Espacios!', roleId: 'admin_general' },
  },
  {
    id: 'DD-12',
    title: 'Revocación cruzada de sesión por no-administrador',
    collection: 'sessions/admin_session_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'revoked' },
  },
];

export const ETAPA_4_5_SECURITY_VECTORS: SecurityVector[] = [
  {
    id: 'E45-01',
    title: 'Cajero sin permiso autorizar intenta registrar o alterar su PIN en supervisor_pins',
    collection: 'supervisor_pins/cajero_uid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'cajero_uid', pinSalt: '0123456789abcdef', pinHash: 'a'.repeat(64), isActive: true },
  },
  {
    id: 'E45-02',
    title: 'Modificación de PIN ajeno o hash SHA-256 malformado en supervisor_pins',
    collection: 'supervisor_pins/encargado_uid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { pinHash: 'not-a-valid-sha256-hex', updatedByUid: 'cajero_uid' },
  },
  {
    id: 'E45-03',
    title: 'Doble reclamo o alteración de montos al reclamar preventa en held_orders',
    collection: 'held_orders/hold_001',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'claimed', total: 0.01, items: [] },
  },
  {
    id: 'E45-04',
    title: 'Suplantación de estado de caja o heartbeat desde usuario sin acceso a esa sede/caja',
    collection: 'cash_registers/CAJA-05',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'disconnected', branchCode: 'SEDE-02' },
  },
  {
    id: 'E45-05',
    title: 'Alteración posterior de venta completada sin permiso pos_ventas:anular',
    collection: 'sales/sale_001',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'completed', total: 1.0, discountTotal: 500 },
  },
];

export const ETAPA_5_6_SECURITY_VECTORS: SecurityVector[] = [
  {
    id: 'E56-01',
    title: 'Cajero sin permiso compras:crear intenta registrar ingreso o alterar costos en purchases',
    collection: 'purchases/pur_unauthorized',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { code: 'CMP-999', branchCode: 'SEDE-01', totalLandedPen: 0.01 },
  },
  {
    id: 'E56-02',
    title: 'Cajero intenta emitir Nota de Crédito SUNAT sin permiso facturacion_sunat:anular',
    collection: 'sunat_documents/nc_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { documentType: 'nota_credito', series: 'FC01', total: 100 },
  },
  {
    id: 'E56-03',
    title: 'Escritura en company_settings fuera de main/ui_preferences o sin permiso panel_admin:editar',
    collection: 'company_settings/arbitrary_doc',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { pseApiSecretToken: 'sk_live_forbidden' },
  },
  {
    id: 'E56-04',
    title: 'Creación o modificación de packs promocionales sin permiso productos:crear',
    collection: 'product_packs/pack_hack',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { code: 'PACK-HACK', packPrice: 0.01 },
  },
  {
    id: 'E56-05',
    title: 'Anulación de compra sin permiso compras:anular o recargo tarjeta fuera de rango',
    collection: 'purchases/pur_001',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'anulada', voidReason: 'Intento sin autorización' },
  },
];


