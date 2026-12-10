import { auth } from '../lib/firebase.ts';
import type { Customer, CustomerDocType } from '../types/erp.ts';

export interface DocumentLookupResponse {
  fullName: string;
  address: string;
  phone: string;
  email: string;
  status: string;
  condition: string;
  source: string;
}

export async function lookupPeruvianDocument(params: {
  docType: CustomerDocType;
  docNumber: string;
  existingCustomers?: Customer[];
}): Promise<DocumentLookupResponse> {
  const cleanNum = params.docNumber.replace(/\s+/g, '');

  if (params.docType !== 'dni' && params.docType !== 'ruc') {
    throw new Error('La búsqueda automática aplica únicamente para DNI (8 dígitos) y RUC (11 dígitos).');
  }

  if (params.docType === 'dni' && !/^\d{8}$/.test(cleanNum)) {
    throw new Error('Ingresa un DNI válido de 8 dígitos para buscar.');
  }

  if (params.docType === 'ruc' && !/^\d{11}$/.test(cleanNum)) {
    throw new Error('Ingresa un RUC válido de 11 dígitos para buscar.');
  }

  const localMatch = params.existingCustomers?.find(
    (c) => c.documentNumber === cleanNum && c.documentType === params.docType
  );
  if (localMatch) {
    return {
      fullName: localMatch.fullName,
      address: localMatch.address || '',
      phone: localMatch.phone || '',
      email: localMatch.email || '',
      status: localMatch.isActive ? 'ACTIVO' : 'INACTIVO',
      condition: '',
      source: 'Directorio del ERP',
    };
  }

  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error('Tu sesión expiró. Vuelve a iniciar sesión para consultar documentos.');
  }

  const response = await fetch(
    `/api/lookup-document?type=${encodeURIComponent(params.docType)}&number=${encodeURIComponent(cleanNum)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    }
  );

  let payload: {
    ok?: boolean;
    error?: string;
    data?: {
      fullName?: string;
      address?: string;
      status?: string;
      condition?: string;
      source?: string;
    };
  } = {};

  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    throw new Error('No se recibió respuesta válida del servidor de consultas.');
  }

  if (!response.ok || !payload.ok || !payload.data?.fullName) {
    throw new Error(payload.error || 'No se encontraron datos para el documento ingresado.');
  }

  return {
    fullName: payload.data.fullName,
    address: payload.data.address || '',
    phone: '',
    email: '',
    status: payload.data.status || '',
    condition: payload.data.condition || '',
    source: payload.data.source || (params.docType === 'ruc' ? 'SUNAT' : 'RENIEC'),
  };
}
