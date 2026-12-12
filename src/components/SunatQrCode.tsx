import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface SunatQrCodeProps {
  value: string;
  size?: number;
  className?: string;
}

export function SunatQrCode({ value, size = 112, className = '' }: SunatQrCodeProps) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    if (!value) {
      setDataUrl('');
      return;
    }
    QRCode.toDataURL(value, {
      width: Math.max(240, size * 4),
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return null;
  }

  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt="Código QR comprobante SUNAT"
      className={`thermal-qr-img inline-block bg-white border border-slate-200 print:border-black print:rounded-none rounded p-1 print:p-0.5 ${className}`}
    />
  );
}
