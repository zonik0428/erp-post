import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Building2,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Monitor,
  Package,
  ReceiptText,
  Settings,
  ShoppingBag,
  X,
} from 'lucide-react';
import { AdminHubView, type AdminHubSubTab } from './components/AdminHubView.tsx';
import { CashControlSalesView } from './components/CashControlSalesView.tsx';
import { CatalogProductsView } from './components/CatalogProductsView.tsx';
import { ComprasView } from './components/ComprasView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { InventoryWarehousesView } from './components/InventoryWarehousesView.tsx';
import { LoginView } from './components/LoginView.tsx';
import { OverviewPanel } from './components/OverviewPanel.tsx';
import { PosTerminalView } from './components/PosTerminalView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SettingsAppearanceView } from './components/SettingsAppearanceView.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { UiSettingsProvider, useUiSettings } from './context/UiSettingsContext.tsx';
import { extractReadableError } from './lib/firestoreErrors.ts';
import {
  saveSupervisorPin,
  subscribeAuditLogs,
  subscribeRoles,
  subscribeSessions,
  subscribeSupervisorPins,
  subscribeUsers,
} from './services/erpStage1Service.ts';
import {
  subscribeBranches,
  subscribeCashRegisters,
  subscribeDocumentSeries,
  subscribeWarehouses,
} from './services/erpStage2Service.ts';
import {
  subscribeBranchProductConfigs,
  subscribeBrands,
  subscribeCategories,
  subscribeInventoryBalances,
  subscribeInventoryMovements,
  subscribePriceHistory,
  subscribeProducts,
  subscribeStockTransfers,
} from './services/erpStage3Service.ts';
import {
  subscribeCashMovements,
  subscribeCashSessions,
  subscribeCustomers,
  subscribeHeldOrders,
  subscribeSales,
} from './services/erpStage4Service.ts';
import {
  subscribeCompanySettings,
  subscribeProductPacks,
  subscribePurchaseOrders,
  subscribePurchases,
  subscribeSunatDocuments,
  subscribeSupplierReturns,
  subscribeSuppliers,
  subscribeUiPreferences,
} from './services/erpStage5Service.ts';
import {
  DEFAULT_COMPANY_SETTINGS,
  DEFAULT_UI_PREFERENCES,
  type AuditLogEntry,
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
  auditLogs: AuditLogEntry[];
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

function ErpWorkspaceShell({ data }: { data: WorkspaceData }) {
  const { profile, role, logout, can, changeOwnPassword, hasPasswordAuth } = useAuth();
  const { companySettings, uiPreferences, accent, sidebarTokens, densityTokens, fontScaleClass } =
    useUiSettings();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [adminSubTab, setAdminSubTab] = useState<AdminHubSubTab | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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

  if (!profile) return null;

  const isAdmin = Boolean(profile.isSuperAdmin);
  const canManageOwnPin = isAdmin || can('pos_ventas', 'autorizar');

  const handleNavigate = (tab: WorkspaceTab, preferredAdminSubTab?: AdminHubSubTab) => {
    setAdminSubTab(preferredAdminSubTab);
    setActiveTab(tab);
    setMobileMenuOpen(false);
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
        onExitPos={() => setActiveTab('overview')}
        onGoToCashHistory={() => setActiveTab('sales_cash')}
      />
    );
  }

  // Arquitectura limpia de 9 módulos bien organizados
  const navItems: { id: WorkspaceTab; label: string; icon: React.ReactNode; visible: boolean }[] = [
    {
      id: 'overview',
      label: 'Resumen Ejecutivo',
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
      visible: true,
    },
    {
      id: 'pos',
      label: 'Terminal POS',
      icon: <Monitor className="w-4 h-4 shrink-0" />,
      visible: isAdmin || can('pos_ventas', 'crear'),
    },
    {
      id: 'sales_cash',
      label: 'Ventas, Caja y SUNAT',
      icon: <ReceiptText className="w-4 h-4 shrink-0" />,
      visible: isAdmin || can('pos_ventas', 'ver') || can('facturacion_sunat', 'ver'),
    },
    {
      id: 'catalog',
      label: 'Productos, Precios y Packs',
      icon: <Package className="w-4 h-4 shrink-0" />,
      visible: isAdmin || can('productos', 'ver'),
    },
    {
      id: 'inventory',
      label: 'Inventario y Kárdex',
      icon: <Boxes className="w-4 h-4 shrink-0" />,
      visible: isAdmin || can('inventario', 'ver'),
    },
    {
      id: 'compras',
      label: 'Compras',
      icon: <ShoppingBag className="w-4 h-4 shrink-0" />,
      visible: isAdmin || can('compras', 'ver'),
    },
    {
      id: 'reports',
      label: 'Reportes Gerenciales',
      icon: <BarChart3 className="w-4 h-4 shrink-0" />,
      visible: isAdmin || can('reportes', 'ver'),
    },
    {
      id: 'admin_hub',
      label: 'Sedes, Usuarios y Auditoría',
      icon: <Building2 className="w-4 h-4 shrink-0" />,
      visible: true,
    },
    {
      id: 'settings',
      label: 'Configuración e Interfaz',
      icon: <Settings className="w-4 h-4 shrink-0" />,
      visible: isAdmin || can('panel_admin', 'ver'),
    },
  ];

  const visibleNav = navItems.filter((item) => item.visible);

  const sidebarContent = (
    <div className={`flex flex-col h-full border-r ${sidebarTokens.aside} ${sidebarTokens.border}`}>
      <div className={`px-5 py-5 border-b ${sidebarTokens.border}`}>
        <p className={`text-xs font-medium ${sidebarTokens.subtext}`}>
          {uiPreferences.brandSubtitle || 'ERP Empresarial'}
        </p>
        <p className={`text-sm font-semibold mt-0.5 leading-snug ${sidebarTokens.titleText}`}>
          {companySettings.tradeName}
        </p>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {visibleNav.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 ${densityTokens.navPy} text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                active ? accent.navActive : sidebarTokens.itemIdle
              }`}
            >
              {item.icon}
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className={`p-4 border-t ${sidebarTokens.footerBg} space-y-2.5`}>
        <div>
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
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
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
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Mi PIN Supervisor
            </button>
          )}

          <button
            type="button"
            onClick={() => void logout()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  );

  const currentTitle = visibleNav.find((n) => n.id === activeTab)?.label ?? 'Resumen';

  return (
    <div className={`min-h-screen bg-slate-50 flex ${fontScaleClass} print:bg-white`}>
      {/* Barra lateral desktop */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen print:hidden">
        {sidebarContent}
      </aside>

      {/* Drawer móvil */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div className="fixed inset-0 bg-slate-950/40" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[85vw] h-full bg-white z-10">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute right-3 top-4 p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              aria-label="Cerrar menú"
            >
              <X className="w-5 h-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Contenido principal */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-8 h-14 flex items-center justify-between gap-4 sticky top-0 z-30 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              <span className="font-medium text-slate-900">{companySettings.tradeName}</span>
              <span aria-hidden="true">/</span>
              <span className="truncate">{currentTitle}</span>
            </div>
          </div>

          {uiPreferences.showClockLima && (
            <div className="text-xs text-slate-500 font-mono whitespace-nowrap shrink-0">
              America/Lima
            </div>
          )}
        </header>

        <main className={`flex-1 ${densityTokens.mainPad} max-w-7xl w-full mx-auto print:p-0 print:max-w-none`}>
          {data.syncError && (
            <div className="mb-6 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
              {data.syncError}
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewPanel
              users={data.users}
              roles={data.roles}
              sessions={data.sessions}
              auditLogs={data.auditLogs}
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
              onOpenPos={() => setActiveTab('pos')}
            />
          )}
          {activeTab === 'catalog' && (
            <CatalogProductsView
              branches={data.branches}
              warehouses={data.warehouses}
              categories={data.categories}
              brands={data.brands}
              products={data.products}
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
              sales={data.sales}
              purchases={data.purchases}
              cashSessions={data.cashSessions}
              balances={data.balances}
              movements={data.movements}
              sunatDocuments={data.sunatDocuments}
              seriesList={data.seriesList}
            />
          )}
          {activeTab === 'admin_hub' && (
            <AdminHubView
              branches={data.branches}
              warehouses={data.warehouses}
              registers={data.registers}
              seriesList={data.seriesList}
              users={data.users}
              supervisorPins={data.supervisorPins}
              roles={data.roles}
              sessions={data.sessions}
              auditLogs={data.auditLogs}
              preferredSubTab={adminSubTab}
            />
          )}
          {activeTab === 'settings' && <SettingsAppearanceView />}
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
  const { screenState, profile } = useAuth();

  const [roles, setRoles] = useState<ErpRole[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [supervisorPins, setSupervisorPins] = useState<SupervisorPin[]>([]);
  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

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
  const [uiPreferences, setUiPreferences] = useState<UiPreferences>({
    ...DEFAULT_UI_PREFERENCES,
    updatedByUid: '',
  });

  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    if (screenState !== 'ready' || !profile || profile.status !== 'active') return;
    setSyncError(null);
    const isAdminUser = Boolean(profile.isSuperAdmin);

    const unsubs = [
      subscribeRoles(isAdminUser, setRoles, (err) => setSyncError(extractReadableError(err))),
      subscribeSessions(isAdminUser, profile.uid, setSessions, (err) => setSyncError(extractReadableError(err))),
      subscribeAuditLogs(isAdminUser, profile.uid, setAuditLogs, (err) => setSyncError(extractReadableError(err))),
      subscribeBranches(isAdminUser, setBranches, (err) => setSyncError(extractReadableError(err))),
      subscribeWarehouses(isAdminUser, setWarehouses, (err) => setSyncError(extractReadableError(err))),
      subscribeCashRegisters(isAdminUser, setRegisters, (err) => setSyncError(extractReadableError(err))),
      subscribeDocumentSeries(isAdminUser, setSeriesList, (err) => setSyncError(extractReadableError(err))),
      subscribeCategories(isAdminUser, setCategories, (err) => setSyncError(extractReadableError(err))),
      subscribeBrands(isAdminUser, setBrands, (err) => setSyncError(extractReadableError(err))),
      subscribeProducts(isAdminUser, profile.branchScope, setProducts, (err) => setSyncError(extractReadableError(err))),
      subscribeProductPacks(isAdminUser, profile.branchScope, setProductPacks, (err) => setSyncError(extractReadableError(err))),
      subscribeBranchProductConfigs(isAdminUser, profile.branchScope, setBranchConfigs, (err) => setSyncError(extractReadableError(err))),
      subscribePriceHistory(isAdminUser, profile.branchScope, setPriceHistory, (err) => setSyncError(extractReadableError(err))),
      subscribeInventoryBalances(isAdminUser, profile.branchScope, setBalances, (err) => setSyncError(extractReadableError(err))),
      subscribeInventoryMovements(isAdminUser, profile.branchScope, setMovements, (err) => setSyncError(extractReadableError(err))),
      subscribeStockTransfers(isAdminUser, profile.branchScope, setTransfers, (err) => setSyncError(extractReadableError(err))),
      subscribeCustomers(isAdminUser, setCustomers, (err) => setSyncError(extractReadableError(err))),
      subscribeCashSessions(isAdminUser, profile.branchScope, setCashSessions, (err) => setSyncError(extractReadableError(err))),
      subscribeCashMovements(isAdminUser, profile.branchScope, setCashMovements, (err) => setSyncError(extractReadableError(err))),
      subscribeSales(isAdminUser, profile.branchScope, setSales, (err) => setSyncError(extractReadableError(err))),
      subscribeHeldOrders(isAdminUser, profile.branchScope, setHeldOrders, (err) => setSyncError(extractReadableError(err))),
      subscribeSupervisorPins(setSupervisorPins, (err) => setSyncError(extractReadableError(err))),
      subscribeSuppliers(setSuppliers, (err) => setSyncError(extractReadableError(err))),
      subscribePurchaseOrders(isAdminUser, profile.branchScope, setPurchaseOrders, (err) => setSyncError(extractReadableError(err))),
      subscribePurchases(isAdminUser, profile.branchScope, setPurchases, (err) => setSyncError(extractReadableError(err))),
      subscribeSupplierReturns(isAdminUser, profile.branchScope, setSupplierReturns, (err) => setSyncError(extractReadableError(err))),
      subscribeSunatDocuments(isAdminUser, profile.branchScope, setSunatDocuments, (err) => setSyncError(extractReadableError(err))),
      subscribeCompanySettings(setCompanySettings, (err) => setSyncError(extractReadableError(err))),
      subscribeUiPreferences(setUiPreferences, (err) => setSyncError(extractReadableError(err))),
    ];

    if (isAdminUser) {
      unsubs.push(subscribeUsers(setUsers, (err) => setSyncError(extractReadableError(err))));
    } else {
      setUsers([profile]);
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [screenState, profile]);

  if (screenState === 'loading') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-slate-900 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-700">Verificando credenciales y permisos...</p>
        </div>
      </div>
    );
  }

  if (screenState !== 'ready' || !profile) {
    return <LoginView />;
  }

  return (
    <UiSettingsProvider companySettings={companySettings} uiPreferences={uiPreferences}>
      <ErpWorkspaceShell
        data={{
          roles,
          users,
          supervisorPins,
          sessions,
          auditLogs,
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
