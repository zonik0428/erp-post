import type {
  ErpActionId,
  ErpModuleId,
  ErpRole,
  ErpSectionGroupId,
  RolePermissionsMap,
  RoleVisibleSectionsMap,
  UserProfile,
} from '../types/erp.ts';

export interface RoleMenuSection {
  id: string;
  label: string;
  description?: string;
  /** Módulos que intervienen en este apartado (solo informativo / ayuda para activar acciones) */
  modules?: ErpModuleId[];
}

export interface RoleMenuItem {
  id:
    | 'overview'
    | 'pos'
    | 'sales_cash'
    | 'catalog'
    | 'inventory'
    | 'compras'
    | 'reports'
    | 'admin_hub'
    | 'settings';
  label: string;
  description: string;
  iconKey:
    | 'overview'
    | 'pos'
    | 'sales_cash'
    | 'catalog'
    | 'inventory'
    | 'compras'
    | 'reports'
    | 'admin_hub'
    | 'settings';
  /** Grupo de apartados guardado en `role.visibleSections[sectionGroup]` */
  sectionGroup?: ErpSectionGroupId;
  /** Módulos de permisos RBAC que controla este elemento del menú */
  moduleIds: ErpModuleId[];
  /** Si es una vista controlada por una acción puntual (ej. Configuración -> panel_admin:editar) */
  requiredAction?: { module: ErpModuleId; action: ErpActionId };
  /** Sub-apartados seleccionables dentro del módulo */
  sections: RoleMenuSection[];
  /** Acciones sugeridas para activar al encender el módulo con el interruptor */
  defaultEnablePermissions?: Partial<Record<ErpModuleId, ErpActionId[]>>;
}

export const ROLE_ACTION_LABELS: Record<ErpActionId, { label: string; hint: string }> = {
  ver: { label: 'Ver', hint: 'Entrar y consultar datos' },
  crear: { label: 'Crear', hint: 'Registrar nuevos datos' },
  editar: { label: 'Editar', hint: 'Modificar registros existentes' },
  desactivar: { label: 'Desactivar', hint: 'Ocultar o dar de baja' },
  autorizar: { label: 'Autorizar', hint: 'Aprobar acciones con control' },
  anular: { label: 'Anular', hint: 'Anular ventas o documentos' },
  exportar: { label: 'Exportar', hint: 'Descargar Excel, CSV o PDF' },
  reportes: { label: 'Reportes', hint: 'Ver indicadores y resúmenes' },
};

export const ROLE_MENU_TREE: RoleMenuItem[] = [
  {
    id: 'overview',
    label: 'Resumen Ejecutivo',
    description: 'KPIs generales y estado en vivo de las sedes',
    iconKey: 'overview',
    moduleIds: ['panel_admin'],
    defaultEnablePermissions: { panel_admin: ['ver'] },
    sections: [],
  },
  {
    id: 'pos',
    label: 'Punto de Venta',
    description: 'Pantalla de cobro rápido y emisión de comprobantes',
    iconKey: 'pos',
    moduleIds: ['pos_ventas'],
    requiredAction: { module: 'pos_ventas', action: 'crear' },
    defaultEnablePermissions: { pos_ventas: ['ver', 'crear'] },
    sections: [],
  },
  {
    id: 'sales_cash',
    label: 'Ventas, Caja y SUNAT',
    description: 'Turnos, historial de ventas, PSE, movimientos y clientes',
    iconKey: 'sales_cash',
    sectionGroup: 'sales_cash',
    moduleIds: ['pos_ventas', 'facturacion_sunat'],
    defaultEnablePermissions: { pos_ventas: ['ver'] },
    sections: [
      { id: 'turnos', label: 'Turnos y Arqueos', description: 'Apertura, cierre y cuadre de caja', modules: ['pos_ventas'] },
      { id: 'ventas', label: 'Historial de Ventas', description: 'Consulta de tickets, boletas y facturas', modules: ['pos_ventas'] },
      { id: 'sunat', label: 'Facturación SUNAT', description: 'Estado PSE, reenvíos, XML/CDR y notas', modules: ['facturacion_sunat'] },
      { id: 'movimientos', label: 'Movimientos de Efectivo', description: 'Ingresos y retiros de caja chica', modules: ['pos_ventas'] },
      { id: 'clientes', label: 'Clientes', description: 'Directorio de clientes y documentos', modules: ['pos_ventas'] },
    ],
  },
  {
    id: 'catalog',
    label: 'Productos, Precios y Packs',
    description: 'Catálogo maestro, tarifas por sede y promociones',
    iconKey: 'catalog',
    sectionGroup: 'catalog',
    moduleIds: ['productos'],
    defaultEnablePermissions: { productos: ['ver'] },
    sections: [
      { id: 'catalog', label: 'Productos', description: 'Lista y ficha de productos' },
      { id: 'packs', label: 'Conjuntos / Packs', description: 'Promociones y combos armados' },
      { id: 'branch_prices', label: 'Precios por Sede', description: 'Tarifas diferenciadas por sucursal' },
      { id: 'taxonomy', label: 'Categorías y Marcas', description: 'Clasificación y atributos' },
      { id: 'history', label: 'Historial de Precios', description: 'Registro de cambios de precio' },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventario y Kárdex',
    description: 'Existencias, movimientos, conteo físico y traslados',
    iconKey: 'inventory',
    sectionGroup: 'inventory',
    moduleIds: ['inventario'],
    defaultEnablePermissions: { inventario: ['ver'] },
    sections: [
      { id: 'stock', label: 'Existencias por Almacén', description: 'Stock actual por sede y almacén' },
      { id: 'kardex', label: 'Movimientos (Kardex)', description: 'Entradas, salidas y ajustes' },
      { id: 'physical_count', label: 'Conteo Físico', description: 'Toma de inventario y regularización' },
      { id: 'transfers', label: 'Transferencias entre Sedes', description: 'Envíos y recepción entre locales' },
    ],
  },
  {
    id: 'compras',
    label: 'Compras',
    description: 'Compras nacionales, órdenes, proveedores y devoluciones',
    iconKey: 'compras',
    sectionGroup: 'compras',
    moduleIds: ['compras'],
    defaultEnablePermissions: { compras: ['ver'] },
    sections: [
      { id: 'purchases', label: 'Registro de Compras', description: 'Facturas y boletas de compra' },
      { id: 'orders', label: 'Órdenes de Compra', description: 'Solicitudes y seguimiento' },
      { id: 'suppliers', label: 'Proveedores', description: 'RUC, contacto y datos comerciales' },
      { id: 'returns', label: 'Devoluciones', description: 'Notas y devoluciones a proveedor' },
    ],
  },
  {
    id: 'reports',
    label: 'Reportes Gerenciales',
    description: 'Estadísticas, márgenes, kárdex valorizado y contabilidad',
    iconKey: 'reports',
    sectionGroup: 'reports',
    moduleIds: ['reportes'],
    defaultEnablePermissions: { reportes: ['ver', 'exportar', 'reportes'] },
    sections: [
      { id: 'profit', label: 'Ventas', description: 'Resumen de ventas y utilidad neta' },
      { id: 'items', label: 'Más y Menos Vendidos', description: 'Ranking y rotación de productos' },
      { id: 'investment', label: 'Inversión y Ganancia', description: 'Capital invertido y margen proyectado' },
      { id: 'purchases_cash', label: 'Cajeros y Compras', description: 'Rendimiento de cajas y compras' },
      { id: 'stock_alerts', label: 'Stock Mínimo y 0', description: 'Alertas de reposición crítica' },
      { id: 'kardex', label: 'Kárdex Valorizado', description: 'Valorización de entradas y salidas' },
      { id: 'accounting', label: 'Contabilidad / Contador', description: 'Libros PLE ventas/compras e IGV' },
      { id: 'sunat_audit', label: 'Validador SUNAT', description: 'Control de correlativos y comprobantes' },
    ],
  },
  {
    id: 'admin_hub',
    label: 'Sedes, Usuarios y Auditoría',
    description: 'Sedes, cajas, cuentas, roles, sesiones y bitácora',
    iconKey: 'admin_hub',
    sectionGroup: 'admin_hub',
    moduleIds: ['sedes_cajas', 'usuarios_roles', 'auditoria'],
    defaultEnablePermissions: { usuarios_roles: ['ver'] },
    sections: [
      { id: 'branches', label: 'Sedes, Almacenes y Cajas', description: 'Estructura física y series', modules: ['sedes_cajas'] },
      { id: 'users', label: 'Usuarios y PIN', description: 'Cuentas del personal y PIN supervisor', modules: ['usuarios_roles'] },
      { id: 'roles', label: 'Roles y Permisos', description: 'Configuración de accesos por rol', modules: ['usuarios_roles'] },
      { id: 'sessions', label: 'Sesiones Activas', description: 'Dispositivos conectados y cierre remoto', modules: ['usuarios_roles', 'auditoria'] },
      { id: 'audit', label: 'Auditoría', description: 'Historial inmutable de acciones', modules: ['auditoria'] },
    ],
  },
  {
    id: 'settings',
    label: 'Configuración e Interfaz',
    description: 'Datos de empresa, conexión SUNAT, almacenamiento y apariencia',
    iconKey: 'settings',
    moduleIds: ['panel_admin'],
    requiredAction: { module: 'panel_admin', action: 'editar' },
    defaultEnablePermissions: { panel_admin: ['ver', 'editar'] },
    sections: [],
  },
];

export const ROLE_MENU_GROUP_SECTIONS: Record<ErpSectionGroupId, RoleMenuSection[]> = {
  sales_cash: ROLE_MENU_TREE.find((i) => i.sectionGroup === 'sales_cash')?.sections ?? [],
  catalog: ROLE_MENU_TREE.find((i) => i.sectionGroup === 'catalog')?.sections ?? [],
  inventory: ROLE_MENU_TREE.find((i) => i.sectionGroup === 'inventory')?.sections ?? [],
  compras: ROLE_MENU_TREE.find((i) => i.sectionGroup === 'compras')?.sections ?? [],
  reports: ROLE_MENU_TREE.find((i) => i.sectionGroup === 'reports')?.sections ?? [],
  admin_hub: ROLE_MENU_TREE.find((i) => i.sectionGroup === 'admin_hub')?.sections ?? [],
};

export interface RoleEditorPreset {
  id: string;
  label: string;
  description: string;
  permissions: RolePermissionsMap;
  visibleSections: RoleVisibleSectionsMap;
}

export const ROLE_EDITOR_PRESETS: RoleEditorPreset[] = [
  {
    id: 'contador_solo',
    label: 'Contador (solo contabilidad)',
    description: 'Únicamente Reportes Gerenciales → Contabilidad / Contador, con exportación.',
    permissions: {
      reportes: ['ver', 'exportar', 'reportes'],
    },
    visibleSections: {
      reports: ['accounting'],
    },
  },
  {
    id: 'cajero_pos',
    label: 'Cajero POS',
    description: 'Punto de Venta + Turnos, Historial de Ventas y Movimientos de su caja.',
    permissions: {
      pos_ventas: ['ver', 'crear'],
    },
    visibleSections: {
      sales_cash: ['turnos', 'ventas', 'movimientos'],
    },
  },
  {
    id: 'almacenero',
    label: 'Almacenero',
    description: 'Productos (solo lectura), Inventario completo y Compras (recepción).',
    permissions: {
      productos: ['ver'],
      inventario: ['ver', 'crear', 'editar', 'exportar', 'reportes'],
      compras: ['ver', 'editar'],
    },
    visibleSections: {
      catalog: ['catalog'],
      compras: ['purchases', 'orders'],
    },
  },
  {
    id: 'supervisor',
    label: 'Supervisor de tienda',
    description: 'Resumen, Caja y SUNAT, Inventario, Productos y Reportes operativos.',
    permissions: {
      panel_admin: ['ver'],
      productos: ['ver', 'editar'],
      inventario: ['ver', 'crear', 'autorizar', 'reportes'],
      pos_ventas: ['ver', 'crear', 'autorizar', 'anular', 'reportes'],
      facturacion_sunat: ['ver', 'crear', 'anular'],
      reportes: ['ver', 'reportes'],
    },
    visibleSections: {
      reports: ['profit', 'items', 'purchases_cash', 'stock_alerts', 'kardex'],
    },
  },
];

/**
 * Compatibilidad hacia atrás:
 * - Si el usuario es SuperAdmin -> siempre true.
 * - Si `role.visibleSections[group]` no está definido (roles antiguos) -> true (se aplican solo permisos de módulo).
 * - Si `role.visibleSections[group]` es un arreglo -> true únicamente si contiene `sectionId`.
 */
export function isSectionVisibleForRole(params: {
  user: UserProfile | null;
  role: ErpRole | null;
  group: ErpSectionGroupId;
  sectionId: string;
}): boolean {
  if (!params.user) return false;
  if (params.user.isSuperAdmin) return true;
  const restrictedList = params.role?.visibleSections?.[params.group];
  if (!Array.isArray(restrictedList)) {
    return true;
  }
  return restrictedList.includes(params.sectionId);
}

/**
 * Verifica si el rol tiene al menos un apartado visible en un grupo (para ocultar el módulo entero en la barra lateral
 * si el administrador desmarcó todos sus apartados).
 */
export function hasAnyVisibleSectionForRole(params: {
  user: UserProfile | null;
  role: ErpRole | null;
  group: ErpSectionGroupId;
}): boolean {
  if (!params.user) return false;
  if (params.user.isSuperAdmin) return true;
  const restrictedList = params.role?.visibleSections?.[params.group];
  if (!Array.isArray(restrictedList)) {
    return true;
  }
  return restrictedList.length > 0;
}

/**
 * Determina si un elemento del menú lateral se mostrará según el mapa de permisos y apartados (para la vista previa del editor).
 */
export function computeSidebarPreview(
  permissions: RolePermissionsMap,
  visibleSections: RoleVisibleSectionsMap
): { id: RoleMenuItem['id']; label: string; iconKey: RoleMenuItem['iconKey']; visibleSections: string[] }[] {
  const has = (mod: ErpModuleId, act: ErpActionId) => Boolean(permissions[mod]?.includes(act));
  const canCreatePos = has('pos_ventas', 'crear');
  const canShowSunatModule =
    has('facturacion_sunat', 'anular') ||
    has('facturacion_sunat', 'exportar') ||
    has('facturacion_sunat', 'reportes') ||
    has('facturacion_sunat', 'autorizar') ||
    has('facturacion_sunat', 'editar') ||
    (!canCreatePos && (has('facturacion_sunat', 'ver') || has('facturacion_sunat', 'crear')));

  const filterSections = (item: RoleMenuItem): string[] => {
    if (!item.sectionGroup) return [];
    const restricted = visibleSections[item.sectionGroup];
    const allowedIds = Array.isArray(restricted) ? restricted : item.sections.map((s) => s.id);
    return item.sections
      .filter((s) => {
        if (!allowedIds.includes(s.id)) return false;
        if (item.sectionGroup === 'sales_cash') {
          if (s.id === 'turnos') {
            return has('pos_ventas', 'ver') || has('pos_ventas', 'crear') || has('pos_ventas', 'autorizar') || has('pos_ventas', 'reportes');
          }
          if (s.id === 'ventas') {
            return has('pos_ventas', 'ver') || has('pos_ventas', 'crear') || has('pos_ventas', 'anular') || has('pos_ventas', 'exportar') || has('pos_ventas', 'reportes') || has('reportes', 'ver');
          }
          if (s.id === 'sunat') return canShowSunatModule;
          if (s.id === 'movimientos') {
            return canCreatePos || has('pos_ventas', 'autorizar') || has('pos_ventas', 'reportes') || has('reportes', 'ver');
          }
          if (s.id === 'clientes') {
            return has('pos_ventas', 'editar') || has('pos_ventas', 'autorizar') || has('pos_ventas', 'reportes') || has('reportes', 'ver');
          }
        }
        if (item.sectionGroup === 'admin_hub') {
          if (s.id === 'branches') return has('sedes_cajas', 'ver');
          if (s.id === 'users' || s.id === 'roles') return has('usuarios_roles', 'ver');
          if (s.id === 'sessions') return has('usuarios_roles', 'ver') || has('auditoria', 'ver');
          if (s.id === 'audit') return has('auditoria', 'ver');
        }
        return true;
      })
      .map((s) => s.label);
  };

  const result: { id: RoleMenuItem['id']; label: string; iconKey: RoleMenuItem['iconKey']; visibleSections: string[] }[] = [];

  for (const item of ROLE_MENU_TREE) {
    let visible = false;
    if (item.id === 'overview') {
      visible = has('panel_admin', 'ver') || has('panel_admin', 'reportes');
    } else if (item.id === 'pos') {
      visible = canCreatePos;
    } else if (item.id === 'sales_cash') {
      visible =
        has('pos_ventas', 'ver') ||
        has('pos_ventas', 'crear') ||
        has('pos_ventas', 'anular') ||
        has('pos_ventas', 'exportar') ||
        has('pos_ventas', 'reportes') ||
        canShowSunatModule;
    } else if (item.id === 'catalog') {
      visible = has('productos', 'ver');
    } else if (item.id === 'inventory') {
      visible = has('inventario', 'ver');
    } else if (item.id === 'compras') {
      visible = has('compras', 'ver');
    } else if (item.id === 'reports') {
      visible = has('reportes', 'ver');
    } else if (item.id === 'admin_hub') {
      visible = has('sedes_cajas', 'ver') || has('usuarios_roles', 'ver') || has('auditoria', 'ver');
    } else if (item.id === 'settings') {
      visible = has('panel_admin', 'editar');
    }

    if (!visible) continue;
    if (item.sectionGroup) {
      const secs = filterSections(item);
      if (secs.length === 0) continue;
      result.push({
        id: item.id,
        label: item.id === 'sales_cash' && !canShowSunatModule ? 'Mis Cajas y Ventas' : item.label,
        iconKey: item.iconKey,
        visibleSections: secs,
      });
    } else {
      result.push({
        id: item.id,
        label: item.label,
        iconKey: item.iconKey,
        visibleSections: [],
      });
    }
  }

  return result;
}
