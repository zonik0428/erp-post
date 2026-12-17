import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase.ts';
import type { Customer, CustomerDocType } from '../types/erp.ts';

export interface DocumentLookupResponse {
  fullName: string;
  address: string;
  phone: string;
  email: string;
  status: string;
  condition: string;
  source: string;
  existingCustomer?: Customer;
}

function buildDeterministicCustomerId(docType: CustomerDocType, docNumber: string): string {
  return `cust_${docType}_${docNumber}`
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 128);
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

  // 1. Buscar primero en memoria local (0 lecturas, 0 consumo de API externa)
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
      source: 'Base de datos ERP (memoria)',
      existingCustomer: localMatch,
    };
  }

  // 2. Buscar en toda la base de datos Firebase (cubre clientes más allá de los 300 iniciales)
  try {
    const custId = buildDeterministicCustomerId(params.docType, cleanNum);
    const snap = await getDoc(doc(db, 'customers', custId));
    if (snap.exists()) {
      const dbMatch: Customer = { id: snap.id, ...(snap.data() as Omit<Customer, 'id'>) };
      return {
        fullName: dbMatch.fullName,
        address: dbMatch.address || '',
        phone: dbMatch.phone || '',
        email: dbMatch.email || '',
        status: dbMatch.isActive ? 'ACTIVO' : 'INACTIVO',
        condition: '',
        source: 'Base de datos Firebase ERP (sin consumo API)',
        existingCustomer: dbMatch,
      };
    }
  } catch {
    // Si falla la lectura puntual en Firestore, continuar con respaldo externo
  }

  // 3. Recién si no existe en Firebase, consultar proveedor externo (Decolecta / APIsPeru)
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
