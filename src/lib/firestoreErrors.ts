import { Timestamp } from 'firebase/firestore';
import { auth } from './firebase.ts';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function extractReadableError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed.error) {
      if (parsed.error.includes('Missing or insufficient permissions')) {
        return `Acceso denegado por las reglas de seguridad (${parsed.operationType ?? 'operación'} en ${parsed.path ?? 'base de datos'}).`;
      }
      return parsed.error;
    }
  } catch {
    // No es JSON estructurado; retornar mensaje limpio.
  }

  if (raw.includes('auth/invalid-credential') || raw.includes('auth/wrong-password') || raw.includes('auth/user-not-found')) {
    return 'Correo o contraseña incorrectos.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'Ya existe una cuenta registrada con ese correo electrónico.';
  }
  if (raw.includes('auth/weak-password')) {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (raw.includes('auth/operation-not-allowed')) {
    return 'El acceso con correo y contraseña aún no está habilitado en Firebase Authentication. Actívalo en Firebase Console > Authentication > Sign-in method > Correo electrónico/Contraseña.';
  }
  if (raw.includes('auth/popup-closed-by-user')) {
    return 'Se cerró la ventana de autenticación antes de completar el ingreso.';
  }
  if (raw.includes('auth/too-many-requests')) {
    return 'Demasiados intentos fallidos. Espera unos minutos antes de intentar nuevamente.';
  }
  return raw;
}

export function isFirestoreOfflineError(error: unknown): boolean {
  const raw = (error instanceof Error ? error.message : String(error)).toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '').toLowerCase()
      : '';
  return (
    (typeof navigator !== 'undefined' && !navigator.onLine) ||
    code === 'unavailable' ||
    raw.includes('offline') ||
    raw.includes('unavailable') ||
    raw.includes('failed to get document because the client is offline') ||
    raw.includes('network error') ||
    raw.includes('fetch')
  );
}

export function emailToDocId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
}

export function formatLimaDateTime(value: Timestamp | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Timestamp ? value.toDate() : value;
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatPEN(value: number | null | undefined): string {
  const num = Number.isFinite(value) ? Number(value) : 0;
  return `S/ ${num.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

