import React, { useMemo, useState } from 'react';
import { ArrowRight, BarChart3, CheckCircle2, Lock, Monitor, ReceiptText, ShieldCheck, ShoppingBag, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import { formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import {
  BRANCH_SCOPE_OPTIONS,
  ERP_MODULES,
  MULTI_RUC_BRANCH_PRESETS,
  PAYMENT_METHOD_OPTIONS,
  resolveBranchFiscalCompany,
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
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);

  const activeUsersCount = users.filter((u) => u.status === 'active').length;
  const blockedOrInactiveCount = users.filter((u) => u.status !== 'active').length;
  const activeSessionsCount = sessions.filter((s) => s.status === 'active').length;
  const deniedAuditCount = auditLogs.filter((a) => a.result === 'denied').length;
  const activeProductsCount = products.filter((p) => p.isActive).length;
  const lowStockCount = balances.filter((b) => b.quantity <= b.minStock).length;

  const completedSales = useMemo(() => sales.filter((s) => s.status === 'completed'), [sales]);
  const totalSalesAmount = useMemo(
    () => completedSales.reduce((acc, s) => acc + s.total, 0),
    [completedSales]
  );
  const openCashShifts = cashSessions.filter((c) => c.status === 'open').length;

  const branchLabels = (profile?.branchScope ?? [])
    .map((code) => BRANCH_SCOPE_OPTIONS.find((b) => b.code === code)?.label ?? code)
    .join(' · ');

  // Analítica ligera en memoria para gráficos SVG nativos (sin librerías externas)
  const last7DaysSeries = useMemo(() => {
    const limaFormatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const labelFormatter = new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      weekday: 'short',
      day: '2-digit',
    });

    const days: { key: string; label: string; fullDate: string; total: number; count: number }[] = [];
    const now = Date.now();
    for (let offset = 6; offset >= 0; offset--) {
      const dt = new Date(now - offset * 86400000);
      const key = limaFormatter.format(dt);
      const rawLabel = labelFormatter.format(dt).replace('.', '');
      days.push({
        key,
        label: rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1),
        fullDate: key,
        total: 0,
        count: 0,
      });
    }

    const dayMap = new Map(days.map((d) => [d.key, d]));
    for (const sale of completedSales) {
      const saleDate = sale.createdAt?.toDate ? sale.createdAt.toDate() : null;
      if (!saleDate) continue;
      const bucket = dayMap.get(limaFormatter.format(saleDate));
      if (bucket) {
        bucket.total += sale.total;
        bucket.count += 1;
      }
    }
    return days;
  }, [completedSales]);

  const last7DaysTotal = useMemo(
    () => last7DaysSeries.reduce((sum, d) => sum + d.total, 0),
    [last7DaysSeries]
  );
  const maxDailySale = useMemo(
    () => Math.max(1, ...last7DaysSeries.map((d) => d.total)),
    [last7DaysSeries]
  );

  const branchBreakdown = useMemo(() => {
    const grouped = new Map<
      string,
      { branchCode: string; businessName: string; ruc: string; total: number; count: number }
    >();

    for (const sale of completedSales) {
      const branch = branches.find((b) => b.code === sale.branchCode) ?? null;
      const preset = MULTI_RUC_BRANCH_PRESETS.find((p) => p.code === sale.branchCode);
      const fiscal = resolveBranchFiscalCompany(branch, companySettings);
      const businessName =
        sale.emitterBusinessName ||
        branch?.businessName ||
        preset?.businessName ||
        fiscal.businessName ||
        sale.branchCode;
      const ruc = sale.emitterRuc || branch?.ruc || preset?.ruc || fiscal.ruc || '';

      const existing = grouped.get(sale.branchCode);
      if (existing) {
        existing.total += sale.total;
        existing.count += 1;
      } else {
        grouped.set(sale.branchCode, {
          branchCode: sale.branchCode,
          businessName,
          ruc,
          total: sale.total,
          count: 1,
        });
      }
    }

    return Array.from(grouped.values()).sort((a, b) => b.total - a.total);
  }, [completedSales, branches, companySettings]);

  const paymentBreakdown = useMemo(() => {
    const totals = new Map<string, number>();
    for (const sale of completedSales) {
      if (Array.isArray(sale.payments) && sale.payments.length > 0) {
        for (const pay of sale.payments) {
          totals.set(pay.method, (totals.get(pay.method) || 0) + pay.amount);
        }
      }
      if (sale.advanceDepositAmount && sale.advanceDepositAmount > 0 && sale.advanceDepositMethod) {
        totals.set(
          sale.advanceDepositMethod,
          (totals.get(sale.advanceDepositMethod) || 0) + sale.advanceDepositAmount
        );
      }
    }
    return Array.from(totals.entries())
      .map(([method, total]) => ({
        method,
        label: PAYMENT_METHOD_OPTIONS.find((p) => p.id === method)?.label || method,
        total,
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 4);
  }, [completedSales]);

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
          {(profile?.isSuperAdmin || can('pos_ventas', 'ver') || can('facturacion_sunat', 'ver')) && (
            <button
              type="button"
              onClick={() => onNavigate('sales_cash')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ReceiptText className="w-4 h-4" />
              Ventas y Caja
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
          {(profile?.isSuperAdmin || can('usuarios_roles', 'crear')) && (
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

        <div className={`bg-white border border-slate-200 ${radiusClass} p-5`}>
          <p className="text-xs font-medium text-slate-500">Catálogo y sedes</p>
          <p className="mt-2 text-3xl font-semibold text-slate-900 tabular-nums font-mono">
            {activeProductsCount}
          </p>
          <p className="mt-2 text-xs text-slate-500 tabular-nums">
            {lowStockCount} alertas stock · {branches.filter((b) => b.isActive).length} sedes ·{' '}
            {registers.filter((r) => r.isActive).length} cajas
          </p>
        </div>

        {(profile?.isSuperAdmin || can('usuarios_roles', 'ver')) && (
          <div className={`bg-white border border-slate-200 ${radiusClass} p-5`}>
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
        )}

        {(profile?.isSuperAdmin || can('auditoria', 'ver')) && (
          <div className={`bg-white border border-slate-200 ${radiusClass} p-5`}>
            <p className="text-xs font-medium text-slate-500">Eventos auditados</p>
            <p className="mt-2 text-3xl font-semibold text-slate-900 tabular-nums font-mono">
              {auditLogs.length}
            </p>
            <p className="mt-2 text-xs text-slate-500 tabular-nums">
              {deniedAuditCount} intentos denegados registrados
            </p>
          </div>
        )}
      </div>

      {/* Analítica visual ultraligera (SVG nativo sin dependencias pesadas) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className={`lg:col-span-7 bg-white border border-slate-200 ${radiusClass} p-6 flex flex-col justify-between`}>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Tendencia de Ventas · Últimos 7 días
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {hoveredDayIdx !== null && last7DaysSeries[hoveredDayIdx]
                  ? `${last7DaysSeries[hoveredDayIdx].fullDate} · ${last7DaysSeries[hoveredDayIdx].count} comprobantes · ${formatPEN(last7DaysSeries[hoveredDayIdx].total)}`
                  : 'Pasa el cursor sobre cualquier barra para ver el detalle diario'}
              </p>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <p className="text-[11px] text-slate-500">Acumulado 7 días</p>
              <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums">
                {formatPEN(last7DaysTotal)}
              </p>
            </div>
          </div>

          {last7DaysTotal <= 0 ? (
            <div className="py-10 text-center space-y-2">
              <BarChart3 className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-medium text-slate-600">
                Sin ventas registradas en los últimos 7 días.
              </p>
            </div>
          ) : (
            <div className="pt-4">
              <svg
                viewBox="0 0 560 180"
                className="w-full h-44 overflow-visible"
                role="img"
                aria-label="Gráfico de ventas de los últimos 7 días"
              >
                {[0.25, 0.5, 0.75, 1].map((ratio) => {
                  const y = 142 - ratio * 116;
                  return (
                    <line
                      key={ratio}
                      x1="8"
                      y1={y}
                      x2="552"
                      y2={y}
                      stroke="currentColor"
                      className="text-slate-100"
                      strokeWidth="1"
                    />
                  );
                })}
                {last7DaysSeries.map((day, idx) => {
                  const slotWidth = 544 / 7;
                  const barWidth = 42;
                  const x = 8 + idx * slotWidth + (slotWidth - barWidth) / 2;
                  const height = day.total > 0 ? Math.max(8, (day.total / maxDailySale) * 116) : 3;
                  const y = 142 - height;
                  const isHovered = hoveredDayIdx === idx;
                  return (
                    <g
                      key={day.key}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredDayIdx(idx)}
                      onMouseLeave={() => setHoveredDayIdx(null)}
                    >
                      <rect
                        x={x - 8}
                        y={10}
                        width={barWidth + 16}
                        height={150}
                        fill="transparent"
                      />
                      <rect
                        x={x}
                        y={y}
                        width={barWidth}
                        height={height}
                        rx="6"
                        style={{
                          fill: day.total > 0 ? 'var(--erp-accent-hex)' : 'var(--erp-border-subtle)',
                          opacity: hoveredDayIdx === null || isHovered ? (day.total > 0 ? 0.92 : 0.45) : 0.4,
                          transition: 'opacity 140ms ease',
                        }}
                      />
                      {day.total > 0 && (
                        <text
                          x={x + barWidth / 2}
                          y={Math.max(14, y - 6)}
                          textAnchor="middle"
                          className="fill-slate-600 text-[10px] font-mono tabular-nums"
                        >
                          {day.total >= 1000
                            ? `${(day.total / 1000).toFixed(1)}k`
                            : day.total.toFixed(0)}
                        </text>
                      )}
                      <text
                        x={x + barWidth / 2}
                        y={165}
                        textAnchor="middle"
                        className={`text-[10.5px] font-medium ${
                          isHovered ? 'fill-slate-900 font-semibold' : 'fill-slate-500'
                        }`}
                      >
                        {day.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </div>

        <div className={`lg:col-span-5 bg-white border border-slate-200 ${radiusClass} p-6 space-y-5`}>
          <div className="pb-3 border-b border-slate-100">
            <h2 className="text-base font-semibold text-slate-900">
              Participación por Empresa y Pagos
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Distribución acumulada de ventas vigentes por Razón Social y medio de cobro.
            </p>
          </div>

          <div className="space-y-3">
            {branchBreakdown.length === 0 ? (
              <p className="text-xs text-slate-500">Aún no hay ventas por sede para comparar.</p>
            ) : (
              branchBreakdown.map((item) => {
                const pct = totalSalesAmount > 0 ? (item.total / totalSalesAmount) * 100 : 0;
                return (
                  <div key={item.branchCode} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{item.businessName}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {item.ruc ? `RUC ${item.ruc} · ` : ''}
                          {item.branchCode} · {item.count} op.
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono tabular-nums font-semibold text-slate-900">
                          {formatPEN(item.total)}
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500">
                          {pct.toFixed(1)}%
                        </p>
                      </div>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(3, Math.min(100, pct))}%`,
                          backgroundColor: 'var(--erp-accent-hex)',
                        }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {paymentBreakdown.length > 0 && (
            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <p className="text-xs font-medium text-slate-500">Principales medios de cobro</p>
              <div className="grid grid-cols-2 gap-2.5">
                {paymentBreakdown.map((pm) => {
                  const pct = totalSalesAmount > 0 ? (pm.total / totalSalesAmount) * 100 : 0;
                  return (
                    <div
                      key={pm.method}
                      className="p-2.5 rounded-lg border border-slate-100 bg-slate-50/70 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-medium text-slate-700 truncate">{pm.label}</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {pct.toFixed(0)}%
                        </span>
                      </div>
                      <p className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                        {formatPEN(pm.total)}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Perfil activo y alcance operativo */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className={`lg:col-span-7 bg-white border border-slate-200 ${radiusClass} p-6`}>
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
        {(profile?.isSuperAdmin || can('auditoria', 'ver')) && (
          <div className="lg:col-span-5 space-y-6">
            <div className={`bg-white border border-slate-200 ${radiusClass} p-6`}>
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

            {profile?.isSuperAdmin && (
              <div className={`bg-white border border-slate-200 ${radiusClass} p-6`}>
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
            )}
          </div>
        )}
      </div>
    </div>
  );
}
