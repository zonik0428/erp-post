import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  FolderArchive,
  Image as ImageIcon,
  Loader2,
  Pause,
  Upload,
  X,
} from 'lucide-react';
import {
  exportProductsWithImagesZip,
  importProductsWithImagesArchive,
  parseCatalogArchiveFile,
  type CatalogExportProgress,
  type CatalogExportResult,
  type CatalogImportError,
  type CatalogImportMode,
  type CatalogImportProgress,
  type ParsedCatalogArchive,
} from '../lib/catalogImageArchive.ts';
import { extractReadableError } from '../lib/firestoreErrors.ts';
import type { Branch, Brand, Category, Product } from '../types/erp.ts';

interface CatalogImageArchiveModalProps {
  open: boolean;
  initialTab: 'export' | 'import';
  onClose: () => void;
  actorUid: string;
  actorName: string;
  isAdminUser: boolean;
  branchScope: string[];
  branches: Branch[];
  categories: Category[];
  brands: Brand[];
  companyName: string;
  existingProducts: Product[];
  canExport: boolean;
  canImport: boolean;
  onImportCompleted: (summary: { created: number; updated: number; imagesUploaded: number }) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function CatalogImageArchiveModal({
  open,
  initialTab,
  onClose,
  actorUid,
  actorName,
  isAdminUser,
  branchScope,
  branches,
  categories,
  brands,
  companyName,
  existingProducts,
  canExport,
  canImport,
  onImportCompleted,
}: CatalogImageArchiveModalProps) {
  const effectiveInitialTab =
    initialTab === 'export' && canExport
      ? 'export'
      : initialTab === 'import' && canImport
        ? 'import'
        : canExport
          ? 'export'
          : 'import';

  const [tab, setTab] = useState<'export' | 'import'>(effectiveInitialTab);

  // Estado exportación
  const [exportActiveOnly, setExportActiveOnly] = useState(true);
  const [exportIncludeStock, setExportIncludeStock] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<CatalogExportProgress | null>(null);
  const [exportResult, setExportResult] = useState<CatalogExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Estado importación
  const [parsing, setParsing] = useState(false);
  const [parsedArchive, setParsedArchive] = useState<ParsedCatalogArchive | null>(null);
  const [importMode, setImportMode] = useState<CatalogImportMode>('upsert_all');
  const [overwriteImages, setOverwriteImages] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<CatalogImportProgress | null>(null);
  const [importErrors, setImportErrors] = useState<CatalogImportError[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [importDoneSummary, setImportDoneSummary] = useState<{
    created: number;
    updated: number;
    imagesUploaded: number;
    skipped: number;
    paused: boolean;
  } | null>(null);
  const shouldPauseRef = useRef(false);

  if (!open) return null;

  const isBusy = exporting || importing || parsing;

  const handleClose = () => {
    if (isBusy) return;
    onClose();
  };

  const handleStartExport = async () => {
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    setExportProgress(null);
    try {
      const res = await exportProductsWithImagesZip({
        isAdminUser,
        branchScope,
        branches,
        categories,
        brands,
        companyName,
        activeOnly: exportActiveOnly,
        includeStock: exportIncludeStock,
        onProgress: (prog) => setExportProgress(prog),
      });
      setExportResult(res);
    } catch (err) {
      setExportError(extractReadableError(err));
    } finally {
      setExporting(false);
    }
  };

  const handlePickArchiveFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setParsing(true);
    setImportError(null);
    setParsedArchive(null);
    setImportProgress(null);
    setImportErrors([]);
    setImportDoneSummary(null);
    try {
      const parsed = await parseCatalogArchiveFile(file, existingProducts);
      setParsedArchive(parsed);
    } catch (err) {
      setImportError(extractReadableError(err));
    } finally {
      setParsing(false);
    }
  };

  const handleStartImport = async () => {
    if (!parsedArchive) return;
    shouldPauseRef.current = false;
    setImporting(true);
    setImportError(null);
    setImportErrors([]);
    setImportDoneSummary(null);
    try {
      const res = await importProductsWithImagesArchive({
        actorUid,
        actorName,
        isAdminUser,
        branchScope,
        archive: parsedArchive,
        existingCategories: categories,
        existingBrands: brands,
        mode: importMode,
        overwriteExistingImages: overwriteImages,
        shouldPauseRef,
        onProgress: (prog) => setImportProgress(prog),
      });
      setImportErrors(res.errors);
      setImportDoneSummary({
        created: res.created,
        updated: res.updated,
        imagesUploaded: res.imagesUploaded,
        skipped: res.skipped,
        paused: res.paused,
      });
      if (res.created > 0 || res.updated > 0) {
        onImportCompleted({
          created: res.created,
          updated: res.updated,
          imagesUploaded: res.imagesUploaded,
        });
      }
    } catch (err) {
      setImportError(extractReadableError(err));
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadErrorsCsv = () => {
    if (importErrors.length === 0) return;
    const lines = [
      'sku,nombre,error',
      ...importErrors.map(
        (er) =>
          `"${er.sku.replace(/"/g, '""')}","${er.name.replace(/"/g, '""')}","${er.message.replace(/"/g, '""')}"`
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `errores_importacion_zip_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const exportPct =
    exportProgress && exportProgress.total > 0
      ? Math.min(100, Math.round((exportProgress.current / exportProgress.total) * 100))
      : 0;

  const importPct =
    importProgress && importProgress.total > 0
      ? Math.min(100, Math.round((importProgress.processed / importProgress.total) * 100))
      : 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full overflow-hidden shadow-xl max-h-[92vh] flex flex-col">
        {/* Cabecera */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <FolderArchive className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                Catálogo con Imágenes (ZIP)
              </h2>
              <p className="text-[11px] text-slate-500">
                Exporta o importa todos tus productos junto con sus fotos en un solo archivo.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Pestañas */}
        {canExport && canImport && (
          <div className="px-6 pt-3 border-b border-slate-200 flex gap-1 bg-slate-50/70 shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setTab('export')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer disabled:opacity-50 ${
                tab === 'export'
                  ? 'border-slate-900 text-slate-900 bg-white rounded-t-md'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              Exportar ZIP con fotos
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setTab('import')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer disabled:opacity-50 ${
                tab === 'import'
                  ? 'border-slate-900 text-slate-900 bg-white rounded-t-md'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              Importar ZIP con fotos
            </button>
          </div>
        )}

        {/* Cuerpo */}
        <div className="p-6 overflow-y-auto space-y-4 text-xs text-slate-700">
          {tab === 'export' && (
            <>
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <p className="font-semibold text-slate-900">¿Qué contiene el archivo ZIP descargado?</p>
                <ul className="space-y-1.5 text-[11px] text-slate-600 list-disc pl-4">
                  <li>
                    <strong className="text-slate-800">catalogo.json</strong>: todos los productos,
                    precios, categorías, marcas, descripciones y la ruta de cada foto.
                  </li>
                  <li>
                    <strong className="text-slate-800">productos.csv</strong>: lista compatible con
                    Excel / Google Sheets.
                  </li>
                  <li>
                    <strong className="text-slate-800">images/</strong>: carpeta con las fotos
                    reales de cada producto listas para usar o publicar en otra página.
                  </li>
                </ul>
              </div>

              <div className="space-y-2.5">
                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={exporting}
                    checked={exportActiveOnly}
                    onChange={(e) => setExportActiveOnly(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 cursor-pointer"
                  />
                  <span>
                    <strong className="text-slate-900">Solo productos activos</strong>
                    <span className="block text-[11px] text-slate-500">
                      Desmarca esta opción si también quieres respaldar productos inhabilitados.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={exporting}
                    checked={exportIncludeStock}
                    onChange={(e) => setExportIncludeStock(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 cursor-pointer"
                  />
                  <span>
                    <strong className="text-slate-900">Incluir stock actual por sede</strong>
                    <span className="block text-[11px] text-slate-500">
                      Útil si usarás el archivo en una página web externa para que los vendedores
                      vean disponibilidad.
                    </span>
                  </span>
                </label>
              </div>

              {exportError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{exportError}</span>
                </div>
              )}

              {(exporting || exportProgress) && !exportResult && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2 font-medium text-slate-800">
                    <span className="inline-flex items-center gap-2 min-w-0">
                      {exporting && <Loader2 className="w-4 h-4 animate-spin text-slate-700 shrink-0" />}
                      <span className="truncate">{exportProgress?.label || 'Preparando exportación...'}</span>
                    </span>
                    {exportProgress && exportProgress.total > 0 && (
                      <span className="font-mono font-semibold tabular-nums shrink-0">{exportPct}%</span>
                    )}
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full bg-slate-900 transition-all duration-200 ${
                        exportProgress && exportProgress.total === 0 ? 'w-1/2 animate-pulse' : ''
                      }`}
                      style={
                        exportProgress && exportProgress.total > 0
                          ? { width: `${Math.max(4, exportPct)}%` }
                          : undefined
                      }
                    />
                  </div>
                  {exportProgress && exportProgress.phase === 'downloading_images' && (
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Fotos incluidas: <strong>{exportProgress.imagesBundled.toLocaleString('es-PE')}</strong>
                      {exportProgress.imagesExternal > 0 &&
                        ` · Enlaces externos: ${exportProgress.imagesExternal}`}
                      {exportProgress.imagesFailed > 0 &&
                        ` · No descargables: ${exportProgress.imagesFailed}`}
                    </p>
                  )}
                </div>
              )}

              {exportResult && (
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Exportación completada: {exportResult.fileName}</span>
                  </div>
                  <p className="text-[11px] tabular-nums">
                    <strong>{exportResult.totalProducts.toLocaleString('es-PE')}</strong> productos ·{' '}
                    <strong>{exportResult.imagesBundled.toLocaleString('es-PE')}</strong> fotos
                    guardadas en <span className="font-mono">images/</span> · Tamaño:{' '}
                    <strong>{formatBytes(exportResult.zipSizeBytes)}</strong>
                  </p>
                  {(exportResult.imagesExternal > 0 || exportResult.imagesFailed > 0) && (
                    <p className="text-[11px] text-emerald-800">
                      {exportResult.imagesExternal > 0 &&
                        `${exportResult.imagesExternal} foto(s) externa(s) se conservaron como enlace URL. `}
                      {exportResult.imagesFailed > 0 &&
                        `${exportResult.imagesFailed} foto(s) no pudieron descargarse.`}
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          {tab === 'import' && (
            <>
              <div className="border-2 border-dashed border-slate-300 rounded-xl p-5 text-center space-y-2.5 hover:border-slate-400 transition-colors bg-slate-50/60">
                <FileArchive className="w-8 h-8 text-slate-400 mx-auto" />
                <div>
                  <p className="font-semibold text-slate-900">
                    Selecciona un archivo <span className="font-mono">.zip</span> exportado con imágenes
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    También acepta un archivo <span className="font-mono">catalogo.json</span> suelto.
                  </p>
                </div>
                <label
                  className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors ${
                    isBusy ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                  }`}
                >
                  {parsing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  {parsing ? 'Leyendo archivo...' : parsedArchive ? 'Cambiar archivo' : 'Elegir archivo ZIP / JSON'}
                  <input
                    type="file"
                    accept=".zip,.json"
                    disabled={isBusy}
                    onChange={(e) => void handlePickArchiveFile(e)}
                    className="hidden"
                  />
                </label>
                {parsedArchive && (
                  <p className="text-[11px] text-slate-600 font-mono truncate">
                    {parsedArchive.fileName}
                  </p>
                )}
              </div>

              {parsedArchive && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-3 rounded-lg border border-slate-200 bg-white">
                      <p className="text-[10px] uppercase tracking-wider text-slate-500">Productos</p>
                      <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                        {parsedArchive.totalProducts.toLocaleString('es-PE')}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 bg-white">
                      <p className="text-[10px] uppercase tracking-wider text-slate-500 inline-flex items-center gap-1">
                        <ImageIcon className="w-3 h-3" /> Con foto
                      </p>
                      <p className="mt-1 text-base font-bold text-emerald-700 tabular-nums">
                        {(parsedArchive.withEmbeddedImageCount + parsedArchive.withExternalImageCount).toLocaleString('es-PE')}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 bg-white">
                      <p className="text-[10px] uppercase tracking-wider text-slate-500">Nuevos</p>
                      <p className="mt-1 text-base font-bold text-sky-700 tabular-nums">
                        {parsedArchive.newCount.toLocaleString('es-PE')}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 bg-white">
                      <p className="text-[10px] uppercase tracking-wider text-slate-500">Existentes</p>
                      <p className="mt-1 text-base font-bold text-slate-700 tabular-nums">
                        {parsedArchive.existingCount.toLocaleString('es-PE')}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="font-semibold text-slate-900">¿Qué deseas importar?</p>
                    <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                      <input
                        type="radio"
                        name="zipImportMode"
                        disabled={importing}
                        checked={importMode === 'upsert_all'}
                        onChange={() => setImportMode('upsert_all')}
                        className="mt-0.5 cursor-pointer"
                      />
                      <span>
                        <strong className="text-slate-900">
                          Crear nuevos y actualizar existentes con sus imágenes
                        </strong>
                        <span className="block text-[11px] text-slate-500">
                          Restaura nombres, precios, categorías, marcas y fotos. No altera el stock ni
                          el Kárdex actual.
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                      <input
                        type="radio"
                        name="zipImportMode"
                        disabled={importing}
                        checked={importMode === 'only_new'}
                        onChange={() => setImportMode('only_new')}
                        className="mt-0.5 cursor-pointer"
                      />
                      <span>
                        <strong className="text-slate-900">Solo agregar productos nuevos</strong>
                        <span className="block text-[11px] text-slate-500">
                          Omite cualquier producto que ya exista en tu sistema.
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                      <input
                        type="radio"
                        name="zipImportMode"
                        disabled={importing}
                        checked={importMode === 'only_images'}
                        onChange={() => setImportMode('only_images')}
                        className="mt-0.5 cursor-pointer"
                      />
                      <span>
                        <strong className="text-slate-900">
                          Solo cargar imágenes a productos existentes
                        </strong>
                        <span className="block text-[11px] text-slate-500">
                          Ideal para recuperar fotos rápido sin tocar nombres ni precios. (
                          {parsedArchive.existingWithMissingImageCount} existente(s) actualmente sin
                          foto.)
                        </span>
                      </span>
                    </label>
                  </div>

                  {importMode !== 'only_new' && (
                    <label className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-200 bg-amber-50/70 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={importing}
                        checked={overwriteImages}
                        onChange={(e) => setOverwriteImages(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 cursor-pointer"
                      />
                      <span className="text-slate-800">
                        <strong>Reemplazar fotos en productos que ya tienen imagen</strong>
                        <span className="block text-[11px] text-slate-600">
                          Si lo dejas desmarcado, solo se subirán fotos a los productos que aún no
                          tienen imagen.
                        </span>
                      </span>
                    </label>
                  )}
                </>
              )}

              {importError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{importError}</span>
                </div>
              )}

              {(importing || importProgress) && !importDoneSummary && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2 font-medium text-slate-800">
                    <span className="inline-flex items-center gap-2 min-w-0">
                      {importing && <Loader2 className="w-4 h-4 animate-spin text-slate-700 shrink-0" />}
                      <span className="truncate">{importProgress?.label || 'Iniciando importación...'}</span>
                    </span>
                    <span className="font-mono font-semibold tabular-nums shrink-0">{importPct}%</span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-slate-900 transition-all duration-200"
                      style={{ width: `${Math.max(4, importPct)}%` }}
                    />
                  </div>
                  {importProgress && (
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Nuevos: <strong>{importProgress.created}</strong> · Actualizados:{' '}
                      <strong>{importProgress.updated}</strong> · Fotos subidas:{' '}
                      <strong>{importProgress.imagesUploaded}</strong> · Omitidos:{' '}
                      <strong>{importProgress.skipped}</strong>
                      {importProgress.failed > 0 && (
                        <span className="text-red-600"> · Errores: {importProgress.failed}</span>
                      )}
                    </p>
                  )}
                </div>
              )}

              {importDoneSummary && (
                <div
                  className={`p-4 rounded-lg border space-y-1.5 ${
                    importErrors.length > 0 && importDoneSummary.created === 0 && importDoneSummary.updated === 0
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      {importDoneSummary.paused
                        ? 'Importación pausada'
                        : 'Importación finalizada'}
                    </span>
                    {importErrors.length > 0 && (
                      <button
                        type="button"
                        onClick={handleDownloadErrorsCsv}
                        className="text-[11px] font-semibold underline cursor-pointer"
                      >
                        Descargar errores ({importErrors.length})
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] tabular-nums">
                    Nuevos: <strong>{importDoneSummary.created}</strong> · Actualizados:{' '}
                    <strong>{importDoneSummary.updated}</strong> · Fotos subidas:{' '}
                    <strong>{importDoneSummary.imagesUploaded}</strong> · Omitidos:{' '}
                    <strong>{importDoneSummary.skipped}</strong>
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        {/* Pie */}
        <div className="px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 bg-slate-50/70 shrink-0 text-xs">
          <button
            type="button"
            disabled={isBusy}
            onClick={handleClose}
            className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            {exportResult || importDoneSummary ? 'Cerrar' : 'Cancelar'}
          </button>

          {tab === 'export' && (
            <button
              type="button"
              disabled={exporting || !canExport}
              onClick={() => void handleStartExport()}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {exporting ? 'Exportando...' : 'Descargar ZIP con fotos'}
            </button>
          )}

          {tab === 'import' && (
            <>
              {importing && (
                <button
                  type="button"
                  onClick={() => {
                    shouldPauseRef.current = true;
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  Detener
                </button>
              )}
              <button
                type="button"
                disabled={importing || parsing || !parsedArchive || !canImport}
                onClick={() => void handleStartImport()}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                {importing ? 'Importando...' : 'Iniciar importación'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
