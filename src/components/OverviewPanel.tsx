import React from 'react';
import { ArrowRight, BarChart3, CheckCircle2, Lock, Monitor, ReceiptText, ShieldCheck, ShoppingBag, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import { formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import {
  BRANCH_SCOPE_OPTIONS,
  ERP_MODULES,
} from '../types/erp.ts';
import type {
  AuditLogEntry,
  Branch,
  CashRegister,
  CashSession,
  ErpRole,
  InventoryBalance,
  Product,
  SaleRecord,
  UserProfile,
  UserSession,
  Warehouse,
} from '../types/erp.ts';

interface OverviewPanelProps {
  users: UserProfile[];
  roles: ErpRole[];
  sessions: UserSession[];
  auditLogs: AuditLogEntry[];
  branches: Branch[];
  warehouses: Warehouse[];
  registers: CashRegister[];
  products: Product[];
  balances: InventoryBalance[];
  sales: SaleRecord[];
  cashSessions: CashSession[];
  onNavigate: (
    tab:
      | 'overview'
      | 'pos'
      | 'sales_cash'
      | 'catalog'
      | 'inventory'
      | 'compras'
      | 'reports'
      | 'admin_hub'
      | 'settings',
    adminSubTab?: 'branches' | 'users' | 'roles' | 'sessions' | 'audit' | 'rbac'
  ) => void;
}

const ROADMAP_STAGES = [
  { num: '01', title: 'Base de datos, autenticación, roles y auditoría', status: 'Completada' },
  { num: '02', title: 'Sedes, almacenes, cajas y series documentales', status: 'Completada' },
  { num: '03', title: 'Catálogo central, precios por sede e inventario', status: 'Completada' },
  { num: '04', title: 'Punto de Venta (POS), caja y endurecimiento RBAC', status: 'Completada' },
  { num: '05', title: 'Compras nacionales, prorrateo, packs y PSE SUNAT', status: 'Completada' },
  { num: '06', title: 'Reportes gerenciales, personalización y 9 módulos', status: 'Activa' },
];

export function OverviewPanel({
  users,
  roles,
  sessions,
  auditLogs,
  branches,
  warehouses,
  registers,
  products,
  balances,
  sales,
  cashSessions,
  onNavigate,
}: OverviewPanelProps) {
  const { profile, role, can } = useAuth();
  const { companySettings, accent, radiusClass } = useUiSettings();

  const activeUsersCount = users.filter((u) => u.status === 'active').length;
  const blockedOrInactiveCount = users.filter((u) => u.status !== 'active').length;
  const activeSessionsCount = sessions.filter((s) => s.status === 'active').length;
  const deniedAuditCount = auditLogs.filter((a) => a.result === 'denied').length;
  const activeProductsCount = products.filter((p) => p.isActive).length;
  const lowStockCount = balances.filter((b) => b.quantity <= b.minStock).length;

  const completedSales = sales.filter((s) => s.status === 'completed');
  const totalSalesAmount = completedSales.reduce((acc, s) => acc + s.total, 0);
  const openCashShifts = cashSessions.filter((c) => c.status === 'open').length;

  const branchLabels = (profile?.branchScope ?? [])
    .map((code) => BRANCH_SCOPE_OPTIONS.find((b) => b.code === code)?.label ?? code)
    .join(' · ');

  return (
    <div className="space-y-8">
      {/* Encabezado de sección */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">{companySettings.tradeName} · RUC {companySettings.ruc}</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900 text-balance">
            Operación Comercial, Punto de Venta y Control Multi-Sede
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {(profile?.isSuperAdmin || can('pos_ventas', 'crear')) && (
            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${accent.primaryBtn}`}
            >
              <Monitor className="w-4 h-4" />
              Abrir Punto de Venta
            </button>
          )}
          {(profile?.isSuperAdmin || can('pos_ventas', 'ver')) && (
            <button
              type="button"
              onClick={() => onNavigate('sales_cash')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ReceiptText className="w-4 h-4" />
              Ventas y SUNAT
            </button>
          )}
          {(profile?.isSuperAdmin || can('compras', 'ver')) && (
            <button
              type="button"
              onClick={() => onNavigate('compras')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-4 h-4" />
              Compras
            </button>
          )}
          {(profile?.isSuperAdmin || can('reportes', 'ver')) && (
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <BarChart3 className="w-4 h-4" />
              Reportes
            </button>
          )}
          {can('usuarios_roles', 'crear') && (
            <button
              type="button"
              onClick={() => onNavigate('admin_hub', 'users')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Users className="w-4 h-4" />
              Personal
            </button>
          )}
        </div>
      </div>

      {/* Franja de KPIs reales */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className={`bg-white border border-slate-200 ${radiusClass} p-5`}>
          <p className="text-xs font-medium text-slate-500">Ventas POS vigentes</p>
          <p className="mt-2 text-3xl font-semibold text-slate-900 tabular-nums font-mono">
            {formatPEN(totalSalesAmount)}
          </p>
          <p className="mt-2 text-xs text-slate-500 tabular-nums">
            {completedSales.length} operaciones · {openCashShifts} cajas abiertas ahora
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Catálogo y sedes</p>
          <p className="mt-2 text-3xl font-semibold text-slate-900 tabular-nums font-mono">
            {activeProductsCount}
          </p>
          <p className="mt-2 text-xs text-slate-500 tabular-nums">
            {lowStockCount} alertas stock · {branches.filter((b) => b.isActive).length} sedes ·{' '}
            {registers.filter((r) => r.isActive).length} cajas
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Trabajadores y sesiones</p>
          <p className="mt-2 text-3xl font-semibold text-slate-900 tabular-nums font-mono">
            {profile?.isSuperAdmin ? activeUsersCount : 1} · {activeSessionsCount}
          </p>
          <p className="mt-2 text-xs text-slate-500 tabular-nums">
            {profile?.isSuperAdmin
              ? `${blockedOrInactiveCount} inactivos o bloqueados · ${roles.length} roles`
              : `${warehouses.filter((w) => w.isActive).length} almacenes · ${roles.length} roles`}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Eventos auditados</p>
          <p className="mt-2 text-3xl font-semibold text-slate-900 tabular-nums font-mono">
            {auditLogs.length}
          </p>
          <p className="mt-2 text-xs text-slate-500 tabular-nums">
            {deniedAuditCount} intentos denegados registrados
          </p>
        </div>
      </div>

      {/* Perfil activo y alcance operativo */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Tu sesión y alcance autorizado</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Permisos evaluados en tiempo real contra la base de datos y reglas de seguridad.
              </p>
            </div>
            <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
          </div>

          <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-slate-500">Trabajador</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{profile?.fullName}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Usuario / Rol</dt>
              <dd className="mt-0.5 font-medium text-slate-900">
                <span className="font-mono text-xs text-slate-700">{profile?.username}</span>
                <span className="mx-1.5 text-slate-300">·</span>
                <span>{role?.name ?? profile?.roleName}</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Sedes autorizadas</dt>
              <dd className="mt-0.5 text-slate-800">{branchLabels || 'Sin sedes asignadas'}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Cajas autorizadas</dt>
              <dd className="mt-0.5 font-mono text-xs text-slate-800">
                {profile?.registerScope.join(' · ') || '—'}
              </dd>
            </div>
          </dl>

          <div className="mt-6 pt-5 border-t border-slate-100">
            <p className="text-xs font-medium text-slate-500 mb-3">Módulos habilitados para tu rol</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ERP_MODULES.map((mod) => {
                const actions = profile?.isSuperAdmin
                  ? ['Acceso total']
                  : (role?.permissions[mod.id] ?? []);
                const enabled = actions.length > 0;
                return (
                  <div
                    key={mod.id}
                    className="flex items-center justify-between py-2 px-3 rounded-md border border-slate-100 bg-slate-50/70 text-xs"
                  >
                    <span className={enabled ? 'font-medium text-slate-800' : 'text-slate-400'}>
                      {mod.label}
                    </span>
                    <span className={enabled ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                      {enabled ? (profile?.isSuperAdmin ? 'Total' : `${actions.length} perm.`) : 'Restringido'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bitácora reciente y ruta por etapas */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-base font-semibold text-slate-900">Últimos eventos auditados</h2>
              <button
                type="button"
                onClick={() => onNavigate('admin_hub', 'audit')}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
              >
                Ver bitácora
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {auditLogs.length === 0 ? (
              <p className="py-6 text-xs text-slate-500">Aún no hay eventos registrados.</p>
            ) : (
              <ul className="divide-y divide-slate-100 mt-2">
                {auditLogs.slice(0, 5).map((log) => (
                  <li key={log.id} className="py-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900 truncate">{log.summary}</span>
                      <span
                        className={`shrink-0 font-medium ${
                          log.result === 'success'
                            ? 'text-emerald-700'
                            : log.result === 'denied'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {log.result === 'success' ? 'Exitoso' : log.result === 'denied' ? 'Denegado' : 'Error'}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-500 font-mono tabular-nums">
                      {log.actorName} · {log.action} · {formatLimaDateTime(log.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-base font-semibold text-slate-900">Plan de construcción por etapas</h2>
              <Lock className="w-4 h-4 text-slate-400" />
            </div>
            <ul className="mt-3 space-y-2 text-xs">
              {ROADMAP_STAGES.map((stage) => (
                <li key={stage.num} className="flex items-center justify-between gap-3 py-1">
                  <span className={stage.status === 'Activa' ? 'font-medium text-slate-900' : 'text-slate-600'}>
                    <span className="font-mono text-slate-400 mr-2">{stage.num}.</span>
                    {stage.title}
                  </span>
                  <span
                    className={`shrink-0 inline-flex items-center gap-1 font-medium ${
                      stage.status === 'Completada' || stage.status === 'Activa'
                        ? 'text-emerald-700'
                        : stage.status === 'Siguiente'
                          ? 'text-amber-700'
                          : 'text-slate-400'
                    }`}
                  >
                    {(stage.status === 'Completada' || stage.status === 'Activa') && (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    {stage.status}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
