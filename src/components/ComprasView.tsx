import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Building2,
  Calculator,
  ClipboardList,
  Download,
  ImagePlus,
  Loader2,
  Package,
  PackageCheck,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  TrendingUp,
  Truck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import { isDisplayableProductImage, uploadImageAsset } from '../lib/imageUtils.ts';
import {
  buildCatalogScopeKey,
  CATALOG_CACHE_UPDATED_EVENT,
  loadPosCatalogCache,
} from '../lib/posCatalogCache.ts';
import { filterAndRankProducts } from '../lib/productSearch.ts';
import {
  clearComprasDraft,
  loadComprasDraft,
  saveComprasDraft,
} from '../lib/comprasDraft.ts';
import { computePurchaseFinancials, downloadPurchasePdf } from '../lib/purchasePdf.ts';
import {
  saveProduct,
  searchProductsServer,
  updateProductImageUrl,
} from '../services/erpStage3Service.ts';
import {
  computePurchaseProration,
  confirmPurchaseWithProration,
  createPurchaseOrder,
  createSupplierReturn,
  replaceConfirmedPurchase,
  saveSupplier,
  updatePurchaseOrderStatus,
  voidConfirmedPurchase,
  type ProrationLineInput,
} from '../services/erpStage5Service.ts';
import {
  UNIT_OF_MEASURE_OPTIONS,
  type Branch,
  type Brand,
  type Category,
  type Product,
  type PurchaseExtraCost,
  type PurchaseOrder,
  type PurchaseRecord,
  type Supplier,
  type SupplierDocType,
  type SupplierReturn,
  type Warehouse,
} from '../types/erp.ts';

interface ComprasViewProps {
  branches: Branch[];
  warehouses: Warehouse[];
  categories?: Category[];
  brands?: Brand[];
  products: Product[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  purchases: PurchaseRecord[];
  supplierReturns: SupplierReturn[];
}

type ComprasTab = 'purchases' | 'orders' | 'suppliers' | 'returns';

function formatTs(ts?: { toDate?: () => Date } | null): string {
  if (!ts || !ts.toDate) return '—';
  return ts.toDate().toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function isReplacedByEdit(p: PurchaseRecord): boolean {
  return (
    p.status === 'anulada' &&
    typeof p.voidReason === 'string' &&
    p.voidReason.trim().startsWith('Editada y reemplazada')
  );
}

export const ComprasView: React.FC<ComprasViewProps> = ({
  branches,
  warehouses,
  categories = [],
  brands = [],
  products,
  suppliers,
  purchaseOrders,
  purchases,
  supplierReturns,
}) => {
  const { firebaseUser: user, profile, can, canViewSection } = useAuth();
  const { accent, radiusClass, companySettings } = useUiSettings();

  const canCreate = Boolean(profile?.isSuperAdmin) || can('compras', 'crear');
  const canEdit = Boolean(profile?.isSuperAdmin) || can('compras', 'editar');
  const canAuthorize = Boolean(profile?.isSuperAdmin) || can('compras', 'autorizar');
  const canVoid = Boolean(profile?.isSuperAdmin) || can('compras', 'anular');
  const canCreateProduct =
    Boolean(profile?.isSuperAdmin) || can('productos', 'crear') || can('compras', 'crear');
  const canEditSalePrice =
    Boolean(profile?.isSuperAdmin) || can('productos', 'editar');

  const allowedBranches = useMemo(
    () =>
      branches
        .filter(
          (b) =>
            b.isActive &&
            (Boolean(profile?.isSuperAdmin) ||
              profile?.branchScope.includes('ALL') ||
              profile?.branchScope.includes(b.code))
        )
        .sort((a, b) => {
          if (Boolean(a.isMain) !== Boolean(b.isMain)) return a.isMain ? -1 : 1;
          return a.code.localeCompare(b.code, 'es', { numeric: true });
        }),
    [branches, profile]
  );

  const visiblePurchases = useMemo(
    () => purchases.filter((p) => !isReplacedByEdit(p)),
    [purchases]
  );

  const visibleComprasTabs = useMemo<ComprasTab[]>(() => {
    const all: ComprasTab[] = ['purchases', 'orders', 'suppliers', 'returns'];
    return all.filter((id) => canViewSection('compras', id));
  }, [canViewSection]);

  const [tab, setTab] = useState<ComprasTab>(() => visibleComprasTabs[0] ?? 'purchases');

  useEffect(() => {
    if (visibleComprasTabs.length > 0 && !visibleComprasTabs.includes(tab)) {
      setTab(visibleComprasTabs[0]);
    }
  }, [visibleComprasTabs, tab]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // ============================================================
  // COMPRA NACIONAL CON PRORRATEO EN SOLES (PEN)
  // ============================================================
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const purchaseType = 'nacional' as const;
  const currency = 'PEN' as const;
  const exchangeRate = 1;
  const [documentType, setDocumentType] = useState<'factura' | 'boleta'>('factura');
  const [documentNumber, setDocumentNumber] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [branchId, setBranchId] = useState(allowedBranches[0]?.id || '');
  const [warehouseId, setWarehouseId] = useState('');
  const [prorationMethod, setProrationMethod] = useState<'valor' | 'cantidad'>('valor');
  const [notes, setNotes] = useState('');

  const [extraCosts, setExtraCosts] = useState<PurchaseExtraCost[]>([
    { label: 'Flete / Transporte', amountPen: 0 },
  ]);
  const [productSearch, setProductSearch] = useState('');
  const [cachedCatalog, setCachedCatalog] = useState<Product[]>([]);
  const [purchaseServerHits, setPurchaseServerHits] = useState<Product[]>([]);
  const [searchingPurchaseProd, setSearchingPurchaseProd] = useState(false);
  const [poServerHits, setPoServerHits] = useState<Product[]>([]);
  const [searchingPoProd, setSearchingPoProd] = useState(false);
  const [lines, setLines] = useState<ProrationLineInput[]>([]);
  const [editingPurchase, setEditingPurchase] = useState<PurchaseRecord | null>(null);
  const [draftHydratedUid, setDraftHydratedUid] = useState<string | null>(null);
  const [draftRestoredBanner, setDraftRestoredBanner] = useState(false);
  const [detailPurchase, setDetailPurchase] = useState<PurchaseRecord | null>(null);
  const [voidTarget, setVoidTarget] = useState<PurchaseRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voidBusy, setVoidBusy] = useState(false);

  // Restaurar borrador local al entrar o recargar la página
  useEffect(() => {
    if (!user?.uid || draftHydratedUid === user.uid) return;
    const draft = loadComprasDraft(user.uid);
    if (draft) {
      setSelectedOrderId(draft.selectedOrderId);
      setDocumentType(draft.documentType);
      setDocumentNumber(draft.documentNumber);
      setSupplierId(draft.supplierId);
      if (draft.branchId) setBranchId(draft.branchId);
      if (draft.warehouseId) setWarehouseId(draft.warehouseId);
      setProrationMethod(draft.prorationMethod);
      setNotes(draft.notes);
      setExtraCosts(draft.extraCosts);
      setLines(draft.lines);
      setEditingPurchase(draft.editingPurchase ?? null);
      if (
        draft.lines.length > 0 ||
        draft.documentNumber.trim() !== '' ||
        Boolean(draft.editingPurchase)
      ) {
        setDraftRestoredBanner(true);
      }
    }
    setDraftHydratedUid(user.uid);
  }, [user?.uid, draftHydratedUid]);

  // Guardar borrador automáticamente ante cualquier cambio
  useEffect(() => {
    if (!user?.uid || draftHydratedUid !== user.uid) return;
    saveComprasDraft(user.uid, {
      selectedOrderId,
      documentType,
      documentNumber,
      supplierId,
      branchId,
      warehouseId,
      prorationMethod,
      notes,
      extraCosts,
      lines,
      editingPurchase,
      savedAtIso: new Date().toISOString(),
    });
  }, [
    user?.uid,
    draftHydratedUid,
    selectedOrderId,
    documentType,
    documentNumber,
    supplierId,
    branchId,
    warehouseId,
    prorationMethod,
    notes,
    extraCosts,
    lines,
    editingPurchase,
  ]);

  // Modal de creación rápida de producto desde Compras
  const [quickProdModalOpen, setQuickProdModalOpen] = useState(false);
  const [quickProdTarget, setQuickProdTarget] = useState<'purchase' | 'order'>('purchase');
  const [qpName, setQpName] = useState('');
  const [qpSku, setQpSku] = useState('');
  const [qpBarcode, setQpBarcode] = useState('');
  const [qpCatId, setQpCatId] = useState('');
  const [qpBrandId, setQpBrandId] = useState('');
  const [qpUnit, setQpUnit] = useState('UND');
  const [qpImageUrl, setQpImageUrl] = useState('');
  const [qpImageBusy, setQpImageBusy] = useState(false);
  const [qpPurchasePrice, setQpPurchasePrice] = useState('');
  const [qpSalePrice, setQpSalePrice] = useState('');
  const [qpMinStock, setQpMinStock] = useState('5');
  const [qpQty, setQpQty] = useState('1');
  const [qpBranchId, setQpBranchId] = useState('');
  const [qpWarehouseId, setQpWarehouseId] = useState('');
  const [qpError, setQpError] = useState<string | null>(null);
  const [qpBusy, setQpBusy] = useState(false);
  const [uploadingLineImageId, setUploadingLineImageId] = useState<string | null>(null);
  const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);

  const effectiveBranch =
    allowedBranches.find((b) => b.id === branchId) || allowedBranches[0] || null;

  const branchWarehouses = useMemo(
    () =>
      warehouses
        .filter((w) => w.isActive && w.branchId === effectiveBranch?.id)
        .sort((a, b) => {
          if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
          return a.code.localeCompare(b.code, 'es', { numeric: true });
        }),
    [warehouses, effectiveBranch?.id]
  );

  const effectiveWarehouse =
    branchWarehouses.find((w) => w.id === warehouseId) || branchWarehouses[0] || null;

  const qpEffectiveBranch =
    allowedBranches.find((b) => b.id === qpBranchId) || effectiveBranch || allowedBranches[0] || null;

  const qpBranchWarehouses = useMemo(
    () =>
      warehouses
        .filter((w) => w.isActive && w.branchId === qpEffectiveBranch?.id)
        .sort((a, b) => {
          if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
          return a.code.localeCompare(b.code, 'es', { numeric: true });
        }),
    [warehouses, qpEffectiveBranch?.id]
  );

  const qpEffectiveWarehouse =
    qpBranchWarehouses.find((w) => w.id === qpWarehouseId) || qpBranchWarehouses[0] || null;

  useEffect(() => {
    if (!recentlyAddedId) return;
    const t = window.setTimeout(() => setRecentlyAddedId(null), 5000);
    return () => window.clearTimeout(t);
  }, [recentlyAddedId]);

  const prorationPreview = useMemo(
    () =>
      computePurchaseProration({
        lines,
        currency,
        exchangeRate,
        prorationMethod,
        extraCosts,
      }),
    [lines, prorationMethod, extraCosts]
  );

  const isAdminUser = Boolean(profile?.isSuperAdmin);
  const catalogScopeKey = buildCatalogScopeKey(isAdminUser, profile?.branchScope ?? []);

  const [catalogCacheTick, setCatalogCacheTick] = useState(0);

  useEffect(() => {
    const onCacheUpdated = () => setCatalogCacheTick((t) => t + 1);
    window.addEventListener(CATALOG_CACHE_UPDATED_EVENT, onCacheUpdated);
    return () => window.removeEventListener(CATALOG_CACHE_UPDATED_EVENT, onCacheUpdated);
  }, []);

  useEffect(() => {
    let active = true;
    void loadPosCatalogCache(catalogScopeKey).then((snap) => {
      if (active && snap?.products) {
        setCachedCatalog(snap.products);
      }
    });
    return () => {
      active = false;
    };
  }, [catalogScopeKey, catalogCacheTick]);

  const mergedProducts = useMemo(() => {
    if (
      cachedCatalog.length === 0 &&
      purchaseServerHits.length === 0 &&
      poServerHits.length === 0
    ) {
      return products;
    }
    const map = new Map<string, Product>();
    cachedCatalog.forEach((p) => map.set(p.id, p));
    products.forEach((p) => map.set(p.id, p));
    purchaseServerHits.forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    poServerHits.forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    return Array.from(map.values());
  }, [cachedCatalog, products, purchaseServerHits, poServerHits]);

  const productsById = useMemo(() => {
    const map = new Map<string, Product>();
    mergedProducts.forEach((p) => map.set(p.id, p));
    return map;
  }, [mergedProducts]);

  const handleDownloadPurchasePdf = (p: PurchaseRecord) => {
    const br = branches.find((b) => b.id === p.branchId || b.code === p.branchCode);
    const wh = warehouses.find((w) => w.id === p.warehouseId || w.code === p.warehouseCode);
    downloadPurchasePdf(p, {
      company: companySettings,
      branchName: br?.name || p.branchCode,
      warehouseName: wh?.name || p.warehouseCode,
      productsById,
    });
  };

  const runPurchaseProductServerSearch = async () => {
    const term = productSearch.trim();
    if (!profile || term.length < 2) return;
    setSearchingPurchaseProd(true);
    try {
      const hits = await searchProductsServer({
        term,
        isAdminUser,
        branchScope: profile.branchScope ?? [],
        maxResults: 40,
      });
      setPurchaseServerHits(hits);
    } catch {
      setPurchaseServerHits([]);
    } finally {
      setSearchingPurchaseProd(false);
    }
  };

  useEffect(() => {
    if (productSearch.trim().length < 2) setPurchaseServerHits([]);
  }, [productSearch]);

  const filteredProducts = useMemo(() => {
    const activeItems = mergedProducts
      .filter((p) => p.isActive)
      .map((product) => ({ product }));
    return filterAndRankProducts(activeItems, productSearch, {
      limit: productSearch.trim() ? 24 : 12,
    }).map((x) => x.product);
  }, [mergedProducts, productSearch]);

  const addProductLine = (prod: Product) => {
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.product.id === prod.id);
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        {
          product: prod,
          quantity: 1,
          unitInvoiceCostOriginal: prod.purchasePrice,
          salePricePen: prod.salePrice,
          productName: prod.name,
        },
        ...prev,
      ];
    });
    setRecentlyAddedId(prod.id);
  };

  const openQuickProductModal = (target: 'purchase' | 'order') => {
    const activeBrands = brands.filter((b) => b.isActive);
    const defaultBranch =
      target === 'order'
        ? allowedBranches.find((b) => b.id === poBranchId) || allowedBranches[0]
        : effectiveBranch || allowedBranches[0];
    const defaultWhList = warehouses
      .filter((w) => w.isActive && w.branchId === defaultBranch?.id)
      .sort((a, b) => {
        if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
        return a.code.localeCompare(b.code, 'es', { numeric: true });
      });
    const defaultWh =
      target === 'order'
        ? defaultWhList.find((w) => w.id === poWarehouseId) || defaultWhList[0]
        : effectiveWarehouse && effectiveWarehouse.branchId === defaultBranch?.id
          ? effectiveWarehouse
          : defaultWhList[0];

    setQuickProdTarget(target);
    setQpName('');
    setQpSku('');
    setQpBarcode('');
    setQpCatId('');
    setQpBrandId(activeBrands[0]?.id || '');
    setQpUnit('UND');
    setQpImageUrl('');
    setQpPurchasePrice('');
    setQpSalePrice('');
    setQpMinStock('5');
    setQpQty(target === 'order' ? '10' : '1');
    setQpBranchId(defaultBranch?.id || '');
    setQpWarehouseId(defaultWh?.id || '');
    setQpError(null);
    setQuickProdModalOpen(true);
  };

  const handleQuickProductImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQpImageBusy(true);
    setQpError(null);
    try {
      const savedUrl = await uploadImageAsset({ file, folder: 'products' });
      setQpImageUrl(savedUrl);
    } catch (err) {
      setQpError(err instanceof Error ? err.message : 'No se pudo procesar la imagen.');
    } finally {
      setQpImageBusy(false);
    }
  };

  const handleLineProductImage = async (
    product: Product,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLineImageId(product.id);
    setFeedback(null);
    try {
      const savedUrl = await uploadImageAsset({ file, folder: 'products' });
      const updated = await updateProductImageUrl({ product, imageUrl: savedUrl });
      setLines((prev) =>
        prev.map((l) => (l.product.id === updated.id ? { ...l, product: updated } : l))
      );
      setCachedCatalog((prev) => {
        const idx = prev.findIndex((p) => p.id === updated.id);
        if (idx < 0) return [updated, ...prev];
        const next = [...prev];
        next[idx] = updated;
        return next;
      });
      setFeedback({
        type: 'ok',
        text: `Imagen actualizada para "${updated.name}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo actualizar la imagen del producto.',
      });
    } finally {
      setUploadingLineImageId(null);
    }
  };

  const handleSaveQuickProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    const purchaseNum = Number(qpPurchasePrice);
    const saleNum = Number(qpSalePrice);
    const qtyNum = Number(qpQty);

    if (!Number.isFinite(purchaseNum) || purchaseNum < 0) {
      setQpError('Ingresa un costo de compra válido.');
      return;
    }
    if (!Number.isFinite(saleNum) || saleNum < 0) {
      setQpError('Ingresa un precio de venta válido.');
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setQpError('La cantidad inicial para esta compra debe ser mayor a 0.');
      return;
    }

    setQpBusy(true);
    setQpError(null);
    try {
      const cat = categories.find((c) => c.id === qpCatId);
      const brand = brands.find((b) => b.id === qpBrandId);
      const created = await saveProduct({
        actorUid: user.uid,
        actorName: profile.fullName,
        existing: null,
        internalCode: qpSku,
        barcode: qpBarcode,
        name: qpName,
        description: '',
        categoryId: qpCatId,
        categoryName: cat?.name || '',
        subCategoryName: '',
        brandId: qpBrandId,
        brandName: brand?.name || '',
        unitOfMeasure: qpUnit,
        imageUrl: qpImageUrl,
        purchasePrice: purchaseNum,
        salePrice: saleNum,
        wholesalePrice: saleNum,
        extraPrices: {},
        variantsSummary: [],
        minStockDefault: Math.max(0, Math.trunc(Number(qpMinStock) || 0)),
        isGlobal: true,
        exclusiveBranchCode: '',
        isActive: true,
        knownProducts: mergedProducts,
      });

      setCachedCatalog((prev) => {
        const idx = prev.findIndex((p) => p.id === created.id);
        if (idx < 0) return [created, ...prev];
        const next = [...prev];
        next[idx] = created;
        return next;
      });

      const targetBranch = qpEffectiveBranch || effectiveBranch || allowedBranches[0] || null;
      const targetWh = qpEffectiveWarehouse || effectiveWarehouse || null;

      if (quickProdTarget === 'purchase') {
        if (targetBranch) setBranchId(targetBranch.id);
        if (targetWh) setWarehouseId(targetWh.id);
        setLines((prev) => [
          {
            product: created,
            quantity: qtyNum,
            unitInvoiceCostOriginal: purchaseNum,
            salePricePen: saleNum,
            productName: created.name,
          },
          ...prev.filter((l) => l.product.id !== created.id),
        ]);
        setProductSearch('');
        setRecentlyAddedId(created.id);
        setFeedback({
          type: 'ok',
          text: `Producto "${created.name}" creado y agregado a la lista con ${qtyNum} und. (Costo S/ ${purchaseNum.toFixed(2)} · P. Venta S/ ${saleNum.toFixed(2)}) para ${targetBranch?.name || targetBranch?.code || 'la sede'} (${targetWh?.code || 'almacén'}).`,
        });
      } else {
        if (targetBranch) setPoBranchId(targetBranch.id);
        if (targetWh) setPoWarehouseId(targetWh.id);
        setPoItems((prev) => [
          { product: created, quantity: qtyNum, estimatedUnitCostPen: purchaseNum },
          ...prev.filter((i) => i.product.id !== created.id),
        ]);
        setPoSearch('');
        setFeedback({
          type: 'ok',
          text: `Producto "${created.name}" creado y agregado a la orden de compra con ${qtyNum} und. para ${targetBranch?.name || targetBranch?.code || 'la sede'}.`,
        });
      }
      setQuickProdModalOpen(false);
    } catch (err) {
      setQpError(err instanceof Error ? err.message : 'Error al crear el producto.');
    } finally {
      setQpBusy(false);
    }
  };

  const applyOrderToPurchaseForm = (order: PurchaseOrder) => {
    setSelectedOrderId(order.id);
    setSupplierId(order.supplierId);
    setBranchId(order.branchId);
    setWarehouseId(order.warehouseId);
    const mapped: ProrationLineInput[] = [];
    for (const it of order.items) {
      const prod = mergedProducts.find((p) => p.id === it.productId);
      if (prod) {
        mapped.push({
          product: prod,
          quantity: it.quantity,
          unitInvoiceCostOriginal: it.estimatedUnitCostPen,
          salePricePen: prod.salePrice,
          productName: prod.name,
        });
      }
    }
    setLines(mapped);
    setNotes(`Recepción desde Orden ${order.code}`);
    setTab('purchases');
    setFeedback({ type: 'ok', text: `Orden ${order.code} cargada en el formulario de ingreso.` });
  };

  const resetPurchaseForm = () => {
    setDocumentNumber('');
    setLines([]);
    setSelectedOrderId('');
    setExtraCosts([{ label: 'Flete / Transporte', amountPen: 0 }]);
    setNotes('');
    setEditingPurchase(null);
    setDraftRestoredBanner(false);
    clearComprasDraft(user?.uid);
  };

  const startEditPurchase = (p: PurchaseRecord) => {
    if (p.status === 'anulada') return;
    const hasReturns = supplierReturns.some((r) => r.purchaseId === p.id);
    if (hasReturns) {
      setFeedback({
        type: 'err',
        text: `La compra ${p.code} tiene devoluciones a proveedor registradas y no puede editarse.`,
      });
      return;
    }

    const mappedLines: ProrationLineInput[] = p.items.map((it) => {
      const existing = productsById.get(it.productId);
      const fallbackProduct: Product = existing ?? {
        id: it.productId,
        internalCode: it.productCode,
        barcode: '',
        name: it.productName,
        nameLower: it.productName.toLowerCase(),
        description: '',
        categoryId: '',
        categoryName: '',
        subCategoryName: '',
        brandId: '',
        brandName: '',
        unitOfMeasure: 'UND',
        imageUrl: '',
        purchasePrice: it.landedUnitCostPen,
        averageCost: it.landedUnitCostPen,
        salePrice: typeof it.salePricePen === 'number' ? it.salePricePen : it.landedUnitCostPen,
        wholesalePrice: typeof it.salePricePen === 'number' ? it.salePricePen : it.landedUnitCostPen,
        extraPrices: {},
        variantsSummary: [],
        minStockDefault: 0,
        isGlobal: true,
        exclusiveBranchCode: '',
        isActive: true,
      };
      return {
        product: fallbackProduct,
        quantity: it.quantity,
        unitInvoiceCostOriginal: it.unitInvoiceCostOriginal,
        salePricePen:
          typeof it.salePricePen === 'number' ? it.salePricePen : fallbackProduct.salePrice,
        productName: existing?.name || it.productName,
      };
    });

    setEditingPurchase(p);
    setSelectedOrderId('');
    setSupplierId(p.supplierId);
    setBranchId(p.branchId);
    setWarehouseId(p.warehouseId);
    setDocumentType(p.documentType === 'boleta' ? 'boleta' : 'factura');
    setDocumentNumber(p.documentNumber);
    setProrationMethod(p.prorationMethod === 'cantidad' ? 'cantidad' : 'valor');
    setExtraCosts(
      p.extraCosts.length > 0
        ? p.extraCosts.map((c) => ({ ...c }))
        : [{ label: 'Flete / Transporte', amountPen: 0 }]
    );
    setNotes(p.notes || '');
    setLines(mappedLines);
    setDraftRestoredBanner(false);
    setDetailPurchase(null);
    setTab('purchases');
    setFeedback({
      type: 'ok',
      text: `Editando compra ${p.code}. Modifica los productos o agrega más y pulsa "Guardar Cambios en Compra".`,
    });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleConfirmPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    const sup = suppliers.find((s) => s.id === supplierId);
    if (!sup) {
      setFeedback({ type: 'err', text: 'Selecciona un proveedor válido.' });
      return;
    }
    if (!effectiveBranch || !effectiveWarehouse) {
      setFeedback({ type: 'err', text: 'Selecciona sede y almacén de destino.' });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const created = editingPurchase
        ? await replaceConfirmedPurchase({
            actorUid: user.uid,
            actorName: profile.fullName,
            originalPurchase: editingPurchase,
            supplier: sup,
            branch: effectiveBranch,
            warehouse: effectiveWarehouse,
            purchaseType,
            documentType,
            documentNumber,
            currency,
            exchangeRate,
            prorationMethod,
            extraCosts,
            lines,
            notes,
            canUpdateCatalogSalePrice: canEditSalePrice,
            hasSupplierReturns: supplierReturns.some((r) => r.purchaseId === editingPurchase.id),
          })
        : await confirmPurchaseWithProration({
            actorUid: user.uid,
            actorName: profile.fullName,
            supplier: sup,
            branch: effectiveBranch,
            warehouse: effectiveWarehouse,
            purchaseType,
            documentType,
            documentNumber,
            currency,
            exchangeRate,
            prorationMethod,
            extraCosts,
            lines,
            orderId: selectedOrderId || undefined,
            notes,
            canUpdateCatalogSalePrice: canEditSalePrice,
          });
      if (created.items.length > 0) {
        const updatedMap = new Map(created.items.map((it) => [it.productId, it]));
        setCachedCatalog((prev) =>
          prev.map((prod) => {
            const it = updatedMap.get(prod.id);
            if (!it) return prod;
            return {
              ...prod,
              name: it.productName || prod.name,
              nameLower: (it.productName || prod.name).toLowerCase(),
              purchasePrice: Math.round(it.landedUnitCostPen * 100) / 100,
              ...(canEditSalePrice && typeof it.salePricePen === 'number'
                ? { salePrice: it.salePricePen }
                : {}),
            };
          })
        );
      }
      const wasEditingCode = editingPurchase?.code;
      resetPurchaseForm();
      setFeedback({
        type: 'ok',
        text: wasEditingCode
          ? `Compra ${created.code} actualizada en ${effectiveWarehouse.code}. Inversión: S/ ${created.totalLandedPen.toFixed(2)}.`
          : `Compra ${created.code} registrada e ingresada a ${effectiveWarehouse.code}. Inversión: S/ ${created.totalLandedPen.toFixed(2)}.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error al registrar compra.' });
    } finally {
      setBusy(false);
    }
  };

  const openVoidModal = (purchase: PurchaseRecord) => {
    setVoidTarget(purchase);
    setVoidReason('');
    setVoidError(null);
  };

  const handleConfirmVoidPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !voidTarget) return;
    setVoidBusy(true);
    setVoidError(null);
    try {
      const hasReturns = supplierReturns.some((r) => r.purchaseId === voidTarget.id);
      await voidConfirmedPurchase({
        actorUid: user.uid,
        actorName: profile.fullName,
        purchase: voidTarget,
        reason: voidReason,
        hasSupplierReturns: hasReturns,
      });
      setFeedback({
        type: 'ok',
        text: `Compra ${voidTarget.code} anulada. Se revirtió el stock en ${voidTarget.warehouseCode} y se registró el movimiento de ajuste en Kárdex.`,
      });
      if (detailPurchase?.id === voidTarget.id) {
        setDetailPurchase(null);
      }
      setVoidTarget(null);
      setVoidReason('');
    } catch (err) {
      setVoidError(err instanceof Error ? err.message : 'No se pudo anular la compra.');
    } finally {
      setVoidBusy(false);
    }
  };

  // ============================================================
  // ÓRDENES DE COMPRA
  // ============================================================
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poBranchId, setPoBranchId] = useState(allowedBranches[0]?.id || '');
  const [poWarehouseId, setPoWarehouseId] = useState('');
  const [poNotes, setPoNotes] = useState('');
  const [poSearch, setPoSearch] = useState('');
  const [poItems, setPoItems] = useState<
    { product: Product; quantity: number; estimatedUnitCostPen: number }[]
  >([]);

  const poWarehouses = useMemo(
    () => warehouses.filter((w) => w.isActive && w.branchId === (poBranchId || allowedBranches[0]?.id)),
    [warehouses, poBranchId, allowedBranches]
  );

  const runPoProductServerSearch = async () => {
    const term = poSearch.trim();
    if (!profile || term.length < 2) return;
    setSearchingPoProd(true);
    try {
      const hits = await searchProductsServer({
        term,
        isAdminUser,
        branchScope: profile.branchScope ?? [],
        maxResults: 40,
      });
      setPoServerHits(hits);
    } catch {
      setPoServerHits([]);
    } finally {
      setSearchingPoProd(false);
    }
  };

  useEffect(() => {
    if (poSearch.trim().length < 2) setPoServerHits([]);
  }, [poSearch]);

  const poFilteredProducts = useMemo(() => {
    const activeItems = mergedProducts
      .filter((p) => p.isActive)
      .map((product) => ({ product }));
    return filterAndRankProducts(activeItems, poSearch, {
      limit: poSearch.trim() ? 20 : 10,
    }).map((x) => x.product);
  }, [mergedProducts, poSearch]);

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    const sup = suppliers.find((s) => s.id === poSupplierId);
    const br = allowedBranches.find((b) => b.id === poBranchId) || allowedBranches[0];
    const wh = poWarehouses.find((w) => w.id === poWarehouseId) || poWarehouses[0];
    if (!sup || !br || !wh) {
      setFeedback({ type: 'err', text: 'Completa proveedor, sede y almacén para la orden.' });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const code = await createPurchaseOrder({
        actorUid: user.uid,
        actorName: profile.fullName,
        supplier: sup,
        branch: br,
        warehouse: wh,
        items: poItems.map((i) => ({
          productId: i.product.id,
          productCode: i.product.internalCode,
          productName: i.product.name,
          quantity: i.quantity,
          estimatedUnitCostPen: i.estimatedUnitCostPen,
        })),
        notes: poNotes,
      });
      setPoItems([]);
      setPoNotes('');
      setFeedback({ type: 'ok', text: `Orden de Compra ${code} generada correctamente.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error al crear orden.' });
    } finally {
      setBusy(false);
    }
  };

  // ============================================================
  // PROVEEDORES
  // ============================================================
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [supDocType, setSupDocType] = useState<SupplierDocType>('ruc');
  const [supDocNum, setSupDocNum] = useState('');
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supAddress, setSupAddress] = useState('');
  const [supTerms, setSupTerms] = useState('Contado / 30 días');
  const [supNotes, setSupNotes] = useState('');
  const [supActive, setSupActive] = useState(true);

  const loadSupplierForm = (s: Supplier | null) => {
    setEditingSupplier(s);
    setSupDocType(s?.documentType || 'ruc');
    setSupDocNum(s?.documentNumber || '');
    setSupName(s?.businessName || '');
    setSupContact(s?.contactName || '');
    setSupPhone(s?.phone || '');
    setSupEmail(s?.email || '');
    setSupAddress(s?.address || '');
    setSupTerms(s?.paymentTerms || 'Contado');
    setSupNotes(s?.notes || '');
    setSupActive(s ? s.isActive : true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setBusy(true);
    setFeedback(null);
    try {
      await saveSupplier({
        actorUid: user.uid,
        actorName: profile.fullName,
        existing: editingSupplier,
        documentType: supDocType,
        documentNumber: supDocNum,
        businessName: supName,
        contactName: supContact,
        phone: supPhone,
        email: supEmail,
        address: supAddress,
        paymentTerms: supTerms,
        notes: supNotes,
        isActive: supActive,
      });
      loadSupplierForm(null);
      setFeedback({ type: 'ok', text: 'Proveedor guardado en el directorio.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error al guardar proveedor.' });
    } finally {
      setBusy(false);
    }
  };

  // ============================================================
  // DEVOLUCIONES A PROVEEDOR
  // ============================================================
  const [retPurchaseId, setRetPurchaseId] = useState('');
  const [retQuantities, setRetQuantities] = useState<Record<string, number>>({});
  const [retReason, setRetReason] = useState('');

  const selectedReturnPurchase = useMemo(
    () => purchases.find((p) => p.id === retPurchaseId) || null,
    [purchases, retPurchaseId]
  );

  const handleCreateReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !selectedReturnPurchase) return;
    const items = selectedReturnPurchase.items
      .map((it) => ({
        productId: it.productId,
        productCode: it.productCode,
        productName: it.productName,
        quantity: Number(retQuantities[it.productId] || 0),
        unitCostPen: it.landedUnitCostPen,
      }))
      .filter((i) => i.quantity > 0);

    setBusy(true);
    setFeedback(null);
    try {
      const code = await createSupplierReturn({
        actorUid: user.uid,
        actorName: profile.fullName,
        purchase: selectedReturnPurchase,
        items,
        reason: retReason,
      });
      setRetPurchaseId('');
      setRetQuantities({});
      setRetReason('');
      setFeedback({
        type: 'ok',
        text: `Devolución ${code} registrada. Stock descontado del almacén ${selectedReturnPurchase.warehouseCode}.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Error al procesar devolución.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-slate-500">
            Abastecimiento Nacional · Costo en Soles (PEN)
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Compras, Proveedores y Prorrateo
          </h2>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'purchases' as const, label: 'Registro de Compras', icon: ShoppingBag },
            { id: 'orders' as const, label: `Órdenes (${purchaseOrders.length})`, icon: ClipboardList },
            { id: 'suppliers' as const, label: `Proveedores (${suppliers.length})`, icon: Building2 },
            { id: 'returns' as const, label: `Devoluciones (${supplierReturns.length})`, icon: RotateCcw },
          ]
            .filter((t) => canViewSection('compras', t.id))
            .map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 ${radiusClass} border px-3 py-2 text-xs font-medium transition ${
                  active
                    ? `${accent.navActive} border-transparent`
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          className={`${radiusClass} border px-4 py-3 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB 1: COMPRA NACIONAL / IMPORTACIÓN CON PRORRATEO */}
      {tab === 'purchases' && (
        <div className="space-y-6">
          {canCreate && (
            <form
              onSubmit={handleConfirmPurchase}
              className={`${radiusClass} border border-slate-200 bg-white p-5 shadow-sm space-y-5`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {editingPurchase
                      ? `Editando Compra ${editingPurchase.code} (S/)`
                      : 'Nueva Compra Nacional (S/)'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {editingPurchase
                      ? 'Modifica productos, cantidades, costos, precios o agrega más. Al guardar se ajustará el stock y Kárdex automáticamente.'
                      : 'Registra compras en soles, prorratea flete u otros gastos e ingresa stock al almacén seleccionado.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {editingPurchase && (
                    <button
                      type="button"
                      onClick={resetPurchaseForm}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                    >
                      Cancelar edición
                    </button>
                  )}
                  {!editingPurchase &&
                    purchaseOrders.some((o) => o.status === 'aprobada' || o.status === 'pendiente') && (
                      <select
                        value={selectedOrderId}
                        onChange={(e) => {
                          const ord = purchaseOrders.find((o) => o.id === e.target.value);
                          if (ord) applyOrderToPurchaseForm(ord);
                          else setSelectedOrderId('');
                        }}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
                      >
                        <option value="">Cargar desde Orden de Compra (opcional)...</option>
                        {purchaseOrders
                          .filter((o) => o.status === 'aprobada' || o.status === 'pendiente')
                          .map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.code} — {o.supplierName} (S/ {o.totalEstimatedPen.toFixed(2)})
                            </option>
                          ))}
                      </select>
                    )}
                </div>
              </div>

              {editingPurchase && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Modo edición activo para <strong>{editingPurchase.code}</strong> ({editingPurchase.documentNumber}). El borrador se conserva si recargas la página.
                  </span>
                </div>
              )}

              {!editingPurchase && draftRestoredBanner && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
                  <span>Borrador recuperado automáticamente ({lines.length} ítem(s)).</span>
                  <button
                    type="button"
                    onClick={() => setDraftRestoredBanner(false)}
                    className="text-[11px] font-semibold text-sky-800 hover:underline cursor-pointer"
                  >
                    Entendido
                  </button>
                </div>
              )}

              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Proveedor</label>
                  <select
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  >
                    <option value="">Seleccionar proveedor...</option>
                    {suppliers
                      .filter((s) => s.isActive)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.businessName} ({s.documentNumber})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-slate-600">Sede destino</label>
                  <select
                    value={effectiveBranch?.id || ''}
                    onChange={(e) => {
                      setBranchId(e.target.value);
                      setWarehouseId('');
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  >
                    {allowedBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-slate-600">Almacén de ingreso</label>
                  <select
                    value={effectiveWarehouse?.id || ''}
                    onChange={(e) => setWarehouseId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  >
                    {branchWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-4">
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Tipo de operación</label>
                  <div className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
                    Compra Nacional (S/ PEN)
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-slate-600">Comprobante</label>
                  <select
                    value={documentType}
                    onChange={(e) => setDocumentType(e.target.value as 'factura' | 'boleta')}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  >
                    <option value="factura">Factura</option>
                    <option value="boleta">Boleta / Recibo</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-slate-600">N° Documento</label>
                  <input
                    value={documentNumber}
                    onChange={(e) => setDocumentNumber(e.target.value)}
                    placeholder="Ej. F001-000482 / B001-00120"
                    required
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-medium text-slate-600">Criterio prorrateo</label>
                  <select
                    value={prorationMethod}
                    onChange={(e) => setProrationMethod(e.target.value as 'valor' | 'cantidad')}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  >
                    <option value="valor">Proporcional al Valor</option>
                    <option value="cantidad">Proporcional a Cantidad</option>
                  </select>
                </div>
              </div>

              {/* Gastos adicionales de transporte */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <Truck className="h-4 w-4 text-slate-500" />
                    Costos adicionales a prorratear (en Soles S/)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setExtraCosts((prev) => [...prev, { label: 'Flete / Estiba / Otros', amountPen: 0 }])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Agregar gasto
                  </button>
                </div>

                <div className="grid gap-2 md:grid-cols-3">
                  {extraCosts.map((c, idx) => (
                    <div key={idx} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-2">
                      <input
                        value={c.label}
                        onChange={(e) =>
                          setExtraCosts((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x))
                          )
                        }
                        placeholder="Concepto (Flete, Transporte, Estiba)"
                        className="w-full text-xs outline-none"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={c.amountPen || ''}
                        onChange={(e) =>
                          setExtraCosts((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, amountPen: Number(e.target.value) || 0 } : x
                            )
                          )
                        }
                        placeholder="S/ 0.00"
                        className="w-24 rounded border border-slate-200 px-2 py-1 text-right font-mono text-xs"
                      />
                      {extraCosts.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setExtraCosts((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Barra de Sede/Almacén de destino visible al agregar productos existentes o nuevos */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200/80 bg-sky-50/50 px-3 py-2">
                <div className="flex items-center gap-2 text-xs text-sky-950">
                  <Building2 className="h-3.5 w-3.5 text-sky-700 shrink-0" />
                  <span className="font-semibold">Los productos se agregarán a:</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                    Sede
                    <select
                      value={effectiveBranch?.id || ''}
                      onChange={(e) => {
                        setBranchId(e.target.value);
                        setWarehouseId('');
                      }}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900"
                    >
                      {allowedBranches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name || b.code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                    Almacén
                    <select
                      value={effectiveWarehouse?.id || ''}
                      onChange={(e) => setWarehouseId(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900"
                    >
                      {branchWarehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {/* Buscador rápido de productos y creación directa */}
              <div className="grid gap-4 lg:grid-cols-12">
                <div className="lg:col-span-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-medium text-slate-600">
                      Buscar productos para agregar
                    </label>
                    {canCreateProduct && (
                      <button
                        type="button"
                        onClick={() => openQuickProductModal('purchase')}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        <Plus className="h-3 w-3" />
                        Nuevo producto
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void runPurchaseProductServerSearch();
                        }
                      }}
                      placeholder="Código o palabras (Enter busca en servidor)..."
                      className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-8 text-xs"
                    />
                    {searchingPurchaseProd && (
                      <Loader2 className="h-3.5 w-3.5 text-slate-400 animate-spin absolute right-2.5 top-2.5" />
                    )}
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {filteredProducts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => addProductLine(p)}
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-slate-50"
                      >
                        <div className="flex items-center gap-2 min-w-0 pr-2">
                          {isDisplayableProductImage(p.imageUrl) ? (
                            <img
                              src={p.imageUrl}
                              alt={p.name}
                              className="h-7 w-7 rounded border border-slate-200 object-cover shrink-0"
                            />
                          ) : (
                            <div className="h-7 w-7 rounded border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0">
                              <Package className="h-3.5 w-3.5 text-slate-400" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-800">{p.name}</p>
                            <p className="font-mono text-[10px] text-slate-500">
                              {p.internalCode} · Últ. costo S/ {p.purchasePrice.toFixed(2)}
                            </p>
                          </div>
                        </div>
                        <Plus className="h-4 w-4 shrink-0 text-slate-500" />
                      </button>
                    ))}
                    {filteredProducts.length === 0 && (
                      <div className="p-3 text-center space-y-2">
                        <p className="text-xs text-slate-400">Sin coincidencias en catálogo.</p>
                        {canCreateProduct && (
                          <button
                            type="button"
                            onClick={() => openQuickProductModal('purchase')}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Plus className="h-3 w-3" />
                            Registrar producto nuevo ahora
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Tabla de prorrateo en vivo */}
                <div className="lg:col-span-8 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <Calculator className="h-4 w-4 text-slate-500" />
                      Cálculo en vivo de Costo en Almacén ({lines.length} ítems)
                    </span>
                    <span className="font-mono text-xs text-slate-600">
                      Mercadería: S/ {prorationPreview.subtotalGoodsPen.toFixed(2)} · Gastos: S/{' '}
                      {prorationPreview.extraCostsTotalPen.toFixed(2)} ·{' '}
                      <strong className="text-slate-900">
                        Total: S/ {prorationPreview.totalLandedPen.toFixed(2)}
                      </strong>
                    </span>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2">Producto</th>
                          <th className="px-1.5 py-2 text-right">Cant.</th>
                          <th className="px-1.5 py-2 text-right">Costo Compra</th>
                          <th className="px-1.5 py-2 text-right">P. Venta (S/)</th>
                          <th className="px-1.5 py-2 text-right">Inversión</th>
                          <th className="px-1.5 py-2 text-right">Ganancia</th>
                          <th className="px-1.5 py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {lines.map((line, idx) => {
                          const calc = prorationPreview.items[idx];
                          const unitSale =
                            line.salePricePen !== undefined
                              ? line.salePricePen
                              : line.product.salePrice;
                          const lineRev = Math.round(line.quantity * unitSale * 100) / 100;
                          const lineCost = calc?.lineTotalPen || 0;
                          const lineProfit = Math.round((lineRev - lineCost) * 100) / 100;
                          const isLoss = line.quantity > 0 && lineProfit < 0;
                          const isJustAdded = recentlyAddedId === line.product.id;
                          return (
                            <tr
                              key={line.product.id}
                              className={
                                isJustAdded
                                  ? 'bg-emerald-50/80 transition-colors'
                                  : isLoss
                                    ? 'bg-rose-50/40'
                                    : ''
                              }
                            >
                              <td className="px-2.5 py-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  {canEditSalePrice ? (
                                    <label
                                      className="group relative h-9 w-9 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0 overflow-hidden cursor-pointer hover:border-emerald-400"
                                      title={
                                        isDisplayableProductImage(line.product.imageUrl)
                                          ? 'Cambiar imagen del producto'
                                          : 'Agregar imagen al producto'
                                      }
                                    >
                                      {uploadingLineImageId === line.product.id ? (
                                        <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                                      ) : isDisplayableProductImage(line.product.imageUrl) ? (
                                        <>
                                          <img
                                            src={line.product.imageUrl}
                                            alt={line.product.name}
                                            className="h-full w-full object-cover"
                                          />
                                          <span className="absolute inset-0 bg-slate-950/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                                            <ImagePlus className="h-3.5 w-3.5 text-white" />
                                          </span>
                                        </>
                                      ) : (
                                        <ImagePlus className="h-4 w-4 text-emerald-600 group-hover:scale-110 transition" />
                                      )}
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp"
                                        onChange={(e) => void handleLineProductImage(line.product, e)}
                                        disabled={uploadingLineImageId === line.product.id}
                                        className="hidden"
                                      />
                                    </label>
                                  ) : isDisplayableProductImage(line.product.imageUrl) ? (
                                    <img
                                      src={line.product.imageUrl}
                                      alt={line.product.name}
                                      className="h-9 w-9 rounded-md border border-slate-200 object-cover shrink-0"
                                    />
                                  ) : (
                                    <div className="h-9 w-9 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0">
                                      <Package className="h-4 w-4 text-slate-400" />
                                    </div>
                                  )}
                                  <div className="min-w-0 flex-1">
                                    {canEditSalePrice ? (
                                      <input
                                        type="text"
                                        value={line.productName ?? line.product.name}
                                        onChange={(e) =>
                                          setLines((prev) =>
                                            prev.map((l, i) =>
                                              i === idx ? { ...l, productName: e.target.value } : l
                                            )
                                          )
                                        }
                                        onBlur={() =>
                                          setLines((prev) =>
                                            prev.map((l, i) =>
                                              i === idx
                                                ? {
                                                    ...l,
                                                    productName:
                                                      (l.productName ?? '').trim() || l.product.name,
                                                  }
                                                : l
                                            )
                                          )
                                        }
                                        className="w-full min-w-[140px] rounded border border-transparent bg-transparent px-1 py-0.5 font-medium text-slate-900 leading-tight hover:border-slate-300 focus:border-emerald-500 focus:bg-white focus:outline-none"
                                        title="Puedes editar el nombre aquí; se actualizará en todo el sistema al confirmar la compra."
                                      />
                                    ) : (
                                      <p className="font-medium text-slate-900 leading-tight">{line.product.name}</p>
                                    )}
                                    <div className="flex items-center gap-1.5 px-1">
                                      <p className="font-mono text-[10px] text-slate-500">
                                        {line.product.internalCode || 'SIN SKU'}
                                      </p>
                                      {recentlyAddedId === line.product.id && (
                                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-800">
                                          Agregado
                                        </span>
                                      )}
                                      {canEditSalePrice && !isDisplayableProductImage(line.product.imageUrl) && (
                                        <label className="text-[10px] font-medium text-emerald-700 hover:underline cursor-pointer">
                                          + Foto
                                          <input
                                            type="file"
                                            accept="image/png,image/jpeg,image/webp"
                                            onChange={(e) => void handleLineProductImage(line.product, e)}
                                            disabled={uploadingLineImageId === line.product.id}
                                            className="hidden"
                                          />
                                        </label>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-1.5 py-2 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0.01"
                                  value={line.quantity}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((l, i) =>
                                        i === idx ? { ...l, quantity: Number(e.target.value) || 0 } : l
                                      )
                                    )
                                  }
                                  className="w-14 rounded border border-slate-200 px-1.5 py-1 text-right font-mono text-xs"
                                />
                              </td>
                              <td className="px-1.5 py-2 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={line.unitInvoiceCostOriginal}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((l, i) =>
                                        i === idx
                                          ? { ...l, unitInvoiceCostOriginal: Number(e.target.value) || 0 }
                                          : l
                                      )
                                    )
                                  }
                                  className="w-18 rounded border border-slate-200 px-1.5 py-1 text-right font-mono text-xs"
                                />
                              </td>
                              <td className="px-1.5 py-2 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={unitSale}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((l, i) =>
                                        i === idx
                                          ? { ...l, salePricePen: Math.max(0, Number(e.target.value) || 0) }
                                          : l
                                      )
                                    )
                                  }
                                  className={`w-18 rounded border px-1.5 py-1 text-right font-mono text-xs font-semibold ${
                                    isLoss
                                      ? 'border-rose-300 bg-rose-50 text-rose-700'
                                      : 'border-emerald-200 bg-emerald-50/40 text-emerald-800'
                                  }`}
                                  title={
                                    canEditSalePrice
                                      ? 'Al confirmar la compra, si cambias este precio se actualizará también en el catálogo.'
                                      : 'Se guarda en la compra para calcular la ganancia estimada (no modifica el catálogo).'
                                  }
                                />
                              </td>
                              <td className="px-1.5 py-2 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                                S/ {lineCost.toFixed(2)}
                              </td>
                              <td
                                className={`px-1.5 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                                  isLoss ? 'text-rose-700' : 'text-emerald-700'
                                }`}
                              >
                                {lineProfit > 0 ? '+' : ''}S/ {lineProfit.toFixed(2)}
                              </td>
                              <td className="px-1.5 py-2 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLines((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-slate-400 hover:text-rose-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                        {lines.length === 0 && (
                          <tr>
                            <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-400">
                              Selecciona productos a la izquierda para calcular costos, inversión y ganancia estimada.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {lines.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          Inversión total
                        </p>
                        <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                          S/ {prorationPreview.totalLandedPen.toFixed(2)}
                        </p>
                        <p className="text-[10px] text-slate-500 tabular-nums">
                          Merc. {prorationPreview.subtotalGoodsPen.toFixed(2)} + G.{' '}
                          {prorationPreview.extraCostsTotalPen.toFixed(2)}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          Venta proyectada
                        </p>
                        <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                          S/ {prorationPreview.projectedSalesPen.toFixed(2)}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {prorationPreview.extraCostsTotalPen === 0
                            ? 'Sin gastos adicionales'
                            : 'Incluye flete/gastos'}
                        </p>
                      </div>
                      <div
                        className={`rounded-lg border px-3 py-2 ${
                          prorationPreview.estimatedProfitPen >= 0
                            ? 'border-emerald-200 bg-emerald-50/70'
                            : 'border-rose-200 bg-rose-50/70'
                        }`}
                      >
                        <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                          <TrendingUp className="h-3 w-3" />
                          Ganancia estimada
                        </p>
                        <p
                          className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                            prorationPreview.estimatedProfitPen >= 0
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                          }`}
                        >
                          {prorationPreview.estimatedProfitPen > 0 ? '+' : ''}S/{' '}
                          {prorationPreview.estimatedProfitPen.toFixed(2)}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {canEditSalePrice
                            ? 'Actualiza P. Venta en catálogo'
                            : 'Solo cálculo en compra'}
                        </p>
                      </div>
                      <div className="rounded-lg border border-sky-200 bg-sky-50/60 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-sky-700">
                          Margen / ROI
                        </p>
                        <p className="mt-0.5 font-mono text-sm font-bold text-sky-900 tabular-nums">
                          {prorationPreview.profitMarginPct.toFixed(1)}%
                        </p>
                        <p className="text-[10px] text-sky-700 tabular-nums">
                          ROI s/ inv.:{' '}
                          {prorationPreview.totalLandedPen > 0
                            ? (
                                (prorationPreview.estimatedProfitPen /
                                  prorationPreview.totalLandedPen) *
                                100
                              ).toFixed(1)
                            : '0.0'}
                          %
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Observaciones de compra o guía de remisión (opcional)..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs sm:max-w-md"
                />
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(lines.length > 0 || documentNumber.trim() !== '' || editingPurchase) && (
                    <button
                      type="button"
                      onClick={resetPurchaseForm}
                      disabled={busy}
                      className={`inline-flex items-center justify-center gap-1.5 ${radiusClass} border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50`}
                    >
                      {editingPurchase ? 'Cancelar edición' : 'Limpiar borrador'}
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={busy || lines.length === 0}
                    className={`inline-flex items-center justify-center gap-2 ${radiusClass} ${accent.primaryBtn} px-5 py-2.5 text-xs font-semibold transition disabled:opacity-50 cursor-pointer`}
                  >
                    <PackageCheck className="h-4 w-4" />
                    {busy
                      ? editingPurchase
                        ? 'Guardando cambios...'
                        : 'Procesando ingreso...'
                      : editingPurchase
                        ? 'Guardar Cambios en Compra'
                        : 'Confirmar Compra e Ingresar Stock'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Historial de compras */}
          <div className={`${radiusClass} border border-slate-200 bg-white p-5 shadow-sm`}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Historial de Compras ({visiblePurchases.length})
              </h3>
              <span className="font-mono text-xs text-slate-500">Costo promedio ponderado actualizado</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Código / Fecha</th>
                    <th className="px-3 py-2">Tipo · Documento</th>
                    <th className="px-3 py-2">Proveedor</th>
                    <th className="px-3 py-2">Sede · Almacén</th>
                    <th className="px-3 py-2 text-right">Mercadería</th>
                    <th className="px-3 py-2 text-right">Gastos Prorrat.</th>
                    <th className="px-3 py-2 text-right">Inversión S/</th>
                    <th className="px-3 py-2 text-right">Ganancia Est.</th>
                    <th className="px-3 py-2 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visiblePurchases.map((p) => {
                    const isVoided = p.status === 'anulada';
                    const fin = computePurchaseFinancials(p, productsById);
                    return (
                      <tr key={p.id} className={isVoided ? 'bg-rose-50/40 opacity-75' : 'hover:bg-slate-50/60'}>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <p className={`font-mono font-semibold ${isVoided ? 'line-through text-slate-500' : 'text-slate-900'}`}>
                              {p.code}
                            </p>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                isVoided
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {isVoided ? 'Anulada' : 'Confirmada'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">{formatTs(p.createdAt)}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium capitalize text-slate-800">
                            {p.purchaseType === 'nacional' ? 'Compra Nacional' : p.purchaseType} ·{' '}
                            {p.documentType.toUpperCase()}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {p.documentNumber} (S/ PEN)
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-800">{p.supplierName}</p>
                          <p className="font-mono text-[11px] text-slate-500">{p.supplierDocNumber}</p>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700">
                          {p.branchCode} · {p.warehouseCode}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          S/ {p.subtotalGoodsPen.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-amber-700 tabular-nums">
                          +S/ {p.extraCostsTotalPen.toFixed(2)}
                        </td>
                        <td className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${isVoided ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                          S/ {p.totalLandedPen.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <p
                            className={`font-mono font-semibold tabular-nums ${
                              isVoided
                                ? 'line-through text-slate-400'
                                : fin.gananciaEstimadaPen >= 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {fin.gananciaEstimadaPen > 0 ? '+' : ''}S/{' '}
                            {fin.gananciaEstimadaPen.toFixed(2)}
                          </p>
                          <p className="text-[10px] text-slate-500 tabular-nums">
                            {fin.margenPct.toFixed(1)}% mg.{fin.hasFallbackPrices ? '*' : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailPurchase(p)}
                              className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              Ver ítems
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadPurchasePdf(p)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                              title="Descargar PDF con detalle, inversión y ganancia"
                            >
                              <Download className="h-3 w-3" />
                              PDF
                            </button>
                            {!isVoided && canCreate && canVoid && (
                              <button
                                type="button"
                                onClick={() => startEditPurchase(p)}
                                className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-medium text-sky-700 hover:bg-sky-100 cursor-pointer"
                                title="Editar productos, cantidades, costos o agregar más"
                              >
                                <Pencil className="h-3 w-3" />
                                Editar
                              </button>
                            )}
                            {!isVoided && canVoid && (
                              <button
                                type="button"
                                onClick={() => openVoidModal(p)}
                                className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                                title="Anular compra y revertir stock"
                              >
                                <Ban className="h-3 w-3" />
                                Anular
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {visiblePurchases.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-xs text-slate-400">
                        Aún no hay compras registradas.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ÓRDENES DE COMPRA */}
      {tab === 'orders' && (
        <div className="space-y-6">
          {canCreate && (
            <form
              onSubmit={handleCreateOrder}
              className={`${radiusClass} border border-slate-200 bg-white p-5 shadow-sm space-y-4`}
            >
              <h3 className="text-sm font-semibold text-slate-900">Nueva Orden de Compra</h3>
              <div className="grid gap-3 md:grid-cols-3">
                <select
                  value={poSupplierId}
                  onChange={(e) => setPoSupplierId(e.target.value)}
                  required
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <option value="">Proveedor...</option>
                  {suppliers
                    .filter((s) => s.isActive)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.businessName}
                      </option>
                    ))}
                </select>

                <select
                  value={poBranchId}
                  onChange={(e) => {
                    setPoBranchId(e.target.value);
                    setPoWarehouseId('');
                  }}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  {allowedBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {b.name}
                    </option>
                  ))}
                </select>

                <select
                  value={poWarehouseId || poWarehouses[0]?.id || ''}
                  onChange={(e) => setPoWarehouseId(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  {poWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-4 lg:grid-cols-12">
                <div className="lg:col-span-5 space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        value={poSearch}
                        onChange={(e) => setPoSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void runPoProductServerSearch();
                          }
                        }}
                        placeholder="Buscar producto (Enter busca en servidor)..."
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 pr-8 text-xs"
                      />
                      {searchingPoProd && (
                        <Loader2 className="h-3.5 w-3.5 text-slate-400 animate-spin absolute right-2.5 top-2.5" />
                      )}
                    </div>
                    {canCreateProduct && (
                      <button
                        type="button"
                        onClick={() => openQuickProductModal('order')}
                        className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Nuevo
                      </button>
                    )}
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {poFilteredProducts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setPoItems((prev) => {
                            const ex = prev.find((i) => i.product.id === p.id);
                            if (ex) {
                              return prev.map((i) =>
                                i.product.id === p.id ? { ...i, quantity: i.quantity + 1 } : i
                              );
                            }
                            return [
                              ...prev,
                              { product: p, quantity: 10, estimatedUnitCostPen: p.purchasePrice },
                            ];
                          })
                        }
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-slate-50"
                      >
                        <span className="truncate font-medium text-slate-800">
                          {p.internalCode} · {p.name}
                        </span>
                        <Plus className="h-3.5 w-3.5 text-slate-500" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-7 space-y-2">
                  <div className="rounded-lg border border-slate-200 overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Ítem</th>
                          <th className="px-2 py-2 text-right">Cantidad</th>
                          <th className="px-2 py-2 text-right">Costo Est. S/</th>
                          <th className="px-2 py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {poItems.map((it, idx) => (
                          <tr key={it.product.id}>
                            <td className="px-3 py-2 font-medium">{it.product.name}</td>
                            <td className="px-2 py-2 text-right">
                              <input
                                type="number"
                                min="1"
                                value={it.quantity}
                                onChange={(e) =>
                                  setPoItems((prev) =>
                                    prev.map((x, i) =>
                                      i === idx ? { ...x, quantity: Number(e.target.value) || 0 } : x
                                    )
                                  )
                                }
                                className="w-16 rounded border border-slate-200 px-1.5 py-1 text-right font-mono"
                              />
                            </td>
                            <td className="px-2 py-2 text-right">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={it.estimatedUnitCostPen}
                                onChange={(e) =>
                                  setPoItems((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? { ...x, estimatedUnitCostPen: Number(e.target.value) || 0 }
                                        : x
                                    )
                                  )
                                }
                                className="w-20 rounded border border-slate-200 px-1.5 py-1 text-right font-mono"
                              />
                            </td>
                            <td className="px-2 py-2 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setPoItems((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-slate-400 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                        {poItems.length === 0 && (
                          <tr>
                            <td colSpan={4} className="p-6 text-center text-slate-400">
                              Agrega productos para emitir la orden de compra.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <input
                      value={poNotes}
                      onChange={(e) => setPoNotes(e.target.value)}
                      placeholder="Notas o plazo de entrega..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy || poItems.length === 0}
                      className={`shrink-0 ${radiusClass} ${accent.primaryBtn} px-4 py-2 text-xs font-semibold disabled:opacity-50`}
                    >
                      Emitir Orden
                    </button>
                  </div>
                </div>
              </div>
            </form>
          )}

          <div className={`${radiusClass} border border-slate-200 bg-white p-5 shadow-sm`}>
            <h3 className="mb-3 text-sm font-semibold text-slate-900">Órdenes Emitidas</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Código</th>
                    <th className="px-3 py-2">Proveedor</th>
                    <th className="px-3 py-2">Sede · Almacén</th>
                    <th className="px-3 py-2 text-right">Estimado</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchaseOrders.map((o) => (
                    <tr key={o.id}>
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">
                        {o.code}
                        <p className="font-sans text-[10px] font-normal text-slate-500">
                          {formatTs(o.createdAt)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">{o.supplierName}</td>
                      <td className="px-3 py-2.5 font-mono">
                        {o.branchCode} · {o.warehouseCode}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        S/ {o.totalEstimatedPen.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] uppercase">{o.status}</td>
                      <td className="px-3 py-2.5 text-right space-x-1.5">
                        {canAuthorize && o.status === 'pendiente' && user && profile && (
                          <button
                            type="button"
                            onClick={() =>
                              updatePurchaseOrderStatus({
                                actorUid: user.uid,
                                actorName: profile.fullName,
                                order: o,
                                status: 'aprobada',
                              })
                            }
                            className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                          >
                            Aprobar
                          </button>
                        )}
                        {canCreate && (o.status === 'aprobada' || o.status === 'pendiente') && (
                          <button
                            type="button"
                            onClick={() => applyOrderToPurchaseForm(o)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                          >
                            Recibir compra <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PROVEEDORES */}
      {tab === 'suppliers' && (
        <div className="grid gap-6 lg:grid-cols-12">
          {(canCreate || canEdit) && (
            <form
              onSubmit={handleSaveSupplier}
              className={`lg:col-span-4 ${radiusClass} border border-slate-200 bg-white p-5 shadow-sm space-y-3 h-fit`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingSupplier ? 'Editar Proveedor' : 'Nuevo Proveedor'}
                </h3>
                {editingSupplier && (
                  <button
                    type="button"
                    onClick={() => loadSupplierForm(null)}
                    className="text-xs text-slate-500 underline"
                  >
                    Cancelar
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <select
                  value={supDocType}
                  onChange={(e) => setSupDocType(e.target.value as SupplierDocType)}
                  className="rounded-lg border border-slate-200 px-2 py-2 text-xs"
                >
                  <option value="ruc">RUC</option>
                  <option value="dni">DNI</option>
                  <option value="extranjero">Tax ID / Ext.</option>
                </select>
                <input
                  value={supDocNum}
                  onChange={(e) => setSupDocNum(e.target.value)}
                  placeholder="N° Documento"
                  required
                  className="col-span-2 rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                />
              </div>

              <input
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                placeholder="Razón social / Proveedor"
                required
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <input
                value={supContact}
                onChange={(e) => setSupContact(e.target.value)}
                placeholder="Ejecutivo de contacto"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={supPhone}
                  onChange={(e) => setSupPhone(e.target.value)}
                  placeholder="Teléfono / WhatsApp"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
                <input
                  value={supEmail}
                  onChange={(e) => setSupEmail(e.target.value)}
                  placeholder="Correo electrónico"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <input
                value={supAddress}
                onChange={(e) => setSupAddress(e.target.value)}
                placeholder="Dirección fiscal o país de origen"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <input
                value={supTerms}
                onChange={(e) => setSupTerms(e.target.value)}
                placeholder="Condición de pago (Ej. Contado, Crédito 30d)"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={supActive}
                  onChange={(e) => setSupActive(e.target.checked)}
                />
                Proveedor activo
              </label>

              <button
                type="submit"
                disabled={busy}
                className={`w-full ${radiusClass} ${accent.primaryBtn} py-2.5 text-xs font-semibold`}
              >
                {editingSupplier ? 'Actualizar Proveedor' : 'Guardar Proveedor'}
              </button>
            </form>
          )}

          <div
            className={`${canCreate || canEdit ? 'lg:col-span-8' : 'lg:col-span-12'} ${radiusClass} border border-slate-200 bg-white p-5 shadow-sm`}
          >
            <h3 className="mb-3 text-sm font-semibold text-slate-900">Directorio de Proveedores</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Documento</th>
                    <th className="px-3 py-2">Razón Social</th>
                    <th className="px-3 py-2">Contacto · Condición</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2 text-right">Editar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-2.5 font-mono">
                        {s.documentType.toUpperCase()} {s.documentNumber}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-slate-900">{s.businessName}</p>
                        <p className="text-[11px] text-slate-500">{s.address || '—'}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="text-slate-700">
                          {s.contactName || '—'} · {s.phone || '—'}
                        </p>
                        <p className="text-[11px] text-slate-500">{s.paymentTerms}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={s.isActive ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                          {s.isActive ? 'Activo' : 'Inactivo'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => loadSupplierForm(s)}
                            className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Editar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {suppliers.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-400">
                        Registra tu primer proveedor para emitir compras.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DEVOLUCIONES A PROVEEDOR */}
      {tab === 'returns' && (
        <div className="space-y-6">
          {canCreate && (
            <form
              onSubmit={handleCreateReturn}
              className={`${radiusClass} border border-slate-200 bg-white p-5 shadow-sm space-y-4`}
            >
              <h3 className="text-sm font-semibold text-slate-900">
                Registrar Devolución de Mercadería a Proveedor
              </h3>
              <select
                value={retPurchaseId}
                onChange={(e) => {
                  setRetPurchaseId(e.target.value);
                  setRetQuantities({});
                }}
                required
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              >
                <option value="">Selecciona la compra de origen...</option>
                {visiblePurchases
                  .filter((p) => p.status !== 'anulada')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.supplierName} ({p.warehouseCode} · S/ {p.totalLandedPen.toFixed(2)})
                    </option>
                  ))}
              </select>

              {selectedReturnPurchase && (
                <div className="space-y-3">
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Producto</th>
                          <th className="px-3 py-2 text-right">Cant. Comprada</th>
                          <th className="px-3 py-2 text-right">Costo Aterrizado S/</th>
                          <th className="px-3 py-2 text-right">Cant. a Devolver</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedReturnPurchase.items.map((it) => (
                          <tr key={it.productId}>
                            <td className="px-3 py-2">
                              <span className="font-mono text-slate-500">{it.productCode}</span> ·{' '}
                              {it.productName}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{it.quantity}</td>
                            <td className="px-3 py-2 text-right font-mono">
                              S/ {it.landedUnitCostPen.toFixed(2)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="number"
                                min="0"
                                max={it.quantity}
                                step="0.01"
                                value={retQuantities[it.productId] || ''}
                                onChange={(e) =>
                                  setRetQuantities((prev) => ({
                                    ...prev,
                                    [it.productId]: Math.min(
                                      it.quantity,
                                      Math.max(0, Number(e.target.value) || 0)
                                    ),
                                  }))
                                }
                                placeholder="0"
                                className="w-20 rounded border border-slate-200 px-2 py-1 text-right font-mono"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <input
                      value={retReason}
                      onChange={(e) => setRetReason(e.target.value)}
                      required
                      placeholder="Motivo de devolución (ej. falla de fábrica, mercadería trocada)..."
                      className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className={`${radiusClass} bg-rose-700 px-5 py-2 text-xs font-semibold text-white hover:bg-rose-600`}
                    >
                      Confirmar Devolución y Descontar Stock
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}

          <div className={`${radiusClass} border border-slate-200 bg-white p-5 shadow-sm`}>
            <h3 className="mb-3 text-sm font-semibold text-slate-900">Historial de Devoluciones</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Código</th>
                    <th className="px-3 py-2">Compra · Proveedor</th>
                    <th className="px-3 py-2">Sede · Almacén</th>
                    <th className="px-3 py-2">Motivo</th>
                    <th className="px-3 py-2 text-right">Total S/</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {supplierReturns.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2.5 font-mono font-semibold">{r.code}</td>
                      <td className="px-3 py-2.5">
                        {r.purchaseCode} · {r.supplierName}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {r.branchCode} · {r.warehouseCode}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{r.reason}</td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-rose-700">
                        S/ {r.totalPen.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                  {supplierReturns.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-400">
                        No se han registrado devoluciones a proveedores.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal detalle de compra prorrateada */}
      {detailPurchase && (() => {
        const fin = computePurchaseFinancials(detailPurchase, productsById);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
            <div className={`${radiusClass} w-full max-w-4xl bg-white p-6 shadow-xl space-y-4 max-h-[92vh] overflow-y-auto`}>
              <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-mono text-xs text-slate-500">
                      {detailPurchase.code} · {detailPurchase.documentType.toUpperCase()}{' '}
                      {detailPurchase.documentNumber}
                    </p>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        detailPurchase.status === 'anulada'
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {detailPurchase.status === 'anulada' ? 'Anulada' : 'Confirmada'}
                    </span>
                  </div>
                  <h4 className="text-lg font-semibold text-slate-900">
                    {detailPurchase.supplierName}
                  </h4>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadPurchasePdf(detailPurchase)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Descargar PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailPurchase(null)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {detailPurchase.status === 'anulada' && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 space-y-0.5">
                  <p className="font-semibold flex items-center gap-1.5">
                    <Ban className="h-3.5 w-3.5" />
                    Compra anulada — Stock y costo promedio revertidos en {detailPurchase.warehouseCode}
                  </p>
                  <p>
                    Motivo: {detailPurchase.voidReason || 'Sin detalle'}{' '}
                    {detailPurchase.voidedByName ? `· Por ${detailPurchase.voidedByName}` : ''}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Inversión Total
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                    S/ {fin.inversionPen.toFixed(2)}
                  </p>
                  <p className="text-[10px] text-slate-500 tabular-nums">
                    Merc. S/ {detailPurchase.subtotalGoodsPen.toFixed(2)} + G. S/{' '}
                    {detailPurchase.extraCostsTotalPen.toFixed(2)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Venta Proyectada
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                    S/ {fin.ventaProyectadaPen.toFixed(2)}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {fin.totalQty} und. × P. Venta
                  </p>
                </div>
                <div
                  className={`rounded-lg border p-3 ${
                    fin.gananciaEstimadaPen >= 0
                      ? 'border-emerald-200 bg-emerald-50/70'
                      : 'border-rose-200 bg-rose-50/70'
                  }`}
                >
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                    Ganancia Estimada
                  </p>
                  <p
                    className={`mt-1 font-mono text-base font-bold tabular-nums ${
                      fin.gananciaEstimadaPen >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {fin.gananciaEstimadaPen > 0 ? '+' : ''}S/ {fin.gananciaEstimadaPen.toFixed(2)}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {fin.gananciaEstimadaPen >= 0 ? 'Utilidad bruta est.' : 'Pérdida estimada'}
                  </p>
                </div>
                <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-sky-700">
                    Margen / ROI
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-sky-900 tabular-nums">
                    {fin.margenPct.toFixed(1)}%
                  </p>
                  <p className="text-[10px] text-sky-700 tabular-nums">
                    ROI s/ inv.: {fin.roiPct.toFixed(1)}%
                  </p>
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Producto</th>
                      <th className="px-2 py-2 text-right">Cant.</th>
                      <th className="px-2 py-2 text-right">Costo Compra</th>
                      <th className="px-2 py-2 text-right">P. Venta</th>
                      <th className="px-2 py-2 text-right">Inversión</th>
                      <th className="px-2 py-2 text-right">Ganancia</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fin.rows.map((row) => (
                      <tr key={row.item.productId}>
                        <td className="px-3 py-2">
                          <span className="font-mono text-slate-500">{row.item.productCode}</span> ·{' '}
                          {row.item.productName}
                        </td>
                        <td className="px-2 py-2 text-right font-mono">{row.item.quantity}</td>
                        <td className="px-2 py-2 text-right font-mono">
                          {row.item.unitInvoiceCostOriginal.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          S/ {row.salePricePen.toFixed(2)}
                          {row.usedFallbackPrice ? '*' : ''}
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-medium">
                          S/ {row.item.lineTotalPen.toFixed(2)}
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-semibold ${
                            row.lineProfitPen >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {row.lineProfitPen > 0 ? '+' : ''}S/ {row.lineProfitPen.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {fin.hasFallbackPrices && (
                <p className="text-[11px] italic text-slate-500">
                  * Esta compra se registró antes de guardar el precio de venta por línea; se calcula usando el precio de venta actual del catálogo.
                </p>
              )}

              {detailPurchase.extraCosts.length > 0 && (
                <div className="text-xs text-slate-600">
                  <span className="font-medium text-slate-800">Desglose gastos:</span>{' '}
                  {detailPurchase.extraCosts
                    .map((c) => `${c.label}: S/ ${c.amountPen.toFixed(2)}`)
                    .join(' · ')}
                </div>
              )}

              {detailPurchase.status !== 'anulada' && canVoid && (
                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-3">
                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => startEditPurchase(detailPurchase)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Editar compra y productos
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openVoidModal(detailPurchase)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Anular compra y revertir stock
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Modal confirmar anulación de compra */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
          <div className={`${radiusClass} w-full max-w-lg bg-white p-6 shadow-xl space-y-4`}>
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="text-base font-semibold text-slate-900">
                    Anular Compra {voidTarget.code}
                  </h4>
                  <p className="text-xs text-slate-500">
                    {voidTarget.supplierName} · S/ {voidTarget.totalLandedPen.toFixed(2)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 leading-relaxed">
              Esta acción descontará las {voidTarget.items.reduce((a, i) => a + i.quantity, 0)} unidades
              ingresadas en el almacén <strong>{voidTarget.warehouseCode}</strong>, recalculará el costo
              promedio, registrará la salida en Kárdex y reabrirá la orden asociada si corresponde.
            </div>

            {voidError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {voidError}
              </div>
            )}

            <form onSubmit={handleConfirmVoidPurchase} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Motivo obligatorio de anulación *
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={4}
                  maxLength={240}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="Ej. Comprobante duplicado, error de cantidades ingresadas o factura anulada por el proveedor..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setVoidTarget(null)}
                  disabled={voidBusy}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={voidBusy || voidReason.trim().length < 4}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
                >
                  <Ban className="h-3.5 w-3.5" />
                  {voidBusy ? 'Revirtiendo stock...' : 'Confirmar Anulación'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal rápido: Registrar producto nuevo directo en la compra */}
      {quickProdModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 overflow-y-auto">
          <div className={`${radiusClass} w-full max-w-xl bg-white p-6 shadow-xl my-8 space-y-4`}>
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h4 className="text-base font-semibold text-slate-900">
                  Registrar Producto Nuevo en Compra
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Se guardará y se agregará automáticamente a la lista con la cantidad y precios indicados para ingresar a{' '}
                  <strong className="text-slate-700">
                    {qpEffectiveBranch?.name || qpEffectiveBranch?.code || 'la sede'}
                  </strong>
                  {qpEffectiveWarehouse ? ` (${qpEffectiveWarehouse.code})` : ''}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickProdModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {qpError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {qpError}
              </div>
            )}

            <form onSubmit={handleSaveQuickProduct} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Nombre del producto *
                </label>
                <input
                  type="text"
                  required
                  value={qpName}
                  onChange={(e) => setQpName(e.target.value)}
                  placeholder="Ej. Hervidor Eléctrico Acero 1.8L"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Código interno / SKU (opcional)
                  </label>
                  <input
                    type="text"
                    value={qpSku}
                    onChange={(e) => setQpSku(e.target.value.toUpperCase())}
                    placeholder="Opcional — déjalo vacío si no usa SKU"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Código de barras (opcional)
                  </label>
                  <input
                    type="text"
                    value={qpBarcode}
                    onChange={(e) => setQpBarcode(e.target.value)}
                    placeholder="7751234567890"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Categoría</label>
                  <select
                    value={qpCatId}
                    onChange={(e) => setQpCatId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  >
                    <option value="">Sin categoría</option>
                    {categories
                      .filter((c) => c.isActive)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Marca</label>
                  <select
                    value={qpBrandId}
                    onChange={(e) => setQpBrandId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  >
                    <option value="">Sin marca</option>
                    {brands
                      .filter((b) => b.isActive)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Unidad</label>
                  <select
                    value={qpUnit}
                    onChange={(e) => setQpUnit(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  >
                    {UNIT_OF_MEASURE_OPTIONS.map((u) => (
                      <option key={u.code} value={u.code}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <label className="block font-medium text-slate-700 mb-2">
                  Imagen del producto desde el equipo (opcional)
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  {isDisplayableProductImage(qpImageUrl) ? (
                    <img
                      src={qpImageUrl}
                      alt={qpName || 'Vista previa'}
                      className="h-12 w-12 rounded-md border border-slate-200 object-cover bg-white shrink-0"
                    />
                  ) : (
                    <div className="h-12 w-12 rounded-md border border-slate-200 bg-white flex items-center justify-center shrink-0">
                      <Package className="h-5 w-5 text-slate-400" />
                    </div>
                  )}
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <ImagePlus className="h-3.5 w-3.5" />
                    {qpImageBusy ? 'Procesando...' : 'Elegir imagen...'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleQuickProductImage}
                      disabled={qpImageBusy}
                      className="hidden"
                    />
                  </label>
                  {qpImageUrl && (
                    <button
                      type="button"
                      onClick={() => setQpImageUrl('')}
                      className="text-xs text-rose-600 hover:underline"
                    >
                      Quitar
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Stock inicial / Cant. *
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={qpQty}
                    onChange={(e) => setQpQty(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs"
                    title="Unidades que ingresarán al almacén al confirmar la compra"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Costo S/ *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={qpPurchasePrice}
                    onChange={(e) => setQpPurchasePrice(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">P. Venta S/ *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={qpSalePrice}
                    onChange={(e) => setQpSalePrice(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Stock mín.</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={qpMinStock}
                    onChange={(e) => setQpMinStock(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-sky-200 bg-sky-50/50 p-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Sede destino *
                  </label>
                  <select
                    value={qpEffectiveBranch?.id || ''}
                    onChange={(e) => {
                      setQpBranchId(e.target.value);
                      setQpWarehouseId('');
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    {allowedBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name || b.code}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Almacén de ingreso *
                  </label>
                  <select
                    value={qpEffectiveWarehouse?.id || ''}
                    onChange={(e) => setQpWarehouseId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    {qpBranchWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setQuickProdModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={qpBusy || qpImageBusy}
                  className={`rounded-lg px-4 py-2 text-xs font-semibold ${accent.primaryBtn} disabled:opacity-50`}
                >
                  {qpBusy ? 'Guardando...' : 'Guardar Producto y Agregar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
