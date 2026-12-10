import type { Timestamp } from 'firebase/firestore';

function base64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.trim();
  const binary = atob(clean);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadXmlFromGzipBase64(xmlBase64: string, filename: string): Promise<void> {
  const bytes = base64ToUint8Array(xmlBase64);
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

  if (isGzip && typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('gzip');
      const decompressedStream = new Blob([bytes]).stream().pipeThrough(ds);
      const xmlBlob = await new Response(decompressedStream).blob();
      const xmlText = await xmlBlob.text();
      triggerBlobDownload(new Blob([xmlText], { type: 'application/xml;charset=utf-8' }), filename);
      return;
    } catch {
      // Fallback: descargar tal como viene si falla descompresión
    }
  }

  triggerBlobDownload(
    new Blob([bytes], { type: isGzip ? 'application/gzip' : 'application/xml;charset=utf-8' }),
    isGzip ? `${filename}.gz` : filename
  );
}

export function downloadZipFromBase64(cdrBase64: string, filename: string): void {
  const bytes = base64ToUint8Array(cdrBase64);
  triggerBlobDownload(new Blob([bytes], { type: 'application/zip' }), filename);
}

function toYmdLima(ts?: Timestamp | null): string {
  try {
    const date = ts ? ts.toDate() : new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    return parts;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function buildFallbackSunatQrString(params: {
  ruc: string;
  documentType: 'boleta' | 'factura' | 'nota_credito' | 'ticket';
  series: string;
  correlative: number;
  taxTotal: number;
  total: number;
  createdAt?: Timestamp | null;
  customerDocType: string;
  customerDocNumber: string;
  hash?: string;
}): string {
  const tipoDoc =
    params.documentType === 'factura'
      ? '01'
      : params.documentType === 'nota_credito'
        ? '07'
        : '03';
  const custType =
    params.customerDocType === 'ruc' || params.customerDocType === '6'
      ? '6'
      : params.customerDocType === 'dni' || params.customerDocType === '1'
        ? '1'
        : params.customerDocType === 'ce' || params.customerDocType === '4'
          ? '4'
          : '0';
  const custNum = params.customerDocNumber && params.customerDocNumber !== '-' ? params.customerDocNumber : '00000000';
  return [
    params.ruc || '20000000001',
    tipoDoc,
    params.series,
    String(params.correlative),
    params.taxTotal.toFixed(2),
    params.total.toFixed(2),
    toYmdLima(params.createdAt),
    custType,
    custNum,
    params.hash || '',
    '',
  ].join('|');
}
