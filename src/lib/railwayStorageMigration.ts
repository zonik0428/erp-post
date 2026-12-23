import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  updateDoc,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { db } from './firebase.ts';
import { extractReadableError } from './firestoreErrors.ts';
import { uploadDataUrlToMediaServer, type MediaAssetFolder } from './imageUtils.ts';
import { markPosCatalogCacheStale } from './posCatalogCache.ts';
import { verifyStoredSunatFileBytes } from './sunatDownloads.ts';
import { migrateSunatBlobToServer } from '../services/erpStage5Service.ts';

export interface RailwayMigrationProgress {
  phase: 'scanning' | 'migrating' | 'done';
  label: string;
  processed: number;
  migrated: number;
  skipped: number;
  failed: number;
  freedBytes: number;
  lastError?: string;
}

const DATA_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

function makeSafeStem(raw: string, fallback: string): string {
  const clean = raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 56);
  return clean || fallback;
}

async function verifyUploadedMediaUrl(url: string): Promise<void> {
  const resp = await fetch(url, { method: 'GET', cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`Railway no devolvió la imagen subida (HTTP ${resp.status}).`);
  }
  const blob = await resp.blob();
  if (blob.size <= 0) {
    throw new Error('La imagen verificada en Railway está vacía.');
  }
}

export async function migrateLegacySunatBlobsToRailway(
  onProgress: (p: RailwayMigrationProgress) => void
): Promise<RailwayMigrationProgress> {
  const stats: RailwayMigrationProgress = {
    phase: 'scanning',
    label: 'Revisando comprobantes históricos en Firestore...',
    processed: 0,
    migrated: 0,
    skipped: 0,
    failed: 0,
    freedBytes: 0,
  };
  onProgress({ ...stats });

  const pageSize = 40;
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;

  while (true) {
    const q: Query<DocumentData> = lastDoc
      ? query(collection(db, 'sunat_documents'), orderBy(documentId()), startAfter(lastDoc), limit(pageSize))
      : query(collection(db, 'sunat_documents'), orderBy(documentId()), limit(pageSize));
    const snap: QuerySnapshot<DocumentData> = await getDocs(q);
    if (snap.empty) break;

    for (const docSnap of snap.docs) {
      stats.processed += 1;
      stats.phase = 'migrating';
      const data = docSnap.data();

      const rawXmlB64 = typeof data.xmlBase64 === 'string' ? data.xmlBase64.trim() : '';
      const rawCdrB64 = typeof data.cdrBase64 === 'string' ? data.cdrBase64.trim() : '';
      const rawPayloadJson = typeof data.psePayloadJson === 'string' ? data.psePayloadJson.trim() : '';

      const existingXmlUrl = typeof data.xmlUrl === 'string' ? data.xmlUrl.trim() : '';
      const existingCdrUrl = typeof data.cdrUrl === 'string' ? data.cdrUrl.trim() : '';
      const existingPayloadUrl = typeof data.payloadUrl === 'string' ? data.payloadUrl.trim() : '';

      const hasXmlToMove = Boolean(rawXmlB64);
      const hasCdrToMove = Boolean(rawCdrB64);
      const hasPayloadToMove = Boolean(rawPayloadJson);

      if (!hasXmlToMove && !hasCdrToMove && !hasPayloadToMove) {
        stats.skipped += 1;
        continue;
      }

      const fullNumber = typeof data.fullNumber === 'string' ? data.fullNumber : docSnap.id;
      const ruc = typeof data.emitterRuc === 'string' ? data.emitterRuc : '';
      const stem = makeSafeStem(`${ruc ? `${ruc}-` : ''}${fullNumber}-${docSnap.id.slice(-6)}`, docSnap.id);
      stats.label = `Migrando ${fullNumber} a Railway...`;
      onProgress({ ...stats });

      try {
        const patch: Record<string, unknown> = {};
        let docFreed = 0;

        if (hasXmlToMove) {
          let targetXmlUrl = existingXmlUrl.startsWith('/api/sunat/file?') ? existingXmlUrl : '';
          if (!targetXmlUrl) {
            const uploaded = await migrateSunatBlobToServer({
              kind: 'xml',
              baseName: stem,
              content: rawXmlB64,
            });
            targetXmlUrl = uploaded.url;
          }
          await verifyStoredSunatFileBytes(targetXmlUrl);
          patch.xmlUrl = targetXmlUrl;
          patch.xmlBase64 = '';
          docFreed += rawXmlB64.length;
        }

        if (hasCdrToMove) {
          let targetCdrUrl = existingCdrUrl.startsWith('/api/sunat/file?') ? existingCdrUrl : '';
          if (!targetCdrUrl) {
            const uploaded = await migrateSunatBlobToServer({
              kind: 'cdr',
              baseName: `R-${stem}`,
              content: rawCdrB64,
            });
            targetCdrUrl = uploaded.url;
          }
          await verifyStoredSunatFileBytes(targetCdrUrl);
          patch.cdrUrl = targetCdrUrl;
          patch.cdrBase64 = '';
          docFreed += rawCdrB64.length;
        }

        if (hasPayloadToMove) {
          let targetPayloadUrl = existingPayloadUrl.startsWith('/api/sunat/file?') ? existingPayloadUrl : '';
          if (!targetPayloadUrl) {
            const uploaded = await migrateSunatBlobToServer({
              kind: 'payload',
              baseName: stem,
              content: rawPayloadJson,
            });
            targetPayloadUrl = uploaded.url;
          }
          await verifyStoredSunatFileBytes(targetPayloadUrl);
          patch.payloadUrl = targetPayloadUrl;
          patch.psePayloadJson = '';
          docFreed += rawPayloadJson.length;
        }

        patch.updatedAt = serverTimestamp();
        await updateDoc(doc(db, 'sunat_documents', docSnap.id), patch);

        stats.migrated += 1;
        stats.freedBytes += docFreed;
      } catch (err) {
        stats.failed += 1;
        stats.lastError = `${fullNumber}: ${extractReadableError(err)}`;
      }
      onProgress({ ...stats });
    }

    lastDoc = snap.docs[snap.docs.length - 1];
    if (snap.size < pageSize) break;
  }

  stats.phase = 'done';
  stats.label =
    stats.migrated > 0
      ? `Migración completada: ${stats.migrated} comprobantes optimizados.`
      : 'No se encontraron comprobantes antiguos con archivos pesados en Firestore.';
  onProgress({ ...stats });
  return stats;
}

async function migrateSingleDocImageField(params: {
  docPath: string;
  field: string;
  folder: MediaAssetFolder;
  dataUrl: string;
}): Promise<number> {
  const uploadedUrl = await uploadDataUrlToMediaServer({
    dataUrl: params.dataUrl,
    folder: params.folder,
  });
  await verifyUploadedMediaUrl(uploadedUrl);
  const [col, id] = params.docPath.split('/');
  await updateDoc(doc(db, col, id), {
    [params.field]: uploadedUrl,
    updatedAt: serverTimestamp(),
  });
  return params.dataUrl.length;
}

export async function migrateLegacyBase64ImagesToRailway(
  onProgress: (p: RailwayMigrationProgress) => void
): Promise<RailwayMigrationProgress> {
  const stats: RailwayMigrationProgress = {
    phase: 'scanning',
    label: 'Buscando imágenes y logos en base64...',
    processed: 0,
    migrated: 0,
    skipped: 0,
    failed: 0,
    freedBytes: 0,
  };
  onProgress({ ...stats });

  let touchedProducts = false;

  // 1. Logo global de empresa
  try {
    const mainSnap = await getDoc(doc(db, 'company_settings', 'main'));
    if (mainSnap.exists()) {
      stats.processed += 1;
      const logoUrl = typeof mainSnap.data().logoUrl === 'string' ? mainSnap.data().logoUrl.trim() : '';
      if (DATA_IMAGE_RE.test(logoUrl)) {
        stats.phase = 'migrating';
        stats.label = 'Migrando logo global de empresa...';
        onProgress({ ...stats });
        const freed = await migrateSingleDocImageField({
          docPath: 'company_settings/main',
          field: 'logoUrl',
          folder: 'logos',
          dataUrl: logoUrl,
        });
        stats.migrated += 1;
        stats.freedBytes += freed;
      } else {
        stats.skipped += 1;
      }
    }
  } catch (err) {
    stats.failed += 1;
    stats.lastError = `Logo empresa: ${extractReadableError(err)}`;
  }

  // 2. Imágenes de pantalla de inicio de sesión
  try {
    const uiSnap = await getDoc(doc(db, 'company_settings', 'ui_preferences'));
    if (uiSnap.exists()) {
      const uiData = uiSnap.data();
      const loginFields: Array<'loginImageGlassUrl' | 'loginImageSplitUrl' | 'loginImageDarkUrl'> = [
        'loginImageGlassUrl',
        'loginImageSplitUrl',
        'loginImageDarkUrl',
      ];
      for (const field of loginFields) {
        stats.processed += 1;
        const val = typeof uiData[field] === 'string' ? uiData[field].trim() : '';
        if (!DATA_IMAGE_RE.test(val)) {
          stats.skipped += 1;
          continue;
        }
        try {
          stats.phase = 'migrating';
          stats.label = `Migrando imagen de login (${field})...`;
          onProgress({ ...stats });
          const freed = await migrateSingleDocImageField({
            docPath: 'company_settings/ui_preferences',
            field,
            folder: 'login',
            dataUrl: val,
          });
          stats.migrated += 1;
          stats.freedBytes += freed;
        } catch (err) {
          stats.failed += 1;
          stats.lastError = `Login ${field}: ${extractReadableError(err)}`;
        }
      }
    }
  } catch (err) {
    stats.failed += 1;
    stats.lastError = `Apariencia login: ${extractReadableError(err)}`;
  }

  // 3. Logos por sede
  try {
    const branchesSnap = await getDocs(query(collection(db, 'branches'), limit(50)));
    for (const bSnap of branchesSnap.docs) {
      stats.processed += 1;
      const logoUrl = typeof bSnap.data().logoUrl === 'string' ? bSnap.data().logoUrl.trim() : '';
      if (!DATA_IMAGE_RE.test(logoUrl)) {
        stats.skipped += 1;
        continue;
      }
      try {
        stats.phase = 'migrating';
        stats.label = `Migrando logo de sede ${String(bSnap.data().code || bSnap.id)}...`;
        onProgress({ ...stats });
        const freed = await migrateSingleDocImageField({
          docPath: `branches/${bSnap.id}`,
          field: 'logoUrl',
          folder: 'logos',
          dataUrl: logoUrl,
        });
        stats.migrated += 1;
        stats.freedBytes += freed;
      } catch (err) {
        stats.failed += 1;
        stats.lastError = `Sede ${String(bSnap.data().code || bSnap.id)}: ${extractReadableError(err)}`;
      }
    }
  } catch (err) {
    stats.failed += 1;
    stats.lastError = `Logos de sedes: ${extractReadableError(err)}`;
  }

  // 4. Imágenes de productos en lotes de 100
  const pageSize = 100;
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
  while (true) {
    const q: Query<DocumentData> = lastDoc
      ? query(collection(db, 'products'), orderBy(documentId()), startAfter(lastDoc), limit(pageSize))
      : query(collection(db, 'products'), orderBy(documentId()), limit(pageSize));
    const snap: QuerySnapshot<DocumentData> = await getDocs(q);
    if (snap.empty) break;

    for (const pSnap of snap.docs) {
      stats.processed += 1;
      const imageUrl = typeof pSnap.data().imageUrl === 'string' ? pSnap.data().imageUrl.trim() : '';
      if (!DATA_IMAGE_RE.test(imageUrl)) {
        stats.skipped += 1;
        continue;
      }
      const pName = String(pSnap.data().name || pSnap.id).slice(0, 36);
      try {
        stats.phase = 'migrating';
        stats.label = `Migrando foto de producto: ${pName}...`;
        onProgress({ ...stats });
        const freed = await migrateSingleDocImageField({
          docPath: `products/${pSnap.id}`,
          field: 'imageUrl',
          folder: 'products',
          dataUrl: imageUrl,
        });
        stats.migrated += 1;
        stats.freedBytes += freed;
        touchedProducts = true;
      } catch (err) {
        stats.failed += 1;
        stats.lastError = `Producto ${pName}: ${extractReadableError(err)}`;
      }
      onProgress({ ...stats });
    }

    lastDoc = snap.docs[snap.docs.length - 1];
    if (snap.size < pageSize) break;
  }

  if (touchedProducts) {
    markPosCatalogCacheStale();
  }

  stats.phase = 'done';
  stats.label =
    stats.migrated > 0
      ? `Migración completada: ${stats.migrated} imágenes movidas a Railway.`
      : 'No se encontraron imágenes ni logos en base64 dentro de Firestore.';
  onProgress({ ...stats });
  return stats;
}
