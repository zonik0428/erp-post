import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowLeft,
  ArrowUpCircle,
  Banknote,
  Barcode,
  Building2,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  Download,
  FileText,
  KeyRound,
  Keyboard,
  LayoutGrid,
  List,
  Lock,
  Minus,
  Package,
  PauseCircle,
  Percent,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
  Unlock,
  UserPlus,
  Volume2,
  VolumeX,
  Wallet,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import { extractReadableError, formatLimaDateTime, formatPEN } from '../lib/firestoreErrors.ts';
import { isDisplayableProductImage } from '../lib/imageUtils.ts';
import { buildFallbackSunatQrString } from '../lib/sunatDownloads.ts';
import { downloadReceiptPdf } from '../lib/pdfDownloads.ts';
import {
  buildCatalogScopeKey,
  CATALOG_CACHE_UPDATED_EVENT,
  loadPosBranchDataCache,
  loadPosCatalogCache,
  savePosBranchDataCache,
} from '../lib/posCatalogCache.ts';
import {
  filterAndRankProducts,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../lib/productSearch.ts';
import {
  applyPosDesignCssVars,
  clearPosRecentProductIds,
  eventMatchesShortcut,
  loadPosDeviceDesign,
  loadPosLocalPrefs,
  loadPosRecentProductIds,
  loadPosScreenLocked,
  playPosSound,
  pushPosRecentProductId,
  resetPosLocalPrefs,
  savePosLocalPrefs,
  savePosScreenLocked,
  sanitizePosDeviceDesign,
  subscribePosDeviceDesignChanged,
  subscribePosLocalPrefsChanged,
  type PosDeviceDesignConfig,
  type PosLocalPrefs,
} from '../lib/posLocalPrefs.ts';
import {
  PosAnimatedCobrarButton,
  PosAnimatedTotal,
  normalizePosTotalAnimation,
  normalizePosTotalAnimationTarget,
} from './PosAnimatedTotal.tsx';
import { PosCuadreModal } from './PosCuadreModal.tsx';
import { PosLocalPrefsModal, type PrefsTab } from './PosLocalPrefsModal.tsx';
import {
  PosQuickCalculatorModal,
  PosShortcutsHelpModal,
  PosVisualLockOverlay,
} from './PosQuickTools.tsx';
import { PrintableReceiptDocument } from './PrintableReceiptDocument.tsx';
import { DiscountApprovalCenter } from './DiscountApprovalCenter.tsx';
import { verifySupervisorPinForUser } from '../services/erpStage1Service.ts';
import {
  cancelDiscountRequest,
  createDiscountRequest,
  markDiscountRequestUsed,
  playDiscountAlertChime,
  subscribeDiscountRequestById,
} from '../services/discountApprovalService.ts';
import {
  cancelHeldOrder,
  closeCashSession,
  createHeldOrder,
  createPosSale,
  fetchCashMovementsBySessionId,
  fetchCustomerById,
  fetchProductById,
  fetchUserPosFavorites,
  openCashSession,
  reconnectCashRegister,
  recordCashDrawerMovement,
  saveCustomer,
  saveUserPosFavorites,
  searchCustomersServer,
  searchPosProductsServer,
  syncPosCatalogSnapshot,
  updateRegisterHeartbeat,
  type CartPackSaleLineInput,
  type CartSaleLineInput,
  type PosSearchProductHit,
  type SalePaymentInput,
} from '../services/erpStage4Service.ts';
import {
  subscribeCatalogVersionSeal,
  type CatalogVersionSeal,
} from '../services/erpStage3Service.ts';
import { lookupPeruvianDocument } from '../services/documentLookupService.ts';
import { emitSunatDocumentForSale } from '../services/erpStage5Service.ts';
import {
  PAYMENT_METHOD_OPTIONS,
  normalizeDefaultPosDocumentType,
  resolveBranchFiscalCompany,
  type Branch,
  type BranchProductConfig,
  type CashMovement,
  type CashMovementType,
  type CashRegister,
  type CashSession,
  type Category,
  type Customer,
  type CustomerDocType,
  type CustomerType,
  type DiscountRequest,
  type DocumentSeries,
  type HeldOrder,
  type HeldOrderKind,
  type InventoryBalance,
  type PaymentMethodType,
  type Product,
  type ProductPack,
  type SaleRecord,
  type SunatDocumentRecord,
  type SupervisorPin,
  type UiPosCardSize,
  type Warehouse,
} from '../types/erp.ts';

interface PosTerminalViewProps {
  branches: Branch[];
  warehouses: Warehouse[];
  registers: CashRegister[];
  seriesList: DocumentSeries[];
  categories: Category[];
  products: Product[];
  productPacks?: ProductPack[];
  branchConfigs: BranchProductConfig[];
  balances: InventoryBalance[];
  customers: Customer[];
  cashSessions: CashSession[];
  heldOrders: HeldOrder[];
  supervisorPins: SupervisorPin[];
  onExitPos: () => void;
  onGoToCashHistory: () => void;
  isSleeping?: boolean;
}

interface CartLine {
  product: Product;
  quantity: number;
  unitPrice: number;
  useWholesale: boolean;
  useOffer?: boolean;
  discountAmount: number;
  availableStock: number;
}

interface CartPackLine {
  pack: ProductPack;
  quantity: number;
  useWholesale: boolean;
  discountAmount: number;
  availableStock: number;
}

interface CheckoutPaymentRow {
  method: PaymentMethodType;
  baseAmount: number;
  amount: number;
  referenceCode: string;
}

interface PersistedPosCartLine {
  product: Product;
  quantity: number;
  unitPrice: number;
  useWholesale: boolean;
  useOffer?: boolean;
  discountAmount: number;
  availableStock: number;
}

interface PersistedPosPackLine {
  pack: ProductPack;
  quantity: number;
  useWholesale: boolean;
  discountAmount: number;
  availableStock: number;
}

interface PersistedPosDraft {
  selectedBranchId: string;
  selectedRegisterId: string;
  docType: 'boleta' | 'factura' | 'ticket';
  docTypeManuallySet?: boolean;
  selectedCustomerId: string;
  saleNotes: string;
  activeHeldOrderId?: string;
  activeHeldOrderSnapshot?: HeldOrder | null;
  searchQuery?: string;
  selectedCategoryId?: string;
  checkoutModalOpen?: boolean;
  paymentRows?: CheckoutPaymentRow[];
  cashTenderedInput?: string;
  idempotencyKey?: string;
  verifiedSupervisor?: {
    uid: string;
    name: string;
    maxDiscount?: number;
    requestId?: string;
    via?: 'pin' | 'remote';
  } | null;
  globalDiscountMode?: 'amount' | 'percent';
  globalDiscountValue?: string;
  cart: PersistedPosCartLine[];
  cartPacks: PersistedPosPackLine[];
  updatedAt: number;
}

const round2Pos = (n: number): number => Math.round(n * 100) / 100;
const round3Pos = (n: number): number => Math.round(n * 1000) / 1000;

const isCardPaymentMethod = (method: PaymentMethodType): boolean =>
  method === 'tarjeta_debito' || method === 'tarjeta_credito';

// Recargo configurable por pago con tarjeta redondeado a 10 céntimos
const calcCardGrossAmount = (
  baseAmount: number,
  surchargeEnabled = true,
  surchargePercent = 5
): number => {
  if (baseAmount <= 0) return 0;
  const cleanPct = surchargeEnabled ? Math.min(25, Math.max(0, surchargePercent)) : 0;
  if (cleanPct <= 0) return round2Pos(baseAmount);
  return Math.max(
    round2Pos(baseAmount),
    round2Pos(Math.round(baseAmount * (1 + cleanPct / 100) * 10) / 10)
  );
};

function PosProductThumb({
  src,
  alt,
  size,
}: {
  src: string;
  alt: string;
  size: UiPosCardSize;
}) {
  const [failed, setFailed] = useState(false);
  const heightClass =
    size === 'compact'
      ? 'h-24'
      : size === 'standard'
        ? 'h-32'
        : 'h-40 sm:h-44';

  if (!isDisplayableProductImage(src) || failed) {
    return (
      <div
        className={`pos-aurora-thumb-placeholder w-full ${heightClass} rounded-lg bg-slate-50 border border-dashed border-slate-300 flex flex-col items-center justify-center gap-1 text-slate-300`}
      >
        <Package className={size === 'compact' ? 'w-7 h-7 stroke-[1.5]' : 'w-10 h-10 stroke-[1.5]'} />
      </div>
    );
  }
  return (
    <div
      className={`pos-aurora-thumb-image w-full ${heightClass} rounded-lg overflow-hidden bg-white border border-slate-200/80 p-1.5 flex items-center justify-center`}
    >
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
}

export function PosTerminalView({
  branches,
  warehouses,
  registers,
  seriesList,
  categories,
  products,
  productPacks = [],
  branchConfigs,
  balances,
  customers,
  cashSessions,
  heldOrders,
  supervisorPins,
  onExitPos,
  onGoToCashHistory,
  isSleeping = false,
}: PosTerminalViewProps) {
  const { profile, can, logout } = useAuth();
  const { companySettings, uiPreferences, accentHex } = useUiSettings();
  const posRootRef = useRef<HTMLDivElement | null>(null);
  const posGridColumns = uiPreferences.posGridColumns || 'auto';
  const globalPosCardSize = uiPreferences.posCardSize || 'large';
  const [localPrefs, setLocalPrefs] = useState<PosLocalPrefs>(() =>
    loadPosLocalPrefs(profile?.uid)
  );
  const [deviceDesign, setDeviceDesign] = useState<PosDeviceDesignConfig>(() =>
    loadPosDeviceDesign()
  );
  const [recentProductIds, setRecentProductIds] = useState<string[]>(() =>
    loadPosRecentProductIds(profile?.uid)
  );
  const [prefsModalOpen, setPrefsModalOpen] = useState(false);
  const [prefsInitialTab, setPrefsInitialTab] = useState<PrefsTab | undefined>(undefined);
  const [cuadreModalOpen, setCuadreModalOpen] = useState(false);
  const [calcModalOpen, setCalcModalOpen] = useState(false);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const [screenLocked, setScreenLocked] = useState<boolean>(() => {
    const prefs = loadPosLocalPrefs(profile?.uid);
    return prefs.lockPinEnabled && Boolean(prefs.lockPinHash)
      ? loadPosScreenLocked(profile?.uid)
      : false;
  });
  const [confirmClearCartOpen, setConfirmClearCartOpen] = useState(false);
  const [lastCompletedSale, setLastCompletedSale] = useState<SaleRecord | null>(null);
  const [committedEnterQuery, setCommittedEnterQuery] = useState('');
  const cashTenderedInputRef = useRef<HTMLInputElement>(null);
  const prefsHydratedUidRef = useRef<string | null>(profile?.uid ?? null);
  const effectiveCardSize: UiPosCardSize =
    localPrefs.cardSizeOverride === 'global' ? globalPosCardSize : localPrefs.cardSizeOverride;
  const posCardSize: UiPosCardSize = effectiveCardSize;
  const cardSurchargeEnabled = companySettings.cardSurchargeEnabled !== false;
  const cardSurchargePercent = Math.min(
    25,
    Math.max(0, round2Pos(Number(companySettings.cardSurchargePercent ?? 5) || 0))
  );
  const cardSurchargeFactor =
    cardSurchargeEnabled && cardSurchargePercent > 0 ? 1 + cardSurchargePercent / 100 : 1;
  const isAdmin = Boolean(profile?.isSuperAdmin);
  const canCreateSale = isAdmin || can('pos_ventas', 'crear');

  const searchInputRef = useRef<HTMLInputElement>(null);
  const receiptSaleIdRef = useRef<string | null>(null);

  // Estado de conectividad obligatorio (100% online)
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  useEffect(() => {
    const up = () => setIsOnline(true);
    const down = () => setIsOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  // Selección de Sede, Caja y Almacén autorizados
  const authorizedBranches = useMemo(() => {
    const active = branches.filter((b) => b.isActive);
    if (!profile || isAdmin || profile.branchScope.includes('ALL')) return active;
    return active.filter((b) => profile.branchScope.includes(b.code));
  }, [branches, profile, isAdmin]);

  const [selectedBranchId, setSelectedBranchId] = useState('');
  const activeBranch = useMemo(
    () => authorizedBranches.find((b) => b.id === selectedBranchId) ?? authorizedBranches[0] ?? null,
    [authorizedBranches, selectedBranchId]
  );

  const activeFiscalCompany = useMemo(
    () =>
      resolveBranchFiscalCompany(activeBranch, {
        ...companySettings,
        updatedByUid: profile?.uid || '',
      }),
    [activeBranch, companySettings, profile?.uid]
  );

  // Recargar preferencias locales por usuario cuando cambia la sesión
  useEffect(() => {
    const uid = profile?.uid ?? null;
    if (prefsHydratedUidRef.current === uid) return;
    prefsHydratedUidRef.current = uid;
    const loaded = loadPosLocalPrefs(uid ?? undefined);
    setLocalPrefs(loaded);
    setRecentProductIds(loadPosRecentProductIds(uid ?? undefined));
    setScreenLocked(
      loaded.lockPinEnabled && Boolean(loaded.lockPinHash)
        ? loadPosScreenLocked(uid ?? undefined)
        : false
    );
  }, [profile?.uid]);

  useEffect(() => {
    return subscribePosLocalPrefsChanged(profile?.uid, (next) => {
      setLocalPrefs(next);
    });
  }, [profile?.uid]);

  useEffect(() => {
    setDeviceDesign(loadPosDeviceDesign());
    return subscribePosDeviceDesignChanged((next) => {
      setDeviceDesign(next);
    });
  }, []);

  const effectiveDeviceDesign = useMemo<PosDeviceDesignConfig>(() => {
    if (uiPreferences.posDesignConfig) {
      return sanitizePosDeviceDesign(uiPreferences.posDesignConfig);
    }
    return deviceDesign;
  }, [uiPreferences.posDesignConfig, deviceDesign]);

  useEffect(() => {
    applyPosDesignCssVars(posRootRef.current, effectiveDeviceDesign, accentHex);
  }, [effectiveDeviceDesign, accentHex]);

  const setPosLocked = (locked: boolean) => {
    setScreenLocked(locked);
    if (localPrefs.lockPinEnabled && localPrefs.lockPinHash) {
      savePosScreenLocked(profile?.uid, locked);
    } else if (!locked) {
      savePosScreenLocked(profile?.uid, false);
    }
  };

  const updateLocalPrefs = (next: PosLocalPrefs) => {
    setLocalPrefs(next);
    savePosLocalPrefs(profile?.uid, next);
    if (!next.lockPinEnabled || !next.lockPinHash) {
      savePosScreenLocked(profile?.uid, false);
    }
  };

  const handleResetLocalPrefs = () => {
    const clean = resetPosLocalPrefs(profile?.uid);
    const preserved: PosLocalPrefs = {
      ...clean,
      lockPinEnabled: localPrefs.lockPinEnabled,
      lockPinHash: localPrefs.lockPinHash,
    };
    setLocalPrefs(preserved);
    savePosLocalPrefs(profile?.uid, preserved);
  };

  const handleClearRecentProducts = () => {
    clearPosRecentProductIds(profile?.uid);
    setRecentProductIds([]);
  };

  const recordRecentProduct = (productId: string) => {
    if (!profile?.uid || !productId) return;
    setRecentProductIds(
      pushPosRecentProductId(profile.uid, productId, localPrefs.maxRecentProducts)
    );
  };

  const authorizedRegisters = useMemo(() => {
    if (!activeBranch) return [];
    const branchRegs = registers.filter((r) => r.isActive && r.branchId === activeBranch.id);
    if (!profile || isAdmin || profile.registerScope.includes('ALL')) return branchRegs;
    return branchRegs.filter((r) => profile.registerScope.includes(r.code));
  }, [registers, activeBranch, profile, isAdmin]);

  const [selectedRegisterId, setSelectedRegisterId] = useState('');
  const activeRegister = useMemo(() => {
    const explicit = authorizedRegisters.find((r) => r.id === selectedRegisterId);
    if (explicit) return explicit;
    const uid = profile?.uid;
    if (uid) {
      const withMyOpenSession = authorizedRegisters.find((r) =>
        cashSessions.some((s) => s.registerId === r.id && s.status === 'open' && s.openedByUid === uid)
      );
      if (withMyOpenSession) return withMyOpenSession;
    }
    const completelyFree = authorizedRegisters.find(
      (r) => r.status !== 'disconnected' && !cashSessions.some((s) => s.registerId === r.id && s.status === 'open')
    );
    return completelyFree ?? authorizedRegisters[0] ?? null;
  }, [authorizedRegisters, selectedRegisterId, cashSessions, profile?.uid]);

  const activeWarehouse = useMemo(() => {
    if (!activeBranch) return null;
    const branchWhs = warehouses.filter((w) => w.isActive && w.branchId === activeBranch.id);
    return branchWhs.find((w) => w.isPrimary) ?? branchWhs[0] ?? null;
  }, [warehouses, activeBranch]);

  // Cada cajero opera estrictamente su propio turno abierto en POS (nunca hereda caja ajena)
  const activeSession = useMemo(() => {
    if (!activeRegister || !profile?.uid) return null;
    return (
      cashSessions.find(
        (s) =>
          s.registerId === activeRegister.id &&
          s.status === 'open' &&
          s.openedByUid === profile.uid
      ) ?? null
    );
  }, [cashSessions, activeRegister, profile?.uid]);

  const recentClosedSessions = useMemo(() => {
    if (!profile?.uid) return [];
    const toMs = (t?: { toMillis?: () => number } | null) =>
      t && typeof t.toMillis === 'function' ? t.toMillis() : 0;
    return cashSessions
      .filter((s) => {
        if (s.status !== 'closed') return false;
        if (isAdmin) return true;
        return s.openedByUid === profile.uid || s.closedByUid === profile.uid;
      })
      .sort((a, b) => toMs(b.closedAt ?? b.openedAt) - toMs(a.closedAt ?? a.openedAt))
      .slice(0, 20);
  }, [cashSessions, profile?.uid, isAdmin]);

  // Latido de caja cada 20 min (ahorro 4x en escrituras) y recuperación automática si quedó desconectada tras microcorte
  useEffect(() => {
    if (!activeSession || !activeRegister || !isOnline || isSleeping) return;
    const needsRecover = activeRegister.status === 'disconnected';
    void updateRegisterHeartbeat(activeRegister.id, needsRecover);
    const intervalId = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void updateRegisterHeartbeat(activeRegister.id, activeRegister.status === 'disconnected');
      }
    }, 1_200_000);
    return () => window.clearInterval(intervalId);
  }, [activeSession?.id, activeRegister?.id, activeRegister?.status, isOnline, isSleeping]);

  const [reconnectingRegister, setReconnectingRegister] = useState(false);

  // Estado del catálogo y carrito
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [serverHits, setServerHits] = useState<PosSearchProductHit[]>([]);
  const [searchingServer, setSearchingServer] = useState(false);
  const [cachedCatalogProducts, setCachedCatalogProducts] = useState<Product[]>([]);
  const [cachedBranchBalances, setCachedBranchBalances] = useState<InventoryBalance[]>([]);
  const [cachedBranchConfigs, setCachedBranchConfigs] = useState<BranchProductConfig[]>([]);
  const [fullCatalogSynced, setFullCatalogSynced] = useState(false);
  const [syncingFullCatalog, setSyncingFullCatalog] = useState(false);
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartPacks, setCartPacks] = useState<CartPackLine[]>([]);
  const [activeHeldOrderId, setActiveHeldOrderId] = useState<string | undefined>(undefined);
  const [activeHeldOrderSnapshot, setActiveHeldOrderSnapshot] = useState<HeldOrder | null>(null);
  const configuredDefaultDocType = normalizeDefaultPosDocumentType(
    companySettings.defaultPosDocumentType
  );
  const prevDefaultDocTypeRef = useRef(configuredDefaultDocType);
  const docTypeManuallySetRef = useRef(false);
  const [docType, setDocType] = useState<'boleta' | 'factura' | 'ticket'>(configuredDefaultDocType);
  const [selectedCustomerId, setSelectedCustomerId] = useState('varios');
  const [saleNotes, setSaleNotes] = useState('');

  // Favoritos independientes por usuario (1 lectura al abrir POS + 1 escritura debounced en la nube, con caché local por UID)
  const favStorageKey = profile?.uid ? `erp_pos_fav_ids_v2_${profile.uid}` : '';
  const [favoriteIdSet, setFavoriteIdSet] = useState<Set<string>>(() => {
    if (!profile?.uid) return new Set();
    try {
      const raw = window.localStorage.getItem(`erp_pos_fav_ids_v2_${profile.uid}`);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
    } catch {
      return new Set();
    }
  });
  const favSaveTimerRef = useRef<number | null>(null);
  const pendingFavSaveRef = useRef<{ uid: string; ids: string[] } | null>(null);

  useEffect(() => {
    const uid = profile?.uid || '';
    if (!uid) {
      setFavoriteIdSet(new Set());
      return;
    }
    try {
      const raw = window.localStorage.getItem(`erp_pos_fav_ids_v2_${uid}`);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      setFavoriteIdSet(
        new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [])
      );
    } catch {
      setFavoriteIdSet(new Set());
    }
    if (!isOnline) return;
    let cancelled = false;
    void fetchUserPosFavorites(uid).then((cloudIds) => {
      if (cancelled || cloudIds === null) return;
      setFavoriteIdSet(new Set(cloudIds));
      try {
        window.localStorage.setItem(`erp_pos_fav_ids_v2_${uid}`, JSON.stringify(cloudIds));
      } catch {
        // Ignorar errores de almacenamiento local
      }
    });
    return () => {
      cancelled = true;
    };
  }, [profile?.uid, isOnline]);

  useEffect(() => {
    return () => {
      if (favSaveTimerRef.current !== null) {
        window.clearTimeout(favSaveTimerRef.current);
        favSaveTimerRef.current = null;
      }
      const pending = pendingFavSaveRef.current;
      pendingFavSaveRef.current = null;
      if (pending) {
        void saveUserPosFavorites(pending.uid, pending.ids).catch(() => undefined);
      }
    };
  }, []);

  // Estados de micro-animaciones ligeras (solo transform/opacity, 0 consumo de datos)
  const [lastAddedCard, setLastAddedCard] = useState<{ key: string; tick: number } | null>(null);
  const [cartFlash, setCartFlash] = useState<{ key: string; tick: number } | null>(null);
  const [totalPulseTick, setTotalPulseTick] = useState(0);
  const [favTabBumping, setFavTabBumping] = useState(false);
  const [flyingStars, setFlyingStars] = useState<
    Array<{ id: number; startX: number; startY: number; dx: number; dy: number }>
  >([]);
  const favTabBtnRef = useRef<HTMLButtonElement | null>(null);
  const animTickRef = useRef(0);
  const favTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      favTimersRef.current.forEach((t) => window.clearTimeout(t));
      favTimersRef.current = [];
    };
  }, []);

  // Autorización de descuento por PIN presencial o solicitud remota al Admin
  const [verifiedSupervisor, setVerifiedSupervisor] = useState<{
    uid: string;
    name: string;
    maxDiscount?: number;
    requestId?: string;
    via?: 'pin' | 'remote';
  } | null>(null);
  const [globalDiscountMode, setGlobalDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [globalDiscountValue, setGlobalDiscountValue] = useState('');
  const [showGlobalDiscountRow, setShowGlobalDiscountRow] = useState(false);

  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinModalTab, setPinModalTab] = useState<'pin' | 'remote'>('pin');
  const [pinSupervisorUid, setPinSupervisorUid] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);

  const [discountReqReason, setDiscountReqReason] = useState('');
  const [activeDiscountReqId, setActiveDiscountReqId] = useState('');
  const [activeDiscountReq, setActiveDiscountReq] = useState<DiscountRequest | null>(null);
  const [sendingDiscountReq, setSendingDiscountReq] = useState(false);
  const [discountReqError, setDiscountReqError] = useState('');
  const [discountReqNowMs, setDiscountReqNowMs] = useState<number>(() => Date.now());

  const activeSupervisorPins = useMemo(
    () => supervisorPins.filter((p) => p.isActive),
    [supervisorPins]
  );

  // Feedback y estados modales
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [processing, setProcessing] = useState(false);

  // Modal Apertura de Caja
  const [openShiftModal, setOpenShiftModal] = useState(false);
  const [openingAmountInput, setOpeningAmountInput] = useState('0');

  // Modal Ingreso/Retiro de Efectivo
  const [drawerMovModal, setDrawerMovModal] = useState(false);
  const [drawerMovTab, setDrawerMovTab] = useState<'register' | 'history'>('register');
  const [drawerMovType, setDrawerMovType] = useState<CashMovementType>('withdrawal');
  const [drawerMovAmount, setDrawerMovAmount] = useState('');
  const [drawerMovReason, setDrawerMovReason] = useState('');
  const [myDrawerMovements, setMyDrawerMovements] = useState<CashMovement[]>([]);
  const [loadingMyDrawerMovs, setLoadingMyDrawerMovs] = useState(false);
  const [myDrawerMovError, setMyDrawerMovError] = useState('');

  // Modal Cierre de Caja
  const [closeShiftModal, setCloseShiftModal] = useState(false);
  const [declaredCashInput, setDeclaredCashInput] = useState('');
  const [closingNotesInput, setClosingNotesInput] = useState('');

  // Modal Nuevo Cliente rápido
  const [customerModal, setCustomerModal] = useState(false);
  const [custDocType, setCustDocType] = useState<CustomerDocType>('dni');
  const [custDocNumber, setCustDocNumber] = useState('');
  const [custFullName, setCustFullName] = useState('');
  const [custType, setCustType] = useState<CustomerType>('minorista');
  const [custAddress, setCustAddress] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [lookingUpCust, setLookingUpCust] = useState(false);
  const [custLookupMsg, setCustLookupMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [matchedExistingCustomer, setMatchedExistingCustomer] = useState<Customer | null>(null);
  const [extraPosCustomers, setExtraPosCustomers] = useState<Record<string, Customer>>({});
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [customerComboQuery, setCustomerComboQuery] = useState('');
  const [customerServerResults, setCustomerServerResults] = useState<Customer[]>([]);
  const [customerSearchingServer, setCustomerSearchingServer] = useState(false);
  const customerComboRef = useRef<HTMLDivElement>(null);

  // Modal Pedidos en Espera / Proformas / Pedidos con Adelanto
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [claimingOrderId, setClaimingOrderId] = useState<string | null>(null);
  const [heldModalError, setHeldModalError] = useState<string | null>(null);
  const [hiddenHeldOrderIds, setHiddenHeldOrderIds] = useState<string[]>([]);
  const [editingQtyKey, setEditingQtyKey] = useState<string | null>(null);
  const [editingQtyValue, setEditingQtyValue] = useState('');
  const qtyCancelRef = useRef(false);
  const qtyOriginalValueRef = useRef<number | null>(null);
  const [heldListTab, setHeldListTab] = useState<'all' | HeldOrderKind>('all');
  const [holdNameModalOpen, setHoldNameModalOpen] = useState(false);
  const [holdOrderKind, setHoldOrderKind] = useState<HeldOrderKind>('espera');
  const [holdOrderNameInput, setHoldOrderNameInput] = useState('');
  const [holdOrderNotesInput, setHoldOrderNotesInput] = useState('');
  const [proformaValidityDaysInput, setProformaValidityDaysInput] = useState('5');
  const [advanceDepositInput, setAdvanceDepositInput] = useState('');
  const [advanceDepositMethod, setAdvanceDepositMethod] = useState<PaymentMethodType>('efectivo');
  const [advanceDepositRefInput, setAdvanceDepositRefInput] = useState('');
  const [advanceReserveStock, setAdvanceReserveStock] = useState(true);
  const [previewHeldOrder, setPreviewHeldOrder] = useState<HeldOrder | null>(null);

  // Modal Pago Mixto (Checkout)
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [paymentRows, setPaymentRows] = useState<CheckoutPaymentRow[]>([]);
  const [cashTenderedInput, setCashTenderedInput] = useState('');

  // Modal Selección de Tarifa Normal vs Oferta
  const [offerChoicePending, setOfferChoicePending] = useState<{
    product: Product;
    retailRate: number;
    offerRate: number;
    wholesaleRate: number;
    stock: number;
  } | null>(null);

  // Modal Comprobante Emitido
  const [receiptSale, setReceiptSale] = useState<SaleRecord | null>(null);
  const [receiptSunatDoc, setReceiptSunatDoc] = useState<SunatDocumentRecord | null>(null);

  // Persistencia local del estado de trabajo en Punto de Venta para evitar perder ventas ante cortes de red, recargas o cierres
  const draftHydratedUidRef = useRef<string | null>(null);
  const skipNextCashSyncRef = useRef(false);
  const latestDraftJsonRef = useRef<string>('');

  useEffect(() => {
    const uid = profile?.uid;
    if (!uid) {
      draftHydratedUidRef.current = null;
      return;
    }
    if (draftHydratedUidRef.current === uid) return;

    try {
      const raw = window.localStorage.getItem(`erp_pos_draft_v1_${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedPosDraft>;
        if (typeof parsed.selectedBranchId === 'string') setSelectedBranchId(parsed.selectedBranchId);
        if (typeof parsed.selectedRegisterId === 'string') setSelectedRegisterId(parsed.selectedRegisterId);
        if (
          parsed.docType === 'boleta' ||
          parsed.docType === 'factura' ||
          parsed.docType === 'ticket'
        ) {
          const hasDraftItems =
            (Array.isArray(parsed.cart) && parsed.cart.some((c) => c && c.product && Number(c.quantity) > 0)) ||
            (Array.isArray(parsed.cartPacks) && parsed.cartPacks.some((pl) => pl && pl.pack && Number(pl.quantity) > 0));
          if (hasDraftItems && parsed.docTypeManuallySet === true) {
            docTypeManuallySetRef.current = true;
            setDocType(parsed.docType);
          } else {
            docTypeManuallySetRef.current = false;
            setDocType(configuredDefaultDocType);
          }
        } else {
          docTypeManuallySetRef.current = false;
          setDocType(configuredDefaultDocType);
        }
        if (typeof parsed.selectedCustomerId === 'string' && parsed.selectedCustomerId) {
          setSelectedCustomerId(parsed.selectedCustomerId);
        }
        if (typeof parsed.saleNotes === 'string') setSaleNotes(parsed.saleNotes);
        if (typeof parsed.activeHeldOrderId === 'string' || parsed.activeHeldOrderId === undefined) {
          setActiveHeldOrderId(parsed.activeHeldOrderId);
        }
        if (parsed.activeHeldOrderSnapshot && typeof parsed.activeHeldOrderSnapshot === 'object') {
          setActiveHeldOrderSnapshot(parsed.activeHeldOrderSnapshot);
        }
        if (
          typeof parsed.selectedCategoryId === 'string' &&
          ['all', '__favorites__', '__offers__', '__unassigned__', '__packs__'].includes(parsed.selectedCategoryId)
        ) {
          setSelectedCategoryId(parsed.selectedCategoryId);
        } else {
          setSelectedCategoryId(localPrefs.initialCategoryTab);
        }
        if (
          parsed.verifiedSupervisor &&
          typeof parsed.verifiedSupervisor.uid === 'string' &&
          typeof parsed.verifiedSupervisor.name === 'string'
        ) {
          setVerifiedSupervisor({
            uid: parsed.verifiedSupervisor.uid,
            name: parsed.verifiedSupervisor.name,
            maxDiscount:
              typeof parsed.verifiedSupervisor.maxDiscount === 'number'
                ? parsed.verifiedSupervisor.maxDiscount
                : undefined,
            requestId:
              typeof parsed.verifiedSupervisor.requestId === 'string'
                ? parsed.verifiedSupervisor.requestId
                : undefined,
            via:
              parsed.verifiedSupervisor.via === 'remote' || parsed.verifiedSupervisor.via === 'pin'
                ? parsed.verifiedSupervisor.via
                : undefined,
          });
        }
        if (parsed.globalDiscountMode === 'amount' || parsed.globalDiscountMode === 'percent') {
          setGlobalDiscountMode(parsed.globalDiscountMode);
        }
        if (typeof parsed.globalDiscountValue === 'string') {
          setGlobalDiscountValue(parsed.globalDiscountValue);
          if ((Number(parsed.globalDiscountValue) || 0) > 0) {
            setShowGlobalDiscountRow(true);
          }
        }
        const restoredCart = Array.isArray(parsed.cart)
          ? parsed.cart.filter(
              (c): c is PersistedPosCartLine =>
                Boolean(c && c.product && c.product.id && Number(c.quantity) > 0)
            )
          : [];
        const restoredPacks = Array.isArray(parsed.cartPacks)
          ? parsed.cartPacks.filter(
              (pl): pl is PersistedPosPackLine =>
                Boolean(pl && pl.pack && pl.pack.id && Number(pl.quantity) > 0)
            )
          : [];
        if (Array.isArray(parsed.cart)) setCart(restoredCart);
        if (Array.isArray(parsed.cartPacks)) setCartPacks(restoredPacks);

        if (Array.isArray(parsed.paymentRows) && parsed.paymentRows.length > 0) {
          setPaymentRows(parsed.paymentRows);
        }
        if (typeof parsed.idempotencyKey === 'string') {
          setIdempotencyKey(parsed.idempotencyKey);
        }
        if (typeof parsed.cashTenderedInput === 'string') {
          setCashTenderedInput(parsed.cashTenderedInput);
        }
        if (parsed.checkoutModalOpen) {
          skipNextCashSyncRef.current = false;
        }
      } else {
        setSelectedCategoryId(localPrefs.initialCategoryTab);
      }
    } catch {
      // Ignorar borrador corrupto en localStorage
    } finally {
      draftHydratedUidRef.current = uid;
    }
  }, [profile?.uid]);

  useEffect(() => {
    const defaultChanged = prevDefaultDocTypeRef.current !== configuredDefaultDocType;
    prevDefaultDocTypeRef.current = configuredDefaultDocType;
    if (defaultChanged && cart.length === 0 && cartPacks.length === 0) {
      docTypeManuallySetRef.current = false;
    }
    if (!docTypeManuallySetRef.current) {
      setDocType(configuredDefaultDocType);
    }
  }, [configuredDefaultDocType, cart.length, cartPacks.length]);

  useEffect(() => {
    const uid = profile?.uid;
    if (!uid || draftHydratedUidRef.current !== uid) return;
    const timer = window.setTimeout(() => {
      try {
        const draft: PersistedPosDraft = {
          selectedBranchId,
          selectedRegisterId,
          docType,
          docTypeManuallySet: docTypeManuallySetRef.current,
          selectedCustomerId,
          saleNotes,
          activeHeldOrderId,
          activeHeldOrderSnapshot,
          selectedCategoryId,
          checkoutModalOpen,
          paymentRows,
          cashTenderedInput,
          idempotencyKey,
          verifiedSupervisor,
          globalDiscountMode,
          globalDiscountValue,
          cart,
          cartPacks,
          updatedAt: Date.now(),
        };
        const serialized = JSON.stringify(draft);
        latestDraftJsonRef.current = serialized;
        window.localStorage.setItem(`erp_pos_draft_v1_${uid}`, serialized);
      } catch {
        // Ignorar errores de cuota de almacenamiento local
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    profile?.uid,
    selectedBranchId,
    selectedRegisterId,
    docType,
    selectedCustomerId,
    saleNotes,
    activeHeldOrderId,
    activeHeldOrderSnapshot,
    selectedCategoryId,
    checkoutModalOpen,
    paymentRows,
    cashTenderedInput,
    idempotencyKey,
    verifiedSupervisor,
    globalDiscountMode,
    globalDiscountValue,
    cart,
    cartPacks,
  ]);

  useEffect(() => {
    const uid = profile?.uid;
    if (!uid) return;
    const flushDraft = () => {
      if (draftHydratedUidRef.current !== uid || !latestDraftJsonRef.current) return;
      try {
        window.localStorage.setItem(`erp_pos_draft_v1_${uid}`, latestDraftJsonRef.current);
      } catch {
        // Ignorar errores de almacenamiento local
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushDraft();
    };
    window.addEventListener('pagehide', flushDraft);
    window.addEventListener('beforeunload', flushDraft);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushDraft);
      window.removeEventListener('beforeunload', flushDraft);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [profile?.uid]);

  // Fusión inmediata de caché local completa (IndexedDB) + suscripción en vivo (vivo siempre tiene prioridad)
  const mergedProducts = useMemo(() => {
    if (cachedCatalogProducts.length === 0) return products;
    const map = new Map<string, Product>();
    cachedCatalogProducts.forEach((p) => map.set(p.id, p));
    products.forEach((p) => map.set(p.id, p));
    return Array.from(map.values());
  }, [cachedCatalogProducts, products]);

  const mergedBranchConfigs = useMemo(() => {
    if (cachedBranchConfigs.length === 0) return branchConfigs;
    const map = new Map<string, BranchProductConfig>();
    cachedBranchConfigs.forEach((c) => map.set(c.id, c));
    branchConfigs.forEach((c) => map.set(c.id, c));
    return Array.from(map.values());
  }, [cachedBranchConfigs, branchConfigs]);

  const mergedBalances = useMemo(() => {
    if (cachedBranchBalances.length === 0) return balances;
    const map = new Map<string, InventoryBalance>();
    cachedBranchBalances.forEach((b) => map.set(b.id, b));
    balances.forEach((b) => map.set(b.id, b));
    return Array.from(map.values());
  }, [cachedBranchBalances, balances]);

  // Hidratación instantánea desde IndexedDB y sincronización incremental/completa en segundo plano
  const catalogScopeKey = buildCatalogScopeKey(isAdmin, profile?.branchScope ?? []);
  const branchScopeRef = useRef<string[]>(profile?.branchScope ?? []);
  branchScopeRef.current = profile?.branchScope ?? [];
  const lastKnownCatalogVersionRef = useRef<number | null>(null);
  const sealSyncInFlightRef = useRef(false);
  const pendingSealRef = useRef<CatalogVersionSeal | null>(null);
  const [reloadCooldownSec, setReloadCooldownSec] = useState(0);

  useEffect(() => {
    if (reloadCooldownSec <= 0) return;
    const timer = window.setTimeout(() => {
      setReloadCooldownSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [reloadCooldownSec]);

  useEffect(() => {
    if (!activeBranch || !activeWarehouse) return;
    let cancelled = false;

    void Promise.all([
      loadPosCatalogCache(catalogScopeKey),
      loadPosBranchDataCache(activeBranch.code, activeWarehouse.id),
    ]).then(([catSnap, branchSnap]) => {
      if (cancelled) return;
      if (catSnap && catSnap.products.length > 0) {
        setCachedCatalogProducts(catSnap.products);
        setFullCatalogSynced(catSnap.complete);
        if (typeof catSnap.catalogVersion === 'number') {
          lastKnownCatalogVersionRef.current = catSnap.catalogVersion;
        }
      }
      if (branchSnap) {
        setCachedBranchBalances(branchSnap.balances);
        setCachedBranchConfigs(branchSnap.branchConfigs);
      }
    });

    if (!isOnline) return;
    setSyncingFullCatalog(true);
    sealSyncInFlightRef.current = true;
    void syncPosCatalogSnapshot({
      isAdminUser: isAdmin,
      branchScope: branchScopeRef.current,
      branchCode: activeBranch.code,
      warehouseId: activeWarehouse.id,
    })
      .then((res) => {
        if (cancelled) return;
        if (res.products.length > 0) {
          setCachedCatalogProducts(res.products);
        }
        setCachedBranchBalances(res.balances);
        setCachedBranchConfigs(res.branchConfigs);
        setFullCatalogSynced(res.complete);
        if (typeof res.catalogVersion === 'number') {
          lastKnownCatalogVersionRef.current = res.catalogVersion;
        }
      })
      .catch(() => {
        // Fallback silencioso: sigue operando con caché local y búsqueda en servidor
      })
      .finally(() => {
        sealSyncInFlightRef.current = false;
        if (!cancelled) setSyncingFullCatalog(false);
      });

    return () => {
      cancelled = true;
    };
  }, [catalogScopeKey, isAdmin, activeBranch?.code, activeWarehouse?.id, isOnline]);

  useEffect(() => {
    const onCacheUpdated = () => {
      void loadPosCatalogCache(catalogScopeKey)
        .then((catSnap) => {
          if (catSnap && Array.isArray(catSnap.products)) {
            setCachedCatalogProducts(catSnap.products);
            setFullCatalogSynced(catSnap.complete);
            if (typeof catSnap.catalogVersion === 'number') {
              lastKnownCatalogVersionRef.current = catSnap.catalogVersion;
            }
          }
        })
        .catch(() => undefined);
    };
    window.addEventListener(CATALOG_CACHE_UPDATED_EVENT, onCacheUpdated);
    return () => window.removeEventListener(CATALOG_CACHE_UPDATED_EVENT, onCacheUpdated);
  }, [catalogScopeKey]);

  // Escucha ligera sobre 1 solo documento (company_settings/catalog_meta) para detectar
  // productos nuevos/editados al instante sin mantener escuchas sobre todo el catálogo.
  // Se detiene automáticamente en modo sleep o sin conexión.
  useEffect(() => {
    if (!isOnline || isSleeping || !activeBranch?.code || !activeWarehouse?.id) return;
    let cancelled = false;
    let debounceTimer: number | null = null;
    const branchCode = activeBranch.code;
    const warehouseId = activeWarehouse.id;

    const runDeltaSyncForSeal = async (seal: CatalogVersionSeal) => {
      if (cancelled) return;
      if (lastKnownCatalogVersionRef.current === seal.version) return;

      // Si IndexedDB ya tiene esta versión (p. ej., otra pestaña o recarga inicial), 0 lecturas extra
      const cached = await loadPosCatalogCache(catalogScopeKey).catch(() => null);
      if (cancelled) return;
      if (cached && cached.complete && cached.catalogVersion === seal.version) {
        lastKnownCatalogVersionRef.current = seal.version;
        return;
      }

      if (sealSyncInFlightRef.current) {
        pendingSealRef.current = seal;
        return;
      }

      sealSyncInFlightRef.current = true;
      try {
        const res = await syncPosCatalogSnapshot({
          isAdminUser: isAdmin,
          branchScope: branchScopeRef.current,
          branchCode,
          warehouseId,
          incrementalRefresh: true,
          knownSeal: seal,
        });
        if (cancelled) return;
        if (res.products.length > 0) setCachedCatalogProducts(res.products);
        setCachedBranchBalances(res.balances);
        setCachedBranchConfigs(res.branchConfigs);
        setFullCatalogSynced(res.complete);
        if (typeof res.catalogVersion === 'number') {
          lastKnownCatalogVersionRef.current = res.catalogVersion;
        } else {
          lastKnownCatalogVersionRef.current = seal.version;
        }
        if ((res.updatedBalanceCount ?? 0) > 0) {
          const balMap = new Map<string, number>();
          res.balances.forEach((b) => {
            if (b.warehouseId === warehouseId) {
              const physical = Number(b.quantity) || 0;
              const reserved = Math.max(0, Number(b.reservedQuantity ?? 0));
              const ownReserved = reservedByActiveOrderMap.get(b.productId) || 0;
              balMap.set(b.productId, round3Pos(physical - Math.max(0, round3Pos(reserved - ownReserved))));
            }
          });
          setCart((prev) =>
            prev.map((line) =>
              balMap.has(line.product.id)
                ? { ...line, availableStock: balMap.get(line.product.id)! }
                : line
            )
          );
        }
        const prodCount = res.updatedCount ?? 0;
        const balCount = res.updatedBalanceCount ?? 0;
        if (!res.usedFullSync && (prodCount > 0 || balCount > 0)) {
          if (prodCount > 0 && balCount > 0) {
            setFeedback({
              type: 'success',
              text: `Catálogo y stock actualizados (${prodCount} producto(s), ${balCount} saldo(s)).`,
            });
          } else if (prodCount > 0) {
            setFeedback({
              type: 'success',
              text: `Catálogo actualizado: ${prodCount} producto(s) sincronizado(s).`,
            });
          } else {
            setFeedback({
              type: 'success',
              text: `Stock actualizado: ${balCount} producto(s) sincronizado(s).`,
            });
          }
        }
      } catch {
        // Fallback silencioso: el cajero conserva el catálogo actual y puede reintentar manualmente
      } finally {
        sealSyncInFlightRef.current = false;
        const queued = pendingSealRef.current;
        pendingSealRef.current = null;
        if (!cancelled && queued && queued.version !== lastKnownCatalogVersionRef.current) {
          void runDeltaSyncForSeal(queued);
        }
      }
    };

    const unsub = subscribeCatalogVersionSeal((seal) => {
      if (cancelled) return;
      if (lastKnownCatalogVersionRef.current === seal.version) return;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void runDeltaSyncForSeal(seal);
      }, 500);
    });

    return () => {
      cancelled = true;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      unsub();
    };
  }, [isOnline, isSleeping, catalogScopeKey, isAdmin, activeBranch?.code, activeWarehouse?.id]);

  const handleForceRefreshCatalog = (e?: React.MouseEvent<HTMLButtonElement>) => {
    if (
      !isOnline ||
      !activeBranch ||
      !activeWarehouse ||
      syncingFullCatalog ||
      reloadCooldownSec > 0
    ) {
      return;
    }
    const isFull = Boolean(e?.shiftKey);
    setSyncingFullCatalog(true);
    sealSyncInFlightRef.current = true;
    void syncPosCatalogSnapshot({
      isAdminUser: isAdmin,
      branchScope: branchScopeRef.current,
      branchCode: activeBranch.code,
      warehouseId: activeWarehouse.id,
      forceFull: isFull,
      incrementalRefresh: !isFull,
    })
      .then((res) => {
        if (res.products.length > 0) setCachedCatalogProducts(res.products);
        setCachedBranchBalances(res.balances);
        setCachedBranchConfigs(res.branchConfigs);
        setFullCatalogSynced(res.complete);
        if (typeof res.catalogVersion === 'number') {
          lastKnownCatalogVersionRef.current = res.catalogVersion;
        }
        setReloadCooldownSec(30);
        if (isFull || res.usedFullSync) {
          setFeedback({
            type: 'success',
            text: `Catálogo completo recargado (${res.products.length.toLocaleString('es-PE')} productos).`,
          });
        } else if (res.noChanges) {
          setFeedback({
            type: 'success',
            text: 'Catálogo al día (sin cambios nuevos).',
          });
        } else {
          const prodCount = res.updatedCount ?? 0;
          const balCount = res.updatedBalanceCount ?? 0;
          setFeedback({
            type: 'success',
            text:
              prodCount > 0 && balCount > 0
                ? `Catálogo y stock actualizados (${prodCount} producto(s), ${balCount} saldo(s)).`
                : prodCount > 0
                  ? `Catálogo actualizado: ${prodCount} producto(s) sincronizado(s).`
                  : `Stock actualizado: ${balCount} producto(s) sincronizado(s).`,
          });
        }
      })
      .catch((err) => {
        setFeedback({ type: 'error', text: extractReadableError(err) });
      })
      .finally(() => {
        sealSyncInFlightRef.current = false;
        setSyncingFullCatalog(false);
      });
  };

  // Mapas rápidos de tarifas por sede y stock del almacén activo
  const branchConfigByProdId = useMemo(() => {
    const map = new Map<string, BranchProductConfig>();
    if (!activeBranch) return map;
    mergedBranchConfigs
      .filter((c) => c.branchCode === activeBranch.code)
      .forEach((c) => map.set(c.productId, c));
    return map;
  }, [mergedBranchConfigs, activeBranch]);

  const activeLoadedHeldOrder = useMemo(() => {
    if (!activeHeldOrderId) return null;
    if (hiddenHeldOrderIds.includes(activeHeldOrderId)) return null;
    const fromLive = heldOrders.find((o) => o.id === activeHeldOrderId);
    if (fromLive) {
      return fromLive.status === 'pending' ? fromLive : null;
    }
    return activeHeldOrderSnapshot?.id === activeHeldOrderId &&
      activeHeldOrderSnapshot.status === 'pending'
      ? activeHeldOrderSnapshot
      : null;
  }, [activeHeldOrderId, heldOrders, activeHeldOrderSnapshot, hiddenHeldOrderIds]);

  const activeAdvanceOrder =
    activeLoadedHeldOrder?.orderKind === 'pedido_adelanto' ? activeLoadedHeldOrder : null;

  const advanceDepositApplied = activeAdvanceOrder
    ? round2Pos(Math.max(0, Number(activeAdvanceOrder.depositAmount) || 0))
    : 0;

  const reservedByActiveOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    if (
      activeAdvanceOrder?.reserveStock &&
      activeWarehouse &&
      activeAdvanceOrder.warehouseId === activeWarehouse.id &&
      Array.isArray(activeAdvanceOrder.reservedItems)
    ) {
      for (const ri of activeAdvanceOrder.reservedItems) {
        if (ri.productId && ri.quantity > 0) {
          map.set(ri.productId, round3Pos((map.get(ri.productId) || 0) + ri.quantity));
        }
      }
    }
    return map;
  }, [activeAdvanceOrder, activeWarehouse]);

  const reservedStockByProdId = useMemo(() => {
    const map = new Map<string, number>();
    if (!activeWarehouse) return map;
    mergedBalances
      .filter((b) => b.warehouseId === activeWarehouse.id)
      .forEach((b) => map.set(b.productId, Math.max(0, Number(b.reservedQuantity ?? 0))));
    return map;
  }, [mergedBalances, activeWarehouse]);

  const stockByProdId = useMemo(() => {
    const map = new Map<string, number>();
    if (!activeWarehouse) return map;
    mergedBalances
      .filter((b) => b.warehouseId === activeWarehouse.id)
      .forEach((b) => {
        const physical = Number(b.quantity) || 0;
        const reserved = Math.max(0, Number(b.reservedQuantity ?? 0));
        const ownReserved = reservedByActiveOrderMap.get(b.productId) || 0;
        const otherReserved = Math.max(0, round3Pos(reserved - ownReserved));
        map.set(b.productId, round3Pos(physical - otherReserved));
      });
    return map;
  }, [mergedBalances, activeWarehouse, reservedByActiveOrderMap]);

  const branchSeries = useMemo(() => {
    if (!activeBranch) return [];
    return seriesList.filter((s) => s.branchId === activeBranch.id && s.isActive);
  }, [seriesList, activeBranch]);

  const activeSeries = useMemo(() => {
    return (
      branchSeries.find((s) => s.documentType === docType) ??
      branchSeries[0] ??
      null
    );
  }, [branchSeries, docType]);

  const allPosCustomers = useMemo(() => {
    const map = new Map<string, Customer>();
    customers.forEach((c) => map.set(c.id, c));
    Object.values(extraPosCustomers).forEach((c) => {
      if (!map.has(c.id)) map.set(c.id, c);
    });
    return Array.from(map.values()).sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
  }, [customers, extraPosCustomers]);

  const selectedCustomer = useMemo(() => {
    if (selectedCustomerId === 'varios') {
      return {
        id: 'varios',
        documentType: 'varios',
        documentNumber: '00000000',
        fullName: 'Clientes Varios',
        customerType: 'minorista' as CustomerType,
      };
    }
    const found = allPosCustomers.find((c) => c.id === selectedCustomerId);
    if (!found) {
      return {
        id: 'varios',
        documentType: 'varios',
        documentNumber: '00000000',
        fullName: 'Clientes Varios',
        customerType: 'minorista' as CustomerType,
      };
    }
    return {
      id: found.id,
      documentType: found.documentType,
      documentNumber: found.documentNumber,
      fullName: found.fullName,
      customerType: (found.customerType ?? 'minorista') as CustomerType,
    };
  }, [selectedCustomerId, allPosCustomers]);

  // Hidratar cliente seleccionado desde borrador si está fuera de los primeros 300 en memoria
  useEffect(() => {
    if (selectedCustomerId === 'varios') return;
    if (allPosCustomers.some((c) => c.id === selectedCustomerId)) return;
    let active = true;
    void fetchCustomerById(selectedCustomerId).then((fetched) => {
      if (active && fetched) {
        setExtraPosCustomers((prev) => ({ ...prev, [fetched.id]: fetched }));
      }
    });
    return () => {
      active = false;
    };
  }, [selectedCustomerId, allPosCustomers]);

  // Cerrar dropdown de sugerencias de cliente al hacer clic fuera
  useEffect(() => {
    if (!customerDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (customerComboRef.current && !customerComboRef.current.contains(e.target as Node)) {
        setCustomerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [customerDropdownOpen]);

  // Búsqueda live en Firestore (sin consumir APIsPeru) cuando se escribe DNI/RUC o nombre en el selector
  useEffect(() => {
    if (!customerDropdownOpen) return;
    const q = customerComboQuery.trim();
    if (q.length < 2) {
      setCustomerServerResults([]);
      setCustomerSearchingServer(false);
      return;
    }
    let active = true;
    setCustomerSearchingServer(true);
    const timer = window.setTimeout(() => {
      void searchCustomersServer({
        term: q,
        isAdminUser: isAdmin,
        maxResults: 20,
      })
        .then((res) => {
          if (!active) return;
          setCustomerServerResults(res);
          if (res.length > 0) {
            setExtraPosCustomers((prev) => {
              const next = { ...prev };
              res.forEach((c) => {
                next[c.id] = c;
              });
              return next;
            });
          }
        })
        .catch(() => {
          if (active) setCustomerServerResults([]);
        })
        .finally(() => {
          if (active) setCustomerSearchingServer(false);
        });
    }, 220);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [customerDropdownOpen, customerComboQuery, isAdmin]);

  const customerComboSuggestions = useMemo(() => {
    const q = customerComboQuery.trim().toLowerCase();
    const map = new Map<string, Customer>();
    if (!q) {
      allPosCustomers.slice(0, 20).forEach((c) => map.set(c.id, c));
    } else {
      for (const c of allPosCustomers) {
        if (
          c.documentNumber.toLowerCase().includes(q) ||
          c.fullName.toLowerCase().includes(q)
        ) {
          map.set(c.id, c);
          if (map.size >= 25) break;
        }
      }
      for (const c of customerServerResults) {
        if (!map.has(c.id)) {
          map.set(c.id, c);
        }
      }
    }
    return Array.from(map.values()).slice(0, 25);
  }, [allPosCustomers, customerServerResults, customerComboQuery]);

  const handleSelectCustomerFromCombo = (cust: Customer | null) => {
    const nonFacturaFallback =
      configuredDefaultDocType === 'factura' ? 'ticket' : configuredDefaultDocType;
    if (!cust) {
      setSelectedCustomerId('varios');
      if (docType === 'factura') {
        docTypeManuallySetRef.current = false;
        setDocType(nonFacturaFallback);
      }
    } else {
      setExtraPosCustomers((prev) => ({ ...prev, [cust.id]: cust }));
      setSelectedCustomerId(cust.id);
      if (cust.documentType === 'ruc') {
        docTypeManuallySetRef.current = true;
        setDocType('factura');
      } else if (docType === 'factura') {
        docTypeManuallySetRef.current = false;
        setDocType(nonFacturaFallback);
      }
    }
    setCustomerComboQuery('');
    setCustomerDropdownOpen(false);
  };

  const openNewCustomerModalWithPrefill = (rawInput?: string) => {
    const raw = (rawInput ?? customerComboQuery).trim();
    const cleanDigits = raw.replace(/\s+/g, '');
    setCustLookupMsg(null);
    setMatchedExistingCustomer(null);
    setCustomerDropdownOpen(false);

    if (/^\d+$/.test(cleanDigits) && cleanDigits.length > 0) {
      if (cleanDigits.length === 11) {
        setCustDocType('ruc');
      } else if (cleanDigits.length <= 8) {
        setCustDocType('dni');
      } else {
        setCustDocType(
          cleanDigits.startsWith('10') || cleanDigits.startsWith('20') ? 'ruc' : 'ce'
        );
      }
      setCustDocNumber(cleanDigits);
      setCustFullName('');
    } else {
      setCustDocType('dni');
      setCustDocNumber('');
      setCustFullName(raw);
    }
    setCustType('minorista');
    setCustAddress('');
    setCustPhone('');
    setCustomerModal(true);
  };

  const isWholesaleCustomer =
    selectedCustomer.customerType === 'mayorista' || selectedCustomer.customerType === 'corporativo';

  const isProductFavorite = (product: Product): boolean => {
    return favoriteIdSet.has(product.id);
  };

  const triggerFavTabBounce = () => {
    setFavTabBumping(false);
    const rafTimer = window.setTimeout(() => {
      setFavTabBumping(true);
      const resetTimer = window.setTimeout(() => {
        setFavTabBumping(false);
        favTimersRef.current = favTimersRef.current.filter((item) => item !== resetTimer);
      }, 320);
      favTimersRef.current.push(resetTimer);
      favTimersRef.current = favTimersRef.current.filter((item) => item !== rafTimer);
    }, 16);
    favTimersRef.current.push(rafTimer);
  };

  const spawnFlyingStarToFavorites = (originEl: HTMLElement | null) => {
    const destEl = favTabBtnRef.current;
    if (!originEl || !destEl) {
      triggerFavTabBounce();
      return;
    }
    const fromRect = originEl.getBoundingClientRect();
    const toRect = destEl.getBoundingClientRect();
    const startX = fromRect.left + fromRect.width / 2 - 10;
    const startY = fromRect.top + fromRect.height / 2 - 10;
    const dx = toRect.left + toRect.width / 2 - 10 - startX;
    const dy = toRect.top + toRect.height / 2 - 10 - startY;
    animTickRef.current += 1;
    const id = animTickRef.current;

    setFlyingStars((prev) => [...prev.slice(-5), { id, startX, startY, dx, dy }]);
    const timer = window.setTimeout(() => {
      setFlyingStars((prev) => prev.filter((s) => s.id !== id));
      triggerFavTabBounce();
      favTimersRef.current = favTimersRef.current.filter((item) => item !== timer);
    }, 420);
    favTimersRef.current.push(timer);
  };

  const handleToggleFavorite = async (e: React.MouseEvent<HTMLButtonElement>, product: Product) => {
    e.stopPropagation();
    const originEl = e.currentTarget;
    const uid = profile?.uid || '';
    const nextVal = !isProductFavorite(product);
    if (nextVal && favoriteIdSet.size >= 500) {
      setFeedback({
        type: 'error',
        text: 'Alcanzaste el límite de 500 favoritos personales.',
      });
      return;
    }
    const nextSet = new Set(favoriteIdSet);
    if (nextVal) {
      nextSet.add(product.id);
    } else {
      nextSet.delete(product.id);
    }
    const nextIds = Array.from(nextSet);
    setFavoriteIdSet(nextSet);
    if (favStorageKey) {
      try {
        window.localStorage.setItem(favStorageKey, JSON.stringify(nextIds));
      } catch {
        // Ignorar errores de almacenamiento local
      }
    }
    if (nextVal) {
      spawnFlyingStarToFavorites(originEl);
    }
    if (!uid) return;
    pendingFavSaveRef.current = { uid, ids: nextIds };
    if (favSaveTimerRef.current !== null) {
      window.clearTimeout(favSaveTimerRef.current);
    }
    favSaveTimerRef.current = window.setTimeout(() => {
      favSaveTimerRef.current = null;
      const pending = pendingFavSaveRef.current;
      pendingFavSaveRef.current = null;
      if (!pending) return;
      void saveUserPosFavorites(pending.uid, pending.ids).catch(() => {
        // Mantiene favorito local por usuario si aún no se despliegan las nuevas reglas o sin conexión
      });
    }, 400);
  };

  const activeCategoryIdSet = useMemo(() => {
    return new Set(categories.filter((c) => c.isActive).map((c) => c.id));
  }, [categories]);

  const branchProducts = useMemo(() => {
    if (!activeBranch) return [];
    return mergedProducts
      .filter((p) => {
        if (!p.isActive) return false;
        if (!p.isGlobal && p.exclusiveBranchCode !== activeBranch.code) return false;
        const cfg = branchConfigByProdId.get(p.id);
        if (cfg && !cfg.isEnabled) return false;
        return true;
      })
      .map((p) => {
        const cfg = branchConfigByProdId.get(p.id);
        const effSalePrice = cfg ? cfg.salePrice : p.salePrice;
        const effWholesale = cfg ? cfg.wholesalePrice : p.wholesalePrice;
        const stock = stockByProdId.get(p.id) ?? 0;
        const reserved = reservedStockByProdId.get(p.id) ?? 0;
        return { product: p, effSalePrice, effWholesale, stock, reserved };
      });
  }, [mergedProducts, activeBranch, branchConfigByProdId, stockByProdId, reservedStockByProdId]);

  const branchFavoriteProducts = useMemo(() => {
    return branchProducts.filter(({ product }) => favoriteIdSet.has(product.id));
  }, [branchProducts, favoriteIdSet]);

  const branchOfferProducts = useMemo(() => {
    return branchProducts.filter(({ product, effSalePrice }) => {
      const rawOffer = product.extraPrices ? Number(product.extraPrices.oferta) : 0;
      return Number.isFinite(rawOffer) && rawOffer > 0 && rawOffer !== effSalePrice;
    });
  }, [branchProducts]);

  const branchUnassignedProducts = useMemo(() => {
    return branchProducts.filter(({ product }) => {
      const catId = (product.categoryId || '').trim();
      return !catId || !activeCategoryIdSet.has(catId);
    });
  }, [branchProducts, activeCategoryIdSet]);

  const cartQtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      map.set(line.product.id, (map.get(line.product.id) ?? 0) + line.quantity);
    }
    return map;
  }, [cart]);

  const cartQtyByPackId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cartPacks) {
      map.set(line.pack.id, (map.get(line.pack.id) ?? 0) + line.quantity);
    }
    return map;
  }, [cartPacks]);

  const effectiveSearchQuery =
    localPrefs.searchMode === 'enter_only' ? committedEnterQuery : deferredSearchQuery;

  const localCatalogHits = useMemo(() => {
    if (selectedCategoryId === '__packs__') return [];
    const sourcePool =
      selectedCategoryId === '__favorites__'
        ? branchFavoriteProducts
        : selectedCategoryId === '__offers__'
          ? branchOfferProducts
          : selectedCategoryId === '__unassigned__'
            ? branchUnassignedProducts
            : branchProducts;
    const hasSearchQuery = effectiveSearchQuery.trim().length > 0;
    const baseLimit =
      selectedCategoryId === '__favorites__' || selectedCategoryId === '__offers__'
        ? Math.max(60, sourcePool.length)
        : 60;
    const prioritizeFavorites =
      selectedCategoryId !== '__favorites__' &&
      (localPrefs.defaultSort === 'favorites_first' ||
        (hasSearchQuery && localPrefs.defaultSort === 'default'));

    if (prioritizeFavorites) {
      const favPool: typeof sourcePool = [];
      const nonFavPool: typeof sourcePool = [];
      for (let i = 0; i < sourcePool.length; i += 1) {
        if (isProductFavorite(sourcePool[i].product)) {
          favPool.push(sourcePool[i]);
        } else {
          nonFavPool.push(sourcePool[i]);
        }
      }
      const favHits = filterAndRankProducts(favPool, effectiveSearchQuery, {
        categoryId: 'all',
        limit: Math.max(baseLimit, favPool.length),
      });
      const nonFavHits = filterAndRankProducts(nonFavPool, effectiveSearchQuery, {
        categoryId: 'all',
        limit: baseLimit,
      });
      if (!hasSearchQuery && localPrefs.defaultSort === 'favorites_first') {
        favHits.sort((a, b) => a.product.name.localeCompare(b.product.name, 'es'));
        nonFavHits.sort((a, b) => a.product.name.localeCompare(b.product.name, 'es'));
      }
      return [...favHits, ...nonFavHits].slice(0, Math.max(baseLimit, favHits.length));
    }

    const hits = filterAndRankProducts(sourcePool, effectiveSearchQuery, {
      categoryId: 'all',
      limit: baseLimit,
    });
    if (localPrefs.defaultSort === 'default') return hits;
    const sorted = [...hits];
    sorted.sort((a, b) => {
      const priceA = isWholesaleCustomer && a.effWholesale > 0 ? a.effWholesale : a.effSalePrice;
      const priceB = isWholesaleCustomer && b.effWholesale > 0 ? b.effWholesale : b.effSalePrice;
      switch (localPrefs.defaultSort) {
        case 'name_asc':
          return a.product.name.localeCompare(b.product.name, 'es');
        case 'price_asc':
          return priceA - priceB;
        case 'price_desc':
          return priceB - priceA;
        case 'stock_desc':
          return b.stock - a.stock;
        case 'offers_first': {
          const oa = Number(a.product.extraPrices?.oferta) > 0 ? 1 : 0;
          const ob = Number(b.product.extraPrices?.oferta) > 0 ? 1 : 0;
          if (ob !== oa) return ob - oa;
          return a.product.name.localeCompare(b.product.name, 'es');
        }
        default:
          return 0;
      }
    });
    return sorted;
  }, [
    branchProducts,
    branchFavoriteProducts,
    branchOfferProducts,
    branchUnassignedProducts,
    effectiveSearchQuery,
    selectedCategoryId,
    localPrefs.defaultSort,
    isWholesaleCustomer,
    favoriteIdSet,
  ]);

  const recentCatalogItems = useMemo(() => {
    if (!localPrefs.showRecentProducts || recentProductIds.length === 0) return [];
    const byId = new Map<string, (typeof branchProducts)[number]>();
    for (let i = 0; i < branchProducts.length; i++) {
      byId.set(branchProducts[i].product.id, branchProducts[i]);
    }
    const items: (typeof branchProducts)[number][] = [];
    for (const id of recentProductIds) {
      const hit = byId.get(id);
      if (hit) items.push(hit);
      if (items.length >= localPrefs.maxRecentProducts) break;
    }
    return items;
  }, [localPrefs.showRecentProducts, localPrefs.maxRecentProducts, recentProductIds, branchProducts]);

  // Respaldo en servidor únicamente cuando falta sincronizar catálogo completo o no hay coincidencias locales
  useEffect(() => {
    const term =
      localPrefs.searchMode === 'enter_only'
        ? committedEnterQuery.trim()
        : searchQuery.trim();
    const shouldQueryServer =
      term.length >= 2 &&
      Boolean(activeBranch) &&
      Boolean(activeWarehouse) &&
      isOnline &&
      (!fullCatalogSynced || localCatalogHits.length === 0);

    if (!shouldQueryServer || !activeBranch || !activeWarehouse) {
      setServerHits([]);
      setSearchingServer(false);
      return;
    }
    let cancelled = false;
    setSearchingServer(true);
    const timer = window.setTimeout(() => {
      void searchPosProductsServer({
        term,
        branchCode: activeBranch.code,
        warehouseId: activeWarehouse.id,
        isAdminUser: isAdmin,
        branchScope: profile?.branchScope ?? [],
        localConfigs: branchConfigByProdId,
        localStocks: stockByProdId,
        localReservedStocks: reservedStockByProdId,
      })
        .then((hits) => {
          if (!cancelled) setServerHits(hits);
        })
        .catch(() => {
          if (!cancelled) setServerHits([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingServer(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    searchQuery,
    committedEnterQuery,
    localPrefs.searchMode,
    activeBranch?.code,
    activeWarehouse?.id,
    isAdmin,
    profile?.branchScope,
    isOnline,
    fullCatalogSynced,
    localCatalogHits.length,
    branchConfigByProdId,
    stockByProdId,
    reservedStockByProdId,
  ]);

  const branchPacks = useMemo(() => {
    if (!activeBranch) return [];
    const prodMap = new Map(mergedProducts.map((p) => [p.id, p]));
    return productPacks
      .filter((pk) => {
        if (!pk.isActive) return false;
        if (!pk.isGlobal && pk.exclusiveBranchCode !== activeBranch.code) return false;
        const hasInactiveComponent = pk.items.some((it) => {
          const comp = prodMap.get(it.productId);
          return comp ? !comp.isActive : false;
        });
        return !hasInactiveComponent;
      })
      .map((pk) => {
        const availableStock =
          pk.items.length === 0
            ? 0
            : Math.min(
                ...pk.items.map((it) => {
                  const s = stockByProdId.get(it.productId) ?? 0;
                  return Math.floor(s / Math.max(0.01, it.quantity));
                })
              );
        return { pack: pk, availableStock };
      });
  }, [productPacks, mergedProducts, activeBranch, stockByProdId]);

  const filteredPacks = useMemo(() => {
    if (selectedCategoryId !== 'all' && selectedCategoryId !== '__packs__') return [];
    const tokens = tokenizeSearchQuery(effectiveSearchQuery);
    if (tokens.length === 0) return branchPacks;
    return branchPacks.filter(({ pack }) => {
      const hay = normalizeSearchText(`${pack.name} ${pack.code}`);
      return tokens.every((t) => hay.includes(t));
    });
  }, [branchPacks, selectedCategoryId, effectiveSearchQuery]);

  const filteredCatalog = useMemo(() => {
    if (selectedCategoryId === '__packs__') return [];
    if (serverHits.length === 0) return localCatalogHits;

    const seen = new Set(localCatalogHits.map((h) => h.product.id));
    const merged = [...localCatalogHits];
    for (const hit of serverHits) {
      if (!hit.product.isActive) continue;
      if (seen.has(hit.product.id)) continue;
      if (selectedCategoryId === '__favorites__') {
        if (!favoriteIdSet.has(hit.product.id)) continue;
      } else if (selectedCategoryId === '__offers__') {
        const rawOffer = hit.product.extraPrices ? Number(hit.product.extraPrices.oferta) : 0;
        const hasOffer = Number.isFinite(rawOffer) && rawOffer > 0 && rawOffer !== hit.effSalePrice;
        if (!hasOffer) continue;
      } else if (selectedCategoryId === '__unassigned__') {
        const catId = (hit.product.categoryId || '').trim();
        if (catId && activeCategoryIdSet.has(catId)) continue;
      }
      seen.add(hit.product.id);
      const liveStock = stockByProdId.has(hit.product.id)
        ? stockByProdId.get(hit.product.id)!
        : hit.stock;
      const liveReserved = reservedStockByProdId.has(hit.product.id)
        ? reservedStockByProdId.get(hit.product.id)!
        : (hit.reservedStock ?? 0);
      merged.push({ ...hit, stock: liveStock, reserved: liveReserved });
    }
    const baseLimit =
      selectedCategoryId === '__favorites__' || selectedCategoryId === '__offers__'
        ? Math.max(60, merged.length)
        : 60;
    const hasSearchQuery = effectiveSearchQuery.trim().length > 0;
    const prioritizeFavorites =
      selectedCategoryId !== '__favorites__' &&
      (localPrefs.defaultSort === 'favorites_first' ||
        (hasSearchQuery && localPrefs.defaultSort === 'default'));

    if (prioritizeFavorites) {
      const favPool: typeof merged = [];
      const nonFavPool: typeof merged = [];
      for (let i = 0; i < merged.length; i += 1) {
        if (isProductFavorite(merged[i].product)) {
          favPool.push(merged[i]);
        } else {
          nonFavPool.push(merged[i]);
        }
      }
      const favHits = filterAndRankProducts(favPool, effectiveSearchQuery, {
        categoryId: 'all',
        limit: Math.max(baseLimit, favPool.length),
      });
      const nonFavHits = filterAndRankProducts(nonFavPool, effectiveSearchQuery, {
        categoryId: 'all',
        limit: baseLimit,
      });
      return [...favHits, ...nonFavHits].slice(0, Math.max(baseLimit, favHits.length));
    }

    return filterAndRankProducts(merged, effectiveSearchQuery, {
      categoryId: 'all',
      limit: baseLimit,
    });
  }, [
    localCatalogHits,
    serverHits,
    effectiveSearchQuery,
    selectedCategoryId,
    localPrefs.defaultSort,
    favoriteIdSet,
    activeCategoryIdSet,
    stockByProdId,
    reservedStockByProdId,
  ]);

  const branchPendingOrders = useMemo(() => {
    if (!activeBranch) return [];
    const hiddenSet = new Set(hiddenHeldOrderIds);
    return heldOrders.filter(
      (o) => o.branchId === activeBranch.id && o.status === 'pending' && !hiddenSet.has(o.id)
    );
  }, [heldOrders, activeBranch, hiddenHeldOrderIds]);

  // Limpiar vínculo local si otro turno/caja ya cobró o anuló el pedido cargado en el carrito
  useEffect(() => {
    if (!activeHeldOrderId) return;
    const live = heldOrders.find((o) => o.id === activeHeldOrderId);
    if (live && live.status !== 'pending') {
      setActiveHeldOrderId(undefined);
      setActiveHeldOrderSnapshot(null);
    }
  }, [heldOrders, activeHeldOrderId]);

  const filteredHeldOrders = useMemo(() => {
    if (heldListTab === 'all') return branchPendingOrders;
    return branchPendingOrders.filter((o) => (o.orderKind || 'espera') === heldListTab);
  }, [branchPendingOrders, heldListTab]);

  // Sincronización en tiempo real de productos editados o inhabilitados dentro del carrito
  useEffect(() => {
    if (mergedProducts.length === 0) return;
    const prodMap = new Map(mergedProducts.map((p) => [p.id, p]));
    const removedNames: string[] = [];
    setCart((prev) => {
      let changed = false;
      const next: CartLine[] = [];
      for (const line of prev) {
        const fresh = prodMap.get(line.product.id);
        if (!fresh) {
          next.push(line);
          continue;
        }
        if (!fresh.isActive) {
          removedNames.push(fresh.name);
          changed = true;
          continue;
        }
        const cfg = branchConfigByProdId.get(fresh.id);
        const retailRate = cfg && cfg.salePrice > 0 ? cfg.salePrice : fresh.salePrice;
        const wholesaleRate = cfg && cfg.wholesalePrice > 0 ? cfg.wholesalePrice : fresh.wholesalePrice;
        const rawOffer = fresh.extraPrices ? Number(fresh.extraPrices.oferta) : 0;
        const offerRate = Number.isFinite(rawOffer) && rawOffer > 0 ? rawOffer : 0;

        let nextUseOffer = Boolean(line.useOffer);
        let nextUseWholesale = Boolean(line.useWholesale);
        let nextUnitPrice = line.unitPrice;

        if (nextUseOffer && offerRate <= 0) {
          nextUseOffer = false;
          nextUseWholesale = isWholesaleCustomer && wholesaleRate > 0;
          nextUnitPrice = nextUseWholesale ? wholesaleRate : retailRate;
          changed = true;
        } else if (nextUseOffer && offerRate > 0 && Math.abs(nextUnitPrice - offerRate) > 0.005) {
          nextUnitPrice = offerRate;
          changed = true;
        } else if (fresh !== line.product) {
          changed = true;
        }

        next.push({
          ...line,
          product: fresh,
          useOffer: nextUseOffer,
          useWholesale: nextUseWholesale,
          unitPrice: nextUnitPrice,
        });
      }
      return changed ? next : prev;
    });
    if (removedNames.length > 0) {
      setFeedback({
        type: 'error',
        text: `Se retiró del carrito por inhabilitación: ${removedNames.join(', ')}.`,
      });
    }
  }, [products, branchConfigByProdId, isWholesaleCustomer]);

  // Aplicación automática de tarifa mayorista / minorista cuando cambia el tipo de cliente
  useEffect(() => {
    if (selectedCustomerId !== 'varios' && !allPosCustomers.some((c) => c.id === selectedCustomerId)) {
      return;
    }
    setCart((prev) =>
      prev.map((line) => {
        const cfg = branchConfigByProdId.get(line.product.id);
        const retailRate = cfg && cfg.salePrice > 0 ? cfg.salePrice : line.product.salePrice;
        const wholesaleRate = cfg && cfg.wholesalePrice > 0 ? cfg.wholesalePrice : line.product.wholesalePrice;
        const rawOffer = line.product.extraPrices ? Number(line.product.extraPrices.oferta) : 0;
        const offerRate = Number.isFinite(rawOffer) && rawOffer > 0 ? rawOffer : 0;
        const shouldWholesale = isWholesaleCustomer && wholesaleRate > 0;
        if (line.useOffer && offerRate > 0 && !shouldWholesale) {
          return {
            ...line,
            useOffer: true,
            useWholesale: false,
            unitPrice: offerRate,
          };
        }
        return {
          ...line,
          useOffer: false,
          useWholesale: shouldWholesale,
          unitPrice: shouldWholesale ? wholesaleRate : retailRate,
        };
      })
    );
    setCartPacks((prev) =>
      prev.map((pl) => ({
        ...pl,
        useWholesale: isWholesaleCustomer && pl.pack.wholesalePackPrice > 0,
      }))
    );
  }, [isWholesaleCustomer, branchConfigByProdId, selectedCustomerId, allPosCustomers]);

  // Cálculos del carrito (productos + packs + descuento global)
  const cartTotals = useMemo(() => {
    let subtotal = 0;
    let lineDiscountTotal = 0;
    for (const line of cart) {
      const gross = Math.round(line.quantity * line.unitPrice * 100) / 100;
      const disc = Math.min(gross, Math.max(0, line.discountAmount));
      subtotal = Math.round((subtotal + gross) * 100) / 100;
      lineDiscountTotal = Math.round((lineDiscountTotal + disc) * 100) / 100;
    }
    for (const pl of cartPacks) {
      const rate =
        pl.useWholesale && pl.pack.wholesalePackPrice > 0
          ? pl.pack.wholesalePackPrice
          : pl.pack.packPrice;
      const gross = Math.round(pl.quantity * rate * 100) / 100;
      const disc = Math.min(gross, Math.max(0, pl.discountAmount));
      subtotal = Math.round((subtotal + gross) * 100) / 100;
      lineDiscountTotal = Math.round((lineDiscountTotal + disc) * 100) / 100;
    }
    const afterLine = Math.max(0, Math.round((subtotal - lineDiscountTotal) * 100) / 100);
    const rawGlobal = Math.max(0, Number(globalDiscountValue) || 0);
    let globalDiscountAmount = 0;
    if (rawGlobal > 0 && afterLine > 0) {
      if (globalDiscountMode === 'percent') {
        const clampedPct = Math.min(100, rawGlobal);
        globalDiscountAmount = Math.min(
          afterLine,
          Math.round(afterLine * (clampedPct / 100) * 100) / 100
        );
      } else {
        globalDiscountAmount = Math.min(afterLine, Math.round(rawGlobal * 100) / 100);
      }
    }
    const discountTotal = Math.round((lineDiscountTotal + globalDiscountAmount) * 100) / 100;
    const total = Math.max(0, Math.round((subtotal - discountTotal) * 100) / 100);
    const taxTotal = Math.round((total - total / 1.18) * 100) / 100;
    return {
      subtotal,
      lineDiscountTotal,
      globalDiscountAmount,
      discountTotal,
      taxTotal,
      total,
    };
  }, [cart, cartPacks, globalDiscountMode, globalDiscountValue]);

  useEffect(() => {
    if (cartTotals.discountTotal <= 0 && verifiedSupervisor) {
      setVerifiedSupervisor(null);
      return;
    }
    if (
      verifiedSupervisor &&
      verifiedSupervisor.maxDiscount !== undefined &&
      cartTotals.discountTotal > verifiedSupervisor.maxDiscount + 0.01
    ) {
      const cap = verifiedSupervisor.maxDiscount;
      setVerifiedSupervisor(null);
      setFeedback({
        type: 'error',
        text: `El descuento (${formatPEN(cartTotals.discountTotal)}) superó el máximo aprobado remotamente (${formatPEN(cap)}). Solicita o valida una nueva autorización.`,
      });
    }
  }, [cartTotals.discountTotal, verifiedSupervisor]);

  // Escucha en tiempo real (solo 1 documento) de la solicitud remota activa del cajero
  const latestCartDiscountRef = useRef(cartTotals.discountTotal);
  useEffect(() => {
    latestCartDiscountRef.current = cartTotals.discountTotal;
  }, [cartTotals.discountTotal]);

  useEffect(() => {
    if (!activeDiscountReqId || isSleeping) return;
    const unsub = subscribeDiscountRequestById(
      activeDiscountReqId,
      (req) => {
        if (!req) {
          setActiveDiscountReqId('');
          setActiveDiscountReq(null);
          return;
        }
        setActiveDiscountReq(req);
        if (req.status === 'approved') {
          playDiscountAlertChime();
          const currentDisc = latestCartDiscountRef.current;
          setActiveDiscountReqId('');
          if (req.approvedMaxDiscount + 0.01 >= currentDisc) {
            setVerifiedSupervisor({
              uid: req.respondedByUid,
              name: req.respondedByName || 'Administrador',
              maxDiscount: req.approvedMaxDiscount,
              requestId: req.id,
              via: 'remote',
            });
            setDiscountReqError('');
            setPinModalOpen(false);
            setFeedback({
              type: 'success',
              text: `Descuento aprobado remotamente por ${req.respondedByName || 'Administrador'} (máx. ${formatPEN(req.approvedMaxDiscount)}).`,
            });
          } else {
            setDiscountReqError(
              `El administrador aprobó hasta ${formatPEN(req.approvedMaxDiscount)}${req.responseNote ? ` — "${req.responseNote}"` : ''}. Ajusta tu descuento a ese monto o envía una nueva solicitud.`
            );
          }
        } else if (req.status === 'rejected') {
          playDiscountAlertChime();
          setActiveDiscountReqId('');
          setDiscountReqError(
            `Solicitud rechazada por ${req.respondedByName || 'Administrador'}${req.responseNote ? `: "${req.responseNote}"` : '.'}`
          );
          setFeedback({
            type: 'error',
            text: `Descuento rechazado por ${req.respondedByName || 'Administrador'}.`,
          });
        } else if (req.status === 'cancelled' || req.status === 'used') {
          setActiveDiscountReqId('');
        }
      },
      (err) => {
        setDiscountReqError(extractReadableError(err));
      }
    );
    return () => unsub();
  }, [activeDiscountReqId, isSleeping]);

  useEffect(() => {
    if (!activeDiscountReq || activeDiscountReq.status !== 'pending') return;
    setDiscountReqNowMs(Date.now());
    const id = window.setInterval(() => setDiscountReqNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeDiscountReq]);

  const triggerCartFeedback = (key: string) => {
    animTickRef.current += 1;
    const tick = animTickRef.current;
    setLastAddedCard({ key, tick });
    setCartFlash({ key, tick });
    setTotalPulseTick(tick);
  };

  const handleAfterCatalogSelect = (targetQtyKey?: string) => {
    if (typeof window === 'undefined') return;
    const behavior = localPrefs.afterSelectBehavior;
    if (behavior === 'stay') return;

    if (behavior === 'focus_qty' && targetQtyKey) {
      window.setTimeout(() => {
        window.requestAnimationFrame(() => {
          const qtyEl = document.querySelector(
            `input[data-pos-qty-key="${targetQtyKey}"]`
          ) as HTMLInputElement | null;
          if (qtyEl) {
            qtyEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            qtyEl.focus({ preventScroll: true });
            qtyEl.select();
          }
        });
      }, 40);
      return;
    }

    const isTouchOnly = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    if (isTouchOnly && window.innerWidth < 1024) return;

    if (behavior === 'refocus_clear') {
      if (searchQuery) setSearchQuery('');
      if (committedEnterQuery) setCommittedEnterQuery('');
      window.setTimeout(() => {
        window.requestAnimationFrame(() => {
          const el = searchInputRef.current;
          if (!el) return;
          const rect = el.getBoundingClientRect();
          if (rect.top < 80 || rect.bottom > window.innerHeight - 24) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
          el.focus({ preventScroll: true });
        });
      }, 0);
      return;
    }

    if (!searchQuery.trim()) return;
    window.setTimeout(() => {
      window.requestAnimationFrame(() => {
        const el = searchInputRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const isOutOfView = rect.top < 80 || rect.bottom > window.innerHeight - 24;
        if (isOutOfView) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        el.focus({ preventScroll: true });
        el.select();
      });
    }, 0);
  };

  const addProductToCart = (
    product: Product,
    effSalePrice: number,
    stock: number,
    effWholesalePrice?: number,
    selectedTier?: 'normal' | 'offer' | 'wholesale',
    options?: { fromCatalog?: boolean }
  ) => {
    if (!product.isActive) {
      playPosSound('error', localPrefs);
      setFeedback({
        type: 'error',
        text: `El producto ${product.internalCode || product.name} está inhabilitado y no puede agregarse al POS.`,
      });
      return;
    }

    const allowNegative = Boolean(companySettings.allowNegativeStock);
    if (stock <= 0 && !allowNegative) {
      playPosSound('error', localPrefs);
      setFeedback({
        type: 'error',
        text: `Sin stock disponible en ${activeWarehouse?.code ?? 'almacén'} para ${product.internalCode || product.name}. Activa "Vender con stock 0" en Configuración si deseas omitir esta restricción.`,
      });
      return;
    }

    const cfg = branchConfigByProdId.get(product.id);
    const wholesaleRate = effWholesalePrice ?? (cfg ? cfg.wholesalePrice : product.wholesalePrice);
    const rawOffer = product.extraPrices ? Number(product.extraPrices.oferta) : 0;
    const offerRate = Number.isFinite(rawOffer) && rawOffer > 0 ? rawOffer : 0;

    const existingLine = cart.find((l) => l.product.id === product.id);
    const alreadyInCart = Boolean(existingLine);
    if (!alreadyInCart && !selectedTier && offerRate > 0 && offerRate !== effSalePrice) {
      setOfferChoicePending({
        product,
        retailRate: effSalePrice,
        offerRate,
        wholesaleRate,
        stock,
      });
      return;
    }

    if (existingLine && existingLine.quantity + 1 > stock && !allowNegative) {
      playPosSound('error', localPrefs);
      setFeedback({
        type: 'error',
        text: `Stock máximo alcanzado (${stock} und.) para ${product.internalCode || product.name}.`,
      });
      return;
    }

    const useOffer = selectedTier === 'offer' && offerRate > 0;
    const shouldWholesale =
      selectedTier === 'wholesale'
        ? wholesaleRate > 0
        : selectedTier === 'normal' || useOffer
          ? false
          : isWholesaleCustomer && wholesaleRate > 0;
    const startingPrice = useOffer ? offerRate : shouldWholesale ? wholesaleRate : effSalePrice;

    playPosSound('add', localPrefs);
    recordRecentProduct(product.id);
    triggerCartFeedback(`p_${product.id}`);

    setCart((prev) => {
      const idx = prev.findIndex((l) => l.product.id === product.id);
      if (idx >= 0) {
        const current = prev[idx];
        if (current.quantity + 1 > stock && !allowNegative) {
          setFeedback({
            type: 'error',
            text: `Stock máximo alcanzado (${stock} und.) para ${product.internalCode || product.name}.`,
          });
          return prev;
        }
        const clone = [...prev];
        clone[idx] = { ...current, quantity: current.quantity + 1, availableStock: stock };
        return clone;
      }
      return [
        ...prev,
        {
          product,
          quantity: 1,
          unitPrice: startingPrice,
          useWholesale: shouldWholesale,
          useOffer,
          discountAmount: 0,
          availableStock: stock,
        },
      ];
    });

    if (options?.fromCatalog) {
      handleAfterCatalogSelect(`p_${product.id}`);
    }
  };

  const addPackToCart = (
    pack: ProductPack,
    availableStock: number,
    options?: { fromCatalog?: boolean }
  ) => {
    const allowNegative = Boolean(companySettings.allowNegativeStock);
    if (availableStock <= 0 && !allowNegative) {
      playPosSound('error', localPrefs);
      setFeedback({
        type: 'error',
        text: `Stock insuficiente en componentes del pack ${pack.code} (${pack.name}).`,
      });
      return;
    }

    const existingPack = cartPacks.find((l) => l.pack.id === pack.id);
    if (existingPack && existingPack.quantity + 1 > availableStock && !allowNegative) {
      playPosSound('error', localPrefs);
      setFeedback({
        type: 'error',
        text: `Stock máximo de packs alcanzado (${availableStock} und.) para ${pack.code}.`,
      });
      return;
    }

    playPosSound('add', localPrefs);
    triggerCartFeedback(`pk_${pack.id}`);

    const shouldWholesale = isWholesaleCustomer && pack.wholesalePackPrice > 0;
    setCartPacks((prev) => {
      const idx = prev.findIndex((l) => l.pack.id === pack.id);
      if (idx >= 0) {
        const current = prev[idx];
        if (current.quantity + 1 > availableStock && !allowNegative) {
          setFeedback({
            type: 'error',
            text: `Stock máximo de packs alcanzado (${availableStock} und.) para ${pack.code}.`,
          });
          return prev;
        }
        const clone = [...prev];
        clone[idx] = { ...current, quantity: current.quantity + 1, availableStock };
        return clone;
      }
      return [
        ...prev,
        {
          pack,
          quantity: 1,
          unitPrice: shouldWholesale ? pack.wholesalePackPrice : pack.packPrice,
          useWholesale: shouldWholesale,
          discountAmount: 0,
          availableStock,
        },
      ];
    });

    if (options?.fromCatalog) {
      handleAfterCatalogSelect(`pk_${pack.id}`);
    }
  };

  // Escaneo instantáneo por Enter en buscador (local + respaldo en servidor)
  const handleSearchKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && (searchQuery || committedEnterQuery)) {
      e.preventDefault();
      setSearchQuery('');
      setCommittedEnterQuery('');
      return;
    }
    if (e.key !== 'Enter') return;
    const rawText = searchQuery.trim();
    const raw = rawText.toLowerCase();
    if (!raw) {
      if (localPrefs.searchMode === 'enter_only') setCommittedEnterQuery('');
      return;
    }

    if (localPrefs.searchMode === 'enter_only') {
      setCommittedEnterQuery(rawText);
    }

    const exact = branchProducts.find(
      ({ product }) =>
        product.barcode.toLowerCase() === raw || product.internalCode.toLowerCase() === raw
    );
    const match =
      exact ??
      (localPrefs.searchMode === 'instant' && filteredCatalog.length === 1
        ? filteredCatalog[0]
        : null);
    if (match) {
      e.preventDefault();
      addProductToCart(match.product, match.effSalePrice, match.stock);
      setSearchQuery('');
      setCommittedEnterQuery('');
      return;
    }

    if (activeBranch && activeWarehouse && isOnline) {
      e.preventDefault();
      setSearchingServer(true);
      try {
        const hits = await searchPosProductsServer({
          term: rawText,
          branchCode: activeBranch.code,
          warehouseId: activeWarehouse.id,
          isAdminUser: isAdmin,
          branchScope: profile?.branchScope ?? [],
          localConfigs: branchConfigByProdId,
          localStocks: stockByProdId,
          localReservedStocks: reservedStockByProdId,
        });
        const remoteExact = hits.find(
          ({ product }) =>
            product.barcode.toLowerCase() === raw || product.internalCode.toLowerCase() === raw
        );
        const remoteMatch = remoteExact ?? (hits.length === 1 ? hits[0] : null);
        if (remoteMatch) {
          addProductToCart(remoteMatch.product, remoteMatch.effSalePrice, remoteMatch.stock);
          setSearchQuery('');
          setCommittedEnterQuery('');
        } else {
          setServerHits(hits);
          if (hits.length === 0) playPosSound('error', localPrefs);
        }
      } finally {
        setSearchingServer(false);
      }
    } else if (localCatalogHits.length === 0) {
      playPosSound('error', localPrefs);
    }
  };

  const performClearCart = () => {
    if (activeDiscountReqId && activeDiscountReq?.status === 'pending') {
      void cancelDiscountRequest(activeDiscountReqId).catch(() => undefined);
    }
    setCheckoutModalOpen(false);
    setConfirmClearCartOpen(false);
    setPaymentRows([]);
    setCashTenderedInput('');
    setIdempotencyKey('');
    setCart([]);
    setCartPacks([]);
    setSaleNotes('');
    setSelectedCustomerId('varios');
    setActiveHeldOrderId(undefined);
    setActiveHeldOrderSnapshot(null);
    setVerifiedSupervisor(null);
    setGlobalDiscountValue('');
    setGlobalDiscountMode('amount');
    setShowGlobalDiscountRow(false);
    setActiveDiscountReqId('');
    setActiveDiscountReq(null);
    setDiscountReqReason('');
    setDiscountReqError('');
  };

  const requestClearCart = () => {
    if (cart.length === 0 && cartPacks.length === 0 && !activeLoadedHeldOrder) return;
    if (localPrefs.confirmClearCart) {
      setConfirmClearCartOpen(true);
    } else {
      performClearCart();
    }
  };

  // Atajos de teclado POS personalizables
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (prefsModalOpen || cuadreModalOpen || screenLocked || isSleeping) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        if (confirmClearCartOpen) {
          e.preventDefault();
          setConfirmClearCartOpen(false);
          return;
        }
        if (offerChoicePending) {
          e.preventDefault();
          setOfferChoicePending(null);
          return;
        }
        if (pinModalOpen) {
          e.preventDefault();
          setPinModalOpen(false);
          return;
        }
        if (customerModal) {
          e.preventDefault();
          if (!processing) setCustomerModal(false);
          return;
        }
        if (holdNameModalOpen) {
          e.preventDefault();
          if (!processing) setHoldNameModalOpen(false);
          return;
        }
        if (previewHeldOrder) {
          e.preventDefault();
          setPreviewHeldOrder(null);
          return;
        }
        if (heldModalOpen) {
          e.preventDefault();
          setHeldModalOpen(false);
          return;
        }
        if (receiptSale) {
          e.preventDefault();
          setReceiptSale(null);
          setReceiptSunatDoc(null);
          return;
        }
        if (checkoutModalOpen) {
          e.preventDefault();
          if (!processing) setCheckoutModalOpen(false);
          return;
        }
        if (closeShiftModal) {
          e.preventDefault();
          if (!processing) setCloseShiftModal(false);
          return;
        }
        if (drawerMovModal) {
          e.preventDefault();
          if (!processing) setDrawerMovModal(false);
          return;
        }
        if (openShiftModal) {
          e.preventDefault();
          if (!processing) setOpenShiftModal(false);
          return;
        }
        if (calcModalOpen) {
          e.preventDefault();
          setCalcModalOpen(false);
          return;
        }
        if (shortcutsHelpOpen) {
          e.preventDefault();
          setShortcutsHelpOpen(false);
          return;
        }
      }

      const target = e.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      const isFunctionKey = /^F(?:[1-9]|1[0-2])$/i.test(e.key);
      if (isEditable && !isFunctionKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        return;
      }

      const sc = localPrefs.shortcuts;
      const hasAnyItems = cart.length > 0 || cartPacks.length > 0;

      if (eventMatchesShortcut(e, sc.focusSearch)) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (eventMatchesShortcut(e, sc.openCheckout)) {
        e.preventDefault();
        if (hasAnyItems && activeSession && isOnline && canCreateSale) {
          openCheckoutModal();
        }
      } else if (eventMatchesShortcut(e, sc.holdOrder)) {
        e.preventDefault();
        if (hasAnyItems && activeBranch && canCreateSale) {
          openHoldOrderModal();
        }
      } else if (eventMatchesShortcut(e, sc.clearCart)) {
        e.preventDefault();
        if (hasAnyItems) {
          requestClearCart();
        }
      } else if (eventMatchesShortcut(e, sc.lastReceipt)) {
        e.preventDefault();
        if (lastCompletedSale) {
          setReceiptSale(lastCompletedSale);
        } else {
          playPosSound('error', localPrefs);
          setFeedback({ type: 'error', text: 'Aún no hay un comprobante emitido en esta sesión.' });
        }
      } else if (eventMatchesShortcut(e, sc.toggleCalc)) {
        e.preventDefault();
        setCalcModalOpen((v) => !v);
      } else if (eventMatchesShortcut(e, sc.toggleHelp)) {
        e.preventDefault();
        setShortcutsHelpOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !activeBranch || !activeRegister) return;
    setProcessing(true);
    setFeedback(null);
    try {
      await openCashSession({
        actorUid: profile.uid,
        actorName: profile.fullName,
        branch: activeBranch,
        register: activeRegister,
        openingAmount: Number(openingAmountInput) || 0,
      });
      setOpenShiftModal(false);
      setFeedback({
        type: 'success',
        text: `Caja ${activeRegister.code} abierta correctamente. Terminal lista para cobrar.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setProcessing(false);
    }
  };

  const loadMyDrawerMovements = async () => {
    if (!profile || !activeSession) return;
    setLoadingMyDrawerMovs(true);
    setMyDrawerMovError('');
    try {
      const list = await fetchCashMovementsBySessionId({
        sessionId: activeSession.id,
        branchCode: activeSession.branchCode,
        isAdminUser: isAdmin,
        branchScope: profile.branchScope ?? [],
      });
      const mine = list
        .filter((m) => m.actorUid === profile.uid)
        .sort((a, b) => {
          const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
          const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
          return bm - am;
        });
      setMyDrawerMovements(mine);
    } catch (err) {
      setMyDrawerMovError(extractReadableError(err));
    } finally {
      setLoadingMyDrawerMovs(false);
    }
  };

  const handleDrawerMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !activeSession) return;
    setProcessing(true);
    setFeedback(null);
    try {
      await recordCashDrawerMovement({
        actorUid: profile.uid,
        actorName: profile.fullName,
        session: activeSession,
        type: drawerMovType,
        amount: Number(drawerMovAmount),
        reason: drawerMovReason,
      });
      setDrawerMovModal(false);
      setDrawerMovAmount('');
      setDrawerMovReason('');
      setFeedback({
        type: 'success',
        text: `${drawerMovType === 'income' ? 'Ingreso' : 'Retiro'} de efectivo registrado en ${activeSession.registerCode}.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setProcessing(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !activeSession) return;
    setProcessing(true);
    setFeedback(null);
    try {
      const res = await closeCashSession({
        actorUid: profile.uid,
        actorName: profile.fullName,
        session: activeSession,
        declaredCash: Number(declaredCashInput) || 0,
        closingNotes: closingNotesInput,
      });
      setCloseShiftModal(false);
      setDeclaredCashInput('');
      setClosingNotesInput('');
      setFeedback({
        type: res.differenceAmount === 0 ? 'success' : 'error',
        text: `Caja ${activeSession.registerCode} cerrada. Esperado: ${formatPEN(res.expectedCash)} · Declarado: ${formatPEN(res.declaredCash)} · Diferencia: ${formatPEN(res.differenceAmount)}.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setProcessing(false);
    }
  };

  const handleLookupCustomer = async () => {
    setCustLookupMsg(null);
    setMatchedExistingCustomer(null);
    setLookingUpCust(true);
    try {
      const res = await lookupPeruvianDocument({
        docType: custDocType,
        docNumber: custDocNumber,
        existingCustomers: allPosCustomers,
      });
      setCustFullName(res.fullName);
      if (res.address) setCustAddress(res.address);
      if (res.phone) setCustPhone(res.phone);
      if (res.existingCustomer) {
        const dbCust = res.existingCustomer;
        setCustType((dbCust.customerType ?? 'minorista') as CustomerType);
        setMatchedExistingCustomer(dbCust);
        setExtraPosCustomers((prev) => ({ ...prev, [dbCust.id]: dbCust }));
      }
      const statusExtra = [res.status, res.condition].filter(Boolean).join(' · ');
      setCustLookupMsg({
        type: 'ok',
        text: `Datos obtenidos desde ${res.source}${statusExtra ? ` (${statusExtra})` : ''}.`,
      });
    } catch (err) {
      setCustLookupMsg({ type: 'err', text: extractReadableError(err) });
    } finally {
      setLookingUpCust(false);
    }
  };

  const handleUseMatchedCustomerInPos = (cust: Customer) => {
    setExtraPosCustomers((prev) => ({ ...prev, [cust.id]: cust }));
    setSelectedCustomerId(cust.id);
    if (cust.documentType === 'ruc') {
      docTypeManuallySetRef.current = true;
      setDocType('factura');
    }
    setCustomerModal(false);
    setCustDocNumber('');
    setCustFullName('');
    setCustType('minorista');
    setCustAddress('');
    setCustPhone('');
    setCustLookupMsg(null);
    setMatchedExistingCustomer(null);
    setFeedback({ type: 'success', text: `Cliente ${cust.fullName} seleccionado desde tu directorio.` });
  };

  const handleQuickCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setProcessing(true);
    setFeedback(null);
    try {
      const created = await saveCustomer({
        actorUid: profile.uid,
        actorName: profile.fullName,
        existing: matchedExistingCustomer,
        documentType: custDocType,
        documentNumber: custDocNumber,
        fullName: custFullName,
        customerType: custType,
        address: custAddress,
        phone: custPhone,
        email: matchedExistingCustomer?.email ?? '',
      });
      setExtraPosCustomers((prev) => ({ ...prev, [created.id]: created }));
      setSelectedCustomerId(created.id);
      if (created.documentType === 'ruc') {
        docTypeManuallySetRef.current = true;
        setDocType('factura');
      }
      setCustomerModal(false);
      setCustDocNumber('');
      setCustFullName('');
      setCustType('minorista');
      setCustAddress('');
      setCustPhone('');
      setCustLookupMsg(null);
      setMatchedExistingCustomer(null);
      setFeedback({ type: 'success', text: `Cliente ${created.fullName} registrado y seleccionado.` });
    } catch (err) {
      const msg = extractReadableError(err);
      setCustLookupMsg({ type: 'err', text: msg });
      setFeedback({ type: 'error', text: msg });
    } finally {
      setProcessing(false);
    }
  };

  const openHoldOrderModal = (kind: HeldOrderKind = 'espera') => {
    if (!profile || !activeBranch || (cart.length === 0 && cartPacks.length === 0)) return;
    setHoldOrderKind(kind);
    setHoldOrderNameInput(selectedCustomerId !== 'varios' ? selectedCustomer.fullName : '');
    setHoldOrderNotesInput(saleNotes);
    setProformaValidityDaysInput('5');
    setAdvanceDepositInput(
      kind === 'pedido_adelanto'
        ? String(Math.max(10, Math.round(cartTotals.total * 0.3)))
        : ''
    );
    setAdvanceDepositMethod('efectivo');
    setAdvanceDepositRefInput('');
    setAdvanceReserveStock(true);
    setHoldNameModalOpen(true);
  };

  const handleHoldCurrentCart = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!profile || !activeBranch || (cart.length === 0 && cartPacks.length === 0)) return;
    const cleanOrderName = holdOrderNameInput.trim();
    if (!cleanOrderName) {
      setFeedback({
        type: 'error',
        text: 'Ingresa un nombre o referencia para identificar el documento o pedido.',
      });
      return;
    }
    const depositAmount =
      holdOrderKind === 'pedido_adelanto'
        ? round2Pos(Math.max(0, Number(advanceDepositInput) || 0))
        : 0;
    if (holdOrderKind === 'pedido_adelanto') {
      if (!activeSession) {
        setFeedback({
          type: 'error',
          text: 'Debes abrir turno de caja para recibir el adelanto de un pedido.',
        });
        return;
      }
      if (depositAmount <= 0 || depositAmount >= cartTotals.total) {
        setFeedback({
          type: 'error',
          text: `El adelanto debe ser mayor a S/ 0.00 y menor al total (${formatPEN(cartTotals.total)}).`,
        });
        return;
      }
    }

    setProcessing(true);
    setFeedback(null);
    try {
      const holdItems = cart.map((c) => ({
        productId: c.product.id,
        productCode: c.product.internalCode,
        productName: c.product.name,
        unitOfMeasure: c.product.unitOfMeasure,
        quantity: c.quantity,
        unitPrice: c.unitPrice,
        discountAmount: c.discountAmount,
      }));
      for (const pl of cartPacks) {
        const packRate =
          pl.useWholesale && pl.pack.wholesalePackPrice > 0
            ? pl.pack.wholesalePackPrice
            : pl.pack.packPrice;
        const perCompPrice =
          pl.pack.items.length > 0
            ? Math.round((packRate / Math.max(1, pl.pack.items.reduce((a, b) => a + b.quantity, 0))) * 100) / 100
            : packRate;
        for (const comp of pl.pack.items) {
          const prod = mergedProducts.find((p) => p.id === comp.productId);
          holdItems.push({
            productId: comp.productId,
            productCode: comp.productCode,
            productName: comp.productName,
            unitOfMeasure: prod?.unitOfMeasure || 'UND',
            quantity: Math.round(comp.quantity * pl.quantity * 1000) / 1000,
            unitPrice: perCompPrice,
            discountAmount: 0,
          });
        }
      }
      // Prorratear descuento global en ítems de la proforma / pedido en espera
      if (cartTotals.globalDiscountAmount > 0 && holdItems.length > 0) {
        const netTotals = holdItems.map((it) =>
          Math.max(0, round2Pos(it.quantity * it.unitPrice - it.discountAmount))
        );
        const totalEligible = netTotals.reduce((acc, n) => acc + n, 0);
        const eligibleIndexes = netTotals
          .map((n, idx) => (n > 0 ? idx : -1))
          .filter((idx) => idx >= 0);
        if (totalEligible > 0 && eligibleIndexes.length > 0) {
          let allocated = 0;
          eligibleIndexes.forEach((itemIdx, pos) => {
            const avail = netTotals[itemIdx];
            const isLast = pos === eligibleIndexes.length - 1;
            const share = isLast
              ? round2Pos(cartTotals.globalDiscountAmount - allocated)
              : round2Pos(Math.min(avail, cartTotals.globalDiscountAmount * (avail / totalEligible)));
            const clampedShare = round2Pos(Math.min(avail, Math.max(0, share)));
            allocated = round2Pos(allocated + clampedShare);
            holdItems[itemIdx].discountAmount = round2Pos(
              holdItems[itemIdx].discountAmount + clampedShare
            );
          });
        }
      }
      const created = await createHeldOrder({
        actorUid: profile.uid,
        actorName: profile.fullName,
        branch: activeBranch,
        orderKind: holdOrderKind,
        validityDays:
          holdOrderKind === 'proforma'
            ? Math.min(90, Math.max(1, Math.trunc(Number(proformaValidityDaysInput) || 5)))
            : undefined,
        orderName: cleanOrderName,
        customerId: selectedCustomer.id,
        customerDocType: selectedCustomer.documentType,
        customerDocNumber: selectedCustomer.documentNumber,
        customerName: selectedCustomer.fullName,
        items: holdItems,
        notes:
          holdOrderNotesInput.trim() ||
          saleNotes ||
          (holdOrderKind === 'proforma'
            ? 'Cotización / Proforma POS'
            : holdOrderKind === 'pedido_adelanto'
              ? 'Nota de pedido con adelanto'
              : 'Pedido en espera desde POS'),
        depositAmount,
        depositMethod: advanceDepositMethod,
        depositReference: advanceDepositRefInput.trim(),
        reserveStock: holdOrderKind === 'pedido_adelanto' ? advanceReserveStock : false,
        warehouse: activeWarehouse,
        session: activeSession,
      });

      setHoldNameModalOpen(false);
      setHoldOrderNameInput('');
      setHoldOrderNotesInput('');
      setAdvanceDepositInput('');
      setAdvanceDepositRefInput('');
      setCart([]);
      setCartPacks([]);
      setSaleNotes('');
      setActiveHeldOrderId(undefined);
      setActiveHeldOrderSnapshot(null);

      if (holdOrderKind === 'proforma' || holdOrderKind === 'pedido_adelanto') {
        setPreviewHeldOrder(created);
      }

      setFeedback({
        type: 'success',
        text:
          holdOrderKind === 'proforma'
            ? `Proforma ${created.code} generada (vigencia ${created.validityDays ?? 5} días). No descontó stock ni caja.`
            : holdOrderKind === 'pedido_adelanto'
              ? `Pedido ${created.code} registrado con adelanto de ${formatPEN(created.depositAmount ?? 0)}${
                  created.reserveStock ? ' y stock reservado' : ''
                }.`
              : `Pedido "${cleanOrderName}" (${created.code}) guardado en espera para cobro posterior.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setProcessing(false);
    }
  };

  const handleClaimHeldOrder = async (order: HeldOrder) => {
    setHeldModalError(null);
    if (order.status !== 'pending' || hiddenHeldOrderIds.includes(order.id)) {
      setHeldModalError(`El documento ${order.code} ya fue cobrado o anulado.`);
      return;
    }
    setClaimingOrderId(order.id);
    try {
      const ownResMap = new Map<string, number>();
      if (order.reserveStock && Array.isArray(order.reservedItems)) {
        for (const ri of order.reservedItems) {
          ownResMap.set(ri.productId, (ownResMap.get(ri.productId) || 0) + ri.quantity);
        }
      }

      const prodMap = new Map(mergedProducts.map((p) => [p.id, p]));
      const missingIds = Array.from(
        new Set(
          order.items
            .map((it) => it.productId)
            .filter((pid) => Boolean(pid) && !prodMap.has(pid))
        )
      );

      if (missingIds.length > 0) {
        const fetched = await Promise.all(missingIds.map((pid) => fetchProductById(pid)));
        for (const fp of fetched) {
          if (fp) prodMap.set(fp.id, fp);
        }
      }

      const newLines: CartLine[] = [];
      const lowStockNames: string[] = [];
      const inactiveSkipped: string[] = [];
      const missingSkipped: string[] = [];

      for (const item of order.items) {
        const prod = prodMap.get(item.productId);
        if (!prod) {
          missingSkipped.push(item.productName || item.productCode || item.productId);
          continue;
        }
        if (!prod.isActive) {
          inactiveSkipped.push(prod.name);
          continue;
        }
        const baseStock = stockByProdId.get(prod.id) ?? 0;
        const stockWithOwnReserve = round3Pos(baseStock + (ownResMap.get(prod.id) || 0));
        if (stockWithOwnReserve < item.quantity && !companySettings.allowNegativeStock) {
          lowStockNames.push(`${prod.internalCode || prod.name} (disp. ${stockWithOwnReserve})`);
        }
        const rawOffer = prod.extraPrices ? Number(prod.extraPrices.oferta) : 0;
        const matchesOffer =
          Number.isFinite(rawOffer) && rawOffer > 0 && Math.abs(item.unitPrice - rawOffer) < 0.01;
        newLines.push({
          product: prod,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          useWholesale: false,
          useOffer: matchesOffer,
          discountAmount: item.discountAmount,
          availableStock: stockWithOwnReserve,
        });
      }

      if (newLines.length === 0) {
        const reasons: string[] = [];
        if (inactiveSkipped.length > 0) {
          reasons.push(`inhabilitados: ${inactiveSkipped.join(', ')}`);
        }
        if (missingSkipped.length > 0) {
          reasons.push(`no encontrados en catálogo: ${missingSkipped.join(', ')}`);
        }
        setHeldModalError(
          `No se pudo cargar ningún producto de ${order.code}${reasons.length ? ` (${reasons.join(' · ')})` : ''}.`
        );
        return;
      }

      // Restaurar cliente si existe en el documento (useEffect auto-hidrata si no está en caché local)
      if (order.customerId && order.customerId !== 'varios') {
        setSelectedCustomerId(order.customerId);
      } else if (order.customerDocNumber && order.customerDocNumber !== '00000000') {
        const matchedCust = allPosCustomers.find((c) => c.documentNumber === order.customerDocNumber);
        setSelectedCustomerId(matchedCust ? matchedCust.id : 'varios');
      } else {
        setSelectedCustomerId('varios');
      }

      setCart(newLines);
      setCartPacks([]);
      setActiveHeldOrderId(order.id);
      setActiveHeldOrderSnapshot(order);
      const defaultNoteTokens = ['Pedido en espera desde POS', 'Cotización / Proforma POS', 'Nota de pedido con adelanto'];
      setSaleNotes(defaultNoteTokens.includes(order.notes) ? '' : order.notes);
      setHeldModalOpen(false);
      setHeldModalError(null);
      setPreviewHeldOrder(null);
      const warnings: string[] = [];
      if (lowStockNames.length > 0) warnings.push(`verifica stock: ${lowStockNames.join(', ')}`);
      if (inactiveSkipped.length > 0) warnings.push(`omitidos por inhabilitación: ${inactiveSkipped.join(', ')}`);
      if (missingSkipped.length > 0) warnings.push(`no encontrados: ${missingSkipped.join(', ')}`);
      setFeedback({
        type: warnings.length > 0 ? 'error' : 'success',
        text:
          warnings.length > 0
            ? `${order.code} cargado (${warnings.join(' · ')}).`
            : order.orderKind === 'pedido_adelanto'
              ? `Pedido con adelanto ${order.code} cargado. Seña previa de ${formatPEN(order.depositAmount || 0)} descontada del saldo por cobrar.`
              : order.orderKind === 'proforma'
                ? `Proforma ${order.code} convertida a carrito listo para facturar.`
                : `Pedido ${order.orderName ? `"${order.orderName}" (${order.code})` : order.code} cargado en el carrito de caja.`,
      });
    } catch (err) {
      setHeldModalError(extractReadableError(err));
    } finally {
      setClaimingOrderId(null);
    }
  };

  const focusProductSearchInput = () => {
    window.setTimeout(() => {
      const el = searchInputRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.select();
    }, 0);
  };

  const applyLiveCartProductQuantity = (
    productId: string,
    availableStock: number,
    rawInput: string
  ) => {
    const normalized = rawInput.trim().replace(',', '.');
    if (!normalized) return;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    let nextQty = round3Pos(parsed);
    const allowNegative = Boolean(companySettings.allowNegativeStock);
    if (!allowNegative && availableStock > 0 && nextQty > availableStock) {
      nextQty = round3Pos(availableStock);
    }
    if (!allowNegative && availableStock <= 0) return;
    setCart((prev) =>
      prev.map((c) => (c.product.id === productId ? { ...c, quantity: nextQty } : c))
    );
  };

  const applyLiveCartPackQuantity = (
    packId: string,
    availableStock: number,
    rawInput: string
  ) => {
    const normalized = rawInput.trim().replace(',', '.');
    if (!normalized) return;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    let nextQty = Math.max(1, Math.round(parsed));
    const allowNegative = Boolean(companySettings.allowNegativeStock);
    if (!allowNegative && availableStock > 0 && nextQty > availableStock) {
      nextQty = Math.max(1, Math.floor(availableStock));
    }
    if (!allowNegative && availableStock <= 0) return;
    setCartPacks((prev) =>
      prev.map((c) => (c.pack.id === packId ? { ...c, quantity: nextQty } : c))
    );
  };

  const commitCartProductQuantity = (productId: string, availableStock: number, rawInput: string) => {
    const cancelled = qtyCancelRef.current;
    const originalQty = qtyOriginalValueRef.current;
    qtyCancelRef.current = false;
    qtyOriginalValueRef.current = null;
    setEditingQtyKey(null);
    setEditingQtyValue('');
    if (cancelled) {
      if (originalQty !== null && originalQty > 0) {
        setCart((prev) =>
          prev.map((c) => (c.product.id === productId ? { ...c, quantity: originalQty } : c))
        );
      }
      return;
    }
    const normalized = rawInput.trim().replace(',', '.');
    if (!normalized) return;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    let nextQty = round3Pos(parsed);
    const allowNegative = Boolean(companySettings.allowNegativeStock);
    if (!allowNegative && nextQty > availableStock) {
      if (availableStock <= 0) {
        setFeedback({
          type: 'error',
          text: 'No hay stock disponible para aumentar la cantidad de este producto.',
        });
        return;
      }
      nextQty = round3Pos(availableStock);
      setFeedback({
        type: 'error',
        text: `Stock máximo disponible alcanzado (${nextQty} und.).`,
      });
    }
    setCart((prev) =>
      prev.map((c) => (c.product.id === productId ? { ...c, quantity: nextQty } : c))
    );
    triggerCartFeedback(`p_${productId}`);
  };

  const commitCartPackQuantity = (packId: string, availableStock: number, rawInput: string) => {
    const cancelled = qtyCancelRef.current;
    const originalQty = qtyOriginalValueRef.current;
    qtyCancelRef.current = false;
    qtyOriginalValueRef.current = null;
    setEditingQtyKey(null);
    setEditingQtyValue('');
    if (cancelled) {
      if (originalQty !== null && originalQty > 0) {
        setCartPacks((prev) =>
          prev.map((c) => (c.pack.id === packId ? { ...c, quantity: originalQty } : c))
        );
      }
      return;
    }
    const normalized = rawInput.trim().replace(',', '.');
    if (!normalized) return;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    let nextQty = Math.max(1, Math.round(parsed));
    const allowNegative = Boolean(companySettings.allowNegativeStock);
    if (!allowNegative && nextQty > availableStock) {
      if (availableStock <= 0) {
        setFeedback({
          type: 'error',
          text: 'No hay stock disponible para aumentar la cantidad de este pack.',
        });
        return;
      }
      nextQty = Math.max(1, Math.floor(availableStock));
      setFeedback({
        type: 'error',
        text: `Stock máximo de packs disponible alcanzado (${nextQty} und.).`,
      });
    }
    setCartPacks((prev) =>
      prev.map((c) => (c.pack.id === packId ? { ...c, quantity: nextQty } : c))
    );
    triggerCartFeedback(`pk_${packId}`);
  };

  const openPinAuthModal = () => {
    setPinSupervisorUid((prev) => prev || activeSupervisorPins[0]?.uid || '');
    setPinInput('');
    setPinError('');
    setDiscountReqError('');
    if (activeDiscountReq?.status === 'pending' && activeDiscountReq.expiresAtMs > Date.now()) {
      setPinModalTab('remote');
    } else {
      setPinModalTab('pin');
    }
    setPinModalOpen(true);
  };

  const handleVerifySupervisorPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !activeBranch || !activeRegister) return;
    setVerifyingPin(true);
    setPinError('');
    try {
      const res = await verifySupervisorPinForUser({
        supervisorUid: pinSupervisorUid,
        candidatePin: pinInput,
        actorUid: profile.uid,
        actorName: profile.fullName,
        branchCode: activeBranch.code,
        registerCode: activeRegister.code,
        discountTotal: cartTotals.discountTotal,
      });
      if (!res.authorized) {
        setPinError(res.error || 'PIN de supervisor incorrecto.');
        return;
      }
      if (activeDiscountReqId && activeDiscountReq?.status === 'pending') {
        void cancelDiscountRequest(activeDiscountReqId).catch(() => undefined);
        setActiveDiscountReqId('');
        setActiveDiscountReq(null);
      }
      setVerifiedSupervisor({ uid: res.supervisorUid, name: res.supervisorName, via: 'pin' });
      setPinModalOpen(false);
      setPinInput('');
      setFeedback({
        type: 'success',
        text: `Descuento autorizado con PIN verificado de ${res.supervisorName}.`,
      });
    } catch (err) {
      setPinError(extractReadableError(err));
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleSendDiscountRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !activeBranch || !activeRegister) return;
    if (cartTotals.discountTotal <= 0) {
      setDiscountReqError('No hay descuento aplicado en el ticket.');
      return;
    }
    setSendingDiscountReq(true);
    setDiscountReqError('');
    try {
      if (activeDiscountReqId && activeDiscountReq?.status === 'pending') {
        await cancelDiscountRequest(activeDiscountReqId).catch(() => undefined);
      }
      const summaryParts: string[] = [];
      for (const line of cart) {
        summaryParts.push(`${line.quantity}x ${line.product.name}`);
      }
      for (const pl of cartPacks) {
        summaryParts.push(`${pl.quantity}x Pack ${pl.pack.name}`);
      }
      const itemsSummary = summaryParts.join(', ').slice(0, 400);
      const itemCount = Math.max(1, cart.length + cartPacks.length);
      const created = await createDiscountRequest({
        branchId: activeBranch.id,
        branchCode: activeBranch.code,
        registerId: activeRegister.id,
        registerCode: activeRegister.code,
        requesterUid: profile.uid,
        requesterName: profile.fullName,
        subtotal: cartTotals.subtotal,
        lineDiscountTotal: cartTotals.lineDiscountTotal,
        globalDiscountAmount: cartTotals.globalDiscountAmount,
        requestedDiscountTotal: cartTotals.discountTotal,
        reason: discountReqReason,
        itemsSummary,
        itemCount,
        ttlMinutes: 5,
      });
      setActiveDiscountReq(created);
      setActiveDiscountReqId(created.id);
      setDiscountReqNowMs(Date.now());
    } catch (err) {
      setDiscountReqError(extractReadableError(err));
    } finally {
      setSendingDiscountReq(false);
    }
  };

  const handleCancelDiscountRequest = async () => {
    if (!activeDiscountReqId) return;
    try {
      await cancelDiscountRequest(activeDiscountReqId);
    } catch {
      // ignorar si ya fue respondida o expirada
    }
    setActiveDiscountReqId('');
    setActiveDiscountReq(null);
    setDiscountReqError('');
  };

  const netPayableBase = useMemo(
    () => Math.max(0, round2Pos(cartTotals.total - advanceDepositApplied)),
    [cartTotals.total, advanceDepositApplied]
  );

  const recalcLastRowRemaining = (rows: CheckoutPaymentRow[]): CheckoutPaymentRow[] => {
    if (rows.length <= 1) return rows;
    const prevBaseSum = round2Pos(
      rows.slice(0, -1).reduce((acc, r) => acc + (Number(r.baseAmount) || 0), 0)
    );
    const remainingBase = Math.max(0, round2Pos(netPayableBase - prevBaseSum));
    const last = rows[rows.length - 1];
    const nextAmount = isCardPaymentMethod(last.method)
      ? calcCardGrossAmount(remainingBase, cardSurchargeEnabled, cardSurchargePercent)
      : remainingBase;
    return [
      ...rows.slice(0, -1),
      { ...last, baseAmount: remainingBase, amount: nextAmount },
    ];
  };

  const openCheckoutModal = () => {
    if (!activeSession) {
      setFeedback({ type: 'error', text: 'Primero debes abrir el turno de la caja registradora.' });
      return;
    }
    if (!activeSeries) {
      setFeedback({
        type: 'error',
        text: `No existe una serie documental activa para ${activeBranch?.code ?? 'la sede'}. Configúrala en Sedes y Cajas.`,
      });
      return;
    }
    if (activeSeries.documentType === 'boleta' && cartTotals.total >= 700) {
      const cleanDocNum = (selectedCustomer.documentNumber || '').trim();
      const isAnon =
        selectedCustomer.id === 'varios' ||
        selectedCustomer.documentType === 'varios' ||
        cleanDocNum === '' ||
        cleanDocNum === '00000000' ||
        !/^[A-Za-z0-9]{8,12}$/.test(cleanDocNum);
      if (isAnon) {
        setFeedback({
          type: 'error',
          text: 'Por normativa SUNAT, toda Boleta desde S/ 700.00 exige seleccionar o registrar un cliente con DNI, CE o RUC (no Clientes Varios).',
        });
        return;
      }
    }
    if (advanceDepositApplied > cartTotals.total + 0.01) {
      setFeedback({
        type: 'error',
        text: `El adelanto aplicado (${formatPEN(advanceDepositApplied)}) supera el total actual del carrito (${formatPEN(cartTotals.total)}).`,
      });
      return;
    }
    const discountPct =
      cartTotals.subtotal > 0 ? (cartTotals.discountTotal / cartTotals.subtotal) * 100 : 0;
    const maxFreeDiscountPct =
      typeof companySettings.maxDiscountWithoutPinPercent === 'number'
        ? companySettings.maxDiscountWithoutPinPercent
        : 0;
    const discountRequiresPin = cartTotals.discountTotal > 0 && discountPct > maxFreeDiscountPct;
    if (discountRequiresPin && !verifiedSupervisor) {
      setFeedback({
        type: 'error',
        text: `El descuento aplicado (${discountPct.toFixed(1)}%) supera el límite directo de ${maxFreeDiscountPct}% y requiere autorización previa con PIN de supervisor.`,
      });
      openPinAuthModal();
      return;
    }
    const newKey = `sale_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const preferredMethod: PaymentMethodType =
      localPrefs.preferredPaymentMethod === 'last'
        ? localPrefs.lastUsedPaymentMethod
        : localPrefs.preferredPaymentMethod;
    const initialAmount = isCardPaymentMethod(preferredMethod)
      ? calcCardGrossAmount(netPayableBase, cardSurchargeEnabled, cardSurchargePercent)
      : netPayableBase;
    setIdempotencyKey(newKey);
    setPaymentRows(
      netPayableBase > 0
        ? [
            {
              method: preferredMethod,
              baseAmount: netPayableBase,
              amount: initialAmount,
              referenceCode: '',
            },
          ]
        : []
    );
    setCashTenderedInput(netPayableBase > 0 ? String(netPayableBase) : '');
    setCheckoutModalOpen(true);
    if (localPrefs.autoFocusAmountReceived && preferredMethod === 'efectivo' && netPayableBase > 0) {
      window.setTimeout(() => {
        cashTenderedInputRef.current?.focus();
        cashTenderedInputRef.current?.select();
      }, 60);
    }
  };

  const paymentSum = useMemo(
    () => round2Pos(paymentRows.reduce((acc, p) => acc + (Number(p.amount) || 0), 0)),
    [paymentRows]
  );

  const hasCardPayment = useMemo(
    () => paymentRows.some((p) => isCardPaymentMethod(p.method) && (Number(p.amount) || 0) > 0),
    [paymentRows]
  );

  const cardSurcharge = useMemo(() => {
    if (!hasCardPayment) return 0;
    const fee = round2Pos(
      paymentRows.reduce((acc, p) => {
        if (!isCardPaymentMethod(p.method)) return acc;
        return acc + Math.max(0, round2Pos((Number(p.amount) || 0) - (Number(p.baseAmount) || 0)));
      }, 0)
    );
    return Math.max(0, fee);
  }, [hasCardPayment, paymentRows]);

  const payableTotal = useMemo(
    () => round2Pos(netPayableBase + cardSurcharge),
    [netPayableBase, cardSurcharge]
  );

  const cashRowAmount = useMemo(
    () =>
      round2Pos(
        paymentRows
          .filter((p) => p.method === 'efectivo')
          .reduce((acc, p) => acc + (Number(p.amount) || 0), 0)
      ),
    [paymentRows]
  );

  useEffect(() => {
    if (!checkoutModalOpen) return;
    if (skipNextCashSyncRef.current) {
      skipNextCashSyncRef.current = false;
      return;
    }
    if (cashRowAmount > 0) {
      setCashTenderedInput(String(cashRowAmount));
    } else {
      setCashTenderedInput('');
    }
  }, [cashRowAmount, checkoutModalOpen]);

  const changePreview = useMemo(() => {
    if (cashRowAmount <= 0) return 0;
    const tendered = Number(cashTenderedInput) || 0;
    return Math.max(0, round2Pos(tendered - cashRowAmount));
  }, [cashRowAmount, cashTenderedInput]);

  const handleConfirmSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setFeedback({ type: 'error', text: 'Sin conexión a internet. Operación bloqueada.' });
      return;
    }
    if (!profile || !activeBranch || !activeWarehouse || !activeRegister || !activeSession || !activeSeries) {
      return;
    }
    const discountPct =
      cartTotals.subtotal > 0 ? (cartTotals.discountTotal / cartTotals.subtotal) * 100 : 0;
    const maxFreeDiscountPct =
      typeof companySettings.maxDiscountWithoutPinPercent === 'number'
        ? companySettings.maxDiscountWithoutPinPercent
        : 0;
    const discountRequiresPin = cartTotals.discountTotal > 0 && discountPct > maxFreeDiscountPct;
    if (discountRequiresPin && !verifiedSupervisor) {
      setFeedback({
        type: 'error',
        text: `Autoriza el descuento (${discountPct.toFixed(1)}% supera ${maxFreeDiscountPct}%) con PIN presencial o aprobación remota del Administrador antes de cobrar.`,
      });
      return;
    }
    if (
      verifiedSupervisor &&
      verifiedSupervisor.maxDiscount !== undefined &&
      cartTotals.discountTotal > verifiedSupervisor.maxDiscount + 0.01
    ) {
      setFeedback({
        type: 'error',
        text: `El descuento actual (${formatPEN(cartTotals.discountTotal)}) supera el tope aprobado remotamente (${formatPEN(verifiedSupervisor.maxDiscount)}).`,
      });
      return;
    }
    if (activeSeries.documentType === 'boleta' && round2Pos(cartTotals.total + cardSurcharge) >= 700) {
      const cleanDocNum = (selectedCustomer.documentNumber || '').trim();
      const isAnon =
        selectedCustomer.id === 'varios' ||
        selectedCustomer.documentType === 'varios' ||
        cleanDocNum === '' ||
        cleanDocNum === '00000000' ||
        !/^[A-Za-z0-9]{8,12}$/.test(cleanDocNum);
      if (isAnon) {
        setFeedback({
          type: 'error',
          text: 'Por normativa SUNAT, esta Boleta supera S/ 700.00 (incluyendo recargo) y exige identificar al cliente con DNI, CE o RUC.',
        });
        return;
      }
    }
    if (processing) return;

    setProcessing(true);
    setFeedback(null);
    try {
      const itemsInput: CartSaleLineInput[] = cart.map((c) => ({
        product: c.product,
        quantity: c.quantity,
        unitPrice: c.unitPrice,
        useWholesale: c.useWholesale,
        useOffer: Boolean(c.useOffer),
        discountAmount: c.discountAmount,
      }));

      const packLinesInput: CartPackSaleLineInput[] = cartPacks.map((pl) => ({
        pack: pl.pack,
        quantity: pl.quantity,
        useWholesale: pl.useWholesale,
        discountAmount: pl.discountAmount,
      }));

      const cleanPayments: SalePaymentInput[] = paymentRows
        .filter((p) => (Number(p.amount) || 0) > 0)
        .map((p) => ({
          method: p.method,
          amount: round2Pos(Number(p.amount) || 0),
          referenceCode: p.referenceCode,
        }));

      const linkedHeldOrderId =
        activeHeldOrderId || activeHeldOrderSnapshot?.id || undefined;

      const res = await createPosSale({
        idempotencyKey,
        actorUid: profile.uid,
        actorName: profile.fullName,
        sellerUid: profile.uid,
        sellerName: profile.fullName,
        branch: activeBranch,
        warehouse: activeWarehouse,
        register: activeRegister,
        session: activeSession,
        documentType: activeSeries.documentType as 'boleta' | 'factura' | 'ticket',
        series: activeSeries,
        customer: selectedCustomer,
        items: itemsInput,
        packLines: packLinesInput,
        payments: cleanPayments,
        cardSurcharge,
        cashTenderedTotal: cashRowAmount > 0 ? Number(cashTenderedInput) || cashRowAmount : 0,
        globalDiscountAmount: cartTotals.globalDiscountAmount,
        discountAuthorizedBy: cartTotals.discountTotal > 0 ? (verifiedSupervisor?.name ?? '') : '',
        discountAuthorizedByUid: cartTotals.discountTotal > 0 ? (verifiedSupervisor?.uid ?? '') : '',
        notes: saleNotes,
        heldOrderId: linkedHeldOrderId,
      });

      if (verifiedSupervisor?.requestId) {
        void markDiscountRequestUsed(verifiedSupervisor.requestId, res.sale.id).catch(() => undefined);
      }

      if (linkedHeldOrderId) {
        setHiddenHeldOrderIds((prev) =>
          prev.includes(linkedHeldOrderId) ? prev : [...prev, linkedHeldOrderId]
        );
      }

      if (!res.alreadyExisted && Array.isArray(res.sale.items) && res.sale.items.length > 0) {
        const deductedByProdId = new Map<string, number>();
        for (const soldItem of res.sale.items) {
          if (soldItem.productId && soldItem.quantity > 0) {
            deductedByProdId.set(
              soldItem.productId,
              round3Pos((deductedByProdId.get(soldItem.productId) || 0) + soldItem.quantity)
            );
          }
        }
        if (deductedByProdId.size > 0) {
          setCachedBranchBalances((prev) => {
            if (prev.length === 0) return prev;
            const next = prev.map((b) => {
              const delta = deductedByProdId.get(b.productId);
              if (!delta || b.warehouseId !== activeWarehouse.id) return b;
              return { ...b, quantity: round3Pos(b.quantity - delta) };
            });
            void savePosBranchDataCache(activeBranch.code, activeWarehouse.id, {
              syncedAtMs: Date.now(),
              balances: next,
              branchConfigs: cachedBranchConfigs,
            });
            return next;
          });
        }
      }

      const isFiscal = !res.alreadyExisted && res.sale.documentType !== 'ticket';
      const fiscalCompanySnapshot = { ...activeFiscalCompany, updatedByUid: profile.uid };
      const fiscalBranchSnapshot = activeBranch;
      const actorUidSnapshot = profile.uid;
      const actorNameSnapshot = profile.fullName;

      const firstMethod = paymentRows[0]?.method;
      if (
        firstMethod &&
        ['efectivo', 'yape', 'plin', 'tarjeta_debito', 'tarjeta_credito', 'transferencia'].includes(firstMethod)
      ) {
        updateLocalPrefs({
          ...localPrefs,
          lastUsedPaymentMethod: firstMethod as PosLocalPrefs['lastUsedPaymentMethod'],
        });
      }

      playPosSound('sale', localPrefs);
      setLastCompletedSale(res.sale);

      setCheckoutModalOpen(false);
      setPaymentRows([]);
      setCashTenderedInput('');
      setIdempotencyKey('');
      setCart([]);
      setCartPacks([]);
      setSaleNotes('');
      setVerifiedSupervisor(null);
      setSelectedCustomerId('varios');
      docTypeManuallySetRef.current = false;
      setDocType(configuredDefaultDocType);
      setActiveHeldOrderId(undefined);
      setActiveHeldOrderSnapshot(null);
      receiptSaleIdRef.current = res.sale.id;
      setReceiptSunatDoc(null);

      const shouldAutoPrint =
        localPrefs.autoPrintOverride === 'on'
          ? true
          : localPrefs.autoPrintOverride === 'off'
            ? false
            : Boolean(companySettings.autoPrintReceiptOnSale);

      if (localPrefs.showReceiptPreview || shouldAutoPrint) {
        setReceiptSale(res.sale);
      } else {
        setReceiptSale(null);
      }
      if (shouldAutoPrint) {
        setTimeout(() => {
          try {
            window.print();
            if (!localPrefs.showReceiptPreview) {
              setTimeout(() => {
                setReceiptSale(null);
                setReceiptSunatDoc(null);
              }, 300);
            }
          } catch {
            // fallback silencioso si los diálogos de impresión están deshabilitados
          }
        }, 350);
      }
      setFeedback({
        type: 'success',
        text: res.alreadyExisted
          ? `Venta ${res.sale.fullNumber} recuperada de forma idempotente (sin duplicar cobro).`
          : `Venta ${res.sale.fullNumber} registrada por ${formatPEN(res.sale.total)}${
              isFiscal ? ' · Emitiendo comprobante SUNAT...' : '.'
            }`,
      });

      if (isFiscal) {
        void emitSunatDocumentForSale({
          sale: res.sale,
          company: fiscalCompanySnapshot,
          branch: fiscalBranchSnapshot,
          actorUid: actorUidSnapshot,
          actorName: actorNameSnapshot,
        })
          .then((sunatRec) => {
            if (!sunatRec) return;
            if (receiptSaleIdRef.current === res.sale.id) {
              setReceiptSunatDoc(sunatRec);
            }
            setFeedback({
              type: 'success',
              text: `Venta ${res.sale.fullNumber} registrada por ${formatPEN(res.sale.total)} · SUNAT: ${
                sunatRec.pseStatus === 'sent_accepted' ? 'Aceptado' : 'Pendiente'
              }.`,
            });
          })
          .catch(() => {
            setFeedback({
              type: 'success',
              text: `Venta ${res.sale.fullNumber} registrada por ${formatPEN(
                res.sale.total
              )} · Comprobante pendiente de envío SUNAT (revisar módulo SUNAT).`,
            });
          });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setProcessing(false);
    }
  };

  if (authorizedBranches.length === 0 || !activeBranch || !activeRegister) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-700 animate-pulse">
          <Building2 className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900">Configurando Terminal POS...</h2>
          <p className="text-xs text-slate-500 max-w-md">
            Cargando sedes, cajas registradoras y series autorizadas. Verifica en Sedes y Cajas que existan cajas activas asignadas.
          </p>
        </div>
        <button
          type="button"
          onClick={onExitPos}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
        >
          Volver al Panel Ejecutivo
        </button>
      </div>
    );
  }

  return (
    <div
      ref={posRootRef}
      className="min-h-screen bg-slate-50 text-slate-900 flex flex-col print:block print:min-h-0 print:bg-white"
    >
      {/* Barra superior clara del Punto de Venta */}
      <header className="pos-mica-header bg-white border-b border-slate-200 px-3 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3 print:hidden sm:sticky sm:top-0 z-30">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onExitPos}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            Panel
          </button>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 truncate">
              Punto de Venta · {activeFiscalCompany.tradeName}
            </p>
            <p className="text-[11px] sm:text-xs text-slate-500 truncate">
              <span>
                {activeWarehouse ? `Almacén ${activeWarehouse.code}` : 'Sin almacén'} · {profile?.fullName}
              </span>
              <span className="hidden md:inline">
                {' '}· RUC {activeFiscalCompany.ruc} · F2 Buscar · F4 Cobrar · F8 Espera
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeBranch?.id ?? ''}
            onChange={(e) => {
              setSelectedBranchId(e.target.value);
              setSelectedRegisterId('');
              setCheckoutModalOpen(false);
              setPaymentRows([]);
              setCashTenderedInput('');
              setIdempotencyKey('');
              setVerifiedSupervisor(null);
              setCart([]);
              setCartPacks([]);
            }}
            className="px-3 py-2 text-xs font-medium bg-white text-slate-800 border border-slate-300 rounded-lg"
          >
            {authorizedBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.name}
              </option>
            ))}
          </select>

          <select
            value={activeRegister?.id ?? ''}
            onChange={(e) => setSelectedRegisterId(e.target.value)}
            className="px-3 py-2 text-xs font-medium bg-white text-slate-800 border border-slate-300 rounded-lg font-mono"
          >
            {authorizedRegisters.length === 0 ? (
              <option value="">Sin cajas autorizadas</option>
            ) : (
              authorizedRegisters.map((r) => {
                const myRegOpen = cashSessions.some(
                  (s) => s.registerId === r.id && s.status === 'open' && s.openedByUid === profile?.uid
                );
                const statusLabel =
                  r.status === 'disconnected'
                    ? 'Desconectada'
                    : myRegOpen
                      ? 'Tu turno abierto'
                      : 'Disponible';
                return (
                  <option key={r.id} value={r.id}>
                    {r.code} ({statusLabel})
                  </option>
                );
              })
            )}
          </select>

          <button
            type="button"
            onClick={() => {
              setHeldModalError(null);
              setHeldModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <Clock className="w-4 h-4 text-amber-600" />
            Espera / Proformas ({branchPendingOrders.length})
          </button>

          <button
            type="button"
            onClick={onGoToCashHistory}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            Historial y turnos
          </button>

          <button
            type="button"
            onClick={() => updateLocalPrefs({ ...localPrefs, soundEnabled: !localPrefs.soundEnabled })}
            title={localPrefs.soundEnabled ? 'Silenciar sonidos de caja' : 'Activar sonidos de caja'}
            className={`p-2 rounded-lg border cursor-pointer shrink-0 ${
              localPrefs.soundEnabled
                ? 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                : 'text-slate-400 bg-slate-100 border-slate-200 hover:text-slate-700'
            }`}
            aria-label={localPrefs.soundEnabled ? 'Silenciar sonidos' : 'Activar sonidos'}
          >
            {localPrefs.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setCalcModalOpen(true)}
            title={`Calculadora rápida (${localPrefs.shortcuts.toggleCalc})`}
            className="p-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
            aria-label="Abrir calculadora"
          >
            <Calculator className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShortcutsHelpOpen(true)}
            title={`Atajos de teclado (${localPrefs.shortcuts.toggleHelp})`}
            className="p-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
            aria-label="Ver atajos de teclado"
          >
            <Keyboard className="w-4 h-4" />
          </button>

          <DiscountApprovalCenter isSleeping={isSleeping} compact />

          <button
            type="button"
            onClick={() => setPosLocked(true)}
            title={
              localPrefs.lockPinEnabled && localPrefs.lockPinHash
                ? 'Bloquear pantalla con PIN'
                : 'Bloqueo visual de pantalla (sin PIN configurado)'
            }
            className={`p-2 bg-white border rounded-lg hover:bg-slate-50 cursor-pointer shrink-0 ${
              localPrefs.lockPinEnabled && localPrefs.lockPinHash
                ? 'text-emerald-700 border-emerald-300'
                : 'text-slate-700 border-slate-300'
            }`}
            aria-label="Bloquear pantalla"
          >
            <Lock className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setPrefsModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            title="Personalizar tu vista y herramientas del Punto de Venta"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Ajustes POS
          </button>

          {activeSession ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setDrawerMovTab('register');
                  setDrawerMovType('withdrawal');
                  setDrawerMovAmount('');
                  setDrawerMovReason('');
                  setDrawerMovModal(true);
                }}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                Ingresos / Retiros
              </button>
              <button
                type="button"
                onClick={() => setCuadreModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                title="Abrir Cuadre de Caja (Sistema vs. Real, guardado local)"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                Cuadre
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeclaredCashInput(String(activeSession.expectedCash));
                  setClosingNotesInput('');
                  setCloseShiftModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                Cerrar caja · {formatPEN(activeSession.expectedCash)}
              </button>
            </>
          ) : (
            activeRegister &&
            canCreateSale && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCuadreModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                  title="Hacer cuadre de un turno cerrado o ver historial local"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  {recentClosedSessions.length > 0 ? 'Cuadre' : 'Cuadres'}
                </button>
                <button
                  type="button"
                  onClick={() => setOpenShiftModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  Abrir turno
                </button>
              </div>
            )
          )}
        </div>
      </header>

      {/* Alertas críticas: Sin conexión o Caja cerrada */}
      <div className="px-4 sm:px-6 pt-3 space-y-2 print:hidden">
        {!isOnline && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>
              Sin conexión a internet. Por seguridad de stock y correlativos, el POS bloquea nuevas ventas hasta recuperar red.
            </span>
          </div>
        )}
        {activeRegister?.status === 'disconnected' && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                La caja {activeRegister.code} figura como desconectada por caída previa de red. Verifica la conexión o regulariza su estado en Sedes y Cajas.
              </span>
            </span>
            {isOnline && (canCreateSale || can('sedes_cajas', 'editar') || can('pos_ventas', 'autorizar')) && (
              <button
                type="button"
                disabled={reconnectingRegister}
                onClick={() => {
                  if (!activeRegister || reconnectingRegister) return;
                  setReconnectingRegister(true);
                  const openSess = cashSessions.find(
                    (s) => s.registerId === activeRegister.id && s.status === 'open'
                  );
                  void reconnectCashRegister({
                    register: activeRegister,
                    openSession: openSess
                      ? { openedByUid: openSess.openedByUid, openedByName: openSess.openedByName }
                      : null,
                    actorUid: profile?.uid,
                    actorName: profile?.fullName,
                  })
                    .then((nextSt) => {
                      setFeedback({
                        type: 'success',
                        text:
                          nextSt === 'open'
                            ? `Caja ${activeRegister.code} reconectada y lista para continuar tu turno.`
                            : `Caja ${activeRegister.code} regularizada y lista para abrir turno.`,
                      });
                    })
                    .catch((err) => setFeedback({ type: 'error', text: extractReadableError(err) }))
                    .finally(() => setReconnectingRegister(false));
                }}
                className="px-3 py-1.5 rounded-md bg-amber-700 text-white font-medium hover:bg-amber-800 transition-colors cursor-pointer disabled:opacity-50"
              >
                {reconnectingRegister ? 'Regularizando...' : 'Regularizar ahora'}
              </button>
            )}
          </div>
        )}
        {feedback && (
          <div
            className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-3 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              {feedback.text}
            </span>
            <button type="button" onClick={() => setFeedback(null)} className="underline cursor-pointer">
              Ocultar
            </button>
          </div>
        )}
      </div>

      {/* Cuerpo principal 2 columnas */}
      <div
        className={`flex-1 p-3 sm:p-6 pb-24 lg:pb-6 grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start print:hidden ${
          localPrefs.textScale === 'large'
            ? 'text-[15px]'
            : localPrefs.textScale === 'xlarge'
              ? 'text-base'
              : ''
        }`}
      >
        {/* COLUMNA CATÁLOGO: Buscador + Categorías + Grilla/Lista */}
        <div
          className={`${
            posGridColumns === '5' || posGridColumns === '6'
              ? 'lg:col-span-7 xl:col-span-8'
              : 'lg:col-span-7'
          } ${localPrefs.cartPosition === 'left' ? 'lg:order-2' : 'lg:order-1'} space-y-4`}
        >
          <div className="pos-mica-surface bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="relative flex items-center gap-2">
              <div className="relative flex-1">
                <Barcode className="w-4 h-4 text-emerald-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => void handleSearchKeyDown(e)}
                  placeholder={
                    localPrefs.searchMode === 'enter_only'
                      ? 'Escanea o escribe y presiona Enter...'
                      : 'Escanea código de barras o escribe palabras (ej: shampoo romero)...'
                  }
                  className="pos-mica-search-input w-full pl-10 pr-24 py-3 text-sm bg-slate-50 text-slate-900 placeholder-slate-400 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                />
                {searchingServer && (
                  <span className="absolute right-9 top-1/2 -translate-y-1/2 text-[11px] text-emerald-600 font-medium">
                    Buscando...
                  </span>
                )}
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setCommittedEnterQuery('');
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  updateLocalPrefs({
                    ...localPrefs,
                    catalogViewMode: localPrefs.catalogViewMode === 'grid' ? 'list' : 'grid',
                  })
                }
                title={
                  localPrefs.catalogViewMode === 'grid'
                    ? 'Cambiar a vista de lista rápida'
                    : 'Cambiar a vista de tarjetas'
                }
                className="p-3 rounded-lg border border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
              >
                {localPrefs.catalogViewMode === 'grid' ? (
                  <List className="w-4 h-4" />
                ) : (
                  <LayoutGrid className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={handleForceRefreshCatalog}
                disabled={syncingFullCatalog || !isOnline || reloadCooldownSec > 0}
                title={
                  reloadCooldownSec > 0
                    ? `Catálogo recién sincronizado (disponible en ${reloadCooldownSec}s)`
                    : 'Actualizar cambios del catálogo (Shift+clic para recarga completa)'
                }
                className="inline-flex items-center gap-1 p-3 rounded-lg border border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${syncingFullCatalog ? 'animate-spin text-emerald-600' : ''}`} />
                {reloadCooldownSec > 0 && !syncingFullCatalog && (
                  <span className="text-[11px] font-semibold tabular-nums text-slate-500">
                    {reloadCooldownSec}s
                  </span>
                )}
              </button>
            </div>

            <div className="pos-aurora-cat-tabs flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                data-active={selectedCategoryId === 'all' ? 'true' : undefined}
                onClick={() => setSelectedCategoryId('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedCategoryId === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Todos ({branchProducts.length})
              </button>
              <button
                ref={favTabBtnRef}
                type="button"
                data-active={selectedCategoryId === '__favorites__' ? 'true' : undefined}
                data-tab-tone="fav"
                onClick={() => setSelectedCategoryId('__favorites__')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedCategoryId === '__favorites__'
                    ? 'bg-amber-500 text-white border-amber-500'
                    : 'bg-amber-50/70 text-amber-900 border-amber-200 hover:bg-amber-100'
                } ${favTabBumping ? 'pos-fav-tab-bump' : ''}`}
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    selectedCategoryId === '__favorites__'
                      ? 'text-white fill-white'
                      : 'text-amber-500 fill-amber-400'
                  }`}
                />
                Favoritos ({branchFavoriteProducts.length})
              </button>
              <button
                type="button"
                data-active={selectedCategoryId === '__offers__' ? 'true' : undefined}
                data-tab-tone="offer"
                onClick={() => setSelectedCategoryId('__offers__')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedCategoryId === '__offers__'
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-rose-50/70 text-rose-800 border-rose-200 hover:bg-rose-100'
                }`}
              >
                <Tag
                  className={`w-3.5 h-3.5 ${
                    selectedCategoryId === '__offers__' ? 'text-white' : 'text-rose-600'
                  }`}
                />
                Ofertas ({branchOfferProducts.length})
              </button>
              <button
                type="button"
                data-active={selectedCategoryId === '__unassigned__' ? 'true' : undefined}
                data-tab-tone="other"
                onClick={() => setSelectedCategoryId('__unassigned__')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedCategoryId === '__unassigned__'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Otros ({branchUnassignedProducts.length})
              </button>
              {branchPacks.length > 0 && (
                <button
                  type="button"
                  data-active={selectedCategoryId === '__packs__' ? 'true' : undefined}
                  onClick={() => setSelectedCategoryId('__packs__')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    selectedCategoryId === '__packs__'
                      ? 'bg-indigo-700 text-white'
                      : 'bg-indigo-50 text-indigo-800 border border-indigo-200 hover:bg-indigo-100'
                  }`}
                >
                  Packs / Promos ({branchPacks.length})
                </button>
              )}
            </div>

            {localPrefs.showRecentProducts && recentCatalogItems.length > 0 && !effectiveSearchQuery.trim() && (
              <div className="pos-aurora-recents pt-2 border-t pos-mica-divider border-slate-100 flex items-center gap-1.5 overflow-x-auto">
                <span className="text-[11px] text-slate-400 font-medium shrink-0 mr-1">Recientes:</span>
                {recentCatalogItems.map(({ product, effSalePrice, effWholesale, stock }) => (
                  <button
                    key={`rec_${product.id}`}
                    type="button"
                    onClick={() =>
                      addProductToCart(product, effSalePrice, stock, effWholesale, undefined, {
                        fromCatalog: true,
                      })
                    }
                    className="px-2.5 py-1 rounded-md bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-[11px] text-slate-700 hover:text-emerald-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    {product.name.length > 22 ? `${product.name.slice(0, 22)}…` : product.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {filteredCatalog.length === 0 && filteredPacks.length === 0 ? (
            <div className="pos-mica-surface bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
              {selectedCategoryId === '__favorites__' ? (
                <>
                  <Star className="w-8 h-8 text-amber-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">
                    {effectiveSearchQuery.trim()
                      ? 'No hay favoritos que coincidan con tu búsqueda'
                      : 'Aún no tienes productos en Favoritos'}
                  </p>
                  <p className="text-xs text-slate-500">
                    Toca la estrella ★ en cualquier producto del catálogo para enviarlo aquí y venderlo más rápido.
                  </p>
                </>
              ) : selectedCategoryId === '__offers__' ? (
                <>
                  <Tag className="w-8 h-8 text-rose-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">
                    {effectiveSearchQuery.trim()
                      ? 'No hay ofertas que coincidan con tu búsqueda'
                      : 'No hay productos con precio de oferta'}
                  </p>
                  <p className="text-xs text-slate-500">
                    Aquí aparecerán automáticamente todos los productos activos que tengan un precio de oferta configurado.
                  </p>
                </>
              ) : selectedCategoryId === '__unassigned__' ? (
                <>
                  <Package className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">
                    {effectiveSearchQuery.trim()
                      ? 'No hay productos sin categoría que coincidan con tu búsqueda'
                      : 'No hay productos sin categoría asignada'}
                  </p>
                  <p className="text-xs text-slate-500">
                    Aquí aparecerán los productos activos que aún no tengan una categoría asignada.
                  </p>
                </>
              ) : (
                <>
                  <Search className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">No se encontraron productos ni packs</p>
                  <p className="text-xs text-slate-500">
                    Verifica que el producto esté activo y habilitado para {activeBranch?.name ?? 'esta sede'}.
                  </p>
                </>
              )}
            </div>
          ) : localPrefs.catalogViewMode === 'list' ? (
            <div className="pos-mica-surface bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
              {filteredPacks.map(({ pack, availableStock }) => {
                const outOfStock = availableStock <= 0 && !companySettings.allowNegativeStock;
                const displayPrice =
                  isWholesaleCustomer && pack.wholesalePackPrice > 0
                    ? pack.wholesalePackPrice
                    : pack.packPrice;
                const packQtyInCart = cartQtyByPackId.get(pack.id) ?? 0;
                const isLow =
                  localPrefs.lowStockAlertEnabled &&
                  availableStock > 0 &&
                  availableStock <= localPrefs.lowStockThreshold;
                return (
                  <button
                    key={`list_pk_${pack.id}`}
                    type="button"
                    onClick={() => addPackToCart(pack, availableStock, { fromCatalog: true })}
                    className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      outOfStock ? 'bg-slate-50 opacity-60' : 'hover:bg-indigo-50/50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {packQtyInCart > 0 && (
                          <span className="font-mono text-emerald-700 mr-1.5">×{packQtyInCart}</span>
                        )}
                        {pack.name}
                      </p>
                      <p className="text-[11px] font-mono text-indigo-600 truncate">
                        {pack.code} · Pack ({pack.items.length} ítems)
                      </p>
                    </div>
                    {localPrefs.showProductStock && (
                      <span
                        className={`font-mono text-[11px] tabular-nums shrink-0 ${
                          outOfStock ? 'text-red-600 font-semibold' : isLow ? 'text-amber-700 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        Stock {availableStock}
                      </span>
                    )}
                    <span className="font-mono text-sm font-bold text-indigo-700 tabular-nums shrink-0 min-w-[72px] text-right">
                      {formatPEN(displayPrice)}
                    </span>
                  </button>
                );
              })}
              {filteredCatalog.map(({ product, effSalePrice, effWholesale, stock }) => {
                const outOfStock = stock <= 0 && !companySettings.allowNegativeStock;
                const displayPrice =
                  isWholesaleCustomer && effWholesale > 0 ? effWholesale : effSalePrice;
                const rawOffer = product.extraPrices ? Number(product.extraPrices.oferta) : 0;
                const hasOffer = Number.isFinite(rawOffer) && rawOffer > 0 && rawOffer !== effSalePrice;
                const qtyInCart = cartQtyByProductId.get(product.id) ?? 0;
                const isLow =
                  localPrefs.lowStockAlertEnabled &&
                  stock > 0 &&
                  stock <= localPrefs.lowStockThreshold;
                return (
                  <button
                    key={`list_p_${product.id}`}
                    type="button"
                    onClick={() =>
                      addProductToCart(product, effSalePrice, stock, effWholesale, undefined, {
                        fromCatalog: true,
                      })
                    }
                    className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      outOfStock
                        ? 'bg-slate-50 opacity-60'
                        : qtyInCart > 0
                          ? 'bg-emerald-50/40 hover:bg-emerald-50/80'
                          : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {qtyInCart > 0 && (
                          <span className="font-mono text-emerald-700 mr-1.5">×{qtyInCart}</span>
                        )}
                        {product.name}
                      </p>
                      {(localPrefs.showProductSku || hasOffer) && (
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {localPrefs.showProductSku ? `${product.unitOfMeasure || 'NIU'}${product.internalCode ? ` · ${product.internalCode}` : ''}` : ''}
                          {hasOffer ? `${localPrefs.showProductSku ? ' · ' : ''}Oferta ${formatPEN(rawOffer)}` : ''}
                        </p>
                      )}
                    </div>
                    {localPrefs.showProductStock && (
                      <span
                        className={`font-mono text-[11px] tabular-nums shrink-0 ${
                          outOfStock ? 'text-red-600 font-semibold' : isLow ? 'text-amber-700 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {outOfStock ? 'Sin stock' : `Stock ${stock}`}
                      </span>
                    )}
                    <span
                      className={`font-mono text-sm font-bold tabular-nums shrink-0 min-w-[72px] text-right ${
                        isWholesaleCustomer && effWholesale > 0 ? 'text-amber-700' : 'text-indigo-700'
                      }`}
                    >
                      {formatPEN(displayPrice)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div
              className={`grid gap-3 ${
                posGridColumns === '3'
                  ? 'grid-cols-2 sm:grid-cols-2 md:grid-cols-3'
                  : posGridColumns === '4'
                    ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4'
                    : posGridColumns === '5'
                      ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
                      : posGridColumns === '6'
                        ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6'
                        : 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4'
              }`}
            >
              {filteredPacks.map(({ pack, availableStock }) => {
                const outOfStock = availableStock <= 0 && !companySettings.allowNegativeStock;
                const displayPrice =
                  isWholesaleCustomer && pack.wholesalePackPrice > 0
                    ? pack.wholesalePackPrice
                    : pack.packPrice;
                const cardPad =
                  posCardSize === 'compact'
                    ? 'p-2.5 gap-1.5'
                    : posCardSize === 'standard'
                      ? 'p-3 gap-2'
                      : 'p-3.5 gap-2.5';
                const packImgHeight =
                  posCardSize === 'compact'
                    ? 'h-24'
                    : posCardSize === 'standard'
                      ? 'h-32'
                      : 'h-40 sm:h-44';
                const packQtyInCart = cartQtyByPackId.get(pack.id) ?? 0;
                const packPulseTick =
                  lastAddedCard?.key === `pk_${pack.id}` ? lastAddedCard.tick : 0;
                return (
                  <button
                    key={`pack_${pack.id}`}
                    type="button"
                    data-in-cart={packQtyInCart > 0 ? 'true' : undefined}
                    data-out-of-stock={outOfStock ? 'true' : undefined}
                    onClick={() => addPackToCart(pack, availableStock, { fromCatalog: true })}
                    className={`pos-mica-card-pack relative group text-center ${cardPad} rounded-xl border transition-all duration-150 flex flex-col justify-between cursor-pointer active:scale-[0.97] ${
                      outOfStock
                        ? 'bg-slate-50 border-slate-200 opacity-60 hover:border-slate-300'
                        : packQtyInCart > 0
                          ? 'bg-white border-emerald-400/90 hover:border-emerald-500 hover:shadow-md hover:shadow-emerald-900/5 hover:-translate-y-0.5 active:translate-y-0'
                          : 'bg-white border-indigo-200 hover:border-indigo-500 hover:shadow-md hover:shadow-indigo-900/5 hover:-translate-y-0.5 active:translate-y-0'
                    }`}
                  >
                    {packPulseTick > 0 && (
                      <span
                        key={`ring_pk_${packPulseTick}`}
                        className="pointer-events-none absolute -inset-px rounded-xl border-2 border-emerald-500 pos-card-ring-flash z-20"
                      />
                    )}
                    {packQtyInCart > 0 && (
                      <span
                        key={`badge_pk_${packQtyInCart}`}
                        className="absolute top-2 left-2 z-10 px-1.5 py-0.5 rounded-md bg-emerald-600 text-white font-mono text-[10px] font-bold leading-none pos-badge-pop"
                      >
                        ×{packQtyInCart}
                      </span>
                    )}
                    <div className="space-y-1.5 w-full">
                      <div
                        className={`pos-aurora-thumb-placeholder w-full ${packImgHeight} rounded-lg bg-indigo-50/70 border border-dashed border-indigo-300 flex flex-col items-center justify-center gap-1 text-indigo-500`}
                      >
                        <Package className={posCardSize === 'compact' ? 'w-7 h-7' : 'w-9 h-9'} />
                        <span className="text-[10px] font-bold uppercase tracking-wider">
                          Pack · {pack.items.length} ítems
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-indigo-600 truncate">
                        {pack.code}
                      </p>
                      <p
                        className={`font-bold text-slate-900 uppercase line-clamp-2 leading-snug ${
                          posCardSize === 'compact' ? 'text-[11px]' : 'text-xs'
                        }`}
                      >
                        {pack.name}
                      </p>
                    </div>

                    <div className="w-full space-y-2 pt-1">
                      <p
                        className={`pos-aurora-price font-mono tabular-nums font-bold text-indigo-700 ${
                          posCardSize === 'compact'
                            ? 'text-sm'
                            : posCardSize === 'standard'
                              ? 'text-base'
                              : 'text-lg'
                        }`}
                      >
                        {formatPEN(displayPrice)}
                      </p>
                      <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono">
                        <span
                          className={`pos-aurora-stock-pill py-1 px-1.5 rounded border inline-flex items-center justify-center gap-1 truncate ${
                            availableStock < 0 || outOfStock
                              ? 'text-red-600 font-semibold border-red-200 bg-red-50/70'
                              : availableStock <= 0
                                ? 'text-amber-700 font-semibold border-amber-200 bg-amber-50/60'
                                : 'border-slate-200 bg-slate-50/80 text-slate-600'
                          }`}
                        >
                          <Package className="w-3 h-3 shrink-0" />
                          {availableStock}
                        </span>
                        <span className="pos-aurora-unit-pill py-1 px-1.5 rounded border border-indigo-200 bg-indigo-50/60 text-indigo-700 inline-flex items-center justify-center gap-1 truncate">
                          <Tag className="w-3 h-3 shrink-0" />
                          PACK
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
              {filteredCatalog.map(({ product, effSalePrice, effWholesale, stock, reserved }) => {
                const outOfStock = stock <= 0 && !companySettings.allowNegativeStock;
                const fav = isProductFavorite(product);
                const displayPrice =
                  isWholesaleCustomer && effWholesale > 0 ? effWholesale : effSalePrice;
                const cardPad =
                  posCardSize === 'compact'
                    ? 'p-2.5 gap-1.5'
                    : posCardSize === 'standard'
                      ? 'p-3 gap-2'
                      : 'p-3.5 gap-2.5';
                const hasWholesale = effWholesale > 0 && effWholesale !== effSalePrice;
                const rawOffer = product.extraPrices ? Number(product.extraPrices.oferta) : 0;
                const hasOffer = Number.isFinite(rawOffer) && rawOffer > 0 && rawOffer !== effSalePrice;
                const qtyInCart = cartQtyByProductId.get(product.id) ?? 0;
                const cardPulseTick =
                  lastAddedCard?.key === `p_${product.id}` ? lastAddedCard.tick : 0;
                return (
                  <div
                    key={product.id}
                    role="button"
                    tabIndex={0}
                    data-in-cart={qtyInCart > 0 ? 'true' : undefined}
                    data-out-of-stock={outOfStock ? 'true' : undefined}
                    onClick={() =>
                      addProductToCart(product, effSalePrice, stock, effWholesale, undefined, {
                        fromCatalog: true,
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        addProductToCart(product, effSalePrice, stock, effWholesale, undefined, {
                          fromCatalog: true,
                        });
                      }
                    }}
                    className={`pos-mica-card relative group text-center ${cardPad} rounded-xl border transition-all duration-150 flex flex-col justify-between cursor-pointer active:scale-[0.97] ${
                      outOfStock
                        ? 'bg-slate-50 border-slate-200 opacity-65 hover:border-slate-300'
                        : qtyInCart > 0
                          ? 'bg-white border-emerald-400/90 hover:border-emerald-500 hover:shadow-md hover:shadow-emerald-900/5 hover:-translate-y-0.5 active:translate-y-0'
                          : 'bg-white border-slate-200/90 hover:border-emerald-500 hover:shadow-md hover:shadow-slate-900/5 hover:-translate-y-0.5 active:translate-y-0'
                    }`}
                  >
                    {cardPulseTick > 0 && (
                      <span
                        key={`ring_p_${cardPulseTick}`}
                        className="pointer-events-none absolute -inset-px rounded-xl border-2 border-emerald-500 pos-card-ring-flash z-20"
                      />
                    )}
                    <div className="absolute top-2 left-2 z-10 flex flex-col items-start gap-1">
                      {hasOffer && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-mono text-[10px] font-bold tracking-tight">
                          OFERTA {formatPEN(rawOffer)}
                        </span>
                      )}
                      {qtyInCart > 0 && (
                        <span
                          key={`badge_p_${qtyInCart}`}
                          className="px-1.5 py-0.5 rounded-md bg-emerald-600 text-white font-mono text-[10px] font-bold leading-none pos-badge-pop"
                        >
                          ×{qtyInCart}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => void handleToggleFavorite(e, product)}
                      title={fav ? 'Quitar de la pestaña Favoritos' : 'Enviar a la pestaña Favoritos'}
                      className={`pos-aurora-fav-btn absolute top-2 right-2 z-10 p-1 rounded-md border transition-transform duration-150 cursor-pointer active:scale-90 ${
                        fav
                          ? 'bg-amber-50 border-amber-300 text-amber-500'
                          : 'bg-white/90 border-slate-200 text-slate-400 opacity-75 group-hover:opacity-100 hover:text-amber-500'
                      }`}
                    >
                      <Star className={`w-3.5 h-3.5 ${fav ? 'fill-amber-400' : ''}`} />
                    </button>

                    <div className="space-y-1.5 w-full">
                      {localPrefs.showProductImages && (
                        <PosProductThumb
                          src={product.imageUrl}
                          alt={product.name}
                          size={posCardSize}
                        />
                      )}
                      {localPrefs.showProductSku && (
                        <p className="font-mono text-[11px] text-slate-400 uppercase truncate">
                          {product.unitOfMeasure || 'NIU'}
                          {product.internalCode ? ` · ${product.internalCode}` : ''}
                        </p>
                      )}
                      <p
                        className={`font-bold text-slate-900 uppercase line-clamp-2 leading-snug ${
                          posCardSize === 'compact' ? 'text-[11px]' : 'text-xs'
                        }`}
                      >
                        {product.name}
                      </p>
                    </div>

                    <div className="w-full space-y-2 pt-1">
                      <p
                        className={`pos-aurora-price font-mono tabular-nums font-bold ${
                          isWholesaleCustomer && effWholesale > 0 ? 'text-amber-700' : 'text-indigo-700'
                        } ${
                          posCardSize === 'compact'
                            ? 'text-sm'
                            : posCardSize === 'standard'
                              ? 'text-base'
                              : 'text-lg'
                        }`}
                      >
                        {formatPEN(displayPrice)}
                      </p>
                      <div className={`grid ${localPrefs.showProductStock ? 'grid-cols-2' : 'grid-cols-1'} gap-1.5 text-[11px] font-mono`}>
                        {localPrefs.showProductStock && (
                          <span
                            className={`pos-aurora-stock-pill py-1 px-1.5 rounded border inline-flex items-center justify-center gap-1 truncate ${
                              stock < 0 || outOfStock
                                ? 'text-red-600 font-semibold border-red-200 bg-red-50/70'
                                : (localPrefs.lowStockAlertEnabled
                                      ? stock <= localPrefs.lowStockThreshold
                                      : stock <= product.minStockDefault)
                                  ? 'text-amber-700 font-semibold border-amber-200 bg-amber-50/60'
                                  : 'border-slate-200 bg-slate-50/70 text-slate-600'
                            }`}
                            title={
                              reserved > 0
                                ? `Stock libre: ${stock} · Reservado en pedidos: ${reserved}`
                                : `Stock disponible: ${stock}`
                            }
                          >
                            <Package className="w-3 h-3 shrink-0" />
                            {stock}
                            {reserved > 0 ? ` (${reserved}r)` : ''}
                          </span>
                        )}
                        <span
                          className="pos-aurora-unit-pill py-1 px-1.5 rounded border border-slate-200 bg-slate-50/70 text-slate-600 inline-flex items-center justify-center gap-1 truncate"
                          title={hasWholesale ? `Precio mayorista: ${formatPEN(effWholesale)}` : `Unidad: ${product.unitOfMeasure || 'UND'}`}
                        >
                          <Tag className="w-3 h-3 shrink-0" />
                          {hasWholesale ? formatPEN(effWholesale) : product.unitOfMeasure || 'UND'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* COLUMNA CARRITO: Carrito, Cliente, Comprobante y Cobro */}
        <div
          id="pos-ticket-section"
          className={`${
            posGridColumns === '5' || posGridColumns === '6'
              ? 'lg:col-span-5 xl:col-span-4'
              : 'lg:col-span-5'
          } ${localPrefs.cartPosition === 'left' ? 'lg:order-1' : 'lg:order-2'} pos-mica-surface bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden scroll-mt-4 lg:sticky lg:top-20`}
        >
          {/* Cliente y Comprobante */}
          <div className="p-4 border-b pos-mica-divider border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <ShoppingCart className="w-4 h-4 text-emerald-600" />
                <span>Ticket de Venta</span>
                {activeSeries && (
                  <span className="font-mono text-slate-500">
                    · {activeSeries.series}-{String(activeSeries.currentCorrelative + 1).padStart(8, '0')}
                  </span>
                )}
              </div>
              {(cart.length > 0 || cartPacks.length > 0 || activeLoadedHeldOrder) && (
                <button
                  type="button"
                  onClick={requestClearCart}
                  className="text-xs font-medium text-red-600 hover:text-red-700 cursor-pointer"
                >
                  Vaciar
                </button>
              )}
            </div>

            {activeLoadedHeldOrder && (
              <div
                className={`p-2.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                  activeAdvanceOrder
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                }`}
              >
                <div className="min-w-0">
                  <p className="font-semibold truncate">
                    {activeAdvanceOrder
                      ? `Liquidando Adelanto ${activeAdvanceOrder.code}`
                      : activeLoadedHeldOrder.orderKind === 'proforma'
                        ? `Convirtiendo Proforma ${activeLoadedHeldOrder.code}`
                        : `Pedido en espera ${activeLoadedHeldOrder.code}`}
                  </p>
                  {activeAdvanceOrder && (
                    <p className="font-mono">
                      Seña abonada: -{formatPEN(advanceDepositApplied)}
                      {activeAdvanceOrder.reserveStock ? ' · Stock reservado' : ''}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActiveHeldOrderId(undefined);
                    setActiveHeldOrderSnapshot(null);
                  }}
                  className="px-2 py-1 text-[10px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer shrink-0"
                >
                  Desvincular
                </button>
              </div>
            )}

            <div className="pos-aurora-doc-tabs grid grid-cols-3 gap-1.5">
              {(['boleta', 'factura', 'ticket'] as const).map((dt) => (
                <button
                  key={dt}
                  type="button"
                  data-active={docType === dt ? 'true' : undefined}
                  onClick={() => {
                    docTypeManuallySetRef.current = true;
                    setDocType(dt);
                  }}
                  className={`py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    docType === dt
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {dt === 'boleta' ? 'Boleta' : dt === 'factura' ? 'Factura' : 'Ticket'}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="flex gap-2">
                <div ref={customerComboRef} className="relative flex-1 min-w-0">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={
                        customerDropdownOpen
                          ? customerComboQuery
                          : selectedCustomerId === 'varios'
                            ? '00000000 — Clientes Varios'
                            : `${selectedCustomer.documentNumber} — ${selectedCustomer.fullName}`
                      }
                      onFocus={() => {
                        setCustomerComboQuery('');
                        setCustomerDropdownOpen(true);
                      }}
                      onClick={() => {
                        if (!customerDropdownOpen) {
                          setCustomerComboQuery('');
                          setCustomerDropdownOpen(true);
                        }
                      }}
                      onChange={(e) => {
                        setCustomerComboQuery(e.target.value);
                        if (!customerDropdownOpen) setCustomerDropdownOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setCustomerDropdownOpen(false);
                          setCustomerComboQuery('');
                        } else if (e.key === 'Enter' && customerDropdownOpen) {
                          e.preventDefault();
                          if (customerComboSuggestions.length === 1) {
                            handleSelectCustomerFromCombo(customerComboSuggestions[0]);
                          } else if (
                            customerComboQuery.trim().length >= 2 &&
                            customerComboSuggestions.length === 0 &&
                            !customerSearchingServer
                          ) {
                            openNewCustomerModalWithPrefill(customerComboQuery);
                          }
                        }
                      }}
                      placeholder="Escribe DNI, RUC o nombre..."
                      className="w-full pl-8 pr-7 py-2 text-xs bg-white text-slate-800 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    />
                    {(selectedCustomerId !== 'varios' || (customerDropdownOpen && customerComboQuery !== '')) && (
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          if (customerDropdownOpen && customerComboQuery !== '') {
                            setCustomerComboQuery('');
                          } else {
                            handleSelectCustomerFromCombo(null);
                          }
                        }}
                        title="Volver a Clientes Varios"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {customerDropdownOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-200 rounded-lg shadow-lg max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs">
                      {(!customerComboQuery.trim() ||
                        '00000000 clientes varios'.includes(customerComboQuery.trim().toLowerCase())) && (
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectCustomerFromCombo(null);
                          }}
                          className={`w-full text-left px-3 py-2 flex items-center justify-between hover:bg-slate-50 cursor-pointer ${
                            selectedCustomerId === 'varios' ? 'bg-slate-100 font-semibold text-slate-900' : 'text-slate-700'
                          }`}
                        >
                          <span>00000000 — Clientes Varios</span>
                          <span className="text-[10px] text-slate-400">Por defecto</span>
                        </button>
                      )}

                      {customerComboSuggestions.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectCustomerFromCombo(c);
                          }}
                          className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer ${
                            selectedCustomerId === c.id ? 'bg-emerald-50 font-semibold text-emerald-900' : 'text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="truncate">
                              <span className="font-mono text-slate-600 mr-1.5">{c.documentNumber}</span>
                              <span>{c.fullName}</span>
                            </p>
                          </div>
                          <span className="text-[10px] uppercase font-mono text-slate-400 shrink-0">
                            {c.customerType && c.customerType !== 'minorista' ? c.customerType : c.documentType}
                          </span>
                        </button>
                      ))}

                      {customerSearchingServer && (
                        <div className="px-3 py-2 text-[11px] text-slate-500 bg-slate-50">
                          Buscando clientes...
                        </div>
                      )}

                      {!customerSearchingServer &&
                        customerComboQuery.trim().length >= 2 &&
                        customerComboSuggestions.length === 0 && (
                          <div className="px-3 py-2.5 text-[11px] text-slate-500">
                            No se encontró &quot;{customerComboQuery.trim()}&quot; en tu directorio.
                          </div>
                        )}

                      {customerComboQuery.trim().length >= 2 && (
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            openNewCustomerModalWithPrefill(customerComboQuery);
                          }}
                          className="w-full text-left px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-900 font-medium flex items-center gap-1.5 cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Registrar &quot;{customerComboQuery.trim()}&quot; como cliente nuevo</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => openNewCustomerModalWithPrefill()}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer shrink-0"
                  title="Registrar nuevo cliente"
                >
                  <UserPlus className="w-4 h-4" />
                </button>
              </div>
              {isWholesaleCustomer && (
                <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1">
                  Tarifa {selectedCustomer.customerType === 'corporativo' ? 'Corporativa' : 'Mayorista'} aplicada automáticamente en carrito
                </p>
              )}
            </div>
          </div>

          {/* Líneas del carrito */}
          <div className="pos-aurora-ticket-scroll divide-y pos-mica-divider divide-slate-200 max-h-[340px] overflow-y-auto">
            {cart.length === 0 && cartPacks.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Escanea un código de barras o selecciona productos / packs de la izquierda.
              </div>
            ) : (
              <>
              {cartPacks.map((pl) => {
                const packRate =
                  pl.useWholesale && pl.pack.wholesalePackPrice > 0
                    ? pl.pack.wholesalePackPrice
                    : pl.pack.packPrice;
                const gross = pl.quantity * packRate;
                const netLine = Math.max(0, gross - pl.discountAmount);
                const isPackFlashing = cartFlash?.key === `pk_${pl.pack.id}`;
                return (
                  <div
                    key={`cp_${pl.pack.id}`}
                    className="pos-aurora-ticket-pack-row relative p-3.5 space-y-2 bg-indigo-50/30 overflow-hidden"
                  >
                    {isPackFlashing && cartFlash && (
                      <span
                        key={`flash_pk_${cartFlash.tick}`}
                        className="pointer-events-none absolute inset-0 pos-cart-row-flash"
                      />
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-indigo-950 truncate">
                          [PACK] {pl.pack.name}
                        </p>
                        <p className="font-mono text-[11px] text-indigo-700">
                          {pl.pack.code} · {formatPEN(packRate)} c/pack ({pl.pack.items.length} ítems)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCartPacks((prev) => prev.filter((c) => c.pack.id !== pl.pack.id))}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="pos-aurora-stepper inline-flex items-center border border-slate-300 rounded-lg bg-white">
                        <button
                          type="button"
                          onClick={() =>
                            setCartPacks((prev) =>
                              prev
                                .map((c) =>
                                  c.pack.id === pl.pack.id ? { ...c, quantity: Math.max(0, c.quantity - 1) } : c
                                )
                                .filter((c) => c.quantity > 0)
                            )
                          }
                          className="w-9 h-9 flex items-center justify-center text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="text"
                          inputMode="numeric"
                          data-pos-qty-key={`pk_${pl.pack.id}`}
                          aria-label={`Cantidad de pack ${pl.pack.name}`}
                          value={
                            editingQtyKey === `pk_${pl.pack.id}`
                              ? editingQtyValue
                              : String(pl.quantity)
                          }
                          onFocus={(e) => {
                            qtyOriginalValueRef.current = pl.quantity;
                            setEditingQtyKey(`pk_${pl.pack.id}`);
                            setEditingQtyValue(String(pl.quantity));
                            e.currentTarget.select();
                          }}
                          onDoubleClick={(e) => {
                            e.currentTarget.select();
                          }}
                          onChange={(e) => {
                            if (/^\d*$/.test(e.target.value)) {
                              setEditingQtyValue(e.target.value);
                              applyLiveCartPackQuantity(
                                pl.pack.id,
                                pl.availableStock,
                                e.target.value
                              );
                            }
                          }}
                          onBlur={(e) =>
                            commitCartPackQuantity(pl.pack.id, pl.availableStock, e.target.value)
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                              focusProductSearchInput();
                            } else if (e.key === 'Escape') {
                              qtyCancelRef.current = true;
                              e.currentTarget.blur();
                            }
                          }}
                          title="Haz clic o doble clic para escribir la cantidad; Enter vuelve al buscador"
                          className="w-14 h-9 px-1 text-center font-mono text-xs font-semibold text-slate-900 tabular-nums bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                        />
                        <button
                          type="button"
                          onClick={() => addPackToCart(pl.pack, pl.availableStock)}
                          className="w-9 h-9 flex items-center justify-center text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        {pl.pack.wholesalePackPrice > 0 && pl.pack.wholesalePackPrice !== pl.pack.packPrice && (
                          <button
                            type="button"
                            onClick={() =>
                              setCartPacks((prev) =>
                                prev.map((c) =>
                                  c.pack.id === pl.pack.id ? { ...c, useWholesale: !c.useWholesale } : c
                                )
                              )
                            }
                            className={`px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                              pl.useWholesale
                                ? 'bg-amber-50 border-amber-300 text-amber-800'
                                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {pl.useWholesale ? 'Mayorista' : 'Minorista'}
                          </button>
                        )}
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          value={pl.discountAmount || ''}
                          placeholder="Desc. S/"
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setVerifiedSupervisor(null);
                            setCartPacks((prev) =>
                              prev.map((c) => (c.pack.id === pl.pack.id ? { ...c, discountAmount: val } : c))
                            );
                          }}
                          className="w-20 px-2 py-1.5 text-right font-mono text-xs bg-white text-amber-700 border border-slate-300 rounded-md"
                        />
                        <span className="font-mono tabular-nums text-sm font-semibold text-slate-900 min-w-[72px] text-right">
                          {formatPEN(netLine)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              {cart.map((line) => {
                const cfg = branchConfigByProdId.get(line.product.id);
                const wholesaleRate = cfg ? cfg.wholesalePrice : line.product.wholesalePrice;
                const retailRate = cfg ? cfg.salePrice : line.product.salePrice;
                const rawOffer = line.product.extraPrices ? Number(line.product.extraPrices.oferta) : 0;
                const offerRate = Number.isFinite(rawOffer) && rawOffer > 0 ? rawOffer : 0;
                const hasOfferOption = offerRate > 0 && offerRate !== retailRate;
                const gross = line.quantity * line.unitPrice;
                const netLine = Math.max(0, gross - line.discountAmount);

                const isLineFlashing = cartFlash?.key === `p_${line.product.id}`;
                return (
                  <div key={line.product.id} className="relative p-3.5 space-y-2 overflow-hidden">
                    {isLineFlashing && cartFlash && (
                      <span
                        key={`flash_p_${cartFlash.tick}`}
                        className="pointer-events-none absolute inset-0 pos-cart-row-flash"
                      />
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900 truncate">{line.product.name}</p>
                        {companySettings.allowManualUnitPriceEditInPos ? (
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="font-mono text-[10px] text-slate-500">
                              {line.product.internalCode ? `${line.product.internalCode} · ` : ''}P.U: S/
                            </span>
                            <input
                              type="number"
                              min="0.01"
                              step="0.1"
                              value={line.unitPrice}
                              onChange={(e) => {
                                const val = Math.max(0.01, Number(e.target.value) || 0.01);
                                setCart((prev) =>
                                  prev.map((c) =>
                                    c.product.id === line.product.id
                                      ? { ...c, unitPrice: val }
                                      : c
                                  )
                                );
                              }}
                              className="w-16 px-1.5 py-0.5 font-mono text-xs font-semibold border border-indigo-200 rounded bg-indigo-50/50 text-indigo-900 text-right"
                              title="Editar precio unitario manualmente para esta venta"
                            />
                          </div>
                        ) : (
                          <p className="font-mono text-[11px] text-slate-500">
                            {line.product.internalCode ? `${line.product.internalCode} · ` : ''}
                            {formatPEN(line.unitPrice)} c/u
                            {line.useOffer && hasOfferOption ? ' · Oferta' : ''}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((c) => c.product.id !== line.product.id))}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="pos-aurora-stepper inline-flex items-center border border-slate-300 rounded-lg bg-slate-50">
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev
                                .map((c) =>
                                  c.product.id === line.product.id
                                    ? { ...c, quantity: Math.max(0, c.quantity - 1) }
                                    : c
                                )
                                .filter((c) => c.quantity > 0)
                            )
                          }
                          className="w-9 h-9 flex items-center justify-center text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="text"
                          inputMode="decimal"
                          data-pos-qty-key={`p_${line.product.id}`}
                          aria-label={`Cantidad de ${line.product.name}`}
                          value={
                            editingQtyKey === `p_${line.product.id}`
                              ? editingQtyValue
                              : String(line.quantity)
                          }
                          onFocus={(e) => {
                            qtyOriginalValueRef.current = line.quantity;
                            setEditingQtyKey(`p_${line.product.id}`);
                            setEditingQtyValue(String(line.quantity));
                            e.currentTarget.select();
                          }}
                          onDoubleClick={(e) => {
                            e.currentTarget.select();
                          }}
                          onChange={(e) => {
                            if (/^\d*[.,]?\d{0,3}$/.test(e.target.value)) {
                              setEditingQtyValue(e.target.value);
                              applyLiveCartProductQuantity(
                                line.product.id,
                                line.availableStock,
                                e.target.value
                              );
                            }
                          }}
                          onBlur={(e) =>
                            commitCartProductQuantity(
                              line.product.id,
                              line.availableStock,
                              e.target.value
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                              focusProductSearchInput();
                            } else if (e.key === 'Escape') {
                              qtyCancelRef.current = true;
                              e.currentTarget.blur();
                            }
                          }}
                          title="Haz clic o doble clic para escribir la cantidad; Enter vuelve al buscador"
                          className="w-14 h-9 px-1 text-center font-mono text-xs font-semibold text-slate-900 tabular-nums bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                        />
                        <button
                          type="button"
                          onClick={() => addProductToCart(line.product, line.unitPrice, line.availableStock)}
                          className="w-9 h-9 flex items-center justify-center text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {hasOfferOption && (
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((c) =>
                                  c.product.id === line.product.id
                                    ? {
                                        ...c,
                                        useOffer: !c.useOffer,
                                        useWholesale: false,
                                        unitPrice: !c.useOffer ? offerRate : retailRate,
                                      }
                                    : c
                                )
                              )
                            }
                            className={`px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                              line.useOffer
                                ? 'bg-rose-50 border-rose-300 text-rose-800'
                                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                            }`}
                            title="Alternar entre precio normal y precio de oferta"
                          >
                            {line.useOffer ? `Oferta ${formatPEN(offerRate)}` : `Normal · Ir a Oferta`}
                          </button>
                        )}
                        {wholesaleRate > 0 && wholesaleRate !== retailRate && (
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((c) =>
                                  c.product.id === line.product.id
                                    ? {
                                        ...c,
                                        useOffer: false,
                                        useWholesale: !c.useWholesale,
                                        unitPrice: !c.useWholesale ? wholesaleRate : retailRate,
                                      }
                                    : c
                                )
                              )
                            }
                            className={`px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                              line.useWholesale
                                ? 'bg-amber-50 border-amber-300 text-amber-800'
                                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {line.useWholesale ? 'Mayorista' : 'Minorista'}
                          </button>
                        )}
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          value={line.discountAmount || ''}
                          placeholder="Desc. S/"
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setVerifiedSupervisor(null);
                            setCart((prev) =>
                              prev.map((c) =>
                                c.product.id === line.product.id ? { ...c, discountAmount: val } : c
                              )
                            );
                          }}
                          className="w-20 px-2 py-1.5 text-right font-mono text-xs bg-white text-amber-700 border border-slate-300 rounded-md"
                          title="Descuento en S/ para esta línea"
                        />
                        <span className="font-mono tabular-nums text-sm font-semibold text-slate-900 min-w-[72px] text-right">
                          {formatPEN(netLine)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              </>
            )}
          </div>

          {/* Descuento global + autorización (PIN o remota) + Totales + Botones */}
          <div className="pos-aurora-ticket-footer pos-mica-divider p-4 border-t border-slate-200 bg-slate-50 space-y-3">
            {/* Control compacto de descuento global sobre toda la lista */}
            {(cart.length > 0 || cartPacks.length > 0) && (
              !showGlobalDiscountRow && cartTotals.globalDiscountAmount <= 0 ? (
                <button
                  type="button"
                  onClick={() => setShowGlobalDiscountRow(true)}
                  className="w-full py-1.5 px-2.5 text-[11px] font-medium text-slate-600 bg-white border border-dashed border-slate-300 rounded-lg hover:border-slate-400 hover:text-slate-900 cursor-pointer inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Percent className="w-3.5 h-3.5 text-amber-600" />
                  Aplicar descuento global al ticket (S/ o %)
                </button>
              ) : (
                <div className="p-2 rounded-lg bg-white border border-slate-200 flex items-center gap-2 text-xs">
                  <span className="text-[11px] font-semibold text-slate-700 whitespace-nowrap shrink-0">
                    Desc. global
                  </span>
                  <div className="inline-flex rounded-md border border-slate-200 overflow-hidden shrink-0">
                    <button
                      type="button"
                      onClick={() => setGlobalDiscountMode('amount')}
                      className={`px-2 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                        globalDiscountMode === 'amount'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      S/
                    </button>
                    <button
                      type="button"
                      onClick={() => setGlobalDiscountMode('percent')}
                      className={`px-2 py-1 text-[11px] font-semibold cursor-pointer transition-colors border-l border-slate-200 ${
                        globalDiscountMode === 'percent'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      %
                    </button>
                  </div>
                  <input
                    type="number"
                    min="0"
                    max={globalDiscountMode === 'percent' ? 100 : undefined}
                    step="0.01"
                    inputMode="decimal"
                    value={globalDiscountValue}
                    onChange={(e) => setGlobalDiscountValue(e.target.value)}
                    placeholder="0.00"
                    className="w-full min-w-0 px-2 py-1 text-right font-mono text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-slate-400"
                  />
                  {cartTotals.globalDiscountAmount > 0 && (
                    <span className="font-mono text-[11px] font-semibold text-amber-700 whitespace-nowrap shrink-0">
                      -{formatPEN(cartTotals.globalDiscountAmount)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalDiscountValue('');
                      setShowGlobalDiscountRow(false);
                    }}
                    title="Quitar descuento global"
                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )
            )}

            {cartTotals.discountTotal > 0 && (() => {
              const discountPct =
                cartTotals.subtotal > 0 ? (cartTotals.discountTotal / cartTotals.subtotal) * 100 : 0;
              const maxFreePct =
                typeof companySettings.maxDiscountWithoutPinPercent === 'number'
                  ? companySettings.maxDiscountWithoutPinPercent
                  : 0;
              const requiresPin = discountPct > maxFreePct;
              const isRemotePending =
                Boolean(activeDiscountReq && activeDiscountReq.status === 'pending' && activeDiscountReq.expiresAtMs > Date.now());

              return (
                <div
                  className={`p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                    verifiedSupervisor || !requiresPin
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : isRemotePending
                        ? 'bg-sky-50 border-sky-200 text-sky-800'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  <div className="min-w-0">
                    {verifiedSupervisor ? (
                      <span className="inline-flex items-center gap-1 flex-wrap">
                        {verifiedSupervisor.via === 'remote' ? (
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
                        ) : null}
                        Autorizado por{' '}
                        <strong className="text-emerald-950">{verifiedSupervisor.name}</strong>
                        {verifiedSupervisor.via === 'remote' && verifiedSupervisor.maxDiscount !== undefined
                          ? ` (remoto, máx. ${formatPEN(verifiedSupervisor.maxDiscount)})`
                          : ''}
                      </span>
                    ) : isRemotePending ? (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 shrink-0 text-sky-700" />
                        Esperando aprobación remota del Admin…
                      </span>
                    ) : !requiresPin ? (
                      <span>
                        Descuento de {formatPEN(cartTotals.discountTotal)} ({discountPct.toFixed(1)}%) directo (Límite sin PIN: {maxFreePct}%)
                      </span>
                    ) : (
                      <span>
                        Descuento de {formatPEN(cartTotals.discountTotal)} ({discountPct.toFixed(1)}%) supera el límite de {maxFreePct}% y requiere autorización
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={openPinAuthModal}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white text-slate-800 border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer shrink-0"
                  >
                    {isRemotePending ? (
                      <Clock className="w-3 h-3" />
                    ) : (
                      <KeyRound className="w-3 h-3" />
                    )}
                    {verifiedSupervisor
                      ? 'Cambiar'
                      : isRemotePending
                        ? 'Ver estado'
                        : requiresPin
                          ? 'Autorizar'
                          : 'Supervisión'}
                  </button>
                </div>
              );
            })()}

            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatPEN(cartTotals.subtotal)}</span>
              </div>
              {cartTotals.lineDiscountTotal > 0 && cartTotals.globalDiscountAmount > 0 ? (
                <>
                  <div className="flex justify-between text-amber-700 font-medium">
                    <span>Desc. por producto</span>
                    <span className="font-mono tabular-nums">-{formatPEN(cartTotals.lineDiscountTotal)}</span>
                  </div>
                  <div className="flex justify-between text-amber-700 font-medium">
                    <span>
                      Desc. global
                      {globalDiscountMode === 'percent' && (Number(globalDiscountValue) || 0) > 0
                        ? ` (${Number(globalDiscountValue)}%)`
                        : ''}
                    </span>
                    <span className="font-mono tabular-nums">-{formatPEN(cartTotals.globalDiscountAmount)}</span>
                  </div>
                </>
              ) : cartTotals.discountTotal > 0 ? (
                <div className="flex justify-between text-amber-700 font-medium">
                  <span>
                    {cartTotals.globalDiscountAmount > 0
                      ? `Desc. global${globalDiscountMode === 'percent' && (Number(globalDiscountValue) || 0) > 0 ? ` (${Number(globalDiscountValue)}%)` : ''}`
                      : 'Descuentos'}
                  </span>
                  <span className="font-mono tabular-nums">-{formatPEN(cartTotals.discountTotal)}</span>
                </div>
              ) : null}
              <div className="flex justify-between text-slate-600">
                <span>IGV (18% incluido)</span>
                <span className="font-mono tabular-nums">{formatPEN(cartTotals.taxTotal)}</span>
              </div>
              {advanceDepositApplied > 0 && (
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span>Adelanto previo ({activeAdvanceOrder?.code})</span>
                  <span className="font-mono tabular-nums">-{formatPEN(advanceDepositApplied)}</span>
                </div>
              )}
              <PosAnimatedTotal
                amount={advanceDepositApplied > 0 ? netPayableBase : cartTotals.total}
                label={advanceDepositApplied > 0 ? 'Saldo a cobrar hoy' : 'Total a cobrar'}
                animation={normalizePosTotalAnimation(uiPreferences.posTotalAnimation)}
                enabled={
                  normalizePosTotalAnimationTarget(uiPreferences.posTotalAnimationTarget) !==
                  'cobrar_button'
                }
                formatAmount={formatPEN}
              />
            </div>

            <div className="space-y-2 pt-1">
              <div className="pos-aurora-quick-actions grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  disabled={(cart.length === 0 && cartPacks.length === 0) || processing || !canCreateSale}
                  onClick={() => openHoldOrderModal('espera')}
                  className="py-2 px-2 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-40 cursor-pointer inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
                  title="Guardar en espera (F8)"
                >
                  <PauseCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  Espera
                </button>
                <button
                  type="button"
                  disabled={(cart.length === 0 && cartPacks.length === 0) || processing || !canCreateSale}
                  onClick={() => openHoldOrderModal('proforma')}
                  className="py-2 px-2 text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-40 cursor-pointer inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
                  title="Generar cotización o proforma sin descontar stock"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  Proforma
                </button>
                <button
                  type="button"
                  disabled={(cart.length === 0 && cartPacks.length === 0) || processing || !canCreateSale}
                  onClick={() => openHoldOrderModal('pedido_adelanto')}
                  className="py-2 px-2 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 disabled:opacity-40 cursor-pointer inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
                  title="Separar pedido con adelanto a cuenta"
                >
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                  Adelanto
                </button>
              </div>
              <PosAnimatedCobrarButton
                amount={advanceDepositApplied > 0 ? netPayableBase : cartTotals.total}
                animation={normalizePosTotalAnimation(uiPreferences.posTotalAnimation)}
                enabled={
                  Boolean(activeSession) &&
                  normalizePosTotalAnimationTarget(uiPreferences.posTotalAnimationTarget) !== 'total'
                }
                disabled={(cart.length === 0 && cartPacks.length === 0) || !activeSession || !isOnline || processing || !canCreateSale}
                onClick={openCheckoutModal}
                formatAmount={formatPEN}
                icon={<CreditCard className="w-4 h-4 shrink-0" />}
                className="pos-aurora-cobrar-btn w-full py-3.5 px-4 text-sm font-semibold text-white bg-emerald-600 rounded-xl shadow-sm shadow-emerald-900/15 hover:bg-emerald-700 active:scale-[0.995] disabled:opacity-40 disabled:shadow-none cursor-pointer inline-flex items-center justify-center gap-2 transition-all"
                renderLabel={(formattedAmount) =>
                  !activeSession
                    ? 'Abre caja para cobrar'
                    : advanceDepositApplied > 0
                      ? `Cobrar saldo ${formattedAmount} (Facturar ${formatPEN(cartTotals.total)})`
                      : `Cobrar ${formattedAmount}`
                }
              />
            </div>
          </div>
        </div>
      </div>

      {/* MODAL APERTURA DE CAJA */}
      {openShiftModal && activeRegister && activeBranch && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full text-slate-900 overflow-hidden">
            <div className="pos-aurora-modal-header px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Apertura de turno · {activeRegister.code}</h2>
              <button type="button" onClick={() => setOpenShiftModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleOpenShift} className="p-6 space-y-4 text-xs">
              <p className="text-slate-600">
                Sede: <span className="font-semibold text-slate-900">{activeBranch.name}</span> · Responsable:{' '}
                <span className="font-semibold text-slate-900">{profile?.fullName}</span>
              </p>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Monto inicial en efectivo (S/)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={openingAmountInput}
                  onChange={(e) => setOpeningAmountInput(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm font-mono bg-white text-slate-900 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOpenShiftModal(false)}
                  className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={processing}
                  className="px-4 py-2 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer"
                >
                  {processing ? 'Abriendo...' : 'Confirmar apertura'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL INGRESO / RETIRO DE EFECTIVO */}
      {drawerMovModal && activeSession && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full text-slate-900 overflow-hidden">
            <div className="pos-aurora-modal-header px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Movimiento de efectivo · {activeSession.registerCode}
              </h2>
              <button
                type="button"
                onClick={() => setDrawerMovModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="pos-aurora-modal-tabs px-6 py-2.5 border-b border-slate-200 flex items-center gap-2 text-xs">
              <button
                type="button"
                data-active={drawerMovTab === 'register' ? 'true' : undefined}
                onClick={() => setDrawerMovTab('register')}
                className={`px-3 py-1.5 font-medium border transition-colors cursor-pointer rounded-lg ${
                  drawerMovTab === 'register'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                Registrar movimiento
              </button>
              <button
                type="button"
                data-active={drawerMovTab === 'history' ? 'true' : undefined}
                onClick={() => {
                  setDrawerMovTab('history');
                  void loadMyDrawerMovements();
                }}
                className={`px-3 py-1.5 font-medium border transition-colors cursor-pointer rounded-lg ${
                  drawerMovTab === 'history'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                Mis movimientos (turno)
              </button>
            </div>

            {drawerMovTab === 'register' ? (
              <form onSubmit={handleDrawerMovement} className="p-6 space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDrawerMovType('income')}
                    className={`py-2.5 px-3 rounded-lg border font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      drawerMovType === 'income'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                        : 'bg-slate-50 border-slate-300 text-slate-600'
                    }`}
                  >
                    <ArrowDownCircle className="w-4 h-4" />
                    Ingreso de sencillo
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerMovType('withdrawal')}
                    className={`py-2.5 px-3 rounded-lg border font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      drawerMovType === 'withdrawal'
                        ? 'bg-amber-50 border-amber-500 text-amber-800'
                        : 'bg-slate-50 border-slate-300 text-slate-600'
                    }`}
                  >
                    <ArrowUpCircle className="w-4 h-4" />
                    Retiro / Gasto
                  </button>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Monto (S/) — Disponible en caja: {formatPEN(activeSession.expectedCash)}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.1"
                    required
                    value={drawerMovAmount}
                    onChange={(e) => setDrawerMovAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white text-slate-900 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Motivo / Detalle *</label>
                  <input
                    type="text"
                    required
                    value={drawerMovReason}
                    onChange={(e) => setDrawerMovReason(e.target.value)}
                    placeholder="Ej. Entrega parcial a bóveda o pago de movilidad"
                    className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDrawerMovModal(false)}
                    className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={processing}
                    className="px-4 py-2 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer"
                  >
                    {processing ? 'Guardando...' : 'Registrar movimiento'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="p-6 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-slate-500">
                    Solo se muestran tus ingresos y retiros registrados en este turno.
                  </p>
                  <button
                    type="button"
                    disabled={loadingMyDrawerMovs}
                    onClick={() => void loadMyDrawerMovements()}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {loadingMyDrawerMovs ? 'Actualizando...' : 'Actualizar'}
                  </button>
                </div>

                {myDrawerMovError && (
                  <p className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">
                    {myDrawerMovError}
                  </p>
                )}

                <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {loadingMyDrawerMovs ? (
                    <div className="py-8 text-center text-slate-400">Cargando tus movimientos...</div>
                  ) : myDrawerMovements.length === 0 ? (
                    <div className="py-8 text-center text-slate-400">
                      Aún no registraste ingresos ni retiros en este turno.
                    </div>
                  ) : (
                    myDrawerMovements.map((m) => {
                      const isVoided = m.status === 'voided';
                      return (
                        <div
                          key={m.id}
                          className={`px-3.5 py-2.5 flex items-start justify-between gap-3 ${
                            isVoided ? 'bg-slate-50 text-slate-400' : 'bg-white'
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`font-semibold ${
                                  isVoided
                                    ? 'line-through text-slate-400'
                                    : m.type === 'income'
                                      ? 'text-emerald-700'
                                      : 'text-amber-700'
                                }`}
                              >
                                {m.type === 'income' ? 'Ingreso' : 'Retiro'}
                              </span>
                              <span className="text-[11px] font-mono text-slate-400">
                                {formatLimaDateTime(m.createdAt)}
                              </span>
                              {isVoided && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-medium">
                                  Anulado
                                </span>
                              )}
                            </div>
                            <p className={`break-words ${isVoided ? 'text-slate-400' : 'text-slate-700'}`}>
                              {m.reason}
                            </p>
                            {isVoided && m.voidReason && (
                              <p className="text-[11px] text-rose-600">
                                Motivo anulación: {m.voidReason}
                              </p>
                            )}
                          </div>
                          <span
                            className={`font-mono font-semibold whitespace-nowrap shrink-0 ${
                              isVoided
                                ? 'text-slate-400 line-through'
                                : m.type === 'income'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {m.type === 'income' ? '+' : '-'}
                            {formatPEN(m.amount)}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="pt-2 border-t border-slate-200 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setDrawerMovModal(false)}
                    className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL CIERRE DE CAJA */}
      {closeShiftModal && activeSession && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full text-slate-900 overflow-hidden">
            <div className="pos-aurora-modal-header px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Arqueo y Cierre · {activeSession.registerCode}</h2>
              <button type="button" onClick={() => setCloseShiftModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCloseShift} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                <div>
                  <p className="text-slate-500">Fondo inicial</p>
                  <p className="font-mono text-sm font-semibold text-slate-900">{formatPEN(activeSession.openingAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Ventas en efectivo</p>
                  <p className="font-mono text-sm font-semibold text-emerald-700">{formatPEN(activeSession.cashSalesTotal)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Yape / Plin / Transferencia</p>
                  <p className="font-mono text-sm font-semibold text-slate-800">{formatPEN(activeSession.digitalSalesTotal)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Tarjetas</p>
                  <p className="font-mono text-sm font-semibold text-slate-800">{formatPEN(activeSession.cardSalesTotal)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Ingresos / Retiros manuales</p>
                  <p className="font-mono text-xs text-slate-700">
                    +{formatPEN(activeSession.cashInTotal)} / -{formatPEN(activeSession.cashOutTotal)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Efectivo esperado</p>
                  <p className="font-mono text-base font-bold text-amber-700">{formatPEN(activeSession.expectedCash)}</p>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Efectivo físico contado (declarado) S/ *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={declaredCashInput}
                  onChange={(e) => setDeclaredCashInput(e.target.value)}
                  className="w-full px-3 py-2.5 text-base font-mono bg-white text-slate-900 border border-slate-300 rounded-lg"
                />
                <p className="mt-1.5 font-mono text-xs text-slate-500">
                  Diferencia calculada:{' '}
                  <span
                    className={
                      Math.abs((Number(declaredCashInput) || 0) - activeSession.expectedCash) < 0.01
                        ? 'text-emerald-700 font-semibold'
                        : 'text-red-600 font-semibold'
                    }
                  >
                    {formatPEN((Number(declaredCashInput) || 0) - activeSession.expectedCash)}
                  </span>
                </p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Observaciones de cierre</label>
                <textarea
                  rows={2}
                  value={closingNotesInput}
                  onChange={(e) => setClosingNotesInput(e.target.value)}
                  placeholder="Detalle de billetes o explicación en caso de diferencia"
                  className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCloseShiftModal(false)}
                  className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={processing}
                  className="px-4 py-2 font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 cursor-pointer"
                >
                  {processing ? 'Cerrando turno...' : 'Cerrar caja definitivamente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL COBRO MULTI-MÉTODO */}
      {checkoutModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full text-slate-900 max-h-[92vh] flex flex-col overflow-hidden">
            <div className="pos-aurora-modal-header px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Procesar Cobro · {activeSeries?.series}</h2>
                <p className="text-xs text-slate-500">{selectedCustomer.fullName} ({selectedCustomer.documentNumber})</p>
              </div>
              <button type="button" onClick={() => setCheckoutModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmSale} className="p-6 space-y-4 overflow-y-auto text-xs">
              <div className="pos-aurora-checkout-total p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                {advanceDepositApplied > 0 && (
                  <div className="pb-2 border-b border-slate-200 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between text-slate-600">
                      <span>Comprobante total (100% SUNAT):</span>
                      <span className="font-mono font-semibold">{formatPEN(cartTotals.total + cardSurcharge)}</span>
                    </div>
                    <div className="flex items-center justify-between text-emerald-700 font-semibold">
                      <span>Adelanto previo ({activeAdvanceOrder?.code}):</span>
                      <span className="font-mono">-{formatPEN(advanceDepositApplied)}</span>
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-medium">
                    {cardSurcharge > 0
                      ? `${advanceDepositApplied > 0 ? 'SALDO A COBRAR HOY' : 'TOTAL A COBRAR'} (INC. ${cardSurchargePercent}% TARJETA)`
                      : advanceDepositApplied > 0
                        ? 'SALDO RESTANTE A COBRAR'
                        : 'TOTAL A PAGAR'}
                  </span>
                  <span className="font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                    {formatPEN(payableTotal)}
                  </span>
                </div>
                {cardSurcharge > 0 && (
                  <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-800">
                    <span>
                      Base productos: <strong className="font-mono">{formatPEN(netPayableBase)}</strong>
                    </span>
                    <span className="font-mono font-semibold">
                      Recargo {cardSurchargePercent}% tarjeta (redondeado): +{formatPEN(cardSurcharge)}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Medios de pago</span>
                  {paymentRows.length < 4 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentRows((prev) => {
                          const baseUsed = round2Pos(
                            prev.reduce((acc, p) => acc + (Number(p.baseAmount) || 0), 0)
                          );
                          const remainingBase = Math.max(0, round2Pos(netPayableBase - baseUsed));
                          const nextMethod: PaymentMethodType = prev.some((p) => p.method === 'yape')
                            ? 'efectivo'
                            : 'yape';
                          const nextAmount = isCardPaymentMethod(nextMethod)
                            ? calcCardGrossAmount(remainingBase, cardSurchargeEnabled, cardSurchargePercent)
                            : remainingBase;
                          return [
                            ...prev,
                            {
                              method: nextMethod,
                              baseAmount: remainingBase,
                              amount: nextAmount,
                              referenceCode: '',
                            },
                          ];
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Dividir pago
                    </button>
                  )}
                </div>

                {paymentRows.map((row, idx) => {
                  const meta = PAYMENT_METHOD_OPTIONS.find((m) => m.id === row.method);
                  const rowIsCard = isCardPaymentMethod(row.method);
                  return (
                    <div key={idx} className="space-y-1.5 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                      <div className="grid grid-cols-12 gap-2 items-center">
                        <select
                          value={row.method}
                          onChange={(e) => {
                            const nextMethod = e.target.value as PaymentMethodType;
                            setPaymentRows((prev) => {
                              const next = prev.map((r, i) => {
                                if (i !== idx) return r;
                                const nextAmount = isCardPaymentMethod(nextMethod)
                                  ? calcCardGrossAmount(r.baseAmount, cardSurchargeEnabled, cardSurchargePercent)
                                  : round2Pos(r.baseAmount);
                                return { ...r, method: nextMethod, amount: nextAmount };
                              });
                              return next;
                            });
                          }}
                          className="col-span-5 px-2.5 py-2 bg-white text-slate-900 border border-slate-300 rounded-md"
                        >
                          {PAYMENT_METHOD_OPTIONS.map((m) => (
                            <option key={m.id} value={m.id}>{m.label}</option>
                          ))}
                        </select>

                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={row.amount}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setPaymentRows((prev) => {
                              const updated = prev.map((r, i) => {
                                if (i !== idx) return r;
                                const nextBase = isCardPaymentMethod(r.method)
                                  ? round2Pos(val / cardSurchargeFactor)
                                  : round2Pos(val);
                                return { ...r, baseAmount: nextBase, amount: round2Pos(val) };
                              });
                              if (updated.length > 1 && idx < updated.length - 1) {
                                return recalcLastRowRemaining(updated);
                              }
                              return updated;
                            });
                          }}
                          className="col-span-3 px-2.5 py-2 text-right font-mono bg-white text-slate-900 border border-slate-300 rounded-md"
                        />

                        <input
                          type="text"
                          value={row.referenceCode}
                          onChange={(e) =>
                            setPaymentRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, referenceCode: e.target.value } : r))
                            )
                          }
                          placeholder={meta?.requiresReference ? 'N° operación' : 'Nota opcional'}
                          className="col-span-3 px-2.5 py-2 bg-white text-slate-900 border border-slate-300 rounded-md"
                        />

                        {paymentRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPaymentRows((prev) => {
                                const filtered = prev.filter((_, i) => i !== idx);
                                return recalcLastRowRemaining(filtered);
                              })
                            }
                            className="col-span-1 flex justify-center text-red-600 hover:text-red-700 cursor-pointer"
                            title="Quitar medio de pago"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      {rowIsCard &&
                        row.amount > 0 &&
                        Math.max(0, round2Pos(row.amount - row.baseAmount)) > 0 && (
                          <p className="text-[11px] text-amber-800 px-1">
                            Base {formatPEN(row.baseAmount)} + recargo {cardSurchargePercent}% tarjeta (redondeado):{' '}
                            <strong className="font-mono">
                              +{formatPEN(Math.max(0, round2Pos(row.amount - row.baseAmount)))}
                            </strong>
                          </p>
                        )}
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Referencia / Nota para la boleta (opcional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={saleNotes}
                  onChange={(e) => setSaleNotes(e.target.value)}
                  placeholder="Ej. Pedido WhatsApp, entrega en tienda, orden #145..."
                  className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                />
              </div>

              {cashRowAmount > 0 && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-slate-700 font-medium inline-flex items-center gap-1.5">
                      <Banknote className="w-4 h-4 text-emerald-600" />
                      Efectivo entregado por el cliente (S/)
                    </label>
                    <input
                      ref={cashTenderedInputRef}
                      type="number"
                      step="0.01"
                      min="0"
                      value={cashTenderedInput}
                      onChange={(e) => setCashTenderedInput(e.target.value)}
                      className="w-32 px-3 py-1.5 text-right font-mono text-sm bg-white text-slate-900 border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {[cashRowAmount, ...localPrefs.quickCashAmounts].map((bill, i) => (
                        <button
                          key={`${i}_${bill}`}
                          type="button"
                          onClick={() => setCashTenderedInput(String(bill))}
                          className="px-2.5 py-1 text-[11px] font-mono bg-white text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          {i === 0 ? 'Exacto' : `S/ ${bill}`}
                        </button>
                      ))}
                    </div>
                    <div className="text-right">
                      <span className="text-slate-500 mr-2">Vuelto:</span>
                      <span className="font-mono text-base font-bold text-amber-700 tabular-nums">
                        {formatPEN(changePreview)}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-slate-500">Suma de pagos aplicados:</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    Math.abs(paymentSum - payableTotal) <= 0.05 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {formatPEN(paymentSum)} / {formatPEN(payableTotal)}
                </span>
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCheckoutModalOpen(false)}
                  className="px-4 py-2.5 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={processing || Math.abs(paymentSum - payableTotal) > 0.05 || !isOnline}
                  className="pos-aurora-checkout-confirm px-5 py-2.5 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                >
                  {processing ? 'Registrando venta...' : 'Confirmar y emitir comprobante'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL NUEVO CLIENTE */}
      {customerModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full text-slate-900 overflow-hidden">
            <div className="pos-aurora-modal-header px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Nuevo cliente</h2>
              <button type="button" onClick={() => setCustomerModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleQuickCustomer} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tipo Doc.</label>
                  <select
                    value={custDocType}
                    onChange={(e) => {
                      setCustDocType(e.target.value as CustomerDocType);
                      setCustLookupMsg(null);
                    }}
                    className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                  >
                    <option value="dni">DNI</option>
                    <option value="ruc">RUC</option>
                    <option value="ce">C.E.</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Número *</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      value={custDocNumber}
                      onChange={(e) => {
                        setCustDocNumber(e.target.value);
                        if (custLookupMsg) setCustLookupMsg(null);
                        if (matchedExistingCustomer) setMatchedExistingCustomer(null);
                      }}
                      placeholder={custDocType === 'ruc' ? '11 dígitos (20... / 10...)' : custDocType === 'dni' ? '8 dígitos' : 'N° C.E.'}
                      className="flex-1 min-w-0 px-3 py-2 font-mono bg-white text-slate-900 border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => void handleLookupCustomer()}
                      disabled={lookingUpCust || processing || (custDocType !== 'dni' && custDocType !== 'ruc')}
                      title={
                        custDocType === 'dni'
                          ? 'Buscar primero en tu directorio y si no existe en RENIEC'
                          : custDocType === 'ruc'
                          ? 'Buscar primero en tu directorio y si no existe en SUNAT'
                          : 'Búsqueda automática disponible solo para DNI o RUC'
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-45 cursor-pointer shrink-0"
                    >
                      <Search className="w-3.5 h-3.5" />
                      {lookingUpCust ? '...' : 'Buscar'}
                    </button>
                  </div>
                </div>
              </div>
              {custLookupMsg && (
                <div
                  className={`px-3 py-2 rounded-lg border text-[11px] leading-relaxed space-y-2 ${
                    custLookupMsg.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  <p>{custLookupMsg.text}</p>
                  {matchedExistingCustomer && (
                    <button
                      type="button"
                      onClick={() => handleUseMatchedCustomerInPos(matchedExistingCustomer)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                    >
                      Ya registrado · Seleccionar en esta venta
                    </button>
                  )}
                </div>
              )}
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nombre completo o Razón Social *</label>
                <input
                  type="text"
                  required
                  value={custFullName}
                  onChange={(e) => setCustFullName(e.target.value)}
                  className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Tipo de cliente (tarifa automática POS)</label>
                <select
                  value={custType}
                  onChange={(e) => setCustType(e.target.value as CustomerType)}
                  className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                >
                  <option value="minorista">Minorista (Tarifa pública)</option>
                  <option value="mayorista">Mayorista (Aplica precio por mayor automático)</option>
                  <option value="corporativo">Corporativo (Aplica precio por mayor / RUC)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Dirección fiscal</label>
                <input
                  type="text"
                  value={custAddress}
                  onChange={(e) => setCustAddress(e.target.value)}
                  className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Teléfono</label>
                <input
                  type="text"
                  value={custPhone}
                  onChange={(e) => setCustPhone(e.target.value)}
                  className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCustomerModal(false)}
                  className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={processing}
                  className="px-4 py-2 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer"
                >
                  {processing ? 'Guardando...' : 'Guardar cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL GUARDAR EN ESPERA / PROFORMA / NOTA DE PEDIDO CON ADELANTO */}
      {holdNameModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full text-slate-900 max-h-[90vh] flex flex-col overflow-hidden">
            <div className="pos-aurora-modal-header px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                {holdOrderKind === 'proforma' ? (
                  <FileText className="w-4 h-4 text-indigo-600" />
                ) : holdOrderKind === 'pedido_adelanto' ? (
                  <Wallet className="w-4 h-4 text-amber-600" />
                ) : (
                  <PauseCircle className="w-4 h-4 text-amber-600" />
                )}
                <h2 className="text-base font-semibold text-slate-900">
                  {holdOrderKind === 'proforma'
                    ? 'Generar Proforma / Cotización'
                    : holdOrderKind === 'pedido_adelanto'
                      ? 'Nota de Pedido con Adelanto'
                      : 'Poner pedido en espera'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setHoldNameModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleHoldCurrentCart(e)} className="p-6 space-y-4 overflow-y-auto text-xs">
              <div className="pos-aurora-modal-tabs p-1 rounded-full grid grid-cols-3 gap-1.5">
                {[
                  { id: 'espera' as const, label: 'En Espera' },
                  { id: 'proforma' as const, label: 'Proforma / Cotiz.' },
                  { id: 'pedido_adelanto' as const, label: 'Pedido c/ Adelanto' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-active={holdOrderKind === opt.id ? 'true' : undefined}
                    onClick={() => {
                      setHoldOrderKind(opt.id);
                      if (opt.id === 'pedido_adelanto' && !advanceDepositInput) {
                        setAdvanceDepositInput(String(Math.max(10, Math.round(cartTotals.total * 0.3))));
                      }
                    }}
                    className={`py-2 px-2 rounded-lg border font-medium cursor-pointer transition-colors ${
                      holdOrderKind === opt.id
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-800">{selectedCustomer.fullName}</p>
                  <p className="text-slate-500">
                    {cart.length + cartPacks.length} {cart.length + cartPacks.length === 1 ? 'ítem' : 'ítems'} · Doc: {selectedCustomer.documentNumber}
                  </p>
                </div>
                <span className="font-mono text-base font-bold text-emerald-700">
                  {formatPEN(cartTotals.total)}
                </span>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Nombre o referencia del pedido *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  maxLength={80}
                  value={holdOrderNameInput}
                  onChange={(e) => setHoldOrderNameInput(e.target.value)}
                  placeholder="Ej. Sra. María, Cotización remodelación, Recoge 5pm"
                  className="w-full px-3 py-2.5 text-sm bg-white text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              {holdOrderKind === 'proforma' && (
                <div className="p-3 rounded-lg bg-indigo-50/70 border border-indigo-200 space-y-2.5">
                  <p className="text-indigo-900 font-medium">
                    La proforma no descuenta stock ni ingresa dinero a caja. Puedes imprimirla y convertirla a venta luego en 1 clic.
                  </p>
                  <div className="flex items-center justify-between gap-3">
                    <label className="font-medium text-indigo-950">Vigencia de precios (días)</label>
                    <div className="flex items-center gap-1.5">
                      {['3', '5', '7', '15'].map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setProformaValidityDaysInput(d)}
                          className={`px-2 py-1 rounded border text-[11px] font-mono cursor-pointer ${
                            proformaValidityDaysInput === d
                              ? 'bg-indigo-700 border-indigo-700 text-white'
                              : 'bg-white border-indigo-200 text-indigo-800'
                          }`}
                        >
                          {d}d
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={proformaValidityDaysInput}
                        onChange={(e) => setProformaValidityDaysInput(e.target.value)}
                        className="w-16 px-2 py-1 text-right font-mono bg-white border border-indigo-200 rounded"
                      />
                    </div>
                  </div>
                </div>
              )}

              {holdOrderKind === 'pedido_adelanto' && (
                <div className="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-3">
                  {!activeSession && (
                    <div className="p-2 rounded bg-red-50 border border-red-200 text-red-700">
                      Debes abrir turno de caja para poder recibir el adelanto.
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Adelanto recibido (S/) *</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.1"
                        max={Math.max(0.1, cartTotals.total - 0.01)}
                        required
                        value={advanceDepositInput}
                        onChange={(e) => setAdvanceDepositInput(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono bg-white text-slate-900 border border-slate-300 rounded-lg"
                      />
                      <div className="flex gap-1 mt-1.5">
                        {[0.2, 0.3, 0.5].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() =>
                              setAdvanceDepositInput(String(round2Pos(cartTotals.total * pct)))
                            }
                            className="px-2 py-0.5 text-[10px] font-mono bg-white border border-amber-300 text-amber-800 rounded hover:bg-amber-100 cursor-pointer"
                          >
                            {Math.round(pct * 100)}%
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Medio de pago de seña *</label>
                      <select
                        value={advanceDepositMethod}
                        onChange={(e) => setAdvanceDepositMethod(e.target.value as PaymentMethodType)}
                        className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                      >
                        {PAYMENT_METHOD_OPTIONS.map((m) => (
                          <option key={m.id} value={m.id}>{m.label}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={advanceDepositRefInput}
                        onChange={(e) => setAdvanceDepositRefInput(e.target.value)}
                        placeholder={advanceDepositMethod === 'efectivo' ? 'Nota opcional' : 'N° operación'}
                        className="w-full mt-1.5 px-2.5 py-1.5 bg-white text-slate-900 border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>

                  <label className="flex items-start gap-2 cursor-pointer text-slate-800">
                    <input
                      type="checkbox"
                      checked={advanceReserveStock}
                      onChange={(e) => setAdvanceReserveStock(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span>
                      <strong>Reservar stock en almacén</strong> (evita que otra caja venda estas unidades; se descuenta definitivamente al facturar el saldo).
                    </span>
                  </label>

                  <div className="pt-2 border-t border-amber-200 flex items-center justify-between text-[11px]">
                    <span className="text-amber-900">Saldo pendiente cuando recoja:</span>
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {formatPEN(Math.max(0, cartTotals.total - (Number(advanceDepositInput) || 0)))}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">Nota adicional (opcional)</label>
                <input
                  type="text"
                  maxLength={240}
                  value={holdOrderNotesInput}
                  onChange={(e) => setHoldOrderNotesInput(e.target.value)}
                  placeholder="Ej. Recoge mañana en tienda o entrega a domicilio"
                  className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setHoldNameModalOpen(false)}
                  className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    processing ||
                    !holdOrderNameInput.trim() ||
                    (holdOrderKind === 'pedido_adelanto' && (!activeSession || !(Number(advanceDepositInput) > 0)))
                  }
                  className="px-4 py-2 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                >
                  {processing
                    ? 'Guardando...'
                    : holdOrderKind === 'proforma'
                      ? 'Guardar e imprimir Proforma'
                      : holdOrderKind === 'pedido_adelanto'
                        ? 'Registrar Adelanto e imprimir'
                        : 'Guardar en espera'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL LISTA PEDIDOS EN ESPERA, PROFORMAS Y ADELANTOS */}
      {heldModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full text-slate-900 max-h-[85vh] flex flex-col overflow-hidden">
            <div className="pos-aurora-modal-header px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Pedidos en espera, Proformas y Adelantos ({activeBranch?.code})
              </h2>
              <button type="button" onClick={() => setHeldModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="pos-aurora-modal-tabs px-6 py-3 flex flex-wrap gap-1.5 border-b border-slate-200">
              {[
                { id: 'all' as const, label: `Todos (${branchPendingOrders.length})` },
                {
                  id: 'pedido_adelanto' as const,
                  label: `Con Adelanto (${branchPendingOrders.filter((o) => o.orderKind === 'pedido_adelanto').length})`,
                },
                {
                  id: 'proforma' as const,
                  label: `Proformas (${branchPendingOrders.filter((o) => o.orderKind === 'proforma').length})`,
                },
                {
                  id: 'espera' as const,
                  label: `En espera (${branchPendingOrders.filter((o) => (o.orderKind || 'espera') === 'espera').length})`,
                },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-active={heldListTab === t.id ? 'true' : undefined}
                  onClick={() => setHeldListTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    heldListTab === t.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="p-6 space-y-3 overflow-y-auto text-xs">
              {heldModalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-start justify-between gap-2">
                  <span>{heldModalError}</span>
                  <button
                    type="button"
                    onClick={() => setHeldModalError(null)}
                    className="text-red-500 hover:text-red-800 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {filteredHeldOrders.length === 0 ? (
                <p className="text-center text-slate-500 py-6">No hay documentos pendientes en esta categoría.</p>
              ) : (
                filteredHeldOrders.map((order) => {
                  const kind = order.orderKind || 'espera';
                  const depAmt = Number(order.depositAmount) || 0;
                  const balanceDue = Math.max(0, round2Pos(order.total - depAmt));
                  return (
                    <div key={order.id} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                kind === 'pedido_adelanto'
                                  ? 'bg-amber-100 text-amber-900'
                                  : kind === 'proforma'
                                    ? 'bg-indigo-100 text-indigo-900'
                                    : 'bg-slate-200 text-slate-800'
                              }`}
                            >
                              {kind === 'pedido_adelanto'
                                ? 'Con Adelanto'
                                : kind === 'proforma'
                                  ? 'Proforma'
                                  : 'Espera'}
                            </span>
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {order.orderName || order.customerName}
                            </p>
                          </div>
                          <p className="font-mono text-[11px] font-medium text-slate-600 mt-0.5">
                            {order.code}
                            {order.orderName && order.customerName !== 'Clientes Varios'
                              ? ` · ${order.customerName}`
                              : ''}
                            {kind === 'proforma' && order.validUntilIso
                              ? ` · Válido hasta ${new Date(order.validUntilIso).toLocaleDateString('es-PE', { timeZone: 'America/Lima' })}`
                              : ''}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-mono font-bold text-sm text-emerald-700 block">
                            {formatPEN(order.total)}
                          </span>
                          {kind === 'pedido_adelanto' && depAmt > 0 && (
                            <span className="font-mono text-[11px] text-amber-800 font-semibold">
                              Adelanto -{formatPEN(depAmt)} · Saldo {formatPEN(balanceDue)}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-slate-600">
                        {order.items.length} ítems · {order.sellerName}
                        {order.reserveStock ? ' · Stock reservado en almacén' : ''}
                      </p>
                      {order.notes &&
                        ![
                          'Pedido en espera desde POS',
                          'Cotización / Proforma POS',
                          'Nota de pedido con adelanto',
                        ].includes(order.notes) && (
                          <p className="text-[11px] text-slate-500 italic">Nota: {order.notes}</p>
                        )}
                      <div className="flex flex-wrap justify-end gap-2 pt-1">
                        {(kind === 'proforma' || kind === 'pedido_adelanto') && (
                          <button
                            type="button"
                            onClick={() => setPreviewHeldOrder(order)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Imprimir / PDF
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              kind === 'pedido_adelanto' &&
                              order.depositMethod === 'efectivo' &&
                              !window.confirm(
                                `Al descartar ${order.code}${order.reserveStock ? ' se liberará el stock reservado' : ''}. Si devuelves S/ ${(order.depositAmount || 0).toFixed(2)} en efectivo al cliente, recuerda registrar un Retiro manual en Caja.`
                              )
                            ) {
                              return;
                            }
                            if (profile) {
                              setHeldModalError(null);
                              void cancelHeldOrder({
                                actorUid: profile.uid,
                                actorName: profile.fullName,
                                order,
                              })
                                .then(() => {
                                  setHiddenHeldOrderIds((prev) =>
                                    prev.includes(order.id) ? prev : [...prev, order.id]
                                  );
                                })
                                .catch((err) => setHeldModalError(extractReadableError(err)));
                            }
                          }}
                          className="px-2.5 py-1 text-red-600 border border-red-200 rounded hover:bg-red-50 cursor-pointer"
                        >
                          {order.reserveStock ? 'Anular y liberar stock' : 'Descartar'}
                        </button>
                        <button
                          type="button"
                          disabled={claimingOrderId === order.id}
                          onClick={() => void handleClaimHeldOrder(order)}
                          className="px-3 py-1 font-medium text-white bg-emerald-600 rounded hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                        >
                          {claimingOrderId === order.id
                            ? 'Cargando...'
                            : kind === 'pedido_adelanto'
                              ? 'Cobrar saldo y facturar'
                              : kind === 'proforma'
                                ? 'Convertir a venta'
                                : 'Cargar en caja'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL PREVISUALIZACIÓN E IMPRESIÓN DE PROFORMA / NOTA DE PEDIDO CON ADELANTO */}
      {previewHeldOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:static print:inset-auto print:bg-transparent print:p-0 print:block">
          <div className="print-modal-card bg-white text-slate-900 rounded-xl max-w-lg w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-200 shadow-xl print:bg-white print:border-0 print:shadow-none print:max-w-none print:max-h-none print:overflow-visible print:rounded-none print:p-0">
            <div className="pos-aurora-modal-header px-5 py-3 border-b border-slate-200 flex items-center justify-between print:hidden">
              <span className="text-xs font-semibold text-indigo-700 inline-flex items-center gap-1.5">
                <FileText className="w-4 h-4" />
                {previewHeldOrder.orderKind === 'pedido_adelanto'
                  ? `Nota de Pedido · ${previewHeldOrder.code}`
                  : `Proforma / Cotización · ${previewHeldOrder.code}`}
              </span>
              <button
                type="button"
                onClick={() => setPreviewHeldOrder(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {(() => {
              const docTitle =
                previewHeldOrder.orderKind === 'pedido_adelanto'
                  ? 'Nota de Pedido con Adelanto'
                  : 'Proforma / Cotización';
              const depAmt = Number(previewHeldOrder.depositAmount) || 0;
              const pendingBalance =
                previewHeldOrder.orderKind === 'pedido_adelanto'
                  ? Math.max(0, round2Pos(previewHeldOrder.total - depAmt))
                  : undefined;
              const advMethodLabel = previewHeldOrder.depositMethod
                ? PAYMENT_METHOD_OPTIONS.find((m) => m.id === previewHeldOrder.depositMethod)?.label ??
                  previewHeldOrder.depositMethod
                : undefined;
              const validityLabel =
                previewHeldOrder.orderKind === 'proforma' && previewHeldOrder.validUntilIso
                  ? `Vigencia hasta: ${new Date(previewHeldOrder.validUntilIso).toLocaleDateString('es-PE', {
                      timeZone: 'America/Lima',
                    })} (${previewHeldOrder.validityDays ?? 5} días)`
                  : previewHeldOrder.reserveStock
                    ? 'Stock reservado en almacén para recojo en tienda'
                    : undefined;
              const taxIncluded = round2Pos(previewHeldOrder.total - previewHeldOrder.total / 1.18);

              return (
                <>
                  <div className="p-4 sm:p-6 overflow-y-auto print:overflow-visible print:p-0">
                    <PrintableReceiptDocument
                      enablePrintPageRule
                      template={activeFiscalCompany.ticketTemplate}
                      paperSize={
                        localPrefs.localPrintFormat === 'global'
                          ? activeFiscalCompany.ticketPaperSize
                          : localPrefs.localPrintFormat
                      }
                      companyName={activeFiscalCompany.tradeName || activeFiscalCompany.businessName}
                      legalBusinessName={activeFiscalCompany.businessName}
                      logoUrl={activeFiscalCompany.logoUrl}
                      ruc={activeFiscalCompany.ruc}
                      fiscalAddress={activeFiscalCompany.fiscalAddress}
                      phone={activeFiscalCompany.phone}
                      email={activeFiscalCompany.email}
                      branchCode={previewHeldOrder.branchCode}
                      registerCode={previewHeldOrder.depositRegisterCode}
                      documentTitle={docTitle}
                      fullNumber={previewHeldOrder.code}
                      dateTimeLabel={formatLimaDateTime(previewHeldOrder.createdAt)}
                      customerName={previewHeldOrder.customerName}
                      customerDocNumber={previewHeldOrder.customerDocNumber}
                      cashierName={previewHeldOrder.sellerName}
                      notes={previewHeldOrder.notes}
                      validityLabel={validityLabel}
                      nonFiscalNotice="NO VÁLIDO COMO COMPROBANTE DE PAGO SUNAT"
                      items={previewHeldOrder.items.map((it) => ({
                        name: it.productName,
                        quantity: it.quantity,
                        unitPrice: it.unitPrice,
                        discountAmount: it.discountAmount,
                        lineTotal: round2Pos(Math.max(0, it.quantity * it.unitPrice - it.discountAmount)),
                      }))}
                      taxTotal={taxIncluded}
                      total={previewHeldOrder.total}
                      advanceOrderCode={previewHeldOrder.code}
                      advanceDepositAmount={depAmt}
                      advanceDepositMethodLabel={advMethodLabel}
                      pendingBalanceAmount={pendingBalance}
                      footer={activeFiscalCompany.ticketFooter}
                    />
                  </div>
                  <div className="px-5 py-3 border-t border-slate-200 flex flex-wrap justify-end gap-2 print:hidden">
                    <button
                      type="button"
                      onClick={() => {
                        void downloadReceiptPdf({
                          companyName: activeFiscalCompany.tradeName || activeFiscalCompany.businessName,
                          legalBusinessName: activeFiscalCompany.businessName,
                          logoUrl: activeFiscalCompany.logoUrl,
                          ruc: activeFiscalCompany.ruc,
                          fiscalAddress: activeFiscalCompany.fiscalAddress,
                          phone: activeFiscalCompany.phone,
                          email: activeFiscalCompany.email,
                          branchCode: previewHeldOrder.branchCode,
                          registerCode: previewHeldOrder.depositRegisterCode,
                          documentTitle: docTitle,
                          fullNumber: previewHeldOrder.code,
                          dateTimeLabel: formatLimaDateTime(previewHeldOrder.createdAt),
                          customerName: previewHeldOrder.customerName,
                          customerDocNumber: previewHeldOrder.customerDocNumber,
                          cashierName: previewHeldOrder.sellerName,
                          notes: previewHeldOrder.notes,
                          validityLabel,
                          nonFiscalNotice: 'NO VÁLIDO COMO COMPROBANTE DE PAGO SUNAT',
                          paperSize:
                            localPrefs.localPrintFormat === 'global'
                              ? activeFiscalCompany.ticketPaperSize
                              : localPrefs.localPrintFormat,
                          template: activeFiscalCompany.ticketTemplate,
                          items: previewHeldOrder.items.map((it) => ({
                            name: it.productName,
                            quantity: it.quantity,
                            unitPrice: it.unitPrice,
                            lineTotal: round2Pos(Math.max(0, it.quantity * it.unitPrice - it.discountAmount)),
                          })),
                          taxTotal: taxIncluded,
                          total: previewHeldOrder.total,
                          advanceOrderCode: previewHeldOrder.code,
                          advanceDepositAmount: depAmt,
                          advanceDepositMethodLabel: advMethodLabel,
                          pendingBalanceAmount: pendingBalance,
                          footer: activeFiscalCompany.ticketFooter,
                          filename: `${previewHeldOrder.code}-${previewHeldOrder.customerDocNumber}`,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      Descargar PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                      Imprimir
                    </button>
                    <button
                      type="button"
                      onClick={() => handleClaimHeldOrder(previewHeldOrder)}
                      className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
                    >
                      {previewHeldOrder.orderKind === 'pedido_adelanto'
                        ? 'Cobrar saldo y facturar'
                        : 'Convertir a Venta'}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* MODAL COMPROBANTE / TICKET IMPRIMIBLE */}
      {receiptSale && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:static print:inset-auto print:bg-transparent print:p-0 print:block">
          <div className="print-modal-card bg-white text-slate-900 rounded-xl max-w-lg w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-200 shadow-xl print:bg-white print:border-0 print:shadow-none print:max-w-none print:max-h-none print:overflow-visible print:rounded-none print:p-0">
            <div className="pos-aurora-modal-header px-5 py-3 border-b border-slate-200 flex items-center justify-between print:hidden">
              <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Venta registrada exitosamente
              </span>
              <button
                type="button"
                onClick={() => {
                  setReceiptSale(null);
                  setReceiptSunatDoc(null);
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const receiptBranch = branches.find((b) => b.id === receiptSale.branchId) ?? activeBranch;
              const receiptCompany = resolveBranchFiscalCompany(receiptBranch, {
                ...companySettings,
                updatedByUid: profile?.uid || '',
              });
              const receiptRuc = receiptSale.emitterRuc || receiptCompany.ruc;
              const receiptName =
                receiptCompany.tradeName || receiptSale.emitterBusinessName || receiptCompany.businessName;
              const docTitle =
                receiptSale.documentType === 'factura'
                  ? 'Factura Electrónica'
                  : receiptSale.documentType === 'boleta'
                    ? 'Boleta de Venta Electrónica'
                    : 'Ticket de Venta';
              const qrVal =
                receiptSale.documentType !== 'ticket'
                  ? receiptSunatDoc?.qrCodeString ||
                    buildFallbackSunatQrString({
                      ruc: receiptRuc,
                      documentType: receiptSale.documentType,
                      series: receiptSale.series,
                      correlative: receiptSale.correlative,
                      taxTotal: receiptSale.taxTotal,
                      total: receiptSale.total,
                      createdAt: receiptSale.createdAt,
                      customerDocType: receiptSale.customerDocType,
                      customerDocNumber: receiptSale.customerDocNumber,
                      hash: receiptSunatDoc?.pseHash,
                    })
                  : undefined;

              return (
                <div className="p-4 sm:p-6 overflow-y-auto print:overflow-visible print:p-0">
                  <PrintableReceiptDocument
                    enablePrintPageRule
                    template={receiptCompany.ticketTemplate}
                    paperSize={
                      localPrefs.localPrintFormat === 'global'
                        ? receiptCompany.ticketPaperSize
                        : localPrefs.localPrintFormat
                    }
                    companyName={receiptName}
                    legalBusinessName={receiptSale.emitterBusinessName || receiptCompany.businessName}
                    logoUrl={receiptCompany.logoUrl}
                    ruc={receiptRuc}
                    fiscalAddress={receiptCompany.fiscalAddress}
                    phone={receiptCompany.phone}
                    email={receiptCompany.email}
                    branchCode={receiptSale.branchCode}
                    registerCode={receiptSale.registerCode}
                    documentTitle={docTitle}
                    fullNumber={receiptSale.fullNumber}
                    dateTimeLabel={formatLimaDateTime(receiptSale.createdAt)}
                    customerName={receiptSale.customerName}
                    customerDocNumber={receiptSale.customerDocNumber}
                    cashierName={receiptSale.cashierName}
                    notes={receiptSale.notes}
                    isVoided={receiptSale.status === 'voided'}
                    items={receiptSale.items.map((item) => ({
                      name: item.productName,
                      quantity: item.quantity,
                      unitPrice: item.unitPrice,
                      discountAmount: item.discountAmount,
                      lineTotal: item.lineTotal,
                    }))}
                    discountTotal={receiptSale.discountTotal}
                    cardSurcharge={receiptSale.cardSurcharge}
                    cardSurchargePercent={receiptSale.cardSurchargePercent}
                    taxTotal={receiptSale.taxTotal}
                    total={receiptSale.total}
                    advanceOrderCode={receiptSale.advanceOrderCode}
                    advanceDepositAmount={receiptSale.advanceDepositAmount}
                    advanceDepositMethodLabel={
                      receiptSale.advanceDepositMethod
                        ? PAYMENT_METHOD_OPTIONS.find((m) => m.id === receiptSale.advanceDepositMethod)?.label ??
                          receiptSale.advanceDepositMethod
                        : undefined
                    }
                    payments={receiptSale.payments.map((p) => ({
                      label: `Pago (${PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method}${p.referenceCode ? ` · ${p.referenceCode}` : ''})`,
                      amount: p.amount,
                    }))}
                    cashReceived={receiptSale.cashReceived}
                    changeAmount={receiptSale.changeAmount}
                    qrValue={qrVal}
                    hash={receiptSunatDoc?.pseHash}
                    pseMessage={
                      receiptSunatDoc?.pseMessage ||
                      (receiptSale.documentType !== 'ticket'
                        ? 'Comprobante registrado · sincronizando estado SUNAT...'
                        : undefined)
                    }
                    footer={receiptCompany.ticketFooter}
                  />
                  {localPrefs.ticketCopies === 2 && (
                    <div className="hidden print:block print:break-before-page pt-2">
                      <p className="text-center font-mono text-[9px] uppercase tracking-wider pb-1">
                        — Copia Control Interno —
                      </p>
                      <PrintableReceiptDocument
                        enablePrintPageRule={false}
                        template={receiptCompany.ticketTemplate}
                        paperSize={
                          localPrefs.localPrintFormat === 'global'
                            ? receiptCompany.ticketPaperSize
                            : localPrefs.localPrintFormat
                        }
                        companyName={receiptName}
                        legalBusinessName={receiptSale.emitterBusinessName || receiptCompany.businessName}
                        logoUrl={receiptCompany.logoUrl}
                        ruc={receiptRuc}
                        fiscalAddress={receiptCompany.fiscalAddress}
                        phone={receiptCompany.phone}
                        email={receiptCompany.email}
                        branchCode={receiptSale.branchCode}
                        registerCode={receiptSale.registerCode}
                        documentTitle={docTitle}
                        fullNumber={receiptSale.fullNumber}
                        dateTimeLabel={formatLimaDateTime(receiptSale.createdAt)}
                        customerName={receiptSale.customerName}
                        customerDocNumber={receiptSale.customerDocNumber}
                        cashierName={receiptSale.cashierName}
                        notes={receiptSale.notes}
                        isVoided={receiptSale.status === 'voided'}
                        items={receiptSale.items.map((item) => ({
                          name: item.productName,
                          quantity: item.quantity,
                          unitPrice: item.unitPrice,
                          discountAmount: item.discountAmount,
                          lineTotal: item.lineTotal,
                        }))}
                        discountTotal={receiptSale.discountTotal}
                        cardSurcharge={receiptSale.cardSurcharge}
                        cardSurchargePercent={receiptSale.cardSurchargePercent}
                        taxTotal={receiptSale.taxTotal}
                        total={receiptSale.total}
                        advanceOrderCode={receiptSale.advanceOrderCode}
                        advanceDepositAmount={receiptSale.advanceDepositAmount}
                        advanceDepositMethodLabel={
                          receiptSale.advanceDepositMethod
                            ? PAYMENT_METHOD_OPTIONS.find((m) => m.id === receiptSale.advanceDepositMethod)?.label ??
                              receiptSale.advanceDepositMethod
                            : undefined
                        }
                        payments={receiptSale.payments.map((p) => ({
                          label: `Pago (${PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method}${p.referenceCode ? ` · ${p.referenceCode}` : ''})`,
                          amount: p.amount,
                        }))}
                        cashReceived={receiptSale.cashReceived}
                        changeAmount={receiptSale.changeAmount}
                        qrValue={qrVal}
                        hash={receiptSunatDoc?.pseHash}
                        pseMessage={receiptSunatDoc?.pseMessage}
                        footer={receiptCompany.ticketFooter}
                      />
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="px-5 py-3 border-t border-slate-200 flex flex-wrap justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => {
                  const receiptBranch = branches.find((b) => b.id === receiptSale.branchId) ?? activeBranch;
                  const receiptCompany = resolveBranchFiscalCompany(receiptBranch, {
                    ...companySettings,
                    updatedByUid: profile?.uid || '',
                  });
                  const receiptRuc = receiptSale.emitterRuc || receiptCompany.ruc;
                  const receiptName =
                    receiptCompany.tradeName || receiptSale.emitterBusinessName || receiptCompany.businessName;
                  const qrVal =
                    receiptSale.documentType !== 'ticket'
                      ? receiptSunatDoc?.qrCodeString ||
                        buildFallbackSunatQrString({
                          ruc: receiptRuc,
                          documentType: receiptSale.documentType,
                          series: receiptSale.series,
                          correlative: receiptSale.correlative,
                          taxTotal: receiptSale.taxTotal,
                          total: receiptSale.total,
                          createdAt: receiptSale.createdAt,
                          customerDocType: receiptSale.customerDocType,
                          customerDocNumber: receiptSale.customerDocNumber,
                          hash: receiptSunatDoc?.pseHash,
                        })
                      : undefined;
                  const docTitle =
                    receiptSale.documentType === 'factura'
                      ? 'Factura Electrónica'
                      : receiptSale.documentType === 'boleta'
                        ? 'Boleta de Venta Electrónica'
                        : 'Ticket de Venta';
                  void downloadReceiptPdf({
                    companyName: receiptName,
                    legalBusinessName: receiptSale.emitterBusinessName || receiptCompany.businessName,
                    logoUrl: receiptCompany.logoUrl,
                    ruc: receiptRuc,
                    fiscalAddress: receiptCompany.fiscalAddress,
                    phone: receiptCompany.phone,
                    email: receiptCompany.email,
                    branchCode: receiptSale.branchCode,
                    registerCode: receiptSale.registerCode,
                    documentTitle: docTitle,
                    fullNumber: receiptSale.fullNumber,
                    dateTimeLabel: formatLimaDateTime(receiptSale.createdAt),
                    customerName: receiptSale.customerName,
                    customerDocNumber: receiptSale.customerDocNumber,
                    cashierName: receiptSale.cashierName,
                    notes: receiptSale.notes,
                    isVoided: receiptSale.status === 'voided',
                    paperSize:
                      localPrefs.localPrintFormat === 'global'
                        ? receiptCompany.ticketPaperSize
                        : localPrefs.localPrintFormat,
                    template: receiptCompany.ticketTemplate,
                    items: receiptSale.items.map((item) => ({
                      name: item.productName,
                      quantity: item.quantity,
                      unitPrice: item.unitPrice,
                      lineTotal: item.lineTotal,
                    })),
                    discountTotal: receiptSale.discountTotal,
                    cardSurcharge: receiptSale.cardSurcharge,
                    cardSurchargePercent: receiptSale.cardSurchargePercent,
                    taxTotal: receiptSale.taxTotal,
                    total: receiptSale.total,
                    advanceOrderCode: receiptSale.advanceOrderCode,
                    advanceDepositAmount: receiptSale.advanceDepositAmount,
                    advanceDepositMethodLabel: receiptSale.advanceDepositMethod
                      ? PAYMENT_METHOD_OPTIONS.find((m) => m.id === receiptSale.advanceDepositMethod)?.label ??
                        receiptSale.advanceDepositMethod
                      : undefined,
                    payments: receiptSale.payments.map((p) => ({
                      label: `Pago (${PAYMENT_METHOD_OPTIONS.find((m) => m.id === p.method)?.label ?? p.method}${p.referenceCode ? ` · ${p.referenceCode}` : ''})`,
                      amount: p.amount,
                    })),
                    cashReceived: receiptSale.cashReceived,
                    changeAmount: receiptSale.changeAmount,
                    qrValue: qrVal,
                    hash: receiptSunatDoc?.pseHash,
                    pseMessage: receiptSunatDoc?.pseMessage,
                    footer: receiptCompany.ticketFooter,
                    filename: `${receiptRuc}-${receiptSale.fullNumber}`,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Descargar PDF
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Imprimir
              </button>
              <button
                type="button"
                onClick={() => {
                  setReceiptSale(null);
                  setReceiptSunatDoc(null);
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                Nueva venta
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL AUTORIZACIÓN DE DESCUENTO: PIN PRESENCIAL O SOLICITUD REMOTA AL ADMIN */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full text-slate-900 overflow-hidden shadow-xl">
            <div className="pos-aurora-modal-header px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                {pinModalTab === 'remote' ? (
                  <ShieldCheck className="w-4 h-4 text-sky-600" />
                ) : (
                  <KeyRound className="w-4 h-4 text-amber-600" />
                )}
                <h2 className="text-base font-semibold text-slate-900">Autorizar Descuento</h2>
              </div>
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar ventana"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="pos-aurora-modal-tabs px-6 py-2.5 border-b border-slate-200 bg-slate-50 flex gap-2">
              <button
                type="button"
                data-active={pinModalTab === 'pin' ? 'true' : 'false'}
                onClick={() => setPinModalTab('pin')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                  pinModalTab === 'pin'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                PIN presencial
              </button>
              <button
                type="button"
                data-active={pinModalTab === 'remote' ? 'true' : 'false'}
                onClick={() => setPinModalTab('remote')}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                  pinModalTab === 'remote'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
                Solicitar al Admin
                {activeDiscountReq?.status === 'pending' &&
                  activeDiscountReq.expiresAtMs > discountReqNowMs && (
                    <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                  )}
              </button>
            </div>

            {pinModalTab === 'pin' ? (
              <form onSubmit={handleVerifySupervisorPin} className="p-6 space-y-4 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                  <span className="text-slate-600">Descuento total solicitado</span>
                  <span className="font-mono text-sm font-bold text-amber-700">
                    {formatPEN(cartTotals.discountTotal)}
                  </span>
                </div>

                {activeSupervisorPins.length === 0 ? (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700">
                    No hay supervisores con PIN configurado. Usa la pestaña &ldquo;Solicitar al Admin&rdquo; o pide que creen un PIN Supervisor.
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Supervisor autorizador *</label>
                      <select
                        required
                        value={pinSupervisorUid}
                        onChange={(e) => setPinSupervisorUid(e.target.value)}
                        className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg"
                      >
                        {activeSupervisorPins.map((sp) => (
                          <option key={sp.uid} value={sp.uid}>
                            {sp.fullName} (@{sp.username})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">PIN de autorización (4 a 6 dígitos) *</label>
                      <input
                        type="password"
                        inputMode="numeric"
                        pattern="\d{4,6}"
                        maxLength={6}
                        required
                        autoFocus
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="••••"
                        className="w-full px-3 py-2.5 font-mono text-center tracking-widest text-base bg-white text-slate-900 border border-slate-300 rounded-lg"
                      />
                    </div>
                  </>
                )}

                {pinError && (
                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700">
                    {pinError}
                  </div>
                )}

                <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPinModalOpen(false)}
                    className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={verifyingPin || activeSupervisorPins.length === 0 || pinInput.length < 4}
                    className="px-4 py-2 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                  >
                    {verifyingPin ? 'Verificando...' : 'Validar PIN'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="p-6 space-y-4 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span className="font-mono font-medium text-slate-900">{formatPEN(cartTotals.subtotal)}</span>
                  </div>
                  {cartTotals.lineDiscountTotal > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Desc. por producto</span>
                      <span className="font-mono text-amber-700">-{formatPEN(cartTotals.lineDiscountTotal)}</span>
                    </div>
                  )}
                  {cartTotals.globalDiscountAmount > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Desc. global</span>
                      <span className="font-mono text-amber-700">-{formatPEN(cartTotals.globalDiscountAmount)}</span>
                    </div>
                  )}
                  <div className="pt-1.5 border-t border-slate-200 flex justify-between items-center">
                    <span className="font-semibold text-slate-800">Descuento solicitado</span>
                    <span className="font-mono text-sm font-bold text-amber-700">
                      {formatPEN(cartTotals.discountTotal)} (
                      {cartTotals.subtotal > 0
                        ? ((cartTotals.discountTotal / cartTotals.subtotal) * 100).toFixed(1)
                        : '0.0'}
                      %)
                    </span>
                  </div>
                </div>

                {activeDiscountReq?.status === 'pending' &&
                activeDiscountReq.expiresAtMs > discountReqNowMs ? (
                  (() => {
                    const remainingSec = Math.max(
                      0,
                      Math.floor((activeDiscountReq.expiresAtMs - discountReqNowMs) / 1000)
                    );
                    const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
                    const ss = String(remainingSec % 60).padStart(2, '0');
                    return (
                      <div className="space-y-4">
                        <div className="p-4 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-center space-y-2">
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-sky-200 text-sky-700 font-semibold">
                            <Clock className="w-3.5 h-3.5 animate-pulse" />
                            Esperando respuesta del Admin ({mm}:{ss})
                          </div>
                          <p className="text-[11px] text-sky-800">
                            Se envió una alerta en tiempo real al administrador. Cuando apruebe, esta venta se desbloqueará automáticamente.
                          </p>
                          {activeDiscountReq.reason && (
                            <p className="text-[11px] text-sky-700 italic">
                              Motivo: &ldquo;{activeDiscountReq.reason}&rdquo;
                            </p>
                          )}
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setPinModalOpen(false)}
                            className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            Seguir en caja
                          </button>
                          <button
                            type="button"
                            onClick={handleCancelDiscountRequest}
                            className="px-4 py-2 font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Cancelar solicitud
                          </button>
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <form onSubmit={handleSendDiscountRequest} className="space-y-4">
                    {activeDiscountReq?.status === 'pending' &&
                      activeDiscountReq.expiresAtMs <= discountReqNowMs && (
                        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
                          La solicitud anterior expiró. Puedes enviar una nueva solicitud al administrador.
                        </div>
                      )}

                    {activeDiscountReq?.status === 'approved' &&
                      activeDiscountReq.approvedMaxDiscount + 0.01 < cartTotals.discountTotal && (
                        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 space-y-2">
                          <p>
                            Aprobado hasta{' '}
                            <strong className="font-mono">
                              {formatPEN(activeDiscountReq.approvedMaxDiscount)}
                            </strong>{' '}
                            por {activeDiscountReq.respondedByName || 'Administrador'}.
                            {activeDiscountReq.responseNote
                              ? ` Nota: "${activeDiscountReq.responseNote}"`
                              : ''}
                          </p>
                          {cartTotals.globalDiscountAmount > 0 &&
                            activeDiscountReq.approvedMaxDiscount >= cartTotals.lineDiscountTotal && (
                              <button
                                type="button"
                                onClick={() => {
                                  const maxGlobalAllowed = Math.max(
                                    0,
                                    round2Pos(
                                      activeDiscountReq.approvedMaxDiscount -
                                        cartTotals.lineDiscountTotal
                                    )
                                  );
                                  setGlobalDiscountMode('amount');
                                  setGlobalDiscountValue(maxGlobalAllowed.toFixed(2));
                                  setVerifiedSupervisor({
                                    uid: activeDiscountReq.respondedByUid,
                                    name: activeDiscountReq.respondedByName || 'Administrador',
                                    maxDiscount: activeDiscountReq.approvedMaxDiscount,
                                    requestId: activeDiscountReq.id,
                                    via: 'remote',
                                  });
                                  setDiscountReqError('');
                                  setPinModalOpen(false);
                                }}
                                className="px-3 py-1.5 text-[11px] font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700 cursor-pointer"
                              >
                                Ajustar desc. global al monto aprobado
                              </button>
                            )}
                        </div>
                      )}

                    {discountReqError && (
                      <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700">
                        {discountReqError}
                      </div>
                    )}

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Motivo para el administrador (opcional)
                      </label>
                      <textarea
                        rows={2}
                        maxLength={240}
                        value={discountReqReason}
                        onChange={(e) => setDiscountReqReason(e.target.value)}
                        placeholder="Ej: Cliente frecuente, lleva varios productos, empaque con detalle..."
                        className="w-full px-3 py-2 bg-white text-slate-900 border border-slate-300 rounded-lg resize-none"
                      />
                    </div>

                    <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPinModalOpen(false)}
                        className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={sendingDiscountReq || cartTotals.discountTotal <= 0}
                        className="px-4 py-2 font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-40 cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {sendingDiscountReq ? 'Enviando...' : 'Enviar solicitud al Admin'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL SELECCIÓN DE PRECIO NORMAL VS OFERTA */}
      {offerChoicePending && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full text-slate-900 shadow-xl overflow-hidden">
            <div className="pos-aurora-modal-header px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-rose-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  Seleccionar precio de venta
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setOfferChoicePending(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div>
                <p className="font-semibold text-sm text-slate-900">{offerChoicePending.product.name}</p>
                <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                  {offerChoicePending.product.internalCode || 'Sin SKU'} · Stock disponible:{' '}
                  {offerChoicePending.stock} {offerChoicePending.product.unitOfMeasure || 'UND'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const pending = offerChoicePending;
                    setOfferChoicePending(null);
                    addProductToCart(
                      pending.product,
                      pending.retailRate,
                      pending.stock,
                      pending.wholesaleRate,
                      'normal',
                      { fromCatalog: true }
                    );
                  }}
                  className="p-4 rounded-xl border-2 border-slate-200 hover:border-slate-900 bg-white text-left transition-colors cursor-pointer space-y-1"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Precio Normal
                  </p>
                  <p className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {formatPEN(offerChoicePending.retailRate)}
                  </p>
                  <p className="text-[11px] text-slate-500">Tarifa regular de venta</p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const pending = offerChoicePending;
                    setOfferChoicePending(null);
                    addProductToCart(
                      pending.product,
                      pending.retailRate,
                      pending.stock,
                      pending.wholesaleRate,
                      'offer',
                      { fromCatalog: true }
                    );
                  }}
                  className="p-4 rounded-xl border-2 border-rose-300 hover:border-rose-600 bg-rose-50/60 text-left transition-colors cursor-pointer space-y-1"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-700">
                    Precio de Oferta
                  </p>
                  <p className="font-mono text-xl font-bold text-rose-700 tabular-nums">
                    {formatPEN(offerChoicePending.offerRate)}
                  </p>
                  <p className="text-[11px] text-rose-700">
                    {offerChoicePending.offerRate < offerChoicePending.retailRate
                      ? `Ahorro ${formatPEN(offerChoicePending.retailRate - offerChoicePending.offerRate)}`
                      : 'Tarifa promocional'}
                  </p>
                </button>
              </div>

              {offerChoicePending.wholesaleRate > 0 &&
                offerChoicePending.wholesaleRate !== offerChoicePending.retailRate &&
                offerChoicePending.wholesaleRate !== offerChoicePending.offerRate && (
                  <button
                    type="button"
                    onClick={() => {
                      const pending = offerChoicePending;
                      setOfferChoicePending(null);
                      addProductToCart(
                        pending.product,
                        pending.retailRate,
                        pending.stock,
                        pending.wholesaleRate,
                        'wholesale',
                        { fromCatalog: true }
                      );
                    }}
                    className="w-full px-4 py-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 flex items-center justify-between cursor-pointer"
                  >
                    <span className="font-medium">Aplicar Precio Mayorista</span>
                    <span className="font-mono font-bold">
                      {formatPEN(offerChoicePending.wholesaleRate)}
                    </span>
                  </button>
                )}

              <div className="pt-2 border-t border-slate-200 flex justify-end">
                <button
                  type="button"
                  onClick={() => setOfferChoicePending(null)}
                  className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {flyingStars.length > 0 && (
        <div className="pointer-events-none fixed inset-0 z-[70] overflow-hidden" aria-hidden="true">
          {flyingStars.map((star) => (
            <span
              key={star.id}
              className="fixed pos-fav-fly-star"
              style={
                {
                  left: `${star.startX}px`,
                  top: `${star.startY}px`,
                  '--pos-dx': `${star.dx}px`,
                  '--pos-dy': `${star.dy}px`,
                } as React.CSSProperties
              }
            >
              <Star className="w-5 h-5 text-amber-500 fill-amber-400" />
            </span>
          ))}
        </div>
      )}
      {confirmClearCartOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white rounded-xl max-w-sm w-full p-5 border border-slate-200 shadow-xl space-y-4 text-xs overflow-hidden">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">¿Vaciar carrito actual?</h3>
              <p className="text-slate-600">
                Se quitarán {cart.length + cartPacks.length} línea(s) del ticket actual. Esta acción no afecta ventas ya emitidas.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearCartOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={performClearCart}
                className="px-3.5 py-2 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer"
              >
                Sí, vaciar
              </button>
            </div>
          </div>
        </div>
      )}

      <PosLocalPrefsModal
        open={prefsModalOpen}
        uid={profile?.uid}
        initialTab={prefsInitialTab}
        prefs={localPrefs}
        onChange={updateLocalPrefs}
        onReset={handleResetLocalPrefs}
        onClearRecents={handleClearRecentProducts}
        onClose={() => {
          setPrefsModalOpen(false);
          setPrefsInitialTab(undefined);
        }}
      />

      <PosQuickCalculatorModal
        open={calcModalOpen}
        cartTotal={cartTotals.total}
        onClose={() => setCalcModalOpen(false)}
      />

      <PosShortcutsHelpModal
        open={shortcutsHelpOpen}
        shortcuts={localPrefs.shortcuts}
        onOpenPrefs={() => {
          setPrefsInitialTab('tools');
          setPrefsModalOpen(true);
        }}
        onClose={() => setShortcutsHelpOpen(false)}
      />

      <PosVisualLockOverlay
        locked={screenLocked}
        cashierName={profile?.fullName || 'Cajero'}
        registerCode={activeRegister?.code || ''}
        uid={profile?.uid}
        pinRequired={localPrefs.lockPinEnabled}
        pinHash={localPrefs.lockPinHash}
        onUnlock={() => setPosLocked(false)}
        onOpenPinSettings={() => {
          setPrefsInitialTab('security');
          setPrefsModalOpen(true);
        }}
        onLogout={() => {
          savePosScreenLocked(profile?.uid, false);
          setScreenLocked(false);
          void logout();
        }}
      />
      <PosCuadreModal
        open={cuadreModalOpen}
        uid={profile?.uid}
        cashierName={profile?.fullName || 'Cajero'}
        isAdminUser={isAdmin}
        branchScope={profile?.branchScope || []}
        branch={activeBranch}
        register={activeRegister}
        session={activeSession}
        recentClosedSessions={recentClosedSessions}
        company={activeFiscalCompany}
        onClose={() => setCuadreModalOpen(false)}
        onProceedToCloseShift={(declaredCash, closingNote) => {
          setDeclaredCashInput(declaredCash.toFixed(2));
          if (closingNote) setClosingNotesInput(closingNote);
          setCloseShiftModal(true);
        }}
      />

      {/* Barra flotante inferior de acceso rápido al carrito en celulares y tablets */}
      {(cart.length > 0 || cartPacks.length > 0) && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 px-3 pt-2 safe-area-bottom bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-6px_24px_-8px_rgba(15,23,42,0.18)] print:hidden">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-slate-500">
                {cart.reduce((s, i) => s + (Number(i.quantity) || 0), 0) +
                  cartPacks.reduce((s, p) => s + (Number(p.quantity) || 0), 0)}{' '}
                ítems en ticket
              </p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                {formatPEN(cartTotals.total)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                document.getElementById('pos-ticket-section')?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'start',
                });
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <ShoppingCart className="w-4 h-4" />
              Ver Ticket / Cobrar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
