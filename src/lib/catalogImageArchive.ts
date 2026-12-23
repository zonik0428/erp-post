import JSZip from 'jszip';
import {
  collection,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from './firebase.ts';
import { handleFirestoreError, OperationType } from './firestoreErrors.ts';
import {
  isSafeStoredMediaPath,
  uploadImageAsset,
} from './imageUtils.ts';
import {
  markPosCatalogCacheStale,
  upsertProductsInAllCachedCatalogs,
} from './posCatalogCache.ts';
import {
  bumpCatalogVersionSeal,
  fetchAllBranchBalancesForCache,
  fetchAllScopeProductsForCache,
  normalizeSafeImageUrl,
} from '../services/erpStage3Service.ts';
import { recordAuditLog } from '../services/erpStage1Service.ts';
import type {
  Branch,
  Brand,
  Category,
  Product,
} from '../types/erp.ts';

export const CATALOG_ARCHIVE_VERSION = 1;

export interface CatalogArchiveProduct {
  id: string;
  internalCode: string;
  barcode: string;
  name: string;
  description: string;
  categoryId: string;
  categoryName: string;
  subCategoryName: string;
  brandId: string;
  brandName: string;
  unitOfMeasure: string;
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
  imageUrl: string;
  /** Ruta relativa dentro del ZIP, ej. "images/PROD-0001.webp" */
  imagePath: string;
  /** Stock informativo por sede (para catálogos externos de vendedores) */
  stockByBranch?: Record<string, number>;
  totalStock?: number;
}

export interface CatalogArchiveManifest {
  format: 'erp_catalog_with_images';
  version: number;
  exportedAt: string;
  companyName: string;
  totalProducts: number;
  totalImagesBundled: number;
  categories: { id: string; name: string; parentId: string; parentName: string; isActive: boolean }[];
  brands: { id: string; name: string; isActive: boolean }[];
  products: CatalogArchiveProduct[];
}

export interface CatalogExportProgress {
  phase: 'reading_products' | 'reading_stock' | 'downloading_images' | 'building_zip' | 'done';
  label: string;
  current: number;
  total: number;
  imagesBundled: number;
  imagesExternal: number;
  imagesFailed: number;
}

export interface CatalogExportResult {
  fileName: string;
  totalProducts: number;
  imagesBundled: number;
  imagesExternal: number;
  imagesFailed: number;
  zipSizeBytes: number;
}

export type CatalogImportMode = 'upsert_all' | 'only_new' | 'only_images';

export interface ParsedCatalogArchive {
  fileName: string;
  sourceType: 'zip' | 'json';
  manifest: CatalogArchiveManifest;
  zipInstance: JSZip | null;
  totalProducts: number;
  withEmbeddedImageCount: number;
  withExternalImageCount: number;
  newCount: number;
  existingCount: number;
  existingWithMissingImageCount: number;
}

export interface CatalogImportProgress {
  phase: 'preparing' | 'importing' | 'done';
  label: string;
  processed: number;
  total: number;
  created: number;
  updated: number;
  imagesUploaded: number;
  skipped: number;
  failed: number;
}

export interface CatalogImportError {
  sku: string;
  name: string;
  message: string;
}

export interface CatalogImportResult {
  processed: number;
  created: number;
  updated: number;
  imagesUploaded: number;
  skipped: number;
  paused: boolean;
  errors: CatalogImportError[];
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
  return cleaned || `item_${Date.now().toString(36)}`;
}

function sanitizeSku(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 48);
  return cleaned.length >= 2 ? cleaned : '';
}

function sanitizeFileStem(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

function truncate(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, max);
}

function nonNegNumber(val: unknown, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 1000) / 1000;
}

function nonNegInt(val: unknown, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.trunc(num);
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function mimeToExtension(mime: string): 'webp' | 'jpg' | 'png' {
  const m = mime.toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  return 'webp';
}

function extensionToMime(ext: string): string {
  const e = ext.toLowerCase();
  if (e === 'png') return 'image/png';
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  return 'image/webp';
}

function decodeDataUrlToBytes(dataUrl: string): { bytes: Uint8Array; ext: 'webp' | 'jpg' | 'png' } | null {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const ext = mimeToExtension(match[1]);
  const bin = atob(match[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return { bytes, ext };
}

function guessExtFromPath(rawPath: string, fallbackMime = ''): 'webp' | 'jpg' | 'png' {
  const clean = rawPath.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'png';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'jpg';
  if (clean.endsWith('.webp')) return 'webp';
  return mimeToExtension(fallbackMime);
}

function csvEscape(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvContent(products: CatalogArchiveProduct[]): string {
  const headers = [
    'id',
    'sku',
    'codigo_barras',
    'nombre',
    'descripcion',
    'categoria',
    'subcategoria',
    'marca',
    'unidad',
    'precio_compra',
    'precio_venta',
    'precio_mayor',
    'stock_total',
    'stock_minimo',
    'alcance',
    'sede_exclusiva',
    'activo',
    'imagen_archivo',
    'imagen_url',
  ];
  const lines = [headers.join(',')];
  for (const p of products) {
    lines.push(
      [
        p.id,
        p.internalCode,
        p.barcode,
        p.name,
        p.description,
        p.categoryName,
        p.subCategoryName,
        p.brandName,
        p.unitOfMeasure,
        p.purchasePrice,
        p.salePrice,
        p.wholesalePrice,
        p.totalStock ?? 0,
        p.minStockDefault,
        p.isGlobal ? 'GLOBAL' : 'SEDE',
        p.exclusiveBranchCode,
        p.isActive ? 'SI' : 'NO',
        p.imagePath,
        p.imageUrl.startsWith('data:') ? '' : p.imageUrl,
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

async function fetchImageBytesForExport(
  imageUrl: string
): Promise<{ bytes: Uint8Array; ext: 'webp' | 'jpg' | 'png' } | { status: 'external' | 'failed' }> {
  const trimmed = (imageUrl || '').trim();
  if (!trimmed) return { status: 'failed' };

  if (trimmed.startsWith('data:image/')) {
    const decoded = decodeDataUrlToBytes(trimmed);
    return decoded ?? { status: 'failed' };
  }

  const isLocalMedia = isSafeStoredMediaPath(trimmed);
  const isRemote = /^https?:\/\//i.test(trimmed);
  if (!isLocalMedia && !isRemote) {
    return { status: 'failed' };
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), isLocalMedia ? 10000 : 6000);
    try {
      const resp = await fetch(trimmed, {
        signal: controller.signal,
        credentials: isLocalMedia ? 'same-origin' : 'omit',
      });
      if (!resp.ok) {
        return isRemote ? { status: 'external' } : { status: 'failed' };
      }
      const contentType = resp.headers.get('content-type') || '';
      if (contentType && !contentType.toLowerCase().startsWith('image/')) {
        return isRemote ? { status: 'external' } : { status: 'failed' };
      }
      const buf = new Uint8Array(await resp.arrayBuffer());
      if (buf.length === 0) {
        return isRemote ? { status: 'external' } : { status: 'failed' };
      }
      return { bytes: buf, ext: guessExtFromPath(trimmed, contentType) };
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return isRemote ? { status: 'external' } : { status: 'failed' };
  }
}

export async function exportProductsWithImagesZip(params: {
  isAdminUser: boolean;
  branchScope: string[];
  branches: Branch[];
  categories: Category[];
  brands: Brand[];
  companyName: string;
  activeOnly: boolean;
  includeStock: boolean;
  onProgress?: (progress: CatalogExportProgress) => void;
}): Promise<CatalogExportResult> {
  params.onProgress?.({
    phase: 'reading_products',
    label: 'Leyendo todo el catálogo de productos...',
    current: 0,
    total: 0,
    imagesBundled: 0,
    imagesExternal: 0,
    imagesFailed: 0,
  });

  const { products: allFetched } = await fetchAllScopeProductsForCache({
    isAdminUser: params.isAdminUser,
    branchScope: params.branchScope,
    maxProducts: 20000,
  });

  const products = params.activeOnly ? allFetched.filter((p) => p.isActive) : allFetched;
  if (products.length === 0) {
    throw new Error('No hay productos para exportar con el filtro seleccionado.');
  }

  const stockByProductBranch = new Map<string, Record<string, number>>();
  if (params.includeStock && params.branches.length > 0) {
    params.onProgress?.({
      phase: 'reading_stock',
      label: 'Consultando stock disponible por sede...',
      current: 0,
      total: params.branches.length,
      imagesBundled: 0,
      imagesExternal: 0,
      imagesFailed: 0,
    });

    for (let i = 0; i < params.branches.length; i++) {
      const br = params.branches[i];
      params.onProgress?.({
        phase: 'reading_stock',
        label: `Consultando stock de ${br.name || br.code}...`,
        current: i + 1,
        total: params.branches.length,
        imagesBundled: 0,
        imagesExternal: 0,
        imagesFailed: 0,
      });
      try {
        const balances = await fetchAllBranchBalancesForCache({ branchCode: br.code });
        for (const bal of balances) {
          const prev = stockByProductBranch.get(bal.productId) ?? {};
          const nextQty = (prev[br.code] ?? 0) + (Number(bal.quantity) || 0);
          prev[br.code] = Math.round(nextQty * 1000) / 1000;
          stockByProductBranch.set(bal.productId, prev);
        }
      } catch {
        // Continuar sin bloquear si una sede no tiene permisos de lectura
      }
    }
  }

  const zip = new JSZip();
  const imagesFolder = zip.folder('images');
  const usedNames = new Set<string>();
  const archiveProducts: CatalogArchiveProduct[] = new Array(products.length);

  let completed = 0;
  let imagesBundled = 0;
  let imagesExternal = 0;
  let imagesFailed = 0;

  const makeUniqueImageFileName = (prod: Product, index: number, ext: string): string => {
    const base =
      sanitizeFileStem(prod.internalCode) ||
      sanitizeFileStem(prod.barcode) ||
      sanitizeFileStem(prod.id) ||
      `prod_${index + 1}`;
    let candidate = `${base}.${ext}`;
    let n = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${base}_${n}.${ext}`;
      n++;
    }
    usedNames.add(candidate.toLowerCase());
    return candidate;
  };

  let cursor = 0;
  const concurrency = 6;
  const workers = Array.from({ length: Math.min(concurrency, products.length) }, async () => {
    while (cursor < products.length) {
      const idx = cursor++;
      const prod = products[idx];
      let imagePath = '';
      const rawImage = (prod.imageUrl || '').trim();

      if (rawImage && imagesFolder) {
        const imgRes = await fetchImageBytesForExport(rawImage);
        if ('bytes' in imgRes) {
          const fileName = makeUniqueImageFileName(prod, idx, imgRes.ext);
          imagePath = `images/${fileName}`;
          imagesFolder.file(fileName, imgRes.bytes, { compression: 'STORE' });
          imagesBundled++;
        } else if (imgRes.status === 'external') {
          imagesExternal++;
        } else {
          imagesFailed++;
        }
      }

      const branchMap = params.includeStock ? stockByProductBranch.get(prod.id) : undefined;
      const totalStock = branchMap
        ? Math.round(Object.values(branchMap).reduce((sum, v) => sum + v, 0) * 1000) / 1000
        : undefined;

      archiveProducts[idx] = {
        id: prod.id,
        internalCode: prod.internalCode || '',
        barcode: prod.barcode || '',
        name: prod.name || '',
        description: prod.description || '',
        categoryId: prod.categoryId || '',
        categoryName: prod.categoryName || 'Sin categoría',
        subCategoryName: prod.subCategoryName || '',
        brandId: prod.brandId || '',
        brandName: prod.brandName || 'Genérico',
        unitOfMeasure: prod.unitOfMeasure || 'UND',
        purchasePrice: Number(prod.purchasePrice) || 0,
        averageCost: Number(prod.averageCost) || 0,
        salePrice: Number(prod.salePrice) || 0,
        wholesalePrice: Number(prod.wholesalePrice) || 0,
        extraPrices: prod.extraPrices || {},
        variantsSummary: Array.isArray(prod.variantsSummary) ? prod.variantsSummary : [],
        minStockDefault: Number(prod.minStockDefault) || 0,
        isGlobal: Boolean(prod.isGlobal),
        exclusiveBranchCode: prod.exclusiveBranchCode || '',
        isActive: Boolean(prod.isActive),
        isPosFavorite: prod.isPosFavorite,
        // Evitar duplicar base64 pesado dentro del JSON si ya se guardó como archivo en images/
        imageUrl: imagePath && rawImage.startsWith('data:') ? '' : rawImage,
        imagePath,
        ...(branchMap ? { stockByBranch: branchMap, totalStock } : {}),
      };

      completed++;
      if (completed % 5 === 0 || completed === products.length) {
        params.onProgress?.({
          phase: 'downloading_images',
          label: `Empaquetando productos e imágenes (${completed.toLocaleString('es-PE')} / ${products.length.toLocaleString('es-PE')})...`,
          current: completed,
          total: products.length,
          imagesBundled,
          imagesExternal,
          imagesFailed,
        });
      }
    }
  });

  await Promise.all(workers);

  const manifest: CatalogArchiveManifest = {
    format: 'erp_catalog_with_images',
    version: CATALOG_ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(),
    companyName: params.companyName || 'Catálogo',
    totalProducts: archiveProducts.length,
    totalImagesBundled: imagesBundled,
    categories: params.categories.map((c) => ({
      id: c.id,
      name: c.name,
      parentId: c.parentId || '',
      parentName: c.parentName || '',
      isActive: c.isActive,
    })),
    brands: params.brands.map((b) => ({
      id: b.id,
      name: b.name,
      isActive: b.isActive,
    })),
    products: archiveProducts,
  };

  params.onProgress?.({
    phase: 'building_zip',
    label: 'Comprimiendo archivo ZIP listo para descargar...',
    current: archiveProducts.length,
    total: archiveProducts.length,
    imagesBundled,
    imagesExternal,
    imagesFailed,
  });

  zip.file('catalogo.json', JSON.stringify(manifest, null, 2), { compression: 'DEFLATE' });
  zip.file('productos.csv', buildCsvContent(archiveProducts), { compression: 'DEFLATE' });
  zip.file(
    'LEEME.txt',
    [
      'PAQUETE DE CATÁLOGO DE PRODUCTOS CON IMÁGENES',
      '=============================================',
      `Exportado el: ${new Date().toLocaleString('es-PE')}`,
      `Total de productos: ${archiveProducts.length}`,
      `Imágenes incluidas en carpeta images/: ${imagesBundled}`,
      imagesExternal > 0 ? `Imágenes externas (solo enlace URL): ${imagesExternal}` : '',
      imagesFailed > 0 ? `Imágenes no descargables: ${imagesFailed}` : '',
      '',
      'ARCHIVOS INCLUIDOS:',
      '- catalogo.json : Lista completa de productos, categorías, marcas, precios y stock.',
      '                  Cada producto indica su foto en "imagePath" (ej. images/PROD-0001.webp).',
      '- productos.csv : Tabla compatible con Excel / Google Sheets.',
      '- images/       : Carpeta con todas las fotos de los productos.',
      '',
      'USO:',
      '- Puedes importar este archivo .zip completo directamente en el ERP',
      '  (Productos -> Catálogo con Imágenes -> Importar ZIP).',
      '- También puedes usar catalogo.json + la carpeta images/ para publicar',
      '  un catálogo web ligero para vendedores sin consumir lecturas de Firebase.',
    ]
      .filter((line, idx, arr) => line !== '' || arr[idx - 1] !== '')
      .join('\r\n'),
    { compression: 'DEFLATE' }
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 3 },
  });

  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `catalogo_con_imagenes_${stamp}.zip`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);

  params.onProgress?.({
    phase: 'done',
    label: 'Descarga completada.',
    current: archiveProducts.length,
    total: archiveProducts.length,
    imagesBundled,
    imagesExternal,
    imagesFailed,
  });

  return {
    fileName,
    totalProducts: archiveProducts.length,
    imagesBundled,
    imagesExternal,
    imagesFailed,
    zipSizeBytes: blob.size,
  };
}

function normalizeLookupName(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function findMatchingExistingProduct(
  entry: CatalogArchiveProduct,
  byId: Map<string, Product>,
  bySku: Map<string, Product>,
  byBarcode: Map<string, Product>,
  byName: Map<string, Product>
): Product | undefined {
  if (entry.id && byId.has(entry.id)) return byId.get(entry.id);
  const sku = sanitizeSku(entry.internalCode || '');
  if (sku && bySku.has(sku)) return bySku.get(sku);
  const bc = (entry.barcode || '').trim();
  if (bc && byBarcode.has(bc)) return byBarcode.get(bc);
  const nm = normalizeLookupName(entry.name || '');
  if (nm && byName.has(nm)) return byName.get(nm);
  return undefined;
}

function buildExistingIndexes(existing: Product[]) {
  const byId = new Map<string, Product>();
  const bySku = new Map<string, Product>();
  const byBarcode = new Map<string, Product>();
  const byName = new Map<string, Product>();

  for (const p of existing) {
    byId.set(p.id, p);
    const sku = sanitizeSku(p.internalCode || '');
    if (sku && !bySku.has(sku)) bySku.set(sku, p);
    const bc = (p.barcode || '').trim();
    if (bc && !byBarcode.has(bc)) byBarcode.set(bc, p);
    const nm = normalizeLookupName(p.name || '');
    if (nm && !byName.has(nm)) byName.set(nm, p);
  }

  return { byId, bySku, byBarcode, byName };
}

function validateAndNormalizeManifest(raw: unknown): CatalogArchiveManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('El archivo no tiene un formato JSON válido de catálogo.');
  }
  const obj = raw as Record<string, unknown>;
  const rawProducts = Array.isArray(obj.products) ? obj.products : null;
  if (!rawProducts || rawProducts.length === 0) {
    throw new Error('El archivo no contiene productos para importar.');
  }

  const products: CatalogArchiveProduct[] = rawProducts
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: typeof item.id === 'string' ? item.id.trim() : '',
      internalCode: typeof item.internalCode === 'string' ? item.internalCode : '',
      barcode: typeof item.barcode === 'string' ? item.barcode : '',
      name: typeof item.name === 'string' ? item.name : '',
      description: typeof item.description === 'string' ? item.description : '',
      categoryId: typeof item.categoryId === 'string' ? item.categoryId : '',
      categoryName: typeof item.categoryName === 'string' ? item.categoryName : 'Sin categoría',
      subCategoryName: typeof item.subCategoryName === 'string' ? item.subCategoryName : '',
      brandId: typeof item.brandId === 'string' ? item.brandId : '',
      brandName: typeof item.brandName === 'string' ? item.brandName : 'Genérico',
      unitOfMeasure: typeof item.unitOfMeasure === 'string' && item.unitOfMeasure.trim() ? item.unitOfMeasure : 'UND',
      purchasePrice: nonNegNumber(item.purchasePrice, 0),
      averageCost: nonNegNumber(item.averageCost, nonNegNumber(item.purchasePrice, 0)),
      salePrice: nonNegNumber(item.salePrice, 0),
      wholesalePrice: nonNegNumber(item.wholesalePrice, 0),
      extraPrices:
        item.extraPrices && typeof item.extraPrices === 'object' && !Array.isArray(item.extraPrices)
          ? (item.extraPrices as Record<string, number>)
          : {},
      variantsSummary: Array.isArray(item.variantsSummary)
        ? item.variantsSummary.filter((v): v is string => typeof v === 'string')
        : [],
      minStockDefault: nonNegInt(item.minStockDefault, 0),
      isGlobal: typeof item.isGlobal === 'boolean' ? item.isGlobal : true,
      exclusiveBranchCode: typeof item.exclusiveBranchCode === 'string' ? item.exclusiveBranchCode : '',
      isActive: typeof item.isActive === 'boolean' ? item.isActive : true,
      isPosFavorite: typeof item.isPosFavorite === 'boolean' ? item.isPosFavorite : undefined,
      imageUrl: typeof item.imageUrl === 'string' ? item.imageUrl : '',
      imagePath: typeof item.imagePath === 'string' ? item.imagePath.replace(/^\/+/, '') : '',
    }))
    .filter((p) => p.name.trim().length >= 2);

  if (products.length === 0) {
    throw new Error('Ningún producto del archivo tiene un nombre válido (mínimo 2 caracteres).');
  }

  const categories = Array.isArray(obj.categories)
    ? obj.categories
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object' && typeof c.name === 'string'))
        .map((c) => ({
          id: typeof c.id === 'string' ? c.id : '',
          name: truncate(c.name, 80),
          parentId: typeof c.parentId === 'string' ? c.parentId : '',
          parentName: typeof c.parentName === 'string' ? c.parentName : '',
          isActive: typeof c.isActive === 'boolean' ? c.isActive : true,
        }))
        .filter((c) => c.name.length >= 2)
    : [];

  const brands = Array.isArray(obj.brands)
    ? obj.brands
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object' && typeof b.name === 'string'))
        .map((b) => ({
          id: typeof b.id === 'string' ? b.id : '',
          name: truncate(b.name, 80),
          isActive: typeof b.isActive === 'boolean' ? b.isActive : true,
        }))
        .filter((b) => b.name.length >= 1)
    : [];

  return {
    format: 'erp_catalog_with_images',
    version: Number(obj.version) || 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : '',
    companyName: typeof obj.companyName === 'string' ? obj.companyName : '',
    totalProducts: products.length,
    totalImagesBundled: Number(obj.totalImagesBundled) || 0,
    categories,
    brands,
    products,
  };
}

export async function parseCatalogArchiveFile(
  file: File,
  existingProducts: Product[]
): Promise<ParsedCatalogArchive> {
  const lowerName = file.name.toLowerCase();
  const isZip = lowerName.endsWith('.zip');
  const isJson = lowerName.endsWith('.json');

  if (!isZip && !isJson) {
    throw new Error('Selecciona un archivo .zip (exportado con imágenes) o .json (catalogo.json).');
  }

  let zipInstance: JSZip | null = null;
  let parsedJson: unknown;

  if (isZip) {
    zipInstance = await JSZip.loadAsync(file);
    const jsonEntry =
      zipInstance.file('catalogo.json') ||
      zipInstance.file(/^[^/]+\/catalogo\.json$/i)[0] ||
      null;
    if (!jsonEntry) {
      throw new Error('El archivo ZIP no contiene "catalogo.json". Usa el archivo generado por "Exportar con imágenes (ZIP)".');
    }
    const text = await jsonEntry.async('text');
    parsedJson = JSON.parse(text);
  } else {
    const text = await file.text();
    parsedJson = JSON.parse(text);
  }

  const manifest = validateAndNormalizeManifest(parsedJson);
  const { byId, bySku, byBarcode, byName } = buildExistingIndexes(existingProducts);

  let withEmbeddedImageCount = 0;
  let withExternalImageCount = 0;
  let newCount = 0;
  let existingCount = 0;
  let existingWithMissingImageCount = 0;

  for (const prod of manifest.products) {
    const hasZipImg = Boolean(
      zipInstance &&
        prod.imagePath &&
        (zipInstance.file(prod.imagePath) ||
          zipInstance.file(prod.imagePath.replace(/^images\//i, '')) ||
          zipInstance.file(new RegExp(`/${prod.imagePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')).length > 0)
    );
    const hasInlineImg = /^data:image\//i.test((prod.imageUrl || '').trim());
    const hasRemoteImg = /^https?:\/\//i.test((prod.imageUrl || '').trim()) || isSafeStoredMediaPath(prod.imageUrl);

    if (hasZipImg || hasInlineImg) {
      withEmbeddedImageCount++;
    } else if (hasRemoteImg) {
      withExternalImageCount++;
    }

    const match = findMatchingExistingProduct(prod, byId, bySku, byBarcode, byName);
    if (match) {
      existingCount++;
      if (!match.imageUrl?.trim()) {
        existingWithMissingImageCount++;
      }
    } else {
      newCount++;
    }
  }

  return {
    fileName: file.name,
    sourceType: isZip ? 'zip' : 'json',
    manifest,
    zipInstance,
    totalProducts: manifest.products.length,
    withEmbeddedImageCount,
    withExternalImageCount,
    newCount,
    existingCount,
    existingWithMissingImageCount,
  };
}

function resolveZipImageEntry(zip: JSZip, imagePath: string): JSZip.JSZipObject | null {
  const clean = imagePath.replace(/^\/+/, '').trim();
  if (!clean) return null;
  const direct = zip.file(clean);
  if (direct) return direct;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const nested = zip.file(new RegExp(`/${escaped}$`, 'i'));
  return nested[0] ?? null;
}

async function resolveImageUrlForImport(
  entry: CatalogArchiveProduct,
  zip: JSZip | null
): Promise<{ url: string; uploadedFromArchive: boolean }> {
  // 1) Si existe archivo físico dentro del ZIP, subirlo como recurso real del sistema
  if (zip && entry.imagePath) {
    const zipObj = resolveZipImageEntry(zip, entry.imagePath);
    if (zipObj) {
      const ext = guessExtFromPath(zipObj.name);
      const mime = extensionToMime(ext);
      const blob = await zipObj.async('blob');
      if (blob.size > 0) {
        const baseName = zipObj.name.split('/').pop() || `producto.${ext}`;
        const file = new File([blob], baseName, { type: mime });
        const uploadedUrl = await uploadImageAsset({ file, folder: 'products' });
        return { url: uploadedUrl, uploadedFromArchive: true };
      }
    }
  }

  // 2) Si venía embebida como dataURL en el JSON, convertirla y subirla/comprimirla
  const rawUrl = (entry.imageUrl || '').trim();
  if (rawUrl.startsWith('data:image/')) {
    const decoded = decodeDataUrlToBytes(rawUrl);
    if (decoded) {
      const copy = new Uint8Array(decoded.bytes);
      const file = new File([copy], `img.${decoded.ext}`, { type: extensionToMime(decoded.ext) });
      const uploadedUrl = await uploadImageAsset({ file, folder: 'products' });
      return { url: uploadedUrl, uploadedFromArchive: true };
    }
  }

  // 3) Si es URL externa http(s):// o ruta local ya válida, conservarla
  if (/^https?:\/\//i.test(rawUrl) || isSafeStoredMediaPath(rawUrl)) {
    try {
      return { url: normalizeSafeImageUrl(rawUrl), uploadedFromArchive: false };
    } catch {
      return { url: '', uploadedFromArchive: false };
    }
  }

  return { url: '', uploadedFromArchive: false };
}

export async function importProductsWithImagesArchive(params: {
  actorUid: string;
  actorName: string;
  isAdminUser: boolean;
  branchScope: string[];
  archive: ParsedCatalogArchive;
  existingCategories: Category[];
  existingBrands: Brand[];
  mode: CatalogImportMode;
  overwriteExistingImages: boolean;
  shouldPauseRef?: { current: boolean };
  onProgress?: (progress: CatalogImportProgress) => void;
}): Promise<CatalogImportResult> {
  const { archive, mode, overwriteExistingImages } = params;
  const total = archive.manifest.products.length;

  params.onProgress?.({
    phase: 'preparing',
    label: 'Leyendo catálogo actual para evitar duplicados...',
    processed: 0,
    total,
    created: 0,
    updated: 0,
    imagesUploaded: 0,
    skipped: 0,
    failed: 0,
  });

  // Leer productos actuales del alcance para hacer matching exacto (incluyendo más allá de 1,500)
  const { products: currentProducts } = await fetchAllScopeProductsForCache({
    isAdminUser: params.isAdminUser,
    branchScope: params.branchScope,
    maxProducts: 20000,
  });
  const { byId, bySku, byBarcode, byName } = buildExistingIndexes(currentProducts);

  // Asegurar categorías y marcas faltantes (solo si creamos o actualizamos metadatos)
  const catByName = new Map<string, { id: string; name: string }>();
  for (const c of params.existingCategories) {
    catByName.set(normalizeLookupName(c.name), { id: c.id, name: c.name });
  }
  const brandByName = new Map<string, { id: string; name: string }>();
  for (const b of params.existingBrands) {
    brandByName.set(normalizeLookupName(b.name), { id: b.id, name: b.name });
  }

  const ensureCategory = async (rawName: string): Promise<{ id: string; name: string }> => {
    const clean = truncate(rawName, 80);
    if (!clean || normalizeLookupName(clean) === 'sin categoria') {
      return { id: '', name: 'Sin categoría' };
    }
    const key = normalizeLookupName(clean);
    const existing = catByName.get(key);
    if (existing) return existing;

    const catId = sanitizeDocId(`cat_${clean}`);
    await setDoc(doc(db, 'categories', catId), {
      name: clean,
      parentId: '',
      parentName: '',
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const created = { id: catId, name: clean };
    catByName.set(key, created);
    return created;
  };

  const ensureBrand = async (rawName: string): Promise<{ id: string; name: string }> => {
    const clean = truncate(rawName, 80);
    if (!clean || normalizeLookupName(clean) === 'generico') {
      return { id: '', name: 'Genérico' };
    }
    const key = normalizeLookupName(clean);
    const existing = brandByName.get(key);
    if (existing) return existing;

    const brandId = sanitizeDocId(`brand_${clean}`);
    await setDoc(doc(db, 'brands', brandId), {
      name: clean,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const created = { id: brandId, name: clean };
    brandByName.set(key, created);
    return created;
  };

  let created = 0;
  let updated = 0;
  let imagesUploaded = 0;
  let skipped = 0;
  let processed = 0;
  let paused = false;
  const errors: CatalogImportError[] = [];
  const touchedProducts: Product[] = [];

  for (let i = 0; i < total; i++) {
    if (params.shouldPauseRef?.current) {
      paused = true;
      break;
    }

    const entry = archive.manifest.products[i];
    const cleanName = truncate(entry.name, 160);
    const cleanSku = sanitizeSku(entry.internalCode || '');

    try {
      if (cleanName.length < 2) {
        skipped++;
        processed++;
        continue;
      }

      const existing = findMatchingExistingProduct(entry, byId, bySku, byBarcode, byName);

      if (mode === 'only_new' && existing) {
        skipped++;
        processed++;
        continue;
      }

      if (mode === 'only_images') {
        if (!existing) {
          skipped++;
          processed++;
          continue;
        }
        const hasExistingImg = Boolean(existing.imageUrl?.trim());
        if (hasExistingImg && !overwriteExistingImages) {
          skipped++;
          processed++;
          continue;
        }
        const img = await resolveImageUrlForImport(entry, archive.zipInstance);
        if (!img.url) {
          skipped++;
          processed++;
          continue;
        }
        await updateDoc(doc(db, 'products', existing.id), {
          imageUrl: img.url,
          updatedAt: serverTimestamp(),
        });
        if (img.uploadedFromArchive) imagesUploaded++;
        const updatedProd: Product = { ...existing, imageUrl: img.url };
        byId.set(existing.id, updatedProd);
        touchedProducts.push(updatedProd);
        updated++;
        processed++;
      } else if (existing) {
        const hasExistingImg = Boolean(existing.imageUrl?.trim());
        let nextImageUrl = existing.imageUrl || '';
        if (!hasExistingImg || overwriteExistingImages) {
          const img = await resolveImageUrlForImport(entry, archive.zipInstance);
          if (img.url) {
            nextImageUrl = img.url;
            if (img.uploadedFromArchive) imagesUploaded++;
          }
        }

        const cat = await ensureCategory(entry.categoryName);
        const br = await ensureBrand(entry.brandName);
        const effectiveSku = cleanSku || existing.internalCode || '';
        const purchasePrice = nonNegNumber(entry.purchasePrice, existing.purchasePrice);
        const salePrice = nonNegNumber(entry.salePrice, existing.salePrice);
        const wholesalePrice = nonNegNumber(entry.wholesalePrice, existing.wholesalePrice);
        const averageCost =
          existing.averageCost > 0
            ? existing.averageCost
            : nonNegNumber(entry.averageCost, purchasePrice);

        const extraPricesClean: Record<string, number> = {};
        Object.entries(entry.extraPrices || {})
          .slice(0, 10)
          .forEach(([k, v]) => {
            const key = truncate(k, 40);
            const val = nonNegNumber(v);
            if (key && val > 0) extraPricesClean[key] = val;
          });

        const variantsClean = (entry.variantsSummary || [])
          .map((v) => truncate(v, 64))
          .filter(Boolean)
          .slice(0, 15);

        const exclusiveCode = entry.isGlobal ? '' : truncate(entry.exclusiveBranchCode, 32);

        const patch: Record<string, unknown> = {
          internalCode: effectiveSku,
          barcode: truncate(entry.barcode, 64),
          name: cleanName,
          nameLower: cleanName.toLowerCase(),
          description: truncate(entry.description, 500),
          categoryId: cat.id,
          categoryName: cat.name,
          subCategoryName: truncate(entry.subCategoryName, 80),
          brandId: br.id,
          brandName: br.name,
          unitOfMeasure: truncate(entry.unitOfMeasure || 'UND', 24),
          imageUrl: nextImageUrl,
          purchasePrice,
          averageCost,
          salePrice,
          wholesalePrice,
          extraPrices: extraPricesClean,
          variantsSummary: variantsClean,
          minStockDefault: nonNegInt(entry.minStockDefault, existing.minStockDefault),
          isGlobal: Boolean(entry.isGlobal),
          exclusiveBranchCode: exclusiveCode,
          isActive: Boolean(entry.isActive),
          updatedAt: serverTimestamp(),
        };
        if (typeof entry.isPosFavorite === 'boolean') {
          patch.isPosFavorite = entry.isPosFavorite;
        }

        await updateDoc(doc(db, 'products', existing.id), patch);

        const updatedProd: Product = {
          ...existing,
          internalCode: effectiveSku,
          barcode: truncate(entry.barcode, 64),
          name: cleanName,
          nameLower: cleanName.toLowerCase(),
          description: truncate(entry.description, 500),
          categoryId: cat.id,
          categoryName: cat.name,
          subCategoryName: truncate(entry.subCategoryName, 80),
          brandId: br.id,
          brandName: br.name,
          unitOfMeasure: truncate(entry.unitOfMeasure || 'UND', 24),
          imageUrl: nextImageUrl,
          purchasePrice,
          averageCost,
          salePrice,
          wholesalePrice,
          extraPrices: extraPricesClean,
          variantsSummary: variantsClean,
          minStockDefault: nonNegInt(entry.minStockDefault, existing.minStockDefault),
          isGlobal: Boolean(entry.isGlobal),
          exclusiveBranchCode: exclusiveCode,
          isActive: Boolean(entry.isActive),
          ...(typeof entry.isPosFavorite === 'boolean' ? { isPosFavorite: entry.isPosFavorite } : {}),
        };
        byId.set(existing.id, updatedProd);
        if (effectiveSku) bySku.set(effectiveSku, updatedProd);
        if (updatedProd.barcode) byBarcode.set(updatedProd.barcode, updatedProd);
        byName.set(normalizeLookupName(cleanName), updatedProd);
        touchedProducts.push(updatedProd);
        updated++;
        processed++;
      } else {
        const img = await resolveImageUrlForImport(entry, archive.zipInstance);
        if (img.uploadedFromArchive) imagesUploaded++;

        const cat = await ensureCategory(entry.categoryName);
        const br = await ensureBrand(entry.brandName);

        const productId = cleanSku
          ? sanitizeDocId(`prod_${cleanSku}`)
          : doc(collection(db, 'products')).id;
        const purchasePrice = nonNegNumber(entry.purchasePrice, 0);
        const salePrice = nonNegNumber(entry.salePrice, 0);
        const wholesalePrice = nonNegNumber(entry.wholesalePrice, 0);
        const averageCost = nonNegNumber(entry.averageCost, purchasePrice);

        const extraPricesClean: Record<string, number> = {};
        Object.entries(entry.extraPrices || {})
          .slice(0, 10)
          .forEach(([k, v]) => {
            const key = truncate(k, 40);
            const val = nonNegNumber(v);
            if (key && val > 0) extraPricesClean[key] = val;
          });

        const variantsClean = (entry.variantsSummary || [])
          .map((v) => truncate(v, 64))
          .filter(Boolean)
          .slice(0, 15);

        const exclusiveCode = entry.isGlobal ? '' : truncate(entry.exclusiveBranchCode, 32);

        const payload: Record<string, unknown> = {
          internalCode: cleanSku,
          barcode: truncate(entry.barcode, 64),
          name: cleanName,
          nameLower: cleanName.toLowerCase(),
          description: truncate(entry.description, 500),
          categoryId: cat.id,
          categoryName: cat.name,
          subCategoryName: truncate(entry.subCategoryName, 80),
          brandId: br.id,
          brandName: br.name,
          unitOfMeasure: truncate(entry.unitOfMeasure || 'UND', 24),
          imageUrl: img.url,
          purchasePrice,
          averageCost,
          salePrice,
          wholesalePrice,
          extraPrices: extraPricesClean,
          variantsSummary: variantsClean,
          minStockDefault: nonNegInt(entry.minStockDefault, 0),
          isGlobal: Boolean(entry.isGlobal),
          exclusiveBranchCode: exclusiveCode,
          isActive: Boolean(entry.isActive),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (typeof entry.isPosFavorite === 'boolean') {
          payload.isPosFavorite = entry.isPosFavorite;
        }

        await setDoc(doc(db, 'products', productId), payload);

        const newProd: Product = {
          id: productId,
          internalCode: cleanSku,
          barcode: truncate(entry.barcode, 64),
          name: cleanName,
          nameLower: cleanName.toLowerCase(),
          description: truncate(entry.description, 500),
          categoryId: cat.id,
          categoryName: cat.name,
          subCategoryName: truncate(entry.subCategoryName, 80),
          brandId: br.id,
          brandName: br.name,
          unitOfMeasure: truncate(entry.unitOfMeasure || 'UND', 24),
          imageUrl: img.url,
          purchasePrice,
          averageCost,
          salePrice,
          wholesalePrice,
          extraPrices: extraPricesClean,
          variantsSummary: variantsClean,
          minStockDefault: nonNegInt(entry.minStockDefault, 0),
          isGlobal: Boolean(entry.isGlobal),
          exclusiveBranchCode: exclusiveCode,
          isActive: Boolean(entry.isActive),
          ...(typeof entry.isPosFavorite === 'boolean' ? { isPosFavorite: entry.isPosFavorite } : {}),
        };
        byId.set(productId, newProd);
        if (cleanSku) bySku.set(cleanSku, newProd);
        if (newProd.barcode) byBarcode.set(newProd.barcode, newProd);
        byName.set(normalizeLookupName(cleanName), newProd);
        touchedProducts.push(newProd);
        created++;
        processed++;
      }
    } catch (err) {
      let message = err instanceof Error ? err.message : String(err);
      if (/permission/i.test(message)) {
        try {
          handleFirestoreError(err, OperationType.WRITE, 'products');
        } catch (wrapped) {
          message = wrapped instanceof Error ? wrapped.message : message;
        }
      }
      errors.push({
        sku: cleanSku || entry.internalCode || '',
        name: cleanName || entry.name || 'Producto',
        message: message.slice(0, 180),
      });
      processed++;
    }

    if (processed % 3 === 0 || processed === total) {
      params.onProgress?.({
        phase: 'importing',
        label: `Procesando ${processed.toLocaleString('es-PE')} de ${total.toLocaleString('es-PE')} productos...`,
        processed,
        total,
        created,
        updated,
        imagesUploaded,
        skipped,
        failed: errors.length,
      });
      await yieldToMain();
    }
  }

  if (touchedProducts.length > 0) {
    markPosCatalogCacheStale();
    void bumpCatalogVersionSeal(params.actorUid);
    await upsertProductsInAllCachedCatalogs(touchedProducts).catch(() => undefined);
  }

  await recordAuditLog({
    actorUid: params.actorUid,
    actorName: params.actorName,
    module: 'productos',
    action: 'IMPORT_CATALOG_ARCHIVE',
    entityType: 'product_batch',
    entityId: `zip_${Date.now()}`,
    branchCode: 'ALL',
    previousValues: {},
    newValues: {
      mode,
      created,
      updated,
      imagesUploaded,
      skipped,
      failed: errors.length,
      paused,
    },
    result: errors.length > 0 && created === 0 && updated === 0 ? 'error' : 'success',
    summary: `Importación ZIP con imágenes: ${created} nuevos, ${updated} actualizados, ${imagesUploaded} imágenes cargadas.`,
  }).catch(() => undefined);

  params.onProgress?.({
    phase: 'done',
    label: paused ? 'Importación pausada.' : 'Importación finalizada.',
    processed,
    total,
    created,
    updated,
    imagesUploaded,
    skipped,
    failed: errors.length,
  });

  return {
    processed,
    created,
    updated,
    imagesUploaded,
    skipped,
    paused,
    errors,
  };
}
