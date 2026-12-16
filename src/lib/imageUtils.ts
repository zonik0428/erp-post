export const MAX_FIRESTORE_IMAGE_DATA_URL_LENGTH = 56000;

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
    let targetW = Math.max(1, Math.round((img.width || maxDimension) * ratio));
    let targetH = Math.max(1, Math.round((img.height || maxDimension) * ratio));

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Tu navegador no permite procesar imágenes localmente.');
    }

    const attempts: { dimScale: number; mime: string; quality: number }[] = [
      { dimScale: 1, mime: 'image/webp', quality: 0.82 },
      { dimScale: 1, mime: 'image/webp', quality: 0.68 },
      { dimScale: 1, mime: 'image/jpeg', quality: 0.76 },
      { dimScale: 0.85, mime: 'image/webp', quality: 0.64 },
      { dimScale: 0.85, mime: 'image/jpeg', quality: 0.66 },
      { dimScale: 0.7, mime: 'image/webp', quality: 0.56 },
      { dimScale: 0.7, mime: 'image/jpeg', quality: 0.56 },
      { dimScale: 0.55, mime: 'image/webp', quality: 0.5 },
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

export function isDisplayableProductImage(src: string | undefined | null): boolean {
  if (!src) return false;
  return (
    /^https?:\/\//i.test(src) ||
    /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src)
  );
}
