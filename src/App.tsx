import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Building2,
  CheckCircle2,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  Settings,
  ShoppingBag,
  Sun,
  X,
} from 'lucide-react';
import { AdminHubView, type AdminHubSubTab } from './components/AdminHubView.tsx';
import { CashControlSalesView } from './components/CashControlSalesView.tsx';
import { CatalogProductsView } from './components/CatalogProductsView.tsx';
import { ComprasView } from './components/ComprasView.tsx';
import { DiscountApprovalCenter } from './components/DiscountApprovalCenter.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { InventoryWarehousesView } from './components/InventoryWarehousesView.tsx';
import { LoginView } from './components/LoginView.tsx';
import { OverviewPanel } from './components/OverviewPanel.tsx';
import { PosTerminalView } from './components/PosTerminalView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SettingsAppearanceView } from './components/SettingsAppearanceView.tsx';
import { SleepOverlay } from './components/SleepOverlay.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { UiSettingsProvider, useUiSettings } from './context/UiSettingsContext.tsx';
import { useIdleSleep } from './hooks/useIdleSleep.ts';
import { subscribeErpRefresh } from './lib/erpRefreshBus.ts';
import { extractReadableError } from './lib/firestoreErrors.ts';
import { writeLoginTerminalMeta } from './lib/loginAppearance.ts';
import { hasAnyVisibleSectionForRole } from './lib/roleMenuConfig.ts';
import {
  buildCatalogScopeKey,
  getPosCatalogStaleAtMs,
  loadPosCatalogCache,
  savePosCatalogCache,
} from './lib/posCatalogCache.ts';
import {
  ensureInitialRolesSeeded,
  fetchRolesOnce,
  fetchSessionsOnce,
  fetchSupervisorPinsOnce,
  fetchUsersOnce,
  saveSupervisorPin,
} from './services/erpStage1Service.ts';
import {
  fetchBranchesOnce,
  fetchCashRegistersOnce,
  fetchDocumentSeriesOnce,
  fetchWarehousesOnce,
} from './services/erpStage2Service.ts';
import {
  fetchBrandsOnce,
  fetchBranchProductConfigsOnce,
  fetchCategoriesOnce,
  fetchInventoryBalancesOnce,
  fetchInventoryMovementsOnce,
  fetchPriceHistoryOnce,
  fetchProductsOnce,
  fetchStockTransfersOnce,
} from './services/erpStage3Service.ts';
import {
  fetchCashSessionsOnce,
  fetchCustomersSnapshotOnce,
  fetchSalesSnapshotOnce,
  subscribeCashSessions,
  subscribeHeldOrders,
} from './services/erpStage4Service.ts';
import {
  ensurePublicLoginBrandingBackfilled,
  fetchProductPacksOnce,
  fetchPurchaseOrdersOnce,
  fetchPurchasesOnce,
  fetchSupplierReturnsOnce,
  fetchSuppliersOnce,
  readCachedUiPreferences,
  saveUiPreferences,
  subscribeCompanySettings,
  subscribeUiPreferences,
} from './services/erpStage5Service.ts';
import {
  DEFAULT_COMPANY_SETTINGS,
  DEFAULT_UI_PREFERENCES,
  INITIAL_ROLES_SEED,
  type Branch,
  type BranchProductConfig,
  type Brand,
  type CashMovement,
  type CashRegister,
  type CashSession,
  type Category,
  type CompanySettings,
  type Customer,
  type DocumentSeries,
  type ErpRole,
  type HeldOrder,
  type InventoryBalance,
  type InventoryMovement,
  type PriceHistoryEntry,
  type Product,
  type ProductPack,
  type PurchaseOrder,
  type PurchaseRecord,
  type SaleRecord,
  type StockTransfer,
  type SunatDocumentRecord,
  type SupervisorPin,
  type Supplier,
  type SupplierReturn,
  type UiPreferences,
  type UserProfile,
  type UserSession,
  type Warehouse,
} from './types/erp.ts';

type WorkspaceTab =
  | 'overview'
  | 'pos'
  | 'sales_cash'
  | 'catalog'
  | 'inventory'
  | 'compras'
  | 'reports'
  | 'admin_hub'
  | 'settings';

interface WorkspaceData {
  roles: ErpRole[];
  users: UserProfile[];
  supervisorPins: SupervisorPin[];
  sessions: UserSession[];
  branches: Branch[];
  warehouses: Warehouse[];
  registers: CashRegister[];
  seriesList: DocumentSeries[];
  categories: Category[];
  brands: Brand[];
  products: Product[];
  productPacks: ProductPack[];
  branchConfigs: BranchProductConfig[];
  priceHistory: PriceHistoryEntry[];
  balances: InventoryBalance[];
  movements: InventoryMovement[];
  transfers: StockTransfer[];
  customers: Customer[];
  cashSessions: CashSession[];
  cashMovements: CashMovement[];
  sales: SaleRecord[];
  heldOrders: HeldOrder[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  purchases: PurchaseRecord[];
  supplierReturns: SupplierReturn[];
  sunatDocuments: SunatDocumentRecord[];
  syncError: string | null;
}

const VALID_WORKSPACE_TABS: WorkspaceTab[] = [
  'overview',
  'pos',
  'sales_cash',
  'catalog',
  'inventory',
  'compras',
  'reports',
  'admin_hub',
  'settings',
];

const TAB_TO_PATH: Record<WorkspaceTab, string> = {
  overview: '/resumen',
  pos: '/pos',
  sales_cash: '/ventas',
  catalog: '/productos',
  inventory: '/inventario',
  compras: '/compras',
  reports: '/reportes',
  admin_hub: '/administracion',
  settings: '/configuracion',
};

const ADMIN_SUBTAB_TO_PATH: Partial<Record<AdminHubSubTab, string>> = {
  branches: '/sedes',
  users: '/usuarios',
  roles: '/roles',
  sessions: '/sesiones',
  audit: '/auditoria',
};

function getCanonicalPath(tab: WorkspaceTab, subTab?: AdminHubSubTab): string {
  if (tab === 'admin_hub' && subTab && ADMIN_SUBTAB_TO_PATH[subTab]) {
    return ADMIN_SUBTAB_TO_PATH[subTab]!;
  }
  return TAB_TO_PATH[tab];
}

function resolveRouteFromPathname(pathname: string): { tab: WorkspaceTab; adminSubTab?: AdminHubSubTab } | null {
  const clean = pathname.trim().toLowerCase().replace(/\/+$/, '') || '/';
  switch (clean) {
    case '/resumen':
    case '/overview':
    case '/inicio':
      return { tab: 'overview' };
    case '/pos':
    case '/punto-de-venta':
      return { tab: 'pos' };
    case '/ventas':
    case '/caja':
    case '/cajas':
    case '/sunat':
    case '/sales':
      return { tab: 'sales_cash' };
    case '/productos':
    case '/items':
    case '/catalogo':
    case '/packs':
      return { tab: 'catalog' };
    case '/inventario':
    case '/kardex':
    case '/almacen':
      return { tab: 'inventory' };
    case '/compras':
      return { tab: 'compras' };
    case '/reportes':
      return { tab: 'reports' };
    case '/administracion':
    case '/admin':
      return { tab: 'admin_hub' };
    case '/sedes':
      return { tab: 'admin_hub', adminSubTab: 'branches' };
    case '/usuarios':
      return { tab: 'admin_hub', adminSubTab: 'users' };
    case '/roles':
      return { tab: 'admin_hub', adminSubTab: 'roles' };
    case '/sesiones':
      return { tab: 'admin_hub', adminSubTab: 'sessions' };
    case '/auditoria':
      return { tab: 'admin_hub', adminSubTab: 'audit' };
    case '/configuracion':
    case '/ajustes':
    case '/interfaz':
      return { tab: 'settings' };
    default:
      return null;
  }
}

function ErpWorkspaceShell({
  data,
  onActiveTabChange,
  onQuickToggleTheme,
  isSleeping,
}: {
  data: WorkspaceData;
  onActiveTabChange?: (tab: WorkspaceTab) => void;
  onQuickToggleTheme: (nextMode: 'light' | 'dark') => void;
  isSleeping?: boolean;
}) {
  const { profile, role, logout, can, changeOwnPassword, hasPasswordAuth } = useAuth();
  const { companySettings, uiPreferences, accent, sidebarTokens, densityTokens, fontScaleClass, isDarkTheme } =
    useUiSettings();

  const initialRoute = typeof window !== 'undefined' ? resolveRouteFromPathname(window.location.pathname) : null;

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() => {
    if (initialRoute) {
      return initialRoute.tab;
    }
    try {
      const saved = window.localStorage.getItem('erp_last_active_tab_v1') as WorkspaceTab | null;
      if (saved && VALID_WORKSPACE_TABS.includes(saved)) {
        return saved;
      }
    } catch {
      // Ignorar errores de almacenamiento local
    }
    return 'overview';
  });
  const [adminSubTab, setAdminSubTab] = useState<AdminHubSubTab | undefined>(() => initialRoute?.adminSubTab);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    onActiveTabChange?.(activeTab);
  }, [activeTab, onActiveTabChange]);

  // Escuchar navegación Atrás / Adelante del navegador
  useEffect(() => {
    const handlePopState = () => {
      const route = resolveRouteFromPathname(window.location.pathname);
      if (!route) return;
      setAdminSubTab(route.adminSubTab);
      setActiveTab(route.tab);
      setMobileMenuOpen(false);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Barra lateral moderna con tarjetas y auto-expansión
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('erp_sidebar_pinned') === 'true';
    } catch {
      return false;
    }
  });
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const hydratedTabUidRef = useRef<string | null>(null);

  useEffect(() => {
    const uid = profile?.uid;
    if (!uid) {
      hydratedTabUidRef.current = null;
      return;
    }
    if (hydratedTabUidRef.current === uid) return;
    try {
      // Si el navegador ya ingresó por una URL específica (/pos, /productos, etc.), respetarla sobre localStorage
      const urlRoute = resolveRouteFromPathname(window.location.pathname);
      if (urlRoute) {
        setAdminSubTab(urlRoute.adminSubTab);
        setActiveTab(urlRoute.tab);
        window.localStorage.setItem(`erp_active_tab_v1_${uid}`, urlRoute.tab);
        window.localStorage.setItem('erp_last_active_tab_v1', urlRoute.tab);
      } else {
        const saved = window.localStorage.getItem(`erp_active_tab_v1_${uid}`) as WorkspaceTab | null;
        if (saved && VALID_WORKSPACE_TABS.includes(saved)) {
          setActiveTab(saved);
          window.localStorage.setItem('erp_last_active_tab_v1', saved);
        }
      }
    } catch {
      // Ignorar errores de almacenamiento local
    } finally {
      hydratedTabUidRef.current = uid;
    }
  }, [profile?.uid]);

  useEffect(() => {
    const uid = profile?.uid;
    if (!uid || hydratedTabUidRef.current !== uid) return;
    try {
      window.localStorage.setItem(`erp_active_tab_v1_${uid}`, activeTab);
      window.localStorage.setItem('erp_last_active_tab_v1', activeTab);
    } catch {
      // Ignorar errores de almacenamiento local
    }
  }, [profile?.uid, activeTab]);

  const toggleSidebarPinned = () => {
    setSidebarPinned((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('erp_sidebar_pinned', String(next));
      } catch {
        // Ignorar errores de almacenamiento local
      }
      return next;
    });
  };

  // Modales propios en sidebar (cambiar contraseña y Mi PIN Supervisor)
  const [ownPassModalOpen, setOwnPassModalOpen] = useState(false);
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmNewPass, setConfirmNewPass] = useState('');
  const [passMsg, setPassMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [savingPass, setSavingPass] = useState(false);

  const [ownPinModalOpen, setOwnPinModalOpen] = useState(false);
  const [ownPinValue, setOwnPinValue] = useState('');
  const [pinMsg, setPinMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [savingOwnPin, setSavingOwnPin] = useState(false);

  const isAdmin = Boolean(profile?.isSuperAdmin);
  const canManageOwnPin = isAdmin || can('pos_ventas', 'autorizar');
  const canCreatePos = isAdmin || can('pos_ventas', 'crear');
  const canShowSunatModule =
    isAdmin ||
    can('facturacion_sunat', 'anular') ||
    can('facturacion_sunat', 'exportar') ||
    can('facturacion_sunat', 'reportes') ||
    can('facturacion_sunat', 'autorizar') ||
    can('facturacion_sunat', 'editar') ||
    (!canCreatePos && (can('facturacion_sunat', 'ver') || can('facturacion_sunat', 'crear')));

  // Arquitectura limpia de 9 módulos bien organizados con tarjetas
  const navItems: {
    id: WorkspaceTab;
    label: string;
    subtitle: string;
    icon: React.ReactNode;
    visible: boolean;
  }[] = [
    {
      id: 'overview',
      label: 'Resumen Ejecutivo',
      subtitle: 'KPIs y estado general',
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
      visible: isAdmin || can('panel_admin', 'ver') || can('panel_admin', 'reportes'),
    },
    {
      id: 'pos',
      label: 'Punto de Venta',
      subtitle: 'Cobro rápido y comprobantes',
      icon: <Monitor className="w-4 h-4 shrink-0" />,
      visible: canCreatePos,
    },
    {
      id: 'sales_cash',
      label: canShowSunatModule ? 'Ventas, Caja y SUNAT' : 'Mis Cajas y Ventas',
      subtitle: canShowSunatModule ? 'Turnos, historial y PSE' : 'Apertura, cierre y mis ventas',
      icon: <ReceiptText className="w-4 h-4 shrink-0" />,
      visible:
        isAdmin ||
        ((can('pos_ventas', 'ver') ||
          can('pos_ventas', 'crear') ||
          can('pos_ventas', 'anular') ||
          can('pos_ventas', 'exportar') ||
          can('pos_ventas', 'reportes') ||
          canShowSunatModule) &&
          hasAnyVisibleSectionForRole({ user: profile, role, group: 'sales_cash' })),
    },
    {
      id: 'catalog',
      label: 'Productos, Precios y Packs',
      subtitle: 'Catálogo y promociones',
      icon: <Package className="w-4 h-4 shrink-0" />,
      visible:
        isAdmin ||
        (can('productos', 'ver') &&
          hasAnyVisibleSectionForRole({ user: profile, role, group: 'catalog' })),
    },
    {
      id: 'inventory',
      label: 'Inventario y Kárdex',
      subtitle: 'Stock y movimientos',
      icon: <Boxes className="w-4 h-4 shrink-0" />,
      visible:
        isAdmin ||
        (can('inventario', 'ver') &&
          hasAnyVisibleSectionForRole({ user: profile, role, group: 'inventory' })),
    },
    {
      id: 'compras',
      label: 'Compras',
      subtitle: 'Órdenes e ingresos',
      icon: <ShoppingBag className="w-4 h-4 shrink-0" />,
      visible:
        isAdmin ||
        (can('compras', 'ver') &&
          hasAnyVisibleSectionForRole({ user: profile, role, group: 'compras' })),
    },
    {
      id: 'reports',
      label: 'Reportes Gerenciales',
      subtitle: 'Utilidad y ranking',
      icon: <BarChart3 className="w-4 h-4 shrink-0" />,
      visible:
        isAdmin ||
        (can('reportes', 'ver') &&
          hasAnyVisibleSectionForRole({ user: profile, role, group: 'reports' })),
    },
    {
      id: 'admin_hub',
      label: 'Sedes, Usuarios y Auditoría',
      subtitle: 'Permisos y cajas',
      icon: <Building2 className="w-4 h-4 shrink-0" />,
      visible:
        isAdmin ||
        ((can('sedes_cajas', 'ver') ||
          can('usuarios_roles', 'ver') ||
          can('auditoria', 'ver')) &&
          hasAnyVisibleSectionForRole({ user: profile, role, group: 'admin_hub' })),
    },
    {
      id: 'settings',
      label: 'Configuración e Interfaz',
      subtitle: 'Empresa, SUNAT y tema',
      icon: <Settings className="w-4 h-4 shrink-0" />,
      visible: isAdmin || can('panel_admin', 'editar'),
    },
  ];

  const visibleNav = navItems.filter((item) => item.visible);
  const visibleTabSet = new Set(visibleNav.map((item) => item.id));
  const fallbackTab: WorkspaceTab =
    visibleTabSet.has('overview')
      ? 'overview'
      : visibleNav.find((item) => item.id !== 'pos')?.id ?? visibleNav[0]?.id ?? 'pos';

  useEffect(() => {
    if (!profile || (!role && !isAdmin)) return;
    if (!visibleTabSet.has(activeTab)) {
      const fallbackPath = getCanonicalPath(fallbackTab);
      setAdminSubTab(undefined);
      setActiveTab(fallbackTab);
      if (window.location.pathname !== fallbackPath) {
        window.history.replaceState({ tab: fallbackTab }, '', fallbackPath);
      }
      return;
    }
    // Sincronizar URL si el usuario ingresó por "/" o una ruta genérica
    const targetPath = getCanonicalPath(activeTab, adminSubTab);
    const currentRoute = resolveRouteFromPathname(window.location.pathname);
    if (!currentRoute || currentRoute.tab !== activeTab) {
      if (window.location.pathname !== targetPath) {
        window.history.replaceState({ tab: activeTab, adminSubTab }, '', targetPath);
      }
    }
  }, [profile, activeTab, adminSubTab, role, isAdmin, visibleNav.length, fallbackTab]);

  useEffect(() => {
    const labels: Record<WorkspaceTab, string> = {
      overview: 'Resumen Ejecutivo',
      pos: 'Punto de Venta',
      sales_cash: canShowSunatModule ? 'Ventas, Caja y SUNAT' : 'Mis Cajas y Ventas',
      catalog: 'Productos y Precios',
      inventory: 'Inventario y Kárdex',
      compras: 'Compras',
      reports: 'Reportes Gerenciales',
      admin_hub: 'Administración',
      settings: 'Configuración e Interfaz',
    };
    const brandName = companySettings.tradeName || 'ERP Importaciones Verónica Valladares';
    document.title = `${labels[activeTab]} · ${brandName}`;
  }, [activeTab, canShowSunatModule, companySettings.tradeName]);

  if (!profile) return null;

  const handleNavigate = (tab: WorkspaceTab, preferredAdminSubTab?: AdminHubSubTab) => {
    setAdminSubTab(preferredAdminSubTab);
    setActiveTab(tab);
    setMobileMenuOpen(false);
    if (!sidebarPinned) setSidebarHovered(false);
    const nextPath = getCanonicalPath(tab, preferredAdminSubTab);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({ tab, adminSubTab: preferredAdminSubTab }, '', nextPath);
    }
  };

  const handleNavLinkClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    tab: WorkspaceTab,
    preferredAdminSubTab?: AdminHubSubTab
  ) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    handleNavigate(tab, preferredAdminSubTab);
  };

  const handleOwnPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMsg(null);
    if (newPass.length < 6) {
      setPassMsg({ type: 'error', text: 'La nueva contraseña debe tener al menos 6 caracteres.' });
      return;
    }
    if (newPass !== confirmNewPass) {
      setPassMsg({ type: 'error', text: 'Las nuevas contraseñas no coinciden.' });
      return;
    }
    setSavingPass(true);
    try {
      await changeOwnPassword(curPass, newPass);
      setPassMsg({ type: 'success', text: 'Contraseña actualizada correctamente.' });
      setCurPass('');
      setNewPass('');
      setConfirmNewPass('');
    } catch (err) {
      setPassMsg({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSavingPass(false);
    }
  };

  const handleOwnPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinMsg(null);
    setSavingOwnPin(true);
    try {
      await saveSupervisorPin({
        actorUid: profile.uid,
        actorName: profile.fullName,
        targetUid: profile.uid,
        targetUsername: profile.username,
        targetFullName: profile.fullName,
        pin: ownPinValue,
        isActive: true,
      });
      setPinMsg({ type: 'success', text: 'Tu PIN de supervisor quedó configurado con hash SHA-256.' });
      setOwnPinValue('');
    } catch (err) {
      setPinMsg({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSavingOwnPin(false);
    }
  };

  if (activeTab === 'pos' && (isAdmin || can('pos_ventas', 'crear'))) {
    return (
      <PosTerminalView
        branches={data.branches}
        warehouses={data.warehouses}
        registers={data.registers}
        seriesList={data.seriesList}
        categories={data.categories}
        products={data.products}
        productPacks={data.productPacks}
        branchConfigs={data.branchConfigs}
        balances={data.balances}
        customers={data.customers}
        cashSessions={data.cashSessions}
        heldOrders={data.heldOrders}
        supervisorPins={data.supervisorPins}
        onExitPos={() => handleNavigate(fallbackTab)}
        onGoToCashHistory={() => handleNavigate('sales_cash')}
        isSleeping={isSleeping}
      />
    );
  }
  const isGlassSidebar = uiPreferences.sidebarTheme === 'glass_blur';
  const isDarkSidebar = !isGlassSidebar && (uiPreferences.sidebarTheme === 'dark_slate' || isDarkTheme);
  const isDesktopExpanded = sidebarPinned || sidebarHovered;

  const renderSidebarInner = (expanded: boolean, showPinToggle: boolean) => (
    <div className={`flex flex-col h-full border-r ${sidebarTokens.aside} ${sidebarTokens.border}`}>
      {/* Cabecera de marca + botón Fijar / Auto-ocultar */}
      <div
        className={`px-3.5 py-4 border-b ${sidebarTokens.border} flex items-center ${
          expanded ? 'justify-between gap-2' : 'justify-center'
        }`}
      >
        {expanded ? (
          <div className="min-w-0">
            <p className={`text-[11px] font-medium truncate ${sidebarTokens.subtext}`}>
              {uiPreferences.brandSubtitle || 'ERP Empresarial'}
            </p>
            <p className={`text-sm font-semibold mt-0.5 leading-snug truncate ${sidebarTokens.titleText}`}>
              {companySettings.tradeName}
            </p>
          </div>
        ) : (
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center font-mono text-xs font-bold ${
              isGlassSidebar
                ? 'erp-sidebar-glass-card text-slate-900 dark:text-white'
                : isDarkSidebar
                  ? 'bg-slate-800 border-slate-700 text-white'
                  : 'bg-white border-slate-200 text-slate-900'
            }`}
            title={companySettings.tradeName}
          >
            {(companySettings.tradeName || 'ERP').slice(0, 2).toUpperCase()}
          </div>
        )}

        {showPinToggle && expanded && (
          <button
            type="button"
            onClick={toggleSidebarPinned}
            title={sidebarPinned ? 'Activar auto-ocultar (modo compacto)' : 'Fijar barra lateral'}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
              isGlassSidebar
                ? 'erp-sidebar-glass-card text-slate-700 dark:text-slate-200 hover:bg-white/60 dark:hover:bg-slate-800/70'
                : isDarkSidebar
                  ? 'border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {sidebarPinned ? (
              <PanelLeftClose className="w-4 h-4" />
            ) : (
              <PanelLeftOpen className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {/* Navegación moderna en cards */}
      <nav className={`flex-1 overflow-y-auto ${expanded ? 'p-3 space-y-2' : 'p-2.5 space-y-2'}`}>
        {visibleNav.map((item) => {
          const active = activeTab === item.id;
          const itemHref = getCanonicalPath(item.id);
          if (!expanded) {
            return (
              <a
                key={item.id}
                href={itemHref}
                title={`${item.label} — ${item.subtitle}`}
                onClick={(e) => handleNavLinkClick(e, item.id)}
                className={`erp-nav-item w-12 h-12 mx-auto rounded-xl border flex items-center justify-center cursor-pointer no-underline ${
                  active
                    ? `${accent.navActive} border-transparent shadow-sm`
                    : isGlassSidebar
                      ? 'erp-nav-item-hover erp-sidebar-glass-card text-slate-700 dark:text-slate-200'
                      : isDarkSidebar
                        ? 'erp-nav-item-hover erp-nav-item-dark bg-slate-800/75 border-slate-700/80 text-slate-300'
                        : 'erp-nav-item-hover bg-white border-slate-200 text-slate-600'
                }`}
              >
                {item.icon}
              </a>
            );
          }

          return (
            <a
              key={item.id}
              href={itemHref}
              onClick={(e) => handleNavLinkClick(e, item.id)}
              className={`erp-nav-item group w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border text-left cursor-pointer no-underline ${
                active
                  ? `${accent.navActive} border-transparent shadow-sm`
                  : isGlassSidebar
                    ? 'erp-nav-item-hover erp-sidebar-glass-card text-slate-800 dark:text-slate-100'
                    : isDarkSidebar
                      ? 'erp-nav-item-hover erp-nav-item-dark bg-slate-800/75 border-slate-700/80 text-slate-200'
                      : 'erp-nav-item-hover bg-white border-slate-200/90 text-slate-800'
              }`}
            >
              <span
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                  active
                    ? 'border border-current/25 bg-current/10 text-current'
                    : isGlassSidebar
                      ? 'erp-nav-icon-hover bg-white/60 dark:bg-slate-800/65 text-slate-700 dark:text-slate-200'
                      : isDarkSidebar
                        ? 'erp-nav-icon-hover erp-nav-icon-dark bg-slate-900/70 text-slate-300'
                        : 'erp-nav-icon-hover bg-slate-100 text-slate-600'
                }`}
              >
                {item.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold leading-tight truncate">
                  {item.label}
                </span>
                <span
                  className={`block text-[11px] leading-tight mt-0.5 truncate ${
                    active
                      ? 'text-current opacity-80'
                      : isGlassSidebar
                        ? 'erp-nav-sub-hover text-slate-600 dark:text-slate-400'
                        : isDarkSidebar
                          ? 'erp-nav-sub-hover erp-nav-sub-dark text-slate-400'
                          : 'erp-nav-sub-hover text-slate-500'
                  }`}
                >
                  {item.subtitle}
                </span>
              </span>
            </a>
          );
        })}
      </nav>

      {/* Pie de usuario y seguridad */}
      <div className={`p-3 border-t ${sidebarTokens.footerBg} space-y-2`}>
        {expanded ? (
          <>
            <div className="px-1">
              <p className={`text-sm font-medium truncate ${sidebarTokens.titleText}`}>{profile.fullName}</p>
              <p className={`text-xs truncate font-mono ${sidebarTokens.subtext}`}>
                @{profile.username} · {role?.name ?? profile.roleName}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPassMsg(null);
                  setOwnPassModalOpen(true);
                }}
                className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  isGlassSidebar
                    ? 'erp-sidebar-glass-card text-slate-800 dark:text-slate-100 hover:bg-white/75 dark:hover:bg-slate-800/75'
                    : 'text-slate-700 bg-white border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                {hasPasswordAuth ? 'Cambiar mi contraseña' : 'Crear contraseña de acceso'}
              </button>

              {canManageOwnPin && (
                <button
                  type="button"
                  onClick={() => {
                    setPinMsg(null);
                    setOwnPinModalOpen(true);
                  }}
                  className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    isGlassSidebar
                      ? 'erp-sidebar-glass-card text-slate-800 dark:text-slate-100 hover:bg-white/75 dark:hover:bg-slate-800/75'
                      : 'text-slate-700 bg-white border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Mi PIN Supervisor
                </button>
              )}

              <button
                type="button"
                onClick={() => void logout()}
                className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  isGlassSidebar
                    ? 'erp-sidebar-glass-card text-slate-800 dark:text-slate-100 hover:bg-white/75 dark:hover:bg-slate-800/75'
                    : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                }`}
              >
                <LogOut className="w-3.5 h-3.5" />
                Cerrar sesión
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              title="Cambiar contraseña"
              onClick={() => {
                setPassMsg(null);
                setOwnPassModalOpen(true);
              }}
              className={`w-11 h-9 rounded-lg border flex items-center justify-center cursor-pointer ${
                isGlassSidebar
                  ? 'erp-sidebar-glass-card text-slate-800 dark:text-slate-100 hover:bg-white/75'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Lock className="w-4 h-4" />
            </button>
            <button
              type="button"
              title="Cerrar sesión"
              onClick={() => void logout()}
              className={`w-11 h-9 rounded-lg border flex items-center justify-center cursor-pointer ${
                isGlassSidebar
                  ? 'erp-sidebar-glass-card text-slate-800 dark:text-slate-100 hover:bg-white/75'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  const currentTitle = visibleNav.find((n) => n.id === activeTab)?.label ?? 'Resumen';

  return (
    <div className={`min-h-screen bg-slate-50 flex ${fontScaleClass} print:block print:min-h-0 print:bg-white`}>
      {/* Fondo ambiental sutil detrás de la barra lateral cuando se usa Blur Transparente */}
      {isGlassSidebar && (
        <div
          aria-hidden="true"
          className={`hidden lg:block fixed inset-y-0 left-0 pointer-events-none z-0 erp-glass-ambient-backdrop transition-[width] duration-200 print:hidden ${
            sidebarPinned ? 'w-72' : 'w-[84px]'
          }`}
        />
      )}

      {/* Espaciador del rail lateral desktop para evitar saltos en el contenido al expandir */}
      <div
        className={`hidden lg:block shrink-0 transition-[width] duration-200 print:hidden ${
          sidebarPinned ? 'w-72' : 'w-[84px]'
        }`}
      />

      {/* Barra lateral desktop auto-expandible en tarjetas */}
      <aside
        onMouseEnter={() => setSidebarHovered(true)}
        onMouseLeave={() => setSidebarHovered(false)}
        className={`hidden lg:block fixed inset-y-0 left-0 z-40 transition-all duration-200 print:hidden ${
          isDesktopExpanded
            ? sidebarPinned
              ? 'w-72'
              : 'w-72 shadow-2xl shadow-slate-900/15'
            : 'w-[84px]'
        }`}
      >
        {renderSidebarInner(isDesktopExpanded, true)}
      </aside>

      {/* Drawer móvil */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div className="fixed inset-0 bg-slate-950/40" onClick={() => setMobileMenuOpen(false)} />
          <div
            className={`relative w-72 max-w-[85vw] h-full z-10 ${
              isGlassSidebar ? 'bg-transparent' : 'bg-white'
            }`}
          >
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute right-3 top-4 p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer z-20"
              aria-label="Cerrar menú"
            >
              <X className="w-5 h-5" />
            </button>
            {renderSidebarInner(true, false)}
          </div>
        </div>
      )}

      {/* Contenido principal */}
      <div className="flex-1 min-w-0 flex flex-col print:block">
        <header className="erp-header-bar border-b px-3 sm:px-8 h-14 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30 print:hidden">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1.5 text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer shrink-0"
              aria-label="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 min-w-0 truncate">
              <span className="hidden sm:inline font-semibold text-slate-900 whitespace-nowrap shrink-0">
                {companySettings.tradeName}
              </span>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <span className="truncate font-semibold sm:font-medium text-slate-900 sm:text-slate-700">
                {currentTitle}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {(() => {
              const canSuperviseAnyShift =
                isAdmin || can('pos_ventas', 'autorizar') || can('pos_ventas', 'reportes') || can('reportes', 'ver');
              const myOpenShift = data.cashSessions.find(
                (cs) => cs.status === 'open' && cs.openedByUid === profile.uid
              );
              const openAnyShift = canSuperviseAnyShift
                ? myOpenShift || data.cashSessions.find((cs) => cs.status === 'open')
                : myOpenShift;
              const branchText = profile.branchScope.includes('ALL')
                ? 'Todas las sedes'
                : profile.branchScope.join(', ');
              const contextParts = [
                openAnyShift ? `Caja ${openAnyShift.registerCode} abierta` : branchText,
                uiPreferences.showClockLima ? 'America/Lima' : '',
              ].filter(Boolean);
              if (contextParts.length === 0) return null;
              return (
                <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-500 font-mono whitespace-nowrap shrink-0">
                  <span>{contextParts.join(' · ')}</span>
                </div>
              );
            })()}

            <DiscountApprovalCenter isSleeping={isSleeping} compact />

            <button
              type="button"
              onClick={() => onQuickToggleTheme(isDarkTheme ? 'light' : 'dark')}
              title={isDarkTheme ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
              aria-label={isDarkTheme ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
              className="p-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
            >
              {isDarkTheme ? (
                <Sun className="w-4 h-4 text-amber-500" />
              ) : (
                <Moon className="w-4 h-4 text-slate-600" />
              )}
            </button>

            {(isAdmin || can('pos_ventas', 'crear')) && (
              <a
                href={getCanonicalPath('pos')}
                onClick={(e) => handleNavLinkClick(e, 'pos')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 no-underline ${accent.primaryBtn}`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Abrir POS</span>
                <span className="sm:hidden">POS</span>
              </a>
            )}
          </div>
        </header>

        <main className={`flex-1 ${densityTokens.mainPad} max-w-7xl w-full mx-auto print:p-0 print:max-w-none`}>
          {data.syncError && (
            <div className="mb-6 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
              {data.syncError}
            </div>
          )}

          <div key={activeTab} className="erp-panel-enter">
            {activeTab === 'overview' && visibleTabSet.has('overview') && (
              <OverviewPanel
                users={data.users}
                roles={data.roles}
                sessions={data.sessions}
                branches={data.branches}
                warehouses={data.warehouses}
                registers={data.registers}
                products={data.products}
                balances={data.balances}
                sales={data.sales}
                cashSessions={data.cashSessions}
                onNavigate={handleNavigate}
              />
            )}
            {activeTab === 'sales_cash' && (
              <CashControlSalesView
                branches={data.branches}
                registers={data.registers}
                seriesList={data.seriesList}
                cashSessions={data.cashSessions}
                cashMovements={data.cashMovements}
                sales={data.sales}
                sunatDocuments={data.sunatDocuments}
                customers={data.customers}
                onOpenPos={() => handleNavigate('pos')}
              />
            )}
            {activeTab === 'catalog' && (
              <CatalogProductsView
                branches={data.branches}
                warehouses={data.warehouses}
                categories={data.categories}
                brands={data.brands}
                products={data.products}
                balances={data.balances}
                branchConfigs={data.branchConfigs}
                priceHistory={data.priceHistory}
                productPacks={data.productPacks}
              />
            )}
            {activeTab === 'inventory' && (
              <InventoryWarehousesView
                branches={data.branches}
                warehouses={data.warehouses}
                products={data.products}
                balances={data.balances}
                movements={data.movements}
                transfers={data.transfers}
              />
            )}
            {activeTab === 'compras' && (
              <ComprasView
                branches={data.branches}
                warehouses={data.warehouses}
                categories={data.categories}
                brands={data.brands}
                products={data.products}
                suppliers={data.suppliers}
                purchaseOrders={data.purchaseOrders}
                purchases={data.purchases}
                supplierReturns={data.supplierReturns}
              />
            )}
            {activeTab === 'reports' && (
              <ReportsView
                branches={data.branches}
                warehouses={data.warehouses}
                products={data.products}
                sales={data.sales}
                purchases={data.purchases}
                cashSessions={data.cashSessions}
                balances={data.balances}
                movements={data.movements}
                sunatDocuments={data.sunatDocuments}
                seriesList={data.seriesList}
              />
            )}
            {activeTab === 'admin_hub' && visibleTabSet.has('admin_hub') && (
              <AdminHubView
                branches={data.branches}
                warehouses={data.warehouses}
                registers={data.registers}
                seriesList={data.seriesList}
                users={data.users}
                supervisorPins={data.supervisorPins}
                roles={data.roles}
                sessions={data.sessions}
                preferredSubTab={adminSubTab}
              />
            )}
            {activeTab === 'settings' && (isAdmin || can('panel_admin', 'editar')) && (
              <SettingsAppearanceView branches={data.branches} />
            )}
          </div>
        </main>
      </div>

      {/* Modal Cambiar mi contraseña */}
      {ownPassModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                {hasPasswordAuth ? 'Cambiar mi contraseña' : 'Crear contraseña para correo / red local'}
              </h2>
              <button
                type="button"
                onClick={() => setOwnPassModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleOwnPasswordSubmit} className="p-6 space-y-4">
              {passMsg && (
                <div
                  className={`p-3 rounded-lg text-xs border ${
                    passMsg.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {passMsg.text}
                </div>
              )}
              {!hasPasswordAuth && (
                <p className="text-xs text-slate-600">
                  Iniciaste sesión con Google. Si defines una contraseña aquí, también podrás iniciar sesión usando tu correo en cualquier PC de tu red local.
                </p>
              )}
              {hasPasswordAuth && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Contraseña actual *</label>
                  <input
                    type="password"
                    required
                    value={curPass}
                    onChange={(e) => setCurPass(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nueva contraseña (mín. 6) *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Confirmar nueva contraseña *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmNewPass}
                  onChange={(e) => setConfirmNewPass(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setOwnPassModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={savingPass}
                  className={`px-4 py-2 text-xs font-medium rounded-lg disabled:opacity-60 cursor-pointer ${accent.primaryBtn}`}
                >
                  {savingPass ? 'Actualizando...' : 'Actualizar contraseña'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Mi PIN Supervisor */}
      {ownPinModalOpen && canManageOwnPin && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">Configurar mi PIN Supervisor</h2>
              <button
                type="button"
                onClick={() => setOwnPinModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleOwnPinSubmit} className="p-6 space-y-4">
              {pinMsg && (
                <div
                  className={`p-3 rounded-lg text-xs border ${
                    pinMsg.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {pinMsg.text}
                </div>
              )}
              <p className="text-xs text-slate-600">
                Define un PIN numérico de 4 a 6 dígitos para autorizar descuentos en las cajas registradoras POS.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">PIN Supervisor (4-6 dígitos) *</label>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="^\d{4,6}$"
                  required
                  value={ownPinValue}
                  onChange={(e) => setOwnPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Ej. 4829"
                  className="w-full px-3 py-2 text-sm font-mono tracking-widest border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setOwnPinModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={savingOwnPin}
                  className={`px-4 py-2 text-xs font-medium rounded-lg disabled:opacity-60 cursor-pointer ${accent.primaryBtn}`}
                >
                  {savingOwnPin ? 'Guardando...' : 'Guardar mi PIN'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function ErpWorkspace() {
  const { screenState, profile, role, can } = useAuth();
  const prevScreenStateRef = useRef(screenState);
  const [showWelcomeTransition, setShowWelcomeTransition] = useState(false);

  useEffect(() => {
    const prev = prevScreenStateRef.current;
    prevScreenStateRef.current = screenState;
    if (prev !== 'ready' && prev !== 'loading' && screenState === 'ready') {
      setShowWelcomeTransition(true);
      const timer = window.setTimeout(() => setShowWelcomeTransition(false), 300);
      return () => window.clearTimeout(timer);
    }
    if (screenState !== 'ready') {
      setShowWelcomeTransition(false);
    }
  }, [screenState]);

  const [refreshTick, setRefreshTick] = useState(0);
  const [orgRefreshTick, setOrgRefreshTick] = useState(0);
  const [catalogMetaTick, setCatalogMetaTick] = useState(0);
  const [productsRefreshTick, setProductsRefreshTick] = useState(0);
  const [usersRefreshTick, setUsersRefreshTick] = useState(0);
  const [inventoryRefreshTick, setInventoryRefreshTick] = useState(0);
  const [comprasRefreshTick, setComprasRefreshTick] = useState(0);
  const productsLoadedKeyRef = useRef('');
  const balancesLoadedKeyRef = useRef('');
  const branchConfigsLoadedKeyRef = useRef('');

  useEffect(() => {
    return subscribeErpRefresh((scope) => {
      if (scope === 'org' || scope === 'all') setOrgRefreshTick((t) => t + 1);
      if (scope === 'catalog_meta' || scope === 'all') setCatalogMetaTick((t) => t + 1);
      if (scope === 'products' || scope === 'all') setProductsRefreshTick((t) => t + 1);
      if (scope === 'users' || scope === 'all') setUsersRefreshTick((t) => t + 1);
      if (scope === 'inventory' || scope === 'all') setInventoryRefreshTick((t) => t + 1);
      if (scope === 'compras' || scope === 'all') setComprasRefreshTick((t) => t + 1);
      setRefreshTick((t) => t + 1);
    });
  }, []);

  const [currentTab, setCurrentTab] = useState<WorkspaceTab>(() => {
    if (typeof window !== 'undefined') {
      const route = resolveRouteFromPathname(window.location.pathname);
      if (route) return route.tab;
    }
    try {
      const saved = window.localStorage.getItem('erp_last_active_tab_v1') as WorkspaceTab | null;
      if (saved && VALID_WORKSPACE_TABS.includes(saved)) return saved;
    } catch {
      // Ignorar errores de almacenamiento local
    }
    return 'overview';
  });

  const handleActiveTabChange = React.useCallback((tab: WorkspaceTab) => {
    setCurrentTab(tab);
  }, []);

  const [roles, setRoles] = useState<ErpRole[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [supervisorPins, setSupervisorPins] = useState<SupervisorPin[]>([]);
  const [sessions, setSessions] = useState<UserSession[]>([]);

  const [branches, setBranches] = useState<Branch[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [registers, setRegisters] = useState<CashRegister[]>([]);
  const [seriesList, setSeriesList] = useState<DocumentSeries[]>([]);

  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productPacks, setProductPacks] = useState<ProductPack[]>([]);
  const [branchConfigs, setBranchConfigs] = useState<BranchProductConfig[]>([]);
  const [priceHistory, setPriceHistory] = useState<PriceHistoryEntry[]>([]);
  const [balances, setBalances] = useState<InventoryBalance[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [cashSessions, setCashSessions] = useState<CashSession[]>([]);
  const [cashMovements, setCashMovements] = useState<CashMovement[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [heldOrders, setHeldOrders] = useState<HeldOrder[]>([]);

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [supplierReturns, setSupplierReturns] = useState<SupplierReturn[]>([]);
  const [sunatDocuments, setSunatDocuments] = useState<SunatDocumentRecord[]>([]);

  const [companySettings, setCompanySettings] = useState<CompanySettings>({
    ...DEFAULT_COMPANY_SETTINGS,
    updatedByUid: '',
  });
  const [uiPreferences, setUiPreferences] = useState<UiPreferences>(() => readCachedUiPreferences());
  const [quickThemeOverride, setQuickThemeOverride] = useState<'light' | 'dark' | null>(() => {
    try {
      const saved = window.localStorage.getItem('erp_quick_theme_mode_v1');
      return saved === 'light' || saved === 'dark' ? saved : null;
    } catch {
      return null;
    }
  });

  const [syncError, setSyncError] = useState<string | null>(null);
  const profileUid = profile?.uid ?? '';
  const profileStatus = profile?.status ?? '';
  const profileIsSuperAdmin = Boolean(profile?.isSuperAdmin);
  const profileBranchScopeKey = (profile?.branchScope ?? []).join(',');
  const workspaceReady = screenState === 'ready' && Boolean(profileUid) && profileStatus === 'active';
  const roleReady = profileIsSuperAdmin || Boolean(role);

  const isPosActiveTab = currentTab === 'pos';
  const activeSleepEnabled = isPosActiveTab
    ? uiPreferences.sleepPosEnabled !== false
    : uiPreferences.sleepAdminEnabled !== false;
  const activeSleepMinutes = isPosActiveTab
    ? Math.max(1, Math.min(240, Math.round(uiPreferences.sleepPosMinutes ?? 15)))
    : Math.max(1, Math.min(240, Math.round(uiPreferences.sleepAdminMinutes ?? 15)));
  const { isSleeping, resume: resumeFromSleep } = useIdleSleep({
    enabled: activeSleepEnabled,
    timeoutMinutes: activeSleepMinutes,
    active: workspaceReady,
  });

  const canViewPosCreate = profileIsSuperAdmin || (roleReady && can('pos_ventas', 'crear'));
  const canViewPosAny =
    profileIsSuperAdmin ||
    (roleReady &&
      (can('pos_ventas', 'crear') ||
        can('pos_ventas', 'ver') ||
        can('pos_ventas', 'anular') ||
        can('pos_ventas', 'exportar') ||
        can('pos_ventas', 'reportes')));
  const canViewSunatDocs =
    profileIsSuperAdmin ||
    (roleReady &&
      (can('facturacion_sunat', 'anular') ||
        can('facturacion_sunat', 'exportar') ||
        can('facturacion_sunat', 'reportes') ||
        can('facturacion_sunat', 'autorizar') ||
        can('facturacion_sunat', 'editar') ||
        (!can('pos_ventas', 'crear') &&
          (can('facturacion_sunat', 'ver') || can('facturacion_sunat', 'crear'))) ||
        can('pos_ventas', 'anular') ||
        can('reportes', 'ver')));
  const canViewAllCashMovements =
    profileIsSuperAdmin ||
    (roleReady &&
      (can('pos_ventas', 'autorizar') || can('pos_ventas', 'reportes') || can('reportes', 'ver')));
  const canViewCashMovements =
    canViewAllCashMovements || (roleReady && can('pos_ventas', 'crear'));
  const canEditPosVentas = profileIsSuperAdmin || (roleReady && can('pos_ventas', 'editar'));
  const canViewCatalog =
    profileIsSuperAdmin || (roleReady && (can('productos', 'ver') || can('pos_ventas', 'crear')));
  const canViewCatalogOnly = profileIsSuperAdmin || (roleReady && can('productos', 'ver'));
  const canViewInventory = profileIsSuperAdmin || (roleReady && can('inventario', 'ver'));
  const canViewCompras = profileIsSuperAdmin || (roleReady && can('compras', 'ver'));
  const canViewReports = profileIsSuperAdmin || (roleReady && can('reportes', 'ver'));
  const canViewOverviewData =
    profileIsSuperAdmin ||
    (roleReady &&
      (can('panel_admin', 'ver') || can('panel_admin', 'reportes') || can('reportes', 'ver')));
  const canViewAdminSessions =
    profileIsSuperAdmin || (roleReady && (can('panel_admin', 'ver') || can('usuarios_roles', 'ver')));
  const canAuthorizeOrReport =
    profileIsSuperAdmin ||
    (roleReady &&
      (can('reportes', 'ver') || can('pos_ventas', 'autorizar') || can('pos_ventas', 'reportes')));

  // 0. Suscripciones prioritarias de apariencia y configuración (solo 2 documentos, no se re-leen al despertar de reposo)
  useEffect(() => {
    if (!workspaceReady) return;
    const onErr = (err: unknown) => setSyncError(extractReadableError(err));
    const uPrefs = subscribeUiPreferences(setUiPreferences, onErr);
    const uCompany = subscribeCompanySettings(setCompanySettings, onErr);
    return () => {
      uPrefs();
      uCompany();
    };
  }, [workspaceReady, profileUid]);

  // 1A. Configuración base (lectura única con getDocs; sin onSnapshot continuo para no pagar pushes por cada venta o latido)
  useEffect(() => {
    if (!workspaceReady) return;
    let cancelled = false;
    setSyncError(null);
    const isAdminUser = profileIsSuperAdmin;
    void Promise.all([
      fetchRolesOnce(isAdminUser),
      fetchBranchesOnce(isAdminUser),
      fetchWarehousesOnce(isAdminUser),
      fetchCashRegistersOnce(isAdminUser),
      fetchDocumentSeriesOnce(isAdminUser),
    ])
      .then(([r, b, w, reg, ser]) => {
        if (cancelled) return;
        setRoles(r);
        setBranches(b);
        setWarehouses(w);
        setRegisters(reg);
        setSeriesList(ser);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, profileUid, profileIsSuperAdmin, orgRefreshTick]);

  // 1B. Categorías y marcas (lectura única con getDocs; se conserva en memoria al despertar de reposo)
  useEffect(() => {
    if (!workspaceReady) return;
    let cancelled = false;
    const isAdminUser = profileIsSuperAdmin;
    void Promise.all([fetchCategoriesOnce(isAdminUser), fetchBrandsOnce(isAdminUser)])
      .then(([cats, brs]) => {
        if (cancelled) return;
        setCategories(cats);
        setBrands(brs);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, profileUid, profileIsSuperAdmin, catalogMetaTick]);

  // 1C. Turnos de caja (en vivo límite 40 solo en POS y Ventas/Caja; lectura única en Resumen; pausado en reposo)
  useEffect(() => {
    if (!workspaceReady) return;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    if (currentTab === 'overview') {
      let cancelled = false;
      void fetchCashSessionsOnce(profileIsSuperAdmin, branchScope, 40)
        .then((list) => {
          if (!cancelled) setCashSessions(list);
        })
        .catch((err) => {
          if (!cancelled) setSyncError(extractReadableError(err));
        });
      return () => {
        cancelled = true;
      };
    }
    if (isSleeping) return;
    const needLiveCashSessions = currentTab === 'pos' || currentTab === 'sales_cash';
    if (!needLiveCashSessions) return;
    return subscribeCashSessions(
      profileIsSuperAdmin,
      branchScope,
      setCashSessions,
      (err) => setSyncError(extractReadableError(err))
    );
  }, [workspaceReady, isSleeping, currentTab, profileIsSuperAdmin, profileBranchScopeKey]);

  // 1D. Usuarios (lectura única solo en Resumen o Centro Admin)
  useEffect(() => {
    if (!workspaceReady) return;
    if (!profileIsSuperAdmin) {
      if (profile) setUsers([profile]);
      return;
    }
    const needUsers = currentTab === 'overview' || currentTab === 'admin_hub';
    if (!needUsers) return;
    let cancelled = false;
    void fetchUsersOnce()
      .then((list) => {
        if (!cancelled) setUsers(list);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, profileIsSuperAdmin, profile, currentTab, usersRefreshTick]);

  // 1E. Productos, saldos y tarifas por sede:
  // Lectura única con getDocs (sin escuchas en vivo onSnapshot) solo al entrar a Catálogo, Inventario o Compras,
  // refrescada automáticamente por erpRefreshBus cuando el usuario guarda/edita/importa/ajusta algo.
  useEffect(() => {
    if (!workspaceReady) return;
    const needCatalogData =
      (currentTab === 'catalog' && canViewCatalogOnly) ||
      (currentTab === 'inventory' && canViewInventory) ||
      (currentTab === 'compras' && canViewCompras);
    if (!needCatalogData) return;
    let cancelled = false;
    const isAdminUser = profileIsSuperAdmin;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    const scopeKey = buildCatalogScopeKey(isAdminUser, branchScope);
    const productsKey = `${scopeKey}|p:${productsRefreshTick}|m:${catalogMetaTick}`;
    const balancesKey = `${scopeKey}|i:${inventoryRefreshTick}`;
    const configsKey = `${scopeKey}|c:${productsRefreshTick}|m:${catalogMetaTick}`;
    const onErr = (err: unknown) => {
      if (!cancelled) setSyncError(extractReadableError(err));
    };

    if (productsLoadedKeyRef.current !== productsKey) {
      const canUseLocalCache = productsRefreshTick === 0 && catalogMetaTick === 0;
      const loadProducts = async () => {
        if (canUseLocalCache) {
          try {
            const cached = await loadPosCatalogCache(scopeKey);
            const staleAt = getPosCatalogStaleAtMs();
            if (
              cached &&
              cached.complete &&
              cached.products.length > 0 &&
              cached.syncedAtMs >= staleAt
            ) {
              if (!cancelled) {
                setProducts(cached.products);
                productsLoadedKeyRef.current = productsKey;
              }
              return;
            }
          } catch {
            // Continuar con lectura desde Firestore si el caché local no está disponible
          }
        }
        const list = await fetchProductsOnce(isAdminUser, branchScope, 1500);
        if (!cancelled) {
          setProducts(list);
          productsLoadedKeyRef.current = productsKey;
        }
        if (list.length > 0) {
          void loadPosCatalogCache(scopeKey)
            .catch(() => null)
            .then((existing) =>
              savePosCatalogCache({
                scopeKey,
                syncedAtMs: Date.now(),
                complete: list.length < 1500,
                products: list,
                ...(typeof existing?.catalogVersion === 'number'
                  ? { catalogVersion: existing.catalogVersion }
                  : {}),
              })
            );
        }
      };
      void loadProducts().catch(onErr);
    }

    if (balancesLoadedKeyRef.current !== balancesKey) {
      void fetchInventoryBalancesOnce(isAdminUser, branchScope, 1500)
        .then((list) => {
          if (!cancelled) {
            setBalances(list);
            balancesLoadedKeyRef.current = balancesKey;
          }
        })
        .catch(onErr);
    }

    if (currentTab === 'catalog' && branchConfigsLoadedKeyRef.current !== configsKey) {
      void fetchBranchProductConfigsOnce(isAdminUser, branchScope, 1500)
        .then((list) => {
          if (!cancelled) {
            setBranchConfigs(list);
            branchConfigsLoadedKeyRef.current = configsKey;
          }
        })
        .catch(onErr);
    }

    return () => {
      cancelled = true;
    };
  }, [
    workspaceReady,
    currentTab,
    canViewCatalogOnly,
    canViewInventory,
    canViewCompras,
    profileIsSuperAdmin,
    profileBranchScopeKey,
    productsRefreshTick,
    inventoryRefreshTick,
    catalogMetaTick,
  ]);

  // Hidratación suave desde caché local (0 lecturas a Firestore) para el Resumen
  useEffect(() => {
    if (!workspaceReady || currentTab !== 'overview' || products.length > 0) return;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    const scopeKey = buildCatalogScopeKey(profileIsSuperAdmin, branchScope);
    let cancelled = false;
    void loadPosCatalogCache(scopeKey)
      .then((cached) => {
        if (!cancelled && cached && cached.products.length > 0) {
          setProducts((prev) => (prev.length === 0 ? cached.products : prev));
        }
      })
      .catch(() => {
        // Ignorar si IndexedDB no está disponible
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, currentTab, products.length, profileIsSuperAdmin, profileBranchScopeKey]);

  // 1F. Sesiones (lectura única solo en Resumen o Centro Admin)
  useEffect(() => {
    if (!workspaceReady) return;
    const needSessions =
      canViewAdminSessions &&
      ((currentTab === 'overview' && canViewOverviewData) || currentTab === 'admin_hub');
    if (!needSessions) {
      setSessions([]);
      return;
    }
    let cancelled = false;
    void fetchSessionsOnce(profileIsSuperAdmin, profileUid)
      .then((list) => {
        if (!cancelled) setSessions(list);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [
    workspaceReady,
    currentTab,
    canViewOverviewData,
    canViewAdminSessions,
    profileIsSuperAdmin,
    profileUid,
    usersRefreshTick,
  ]);

  // 1G. Ventas: CERO lectura automática en Ventas/Caja ni en Reportes (se consulta bajo demanda); lectura única compacta (50) en Resumen
  useEffect(() => {
    if (!workspaceReady) return;
    const needSalesOnce = currentTab === 'overview' && canViewOverviewData;
    if (!needSalesOnce) {
      setSales([]);
      return;
    }
    let cancelled = false;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    void fetchSalesSnapshotOnce(profileIsSuperAdmin, branchScope, 50)
      .then((list) => {
        if (!cancelled) setSales(list);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [
    workspaceReady,
    currentTab,
    canViewOverviewData,
    profileIsSuperAdmin,
    profileBranchScopeKey,
    refreshTick,
  ]);

  const missingRolesSeedAttemptedRef = useRef(false);
  useEffect(() => {
    if (!workspaceReady || !profileIsSuperAdmin || !profile || roles.length === 0) return;
    if (missingRolesSeedAttemptedRef.current) return;
    const hasMissing = INITIAL_ROLES_SEED.some((seed) => !roles.some((r) => r.id === seed.id));
    if (hasMissing) {
      missingRolesSeedAttemptedRef.current = true;
      void ensureInitialRolesSeeded(profile.uid, profile.fullName).catch(() => undefined);
    }
  }, [workspaceReady, profileIsSuperAdmin, profile?.uid, roles]);

  const canEditAdminPanel = profileIsSuperAdmin || (roleReady && can('panel_admin', 'editar'));
  const publicLoginBackfillAttemptedRef = useRef(false);
  useEffect(() => {
    if (
      !workspaceReady ||
      !canEditAdminPanel ||
      !uiPreferences.updatedByUid ||
      publicLoginBackfillAttemptedRef.current
    ) {
      return;
    }
    publicLoginBackfillAttemptedRef.current = true;
    void ensurePublicLoginBrandingBackfilled({
      actorUid: profileUid,
      prefs: uiPreferences,
    });
  }, [workspaceReady, canEditAdminPanel, profileUid, uiPreferences]);

  useEffect(() => {
    if (!workspaceReady || branches.length === 0) return;
    const scope = profile?.branchScope ?? [];
    const scopedBranch =
      !scope.includes('ALL') && scope.length > 0
        ? branches.find((b) => b.isActive && scope.includes(b.code))
        : undefined;
    const targetBranch =
      scopedBranch ||
      branches.find((b) => b.isActive && b.isMain) ||
      branches.find((b) => b.isActive) ||
      branches[0];
    if (targetBranch) {
      writeLoginTerminalMeta({
        branchCode: targetBranch.code,
        branchName: targetBranch.name,
        companyName: targetBranch.tradeName || companySettings.tradeName,
      });
    }
  }, [workspaceReady, branches, profile?.branchScope, companySettings.tradeName]);

  // 2. Packs comerciales (lectura única solo en POS o Catálogo)
  useEffect(() => {
    if (!workspaceReady || !(currentTab === 'pos' || currentTab === 'catalog') || !canViewCatalog) {
      return;
    }
    let cancelled = false;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    void fetchProductPacksOnce(profileIsSuperAdmin, branchScope)
      .then((list) => {
        if (!cancelled) setProductPacks(list);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, currentTab, canViewCatalog, profileIsSuperAdmin, profileBranchScopeKey, catalogMetaTick]);

  // 3. Historial de precios (lectura única solo en Catálogo)
  useEffect(() => {
    if (!workspaceReady || currentTab !== 'catalog' || !canViewCatalogOnly) {
      setPriceHistory([]);
      return;
    }
    let cancelled = false;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    void fetchPriceHistoryOnce(profileIsSuperAdmin, branchScope)
      .then((list) => {
        if (!cancelled) setPriceHistory(list);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, currentTab, canViewCatalogOnly, profileIsSuperAdmin, profileBranchScopeKey, catalogMetaTick]);

  // 4. Clientes (lectura única solo en POS; en Ventas/Caja → Clientes se consulta bajo demanda)
  useEffect(() => {
    if (!workspaceReady || currentTab !== 'pos' || !canViewPosCreate) {
      if (currentTab !== 'pos') setCustomers([]);
      return;
    }
    let cancelled = false;
    void fetchCustomersSnapshotOnce(profileIsSuperAdmin, 50)
      .then((list) => {
        if (!cancelled) setCustomers(list);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, currentTab, canViewPosCreate, profileIsSuperAdmin]);

  // 5. Notas / pedidos en espera (en vivo con límite 60 solo mientras el cajero está en POS)
  useEffect(() => {
    if (isSleeping) return;
    if (!workspaceReady || currentTab !== 'pos' || !canViewPosCreate) {
      setHeldOrders([]);
      return;
    }
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    return subscribeHeldOrders(profileIsSuperAdmin, branchScope, setHeldOrders, (err) =>
      setSyncError(extractReadableError(err))
    );
  }, [workspaceReady, isSleeping, currentTab, canViewPosCreate, profileIsSuperAdmin, profileBranchScopeKey]);

  // 6. PINes de supervisor (lectura única en POS o Centro Admin)
  useEffect(() => {
    if (
      !workspaceReady ||
      !(currentTab === 'pos' || currentTab === 'admin_hub') ||
      !(profileIsSuperAdmin || canViewPosCreate)
    ) {
      return;
    }
    let cancelled = false;
    void fetchSupervisorPinsOnce()
      .then((list) => {
        if (!cancelled) setSupervisorPins(list);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, currentTab, profileIsSuperAdmin, canViewPosCreate, usersRefreshTick]);

  // 7. Movimientos de caja: CERO escucha automática (consulta bajo demanda en Ventas/Caja y modal de POS)
  useEffect(() => {
    setCashMovements([]);
  }, [currentTab]);

  // 8. Documentos SUNAT: CERO lectura automática (se consulta bajo demanda en Ventas/Caja y en Reportes)
  useEffect(() => {
    setSunatDocuments([]);
  }, [currentTab]);

  // 9. Movimientos de inventario y transferencias (lectura única compacta solo en Inventario; CERO en Reportes)
  useEffect(() => {
    const needMovements = workspaceReady && currentTab === 'inventory' && canViewInventory;
    if (!needMovements) {
      setMovements([]);
      return;
    }
    let cancelled = false;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    void fetchInventoryMovementsOnce(profileIsSuperAdmin, branchScope, 60)
      .then((list) => {
        if (!cancelled) setMovements(list);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [
    workspaceReady,
    currentTab,
    canViewInventory,
    profileIsSuperAdmin,
    profileBranchScopeKey,
    inventoryRefreshTick,
  ]);

  useEffect(() => {
    if (!workspaceReady || currentTab !== 'inventory' || !canViewInventory) {
      setTransfers([]);
      return;
    }
    let cancelled = false;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    void fetchStockTransfersOnce(profileIsSuperAdmin, branchScope)
      .then((list) => {
        if (!cancelled) setTransfers(list);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(extractReadableError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [
    workspaceReady,
    currentTab,
    canViewInventory,
    profileIsSuperAdmin,
    profileBranchScopeKey,
    inventoryRefreshTick,
  ]);

  // 10. Compras, Órdenes de Compra, Proveedores y Devoluciones (lectura única con getDocs SOLO en Compras; refrescada al guardar/editar/anular)
  useEffect(() => {
    if (!workspaceReady || currentTab !== 'compras' || !canViewCompras) {
      setPurchases([]);
      setPurchaseOrders([]);
      return;
    }
    let cancelled = false;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    const onErr = (err: unknown) => {
      if (!cancelled) setSyncError(extractReadableError(err));
    };
    void fetchPurchasesOnce(profileIsSuperAdmin, branchScope, 50)
      .then((list) => {
        if (!cancelled) setPurchases(list);
      })
      .catch(onErr);
    void fetchPurchaseOrdersOnce(profileIsSuperAdmin, branchScope, 50)
      .then((list) => {
        if (!cancelled) setPurchaseOrders(list);
      })
      .catch(onErr);
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, currentTab, canViewCompras, profileIsSuperAdmin, profileBranchScopeKey, comprasRefreshTick]);

  useEffect(() => {
    if (!workspaceReady || currentTab !== 'compras' || !(canViewCompras || canViewInventory)) {
      setSuppliers([]);
      setSupplierReturns([]);
      return;
    }
    let cancelled = false;
    const branchScope = profileBranchScopeKey ? profileBranchScopeKey.split(',') : [];
    const onErr = (err: unknown) => {
      if (!cancelled) setSyncError(extractReadableError(err));
    };
    void fetchSuppliersOnce()
      .then((list) => {
        if (!cancelled) setSuppliers(list);
      })
      .catch(onErr);
    void fetchSupplierReturnsOnce(profileIsSuperAdmin, branchScope, 50)
      .then((list) => {
        if (!cancelled) setSupplierReturns(list);
      })
      .catch(onErr);
    return () => {
      cancelled = true;
    };
  }, [
    workspaceReady,
    currentTab,
    canViewCompras,
    canViewInventory,
    profileIsSuperAdmin,
    profileBranchScopeKey,
    comprasRefreshTick,
  ]);

  // Permitir cerrar con la tecla Esc cualquier ventana modal visible que tenga botón X para salir
  useEffect(() => {
    if (isSleeping) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const overlays = Array.from(document.querySelectorAll<HTMLElement>('.fixed.inset-0')).filter(
        (el) => {
          if (el.classList.contains('pointer-events-none')) return false;
          if (el.getAttribute('aria-hidden') === 'true') return false;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
            return false;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        }
      );
      if (overlays.length === 0) return;

      // Elegir la ventana modal superior (mayor z-index, o última en el DOM)
      const ranked = overlays
        .map((el, idx) => {
          const zRaw = window.getComputedStyle(el).zIndex;
          const z = Number.isFinite(Number(zRaw)) ? Number(zRaw) : 0;
          return { el, idx, z };
        })
        .sort((a, b) => (b.z !== a.z ? b.z - a.z : b.idx - a.idx));

      const topModal = ranked[0]?.el;
      if (!topModal) return;

      const isUsableButton = (btn: HTMLButtonElement) => {
        if (btn.disabled) return false;
        const rect = btn.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      const closeByLabel = Array.from(
        topModal.querySelectorAll<HTMLButtonElement>('button[aria-label^="Cerrar" i]')
      ).find(isUsableButton);

      const closeByIcon = Array.from(topModal.querySelectorAll<HTMLButtonElement>('button')).find(
        (btn) => {
          if (!isUsableButton(btn)) return false;
          if (!btn.querySelector('svg.lucide-x')) return false;
          const text = (btn.textContent || '').trim();
          return text === '';
        }
      );

      const targetBtn = closeByLabel || closeByIcon;
      if (targetBtn) {
        e.preventDefault();
        targetBtn.click();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSleeping]);

  const handleQuickToggleTheme = (nextMode: 'light' | 'dark') => {
    setQuickThemeOverride(nextMode);
    try {
      window.localStorage.setItem('erp_quick_theme_mode_v1', nextMode);
    } catch {
      // Ignorar errores de localStorage
    }
    if (profile && (profileIsSuperAdmin || can('panel_admin', 'editar'))) {
      void saveUiPreferences({
        actorUid: profile.uid,
        actorName: profile.fullName,
        prefs: {
          ...uiPreferences,
          themeMode: nextMode,
        },
      })
        .then(() => {
          setQuickThemeOverride(null);
          try {
            window.localStorage.removeItem('erp_quick_theme_mode_v1');
          } catch {
            // Ignorar
          }
        })
        .catch(() => undefined);
    }
  };

  if (screenState === 'loading') {
    return (
      <div className="min-h-screen bg-slate-50 flex">
        <div className="hidden lg:flex w-72 border-r border-slate-200 bg-white p-4 flex-col gap-4 shrink-0">
          <div className="h-10 rounded-lg bg-slate-100 animate-pulse" />
          <div className="space-y-2.5 flex-1">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-12 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
          <div className="h-24 rounded-xl bg-slate-100 animate-pulse" />
        </div>
        <div className="flex-1 flex flex-col">
          <div className="h-14 border-b border-slate-200 bg-white px-6 flex items-center justify-between">
            <div className="h-4 w-56 rounded bg-slate-100 animate-pulse" />
            <div className="h-8 w-28 rounded-lg bg-slate-100 animate-pulse" />
          </div>
          <div className="p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
            <div className="h-8 w-72 rounded bg-slate-200/70 animate-pulse" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-28 rounded-xl bg-white border border-slate-200 p-5 space-y-3">
                  <div className="h-3 w-24 rounded bg-slate-100 animate-pulse" />
                  <div className="h-7 w-32 rounded bg-slate-200/80 animate-pulse" />
                </div>
              ))}
            </div>
            <div className="h-64 rounded-xl bg-white border border-slate-200 animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (screenState !== 'ready' || !profile) {
    return <LoginView />;
  }

  const effectiveUiPreferences: UiPreferences = quickThemeOverride
    ? { ...uiPreferences, themeMode: quickThemeOverride }
    : uiPreferences;

  return (
    <UiSettingsProvider companySettings={companySettings} uiPreferences={effectiveUiPreferences}>
      <div className="erp-workspace-enter">
        <ErpWorkspaceShell
          onActiveTabChange={handleActiveTabChange}
          onQuickToggleTheme={handleQuickToggleTheme}
          isSleeping={isSleeping}
          data={{
            roles,
            users,
            supervisorPins,
            sessions,
            branches,
            warehouses,
            registers,
            seriesList,
            categories,
            brands,
            products,
            productPacks,
            branchConfigs,
            priceHistory,
            balances,
            movements,
            transfers,
            customers,
            cashSessions,
            cashMovements,
            sales,
            heldOrders,
            suppliers,
            purchaseOrders,
            purchases,
            supplierReturns,
            sunatDocuments,
            syncError,
          }}
        />
      </div>
      {showWelcomeTransition && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[100] pointer-events-none bg-slate-950/75 backdrop-blur-md flex items-center justify-center erp-welcome-overlay print:hidden"
        >
          <div className="erp-welcome-badge px-8 py-6 rounded-3xl bg-white/95 dark:bg-slate-900/95 border border-white/40 dark:border-slate-700/80 shadow-2xl flex flex-col items-center text-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <p className="text-base font-semibold text-slate-900 dark:text-white">
                ¡Bienvenido, {profile.fullName}!
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Ingresando al sistema...
              </p>
            </div>
          </div>
        </div>
      )}
      <SleepOverlay
        open={isSleeping}
        mode={isPosActiveTab ? 'pos' : 'admin'}
        timeoutMinutes={activeSleepMinutes}
        userName={profile.fullName}
        onResume={resumeFromSleep}
      />
    </UiSettingsProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ErpWorkspace />
      </AuthProvider>
    </ErrorBoundary>
  );
}
