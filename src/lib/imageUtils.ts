import { auth } from './firebase.ts';

export const MAX_FIRESTORE_IMAGE_DATA_URL_LENGTH = 56000;

export type MediaAssetFolder = 'products' | 'logos' | 'login';

export function isSafeStoredMediaPath(src: string | undefined | null): boolean {
  if (!src) return false;
  return /^\/api\/media\/(products|logos|login)\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(webp|jpg|jpeg|png)$/i.test(
    src.trim()
  );
}

export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 320,
  maxLength = MAX_FIRESTORE_IMAGE_DATA_URL_LENGTH
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecciona un archivo de imagen válido (JPG, PNG o WebP).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo leer el archivo de imagen seleccionado.'));
      el.src = objectUrl;
    });

    const ratio = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
    const targetW = Math.max(1, Math.round((img.width || maxDimension) * ratio));
    const targetH = Math.max(1, Math.round((img.height || maxDimension) * ratio));

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Tu navegador no permite procesar imágenes localmente.');
    }

    const attempts: { dimScale: number; mime: string; quality: number }[] = [
      { dimScale: 1, mime: 'image/webp', quality: 0.86 },
      { dimScale: 1, mime: 'image/webp', quality: 0.74 },
      { dimScale: 1, mime: 'image/jpeg', quality: 0.8 },
      { dimScale: 0.85, mime: 'image/webp', quality: 0.68 },
      { dimScale: 0.85, mime: 'image/jpeg', quality: 0.68 },
      { dimScale: 0.7, mime: 'image/webp', quality: 0.58 },
      { dimScale: 0.7, mime: 'image/jpeg', quality: 0.58 },
      { dimScale: 0.55, mime: 'image/webp', quality: 0.52 },
      { dimScale: 0.55, mime: 'image/jpeg', quality: 0.48 },
      { dimScale: 0.42, mime: 'image/jpeg', quality: 0.45 },
      { dimScale: 0.32, mime: 'image/jpeg', quality: 0.4 },
    ];

    for (const attempt of attempts) {
      const w = Math.max(32, Math.round(targetW * attempt.dimScale));
      const h = Math.max(32, Math.round(targetH * attempt.dimScale));
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL(attempt.mime, attempt.quality);
      if (
        /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) &&
        dataUrl.length <= maxLength
      ) {
        return dataUrl;
      }
    }

    throw new Error('La imagen sigue siendo muy pesada después de comprimirla. Elige una imagen más ligera.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadDataUrlToMediaServer(params: {
  dataUrl: string;
  folder: MediaAssetFolder;
}): Promise<string> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error('Sesión expirada. Vuelve a iniciar sesión para subir la imagen.');
  }
  const resp = await fetch('/api/media/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      folder: params.folder,
      dataUrl: params.dataUrl,
    }),
  });
  let parsed: { ok?: boolean; url?: string; error?: string } = {};
  try {
    parsed = (await resp.json()) as typeof parsed;
  } catch {
    parsed = {};
  }
  if (!resp.ok || !parsed.ok || typeof parsed.url !== 'string' || !isSafeStoredMediaPath(parsed.url)) {
    throw new Error(parsed.error || `No se pudo subir la imagen a Railway (HTTP ${resp.status}).`);
  }
  return parsed.url;
}

export async function uploadImageAsset(params: {
  file: File;
  folder: MediaAssetFolder;
  maxDimension?: number;
  maxUploadLength?: number;
  fallbackMaxLength?: number;
}): Promise<string> {
  const defaultDim = params.folder === 'login' ? 1440 : 640;
  const defaultUploadLen = params.folder === 'login' ? 420000 : 240000;
  const defaultFallbackLen =
    params.fallbackMaxLength ??
    (params.folder === 'login' ? 80000 : params.folder === 'logos' ? 48000 : MAX_FIRESTORE_IMAGE_DATA_URL_LENGTH);

  const highResDataUrl = await compressImageFileToDataUrl(
    params.file,
    params.maxDimension ?? defaultDim,
    params.maxUploadLength ?? defaultUploadLen
  );

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await uploadDataUrlToMediaServer({
        dataUrl: highResDataUrl,
        folder: params.folder,
      });
    } catch {
      if (attempt === 0) {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }
    }
  }

  console.warn('No se pudo subir la imagen a Railway; usando respaldo temporal en línea.');
  if (highResDataUrl.length <= defaultFallbackLen) {
    return highResDataUrl;
  }

  return compressImageFileToDataUrl(
    params.file,
    params.folder === 'login' ? 900 : params.folder === 'logos' ? 420 : 320,
    defaultFallbackLen
  );
}

export function isDisplayableProductImage(src: string | undefined | null): boolean {
  if (!src) return false;
  const trimmed = src.trim();
  return (
    isSafeStoredMediaPath(trimmed) ||
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)
  );
}
