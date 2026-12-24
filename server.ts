import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import {
  applicationDefault,
  cert,
  getApp,
  getApps,
  initializeApp,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth as getAdminAuth, type Auth as AdminAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Carga variables de entorno locales (.env / .env.local) si existen, sin sobrescribir las del sistema
function loadLocalEnvFiles() {
  for (const fileName of ['.env.local', '.env']) {
    const filePath = path.resolve(__dirname, fileName);
    if (!fs.existsSync(filePath)) continue;
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (key && !(key in process.env)) {
          process.env[key] = val;
        }
      }
    } catch {
      // Ignorar archivos .env ilegibles
    }
  }
}

loadLocalEnvFiles();

interface FirebaseClientConfig {
  apiKey: string;
  projectId: string;
  databaseId: string;
}

function getFirebaseClientConfig(): FirebaseClientConfig {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      apiKey?: string;
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    return {
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '',
      databaseId:
        typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()
          ? parsed.firestoreDatabaseId.trim()
          : 'ai-studio-ff9ec70d-fe25-4965-a75b-8c060ba9bd22',
    };
  } catch {
    return {
      apiKey: '',
      projectId: '',
      databaseId: 'ai-studio-ff9ec70d-fe25-4965-a75b-8c060ba9bd22',
    };
  }
}

const FIREBASE_CLIENT_CFG = getFirebaseClientConfig();
const FIREBASE_WEB_API_KEY = FIREBASE_CLIENT_CFG.apiKey;
const ADMIN_ALLOWLIST_EMAILS = new Set(['zonik201694@gmail.com', 'zonik202004@gmail.com']);

interface VerifiedFirebaseIdentity {
  uid: string;
  email: string;
  idToken: string;
}

async function verifyFirebaseAuthIdentity(
  authHeader: string | undefined
): Promise<VerifiedFirebaseIdentity | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 4096 || !FIREBASE_WEB_API_KEY) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; disabled?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || user.disabled) return null;
    return {
      uid: user.localId,
      email: typeof user.email === 'string' ? user.email.trim().toLowerCase() : '',
      idToken,
    };
  } catch {
    return null;
  }
}

async function verifyFirebaseAuthHeader(authHeader: string | undefined): Promise<string | null> {
  const identity = await verifyFirebaseAuthIdentity(authHeader);
  return identity ? identity.uid : null;
}

type FirestoreValue = {
  stringValue?: string;
  booleanValue?: boolean;
  mapValue?: { fields?: Record<string, FirestoreValue> };
  arrayValue?: { values?: FirestoreValue[] };
};

async function fetchFirestoreDocWithToken(
  docPath: string,
  idToken: string
): Promise<{ exists: boolean; fields: Record<string, FirestoreValue> | null }> {
  const { projectId, databaseId } = FIREBASE_CLIENT_CFG;
  if (!projectId) {
    throw new Error('Firebase projectId not configured.');
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${docPath}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(5000),
  });
  if (resp.status === 404 || resp.status === 403 || resp.status === 401) {
    return { exists: false, fields: null };
  }
  if (!resp.ok) {
    throw new Error(`Firestore REST error ${resp.status}`);
  }
  const json = (await resp.json()) as { fields?: Record<string, FirestoreValue> };
  return { exists: true, fields: json.fields ?? {} };
}

function roleHasAnyAction(
  permissionsFields: Record<string, FirestoreValue> | undefined,
  mod: string,
  allowedActions: string[]
): boolean {
  const modVal = permissionsFields?.[mod];
  const values = modVal?.arrayValue?.values;
  if (!Array.isArray(values)) return false;
  return values.some(
    (v) => typeof v.stringValue === 'string' && allowedActions.includes(v.stringValue)
  );
}

async function authorizeMediaUpload(
  identity: VerifiedFirebaseIdentity,
  folder: string
): Promise<{ allowed: boolean; status: number; error?: string }> {
  if (identity.email && ADMIN_ALLOWLIST_EMAILS.has(identity.email)) {
    return { allowed: true, status: 200 };
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(identity.uid)) {
    return { allowed: false, status: 403, error: 'Identificador de usuario inválido.' };
  }

  try {
    const adminDoc = await fetchFirestoreDocWithToken(
      `admins/${encodeURIComponent(identity.uid)}`,
      identity.idToken
    );
    if (adminDoc.exists) {
      return { allowed: true, status: 200 };
    }

    const userDoc = await fetchFirestoreDocWithToken(
      `users/${encodeURIComponent(identity.uid)}`,
      identity.idToken
    );
    if (!userDoc.exists || !userDoc.fields) {
      return {
        allowed: false,
        status: 403,
        error: 'No tienes un perfil activo autorizado para subir imágenes.',
      };
    }

    const status = userDoc.fields.status?.stringValue ?? '';
    const isSuperAdmin = userDoc.fields.isSuperAdmin?.booleanValue === true;
    const roleId = userDoc.fields.roleId?.stringValue ?? '';

    if (status !== 'active') {
      return {
        allowed: false,
        status: 403,
        error: 'Tu cuenta no está activa para subir imágenes.',
      };
    }
    if (isSuperAdmin) {
      return { allowed: true, status: 200 };
    }
    if (!roleId || !/^[a-zA-Z0-9_-]{1,128}$/.test(roleId)) {
      return {
        allowed: false,
        status: 403,
        error: 'Tu rol no tiene permisos para subir imágenes.',
      };
    }

    const roleDoc = await fetchFirestoreDocWithToken(
      `roles/${encodeURIComponent(roleId)}`,
      identity.idToken
    );
    if (!roleDoc.exists || !roleDoc.fields) {
      return {
        allowed: false,
        status: 403,
        error: 'No se pudo validar tu rol para subir imágenes.',
      };
    }
    if (roleDoc.fields.isActive?.booleanValue === false) {
      return {
        allowed: false,
        status: 403,
        error: 'Tu rol se encuentra inactivo.',
      };
    }

    const perms = roleDoc.fields.permissions?.mapValue?.fields;
    if (folder === 'products') {
      if (roleHasAnyAction(perms, 'productos', ['crear', 'editar'])) {
        return { allowed: true, status: 200 };
      }
      return {
        allowed: false,
        status: 403,
        error: 'No tienes permiso para subir imágenes de productos.',
      };
    }

    if (folder === 'logos' || folder === 'login') {
      if (
        roleHasAnyAction(perms, 'panel_admin', ['editar']) ||
        roleHasAnyAction(perms, 'sedes_cajas', ['editar'])
      ) {
        return { allowed: true, status: 200 };
      }
      return {
        allowed: false,
        status: 403,
        error: 'No tienes permiso para actualizar logos o imágenes de acceso.',
      };
    }

    return { allowed: false, status: 403, error: 'Carpeta de destino no autorizada.' };
  } catch (err) {
    console.error('Error verificando permisos de subida de imagen:', err);
    return {
      allowed: false,
      status: 503,
      error: 'No se pudieron verificar tus permisos en este momento. Intenta nuevamente.',
    };
  }
}

async function authorizeSuperAdmin(
  identity: VerifiedFirebaseIdentity
): Promise<{ allowed: boolean; status: number; error?: string }> {
  if (identity.email && ADMIN_ALLOWLIST_EMAILS.has(identity.email)) {
    return { allowed: true, status: 200 };
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(identity.uid)) {
    return { allowed: false, status: 403, error: 'Identificador de administrador inválido.' };
  }

  try {
    const adminDoc = await fetchFirestoreDocWithToken(
      `admins/${encodeURIComponent(identity.uid)}`,
      identity.idToken
    );
    if (adminDoc.exists) {
      return { allowed: true, status: 200 };
    }

    const userDoc = await fetchFirestoreDocWithToken(
      `users/${encodeURIComponent(identity.uid)}`,
      identity.idToken
    );
    if (
      userDoc.exists &&
      userDoc.fields &&
      userDoc.fields.status?.stringValue === 'active' &&
      userDoc.fields.isSuperAdmin?.booleanValue === true
    ) {
      return { allowed: true, status: 200 };
    }

    return {
      allowed: false,
      status: 403,
      error: 'Solo un Administrador General activo puede restablecer contraseñas.',
    };
  } catch (err) {
    console.error('Error verificando permisos de administrador general:', err);
    return {
      allowed: false,
      status: 503,
      error: 'No se pudieron verificar tus permisos en este momento. Intenta nuevamente.',
    };
  }
}

let cachedAdminAuth: AdminAuth | null = null;

function parseServiceAccountFromEnv(): ServiceAccount | null {
  const rawJsonEnv = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || '';
  const rawB64Env = process.env.FIREBASE_SERVICE_ACCOUNT_B64?.trim() || '';
  let jsonText = '';

  if (rawJsonEnv) {
    jsonText = rawJsonEnv;
  } else if (rawB64Env) {
    try {
      jsonText = Buffer.from(rawB64Env, 'base64').toString('utf8').trim();
    } catch {
      throw new Error('FIREBASE_ADMIN_INVALID_SERVICE_ACCOUNT');
    }
  }

  if (!jsonText) return null;

  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    const projectId =
      typeof parsed.project_id === 'string'
        ? parsed.project_id.trim()
        : typeof parsed.projectId === 'string'
          ? parsed.projectId.trim()
          : FIREBASE_CLIENT_CFG.projectId;
    const clientEmail =
      typeof parsed.client_email === 'string'
        ? parsed.client_email.trim()
        : typeof parsed.clientEmail === 'string'
          ? parsed.clientEmail.trim()
          : '';
    const rawPrivateKey =
      typeof parsed.private_key === 'string'
        ? parsed.private_key
        : typeof parsed.privateKey === 'string'
          ? parsed.privateKey
          : '';
    const privateKey = rawPrivateKey.replace(/\\n/g, '\n');

    if (!clientEmail || !privateKey) {
      throw new Error('FIREBASE_ADMIN_INVALID_SERVICE_ACCOUNT');
    }

    return {
      projectId: projectId || undefined,
      clientEmail,
      privateKey,
    };
  } catch {
    throw new Error('FIREBASE_ADMIN_INVALID_SERVICE_ACCOUNT');
  }
}

function getFirebaseAdminAuth(): AdminAuth {
  if (cachedAdminAuth) return cachedAdminAuth;

  const hasExplicitCred = Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
      process.env.FIREBASE_SERVICE_ACCOUNT_B64?.trim() ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
  );

  if (!getApps().length) {
    const serviceAccount = parseServiceAccountFromEnv();
    if (serviceAccount) {
      initializeApp({
        credential: cert(serviceAccount),
        projectId: serviceAccount.projectId || FIREBASE_CLIENT_CFG.projectId || undefined,
      });
    } else if (hasExplicitCred) {
      initializeApp({
        credential: applicationDefault(),
        projectId: FIREBASE_CLIENT_CFG.projectId || undefined,
      });
    } else {
      throw new Error('FIREBASE_ADMIN_MISSING_CREDENTIALS');
    }
  }

  cachedAdminAuth = getAdminAuth(getApp());
  return cachedAdminAuth;
}

function isCredentialError(err: unknown): boolean {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('FIREBASE_ADMIN_MISSING_CREDENTIALS') ||
    msg.includes('FIREBASE_ADMIN_INVALID_SERVICE_ACCOUNT') ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('GOOGLE_APPLICATION_CREDENTIALS') ||
    msg.includes('Credential implementation') ||
    code === 'app/invalid-credential'
  );
}

interface DocumentLookupResult {
  documentType: 'dni' | 'ruc';
  documentNumber: string;
  fullName: string;
  address: string;
  status: string;
  condition: string;
  source: string;
}

function normalizeText(value: unknown, maxLen = 240): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, maxLen) : '';
}

async function queryDecolecta(
  type: 'dni' | 'ruc',
  number: string,
  token: string
): Promise<DocumentLookupResult> {
  const endpoint =
    type === 'dni'
      ? `https://api.decolecta.com/v1/reniec/dni?numero=${number}`
      : `https://api.decolecta.com/v1/sunat/ruc/full?numero=${number}`;

  const resp = await fetch(endpoint, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(8000),
  });

  if (resp.status === 404 || resp.status === 422) {
    throw new Error(
      type === 'dni'
        ? `No se encontraron datos en RENIEC para el DNI ${number}.`
        : `No se encontraron datos en SUNAT para el RUC ${number}.`
    );
  }

  if (resp.status === 401 || resp.status === 403) {
    throw new Error('El token de Decolecta configurado en el servidor es inválido o expiró.');
  }

  if (!resp.ok) {
    throw new Error(`El servicio de consulta respondió con código ${resp.status}.`);
  }

  const data = (await resp.json()) as Record<string, unknown>;

  if (type === 'dni') {
    const fullName =
      normalizeText(data.full_name, 160) ||
      [
        normalizeText(data.first_name, 60),
        normalizeText(data.first_last_name, 50),
        normalizeText(data.second_last_name, 50),
      ]
        .filter(Boolean)
        .join(' ') ||
      normalizeText(data.nombreCompleto, 160);

    if (!fullName) {
      throw new Error(`No se encontró nombre registrado para el DNI ${number}.`);
    }

    return {
      documentType: 'dni',
      documentNumber: number,
      fullName,
      address: '',
      status: 'ACTIVO',
      condition: '',
      source: 'RENIEC (Decolecta)',
    };
  }

  const razonSocial =
    normalizeText(data.razon_social, 160) ||
    normalizeText(data.nombre_o_razon_social, 160) ||
    normalizeText(data.razonSocial, 160);

  if (!razonSocial) {
    throw new Error(`No se encontró razón social para el RUC ${number}.`);
  }

  const baseAddress = normalizeText(data.direccion, 180) || normalizeText(data.direccion_completa, 220);
  const districtParts = [
    normalizeText(data.distrito, 40),
    normalizeText(data.provincia, 40),
    normalizeText(data.departamento, 40),
  ].filter(Boolean);

  const fullAddress =
    baseAddress && districtParts.length > 0 && !baseAddress.toUpperCase().includes(districtParts[0].toUpperCase())
      ? `${baseAddress} - ${districtParts.join(', ')}`.slice(0, 240)
      : baseAddress;

  return {
    documentType: 'ruc',
    documentNumber: number,
    fullName: razonSocial,
    address: fullAddress,
    status: normalizeText(data.estado, 40),
    condition: normalizeText(data.condicion, 40),
    source: 'SUNAT (Decolecta)',
  };
}

async function queryApisPeru(
  type: 'dni' | 'ruc',
  number: string,
  token: string
): Promise<DocumentLookupResult> {
  const endpoint =
    type === 'dni'
      ? `https://dniruc.apisperu.com/api/v1/dni/${number}?token=${encodeURIComponent(token)}`
      : `https://dniruc.apisperu.com/api/v1/ruc/${number}?token=${encodeURIComponent(token)}`;

  const resp = await fetch(endpoint, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });

  if (resp.status === 401 || resp.status === 403) {
    throw new Error('El token de APIsPeru configurado en el servidor es inválido o expiró.');
  }

  if (!resp.ok) {
    throw new Error(`El servicio APIsPeru respondió con código ${resp.status}.`);
  }

  const data = (await resp.json()) as Record<string, unknown>;
  if (data.success === false) {
    throw new Error(normalizeText(data.message, 180) || 'Documento no encontrado.');
  }

  if (type === 'dni') {
    const fullName = [
      normalizeText(data.nombres, 60),
      normalizeText(data.apellidoPaterno, 50),
      normalizeText(data.apellidoMaterno, 50),
    ]
      .filter(Boolean)
      .join(' ');

    if (!fullName) {
      throw new Error(`No se encontraron datos en RENIEC para el DNI ${number}.`);
    }

    return {
      documentType: 'dni',
      documentNumber: number,
      fullName,
      address: '',
      status: 'ACTIVO',
      condition: '',
      source: 'RENIEC (APIsPeru)',
    };
  }

  const razonSocial = normalizeText(data.razonSocial, 160);
  if (!razonSocial) {
    throw new Error(`No se encontraron datos en SUNAT para el RUC ${number}.`);
  }

  const baseAddress = normalizeText(data.direccion, 180);
  const districtParts = [
    normalizeText(data.distrito, 40),
    normalizeText(data.provincia, 40),
    normalizeText(data.departamento, 40),
  ].filter(Boolean);

  const fullAddress =
    baseAddress && districtParts.length > 0 && !baseAddress.toUpperCase().includes(districtParts[0].toUpperCase())
      ? `${baseAddress} - ${districtParts.join(', ')}`.slice(0, 240)
      : baseAddress;

  return {
    documentType: 'ruc',
    documentNumber: number,
    fullName: razonSocial,
    address: fullAddress,
    status: normalizeText(data.estado, 40),
    condition: normalizeText(data.condicion, 40),
    source: 'SUNAT (APIsPeru)',
  };
}

function resolvePersistentDataDir(): { dir: string; isPersistentMount: boolean } {
  const candidates = [
    (process.env.RAILWAY_VOLUME_MOUNT_PATH || '').trim(),
    '/data',
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return { dir, isPersistentMount: true };
    } catch {
      // Continuar con el siguiente candidato si no es escribible
    }
  }

  const localDir = path.resolve(__dirname, '.data');
  fs.mkdirSync(localDir, { recursive: true });
  return { dir: localDir, isPersistentMount: false };
}

const DATA_ROOT_INFO = resolvePersistentDataDir();
const DATA_ROOT = DATA_ROOT_INFO.dir;
const DATA_ROOT_IS_PERSISTENT = DATA_ROOT_INFO.isPersistentMount;
const MEDIA_ROOT = path.join(DATA_ROOT, 'media');
const SUNAT_XML_DIR = path.join(DATA_ROOT, 'sunat', 'xml');
const SUNAT_CDR_DIR = path.join(DATA_ROOT, 'sunat', 'cdr');
const SUNAT_PAYLOAD_DIR = path.join(DATA_ROOT, 'sunat', 'payload');
const ALLOWED_MEDIA_FOLDERS = new Set(['products', 'logos', 'login']);

for (const sub of ['products', 'logos', 'login']) {
  fs.mkdirSync(path.join(MEDIA_ROOT, sub), { recursive: true });
}
fs.mkdirSync(SUNAT_XML_DIR, { recursive: true });
fs.mkdirSync(SUNAT_CDR_DIR, { recursive: true });
fs.mkdirSync(SUNAT_PAYLOAD_DIR, { recursive: true });

function getDirectoryStats(dirPath: string): { fileCount: number; bytes: number } {
  let fileCount = 0;
  let bytes = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      try {
        const st = fs.statSync(path.join(dirPath, entry.name));
        fileCount += 1;
        bytes += st.size;
      } catch {
        // Ignorar archivo removido durante lectura
      }
    }
  } catch {
    return { fileCount: 0, bytes: 0 };
  }
  return { fileCount, bytes };
}

function verifyImageMagicBytes(mime: string, buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff ? 'jpg' : null;
  }
  if (mime === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 ? 'png' : null;
  }
  if (mime === 'image/webp') {
    const riff = buf.subarray(0, 4).toString('ascii') === 'RIFF';
    const webp = buf.subarray(8, 12).toString('ascii') === 'WEBP';
    return riff && webp ? 'webp' : null;
  }
  return null;
}

function saveSunatDiskFile(
  kind: 'xml' | 'cdr',
  baseName: string,
  base64Content: string
): string {
  const cleanB64 = (base64Content || '').trim();
  if (!cleanB64) return '';
  try {
    const raw = Buffer.from(cleanB64, 'base64');
    if (raw.length === 0) return '';
    const safeStem = baseName.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'doc';
    const ext = kind === 'xml' ? (raw[0] === 0x1f && raw[1] === 0x8b ? 'xml.gz' : 'xml') : 'zip';
    const fileName = `${safeStem}.${ext}`;
    const targetDir = kind === 'xml' ? SUNAT_XML_DIR : SUNAT_CDR_DIR;
    const resolved = path.resolve(targetDir, fileName);
    if (!resolved.startsWith(targetDir + path.sep)) return '';
    fs.writeFileSync(resolved, raw);
    const stat = fs.statSync(resolved);
    if (stat.size !== raw.length) return '';
    return `/api/sunat/file?kind=${kind}&name=${encodeURIComponent(fileName)}`;
  } catch (err) {
    console.error(`Error guardando archivo SUNAT ${kind} en disco:`, err);
    return '';
  }
}

function saveSunatPayloadFile(baseName: string, jsonText: string): { url: string; bytes: number } {
  const trimmed = (jsonText || '').trim();
  if (!trimmed) return { url: '', bytes: 0 };
  try {
    const buf = Buffer.from(trimmed, 'utf8');
    if (buf.length === 0 || buf.length > 220_000) return { url: '', bytes: 0 };
    const safeStem = baseName.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'payload';
    const fileName = `${safeStem}.json`;
    const resolved = path.resolve(SUNAT_PAYLOAD_DIR, fileName);
    if (!resolved.startsWith(SUNAT_PAYLOAD_DIR + path.sep)) return { url: '', bytes: 0 };
    fs.writeFileSync(resolved, buf);
    const stat = fs.statSync(resolved);
    if (stat.size !== buf.length) return { url: '', bytes: 0 };
    return {
      url: `/api/sunat/file?kind=payload&name=${encodeURIComponent(fileName)}`,
      bytes: buf.length,
    };
  } catch (err) {
    console.error('Error guardando payload JSON SUNAT en disco:', err);
    return { url: '', bytes: 0 };
  }
}

const sunatPayloadAuthzCache = new Map<string, number>();
const SUNAT_PAYLOAD_AUTHZ_TTL_MS = 120_000;

async function authorizeSunatPayloadWrite(
  identity: VerifiedFirebaseIdentity
): Promise<{ allowed: boolean; status: number; error?: string }> {
  if (identity.email && ADMIN_ALLOWLIST_EMAILS.has(identity.email)) {
    return { allowed: true, status: 200 };
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(identity.uid)) {
    return { allowed: false, status: 403, error: 'Identificador de usuario inválido.' };
  }
  const now = Date.now();
  const cachedUntil = sunatPayloadAuthzCache.get(identity.uid);
  if (typeof cachedUntil === 'number' && cachedUntil > now) {
    return { allowed: true, status: 200 };
  }
  const cacheAllowed = () => {
    if (sunatPayloadAuthzCache.size >= 500) {
      for (const [k, exp] of sunatPayloadAuthzCache) {
        if (exp <= now) sunatPayloadAuthzCache.delete(k);
      }
      if (sunatPayloadAuthzCache.size >= 500) {
        const oldestKey = sunatPayloadAuthzCache.keys().next().value;
        if (oldestKey) sunatPayloadAuthzCache.delete(oldestKey);
      }
    }
    sunatPayloadAuthzCache.set(identity.uid, now + SUNAT_PAYLOAD_AUTHZ_TTL_MS);
  };
  try {
    const adminDoc = await fetchFirestoreDocWithToken(
      `admins/${encodeURIComponent(identity.uid)}`,
      identity.idToken
    );
    if (adminDoc.exists) {
      cacheAllowed();
      return { allowed: true, status: 200 };
    }

    const userDoc = await fetchFirestoreDocWithToken(
      `users/${encodeURIComponent(identity.uid)}`,
      identity.idToken
    );
    if (!userDoc.exists || !userDoc.fields) {
      return { allowed: false, status: 403, error: 'Usuario no autorizado.' };
    }
    if (userDoc.fields.status?.stringValue !== 'active') {
      return { allowed: false, status: 403, error: 'Cuenta inactiva.' };
    }
    if (userDoc.fields.isSuperAdmin?.booleanValue === true) {
      cacheAllowed();
      return { allowed: true, status: 200 };
    }
    const roleId = userDoc.fields.roleId?.stringValue ?? '';
    if (!roleId || !/^[a-zA-Z0-9_-]{1,128}$/.test(roleId)) {
      return { allowed: false, status: 403, error: 'Rol no autorizado.' };
    }
    const roleDoc = await fetchFirestoreDocWithToken(
      `roles/${encodeURIComponent(roleId)}`,
      identity.idToken
    );
    if (!roleDoc.exists || !roleDoc.fields || roleDoc.fields.isActive?.booleanValue === false) {
      return { allowed: false, status: 403, error: 'Rol inactivo o no encontrado.' };
    }
    const perms = roleDoc.fields.permissions?.mapValue?.fields;
    if (
      roleHasAnyAction(perms, 'pos_ventas', ['crear']) ||
      roleHasAnyAction(perms, 'facturacion_sunat', ['crear', 'editar', 'anular'])
    ) {
      cacheAllowed();
      return { allowed: true, status: 200 };
    }
    return { allowed: false, status: 403, error: 'Sin permiso para guardar comprobantes SUNAT.' };
  } catch (err) {
    console.error('Error verificando permisos de escritura SUNAT:', err);
    return { allowed: false, status: 503, error: 'No se pudieron verificar permisos.' };
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api/media/upload', express.json({ limit: '1500kb' }));
  app.use('/api/sunat/store-payload', express.json({ limit: '256kb' }));
  app.use('/api/sunat/migrate-blob', express.json({ limit: '300kb' }));
  app.use('/api/sunat/emit', express.json({ limit: '256kb' }));
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/media/upload', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const identity = await verifyFirebaseAuthIdentity(req.headers.authorization);
    if (!identity) {
      res.status(401).json({ ok: false, error: 'Sesión no válida. Vuelve a iniciar sesión para subir imágenes.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      folder?: unknown;
      dataUrl?: unknown;
    };

    const folder = typeof body.folder === 'string' ? body.folder.trim().toLowerCase() : '';
    if (!ALLOWED_MEDIA_FOLDERS.has(folder)) {
      res.status(400).json({ ok: false, error: 'Carpeta de destino inválida.' });
      return;
    }

    const authz = await authorizeMediaUpload(identity, folder);
    if (!authz.allowed) {
      res.status(authz.status).json({
        ok: false,
        error: authz.error || 'No tienes permisos para subir esta imagen.',
      });
      return;
    }

    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
    const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
    if (!match) {
      res.status(400).json({ ok: false, error: 'Formato de imagen inválido. Usa JPG, PNG o WebP.' });
      return;
    }

    const mime = match[1].toLowerCase();
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length === 0 || buf.length > 900_000) {
      res.status(413).json({ ok: false, error: 'La imagen comprimida supera el máximo permitido (900 KB).' });
      return;
    }

    const ext = verifyImageMagicBytes(mime, buf);
    if (!ext) {
      res.status(400).json({ ok: false, error: 'El contenido del archivo no coincide con una imagen válida.' });
      return;
    }

    const folderDir = path.resolve(MEDIA_ROOT, folder);
    const fileName = `img_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
    const resolvedFile = path.resolve(folderDir, fileName);
    if (!resolvedFile.startsWith(folderDir + path.sep)) {
      res.status(400).json({ ok: false, error: 'Ruta de guardado inválida.' });
      return;
    }

    try {
      fs.writeFileSync(resolvedFile, buf);
      res.json({ ok: true, url: `/api/media/${folder}/${fileName}`, bytes: buf.length });
    } catch (err) {
      console.error('Error guardando imagen en volumen persistente:', err);
      res.status(500).json({ ok: false, error: 'No se pudo guardar la imagen en el disco del servidor.' });
    }
  });

  app.post('/api/admin/reset-user-password', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const identity = await verifyFirebaseAuthIdentity(req.headers.authorization);
    if (!identity) {
      res.status(401).json({
        ok: false,
        error: 'Sesión no válida o expirada. Vuelve a iniciar sesión e intenta nuevamente.',
      });
      return;
    }

    const authz = await authorizeSuperAdmin(identity);
    if (!authz.allowed) {
      res.status(authz.status).json({
        ok: false,
        error: authz.error || 'No tienes permisos para restablecer contraseñas.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      targetUid?: unknown;
      newPassword?: unknown;
    };

    const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ ok: false, error: 'Identificador de usuario inválido.' });
      return;
    }
    if (targetUid === identity.uid) {
      res.status(400).json({
        ok: false,
        error: 'Para cambiar tu propia contraseña usa la opción de Mi perfil.',
      });
      return;
    }
    if (!newPassword.trim() || newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({
        ok: false,
        error: 'La contraseña temporal debe tener entre 6 y 128 caracteres.',
      });
      return;
    }

    let adminAuth: AdminAuth;
    try {
      adminAuth = getFirebaseAdminAuth();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('FIREBASE_ADMIN_INVALID_SERVICE_ACCOUNT')) {
        res.status(503).json({
          ok: false,
          error:
            'La credencial de Firebase Admin en el servidor no tiene un formato JSON válido. Revisa FIREBASE_SERVICE_ACCOUNT_JSON o FIREBASE_SERVICE_ACCOUNT_B64 en Railway.',
        });
        return;
      }
      res.status(503).json({
        ok: false,
        error:
          'El servidor aún no tiene configurada la llave de Firebase Admin (FIREBASE_SERVICE_ACCOUNT_JSON o FIREBASE_SERVICE_ACCOUNT_B64 en las variables de Railway).',
      });
      return;
    }

    try {
      await adminAuth.updateUser(targetUid, { password: newPassword });
      await adminAuth.revokeRefreshTokens(targetUid);
      res.json({ ok: true, revokedSessions: true });
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';

      if (code === 'auth/user-not-found') {
        res.status(404).json({
          ok: false,
          error: 'La cuenta de acceso del usuario no existe en Firebase Auth.',
        });
        return;
      }
      if (code === 'auth/invalid-password') {
        res.status(400).json({
          ok: false,
          error: 'La contraseña no cumple los requisitos mínimos de seguridad (mínimo 6 caracteres).',
        });
        return;
      }
      if (isCredentialError(err)) {
        res.status(503).json({
          ok: false,
          error:
            'No se pudo autenticar con Firebase Admin. Verifica FIREBASE_SERVICE_ACCOUNT_JSON o FIREBASE_SERVICE_ACCOUNT_B64 en las variables del servidor.',
        });
        return;
      }

      console.error('Error restableciendo contraseña de usuario (uid omitido por seguridad):', code || 'unknown');
      res.status(500).json({
        ok: false,
        error: 'No se pudo actualizar la contraseña del usuario en este momento.',
      });
    }
  });

  app.get('/api/media/:folder/:fileName', (req: Request, res: Response) => {
    const folder = typeof req.params.folder === 'string' ? req.params.folder.trim().toLowerCase() : '';
    const fileName = typeof req.params.fileName === 'string' ? req.params.fileName.trim() : '';

    if (!ALLOWED_MEDIA_FOLDERS.has(folder)) {
      res.status(404).end();
      return;
    }
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(webp|jpg|jpeg|png)$/i.test(fileName)) {
      res.status(404).end();
      return;
    }

    const folderDir = path.resolve(MEDIA_ROOT, folder);
    const resolvedFile = path.resolve(folderDir, fileName);
    if (!resolvedFile.startsWith(folderDir + path.sep) || !fs.existsSync(resolvedFile)) {
      res.status(404).end();
      return;
    }

    const ext = path.extname(fileName).toLowerCase();
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : 'image/webp';

    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(resolvedFile);
  });

  app.get('/api/sunat/file', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const uid = await verifyFirebaseAuthHeader(req.headers.authorization);
    if (!uid) {
      res.status(401).json({ ok: false, error: 'Sesión no válida.' });
      return;
    }

    const kind = typeof req.query.kind === 'string' ? req.query.kind.trim().toLowerCase() : '';
    const fileName = typeof req.query.name === 'string' ? req.query.name.trim() : '';

    if (kind !== 'xml' && kind !== 'cdr' && kind !== 'payload') {
      res.status(400).json({ ok: false, error: 'Tipo de archivo inválido.' });
      return;
    }
    const validFileName =
      kind === 'payload'
        ? /^[A-Za-z0-9_-]{3,80}\.json$/.test(fileName)
        : /^[A-Za-z0-9_-]{3,80}\.(xml\.gz|xml|zip)$/.test(fileName);
    if (!validFileName) {
      res.status(400).json({ ok: false, error: 'Nombre de archivo inválido.' });
      return;
    }

    const targetDir = path.resolve(
      kind === 'xml' ? SUNAT_XML_DIR : kind === 'cdr' ? SUNAT_CDR_DIR : SUNAT_PAYLOAD_DIR
    );
    const resolvedFile = path.resolve(targetDir, fileName);
    if (!resolvedFile.startsWith(targetDir + path.sep) || !fs.existsSync(resolvedFile)) {
      res.status(404).json({ ok: false, error: 'El archivo ya no se encuentra en el servidor.' });
      return;
    }

    const mime =
      kind === 'payload'
        ? 'application/json; charset=utf-8'
        : fileName.endsWith('.zip')
          ? 'application/zip'
          : fileName.endsWith('.xml.gz')
            ? 'application/gzip'
            : 'application/xml; charset=utf-8';

    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolvedFile);
  });

  app.post('/api/sunat/store-payload', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const identity = await verifyFirebaseAuthIdentity(req.headers.authorization);
    if (!identity) {
      res.status(401).json({ ok: false, error: 'Sesión no válida.' });
      return;
    }
    const authz = await authorizeSunatPayloadWrite(identity);
    if (!authz.allowed) {
      res.status(authz.status).json({ ok: false, error: authz.error || 'No autorizado.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      baseName?: unknown;
      jsonText?: unknown;
    };
    const baseName = typeof body.baseName === 'string' ? body.baseName.trim() : '';
    const jsonText = typeof body.jsonText === 'string' ? body.jsonText : '';
    if (!baseName || !jsonText.trim()) {
      res.status(400).json({ ok: false, error: 'Falta baseName o contenido JSON.' });
      return;
    }
    try {
      JSON.parse(jsonText);
    } catch {
      res.status(400).json({ ok: false, error: 'El contenido no es JSON válido.' });
      return;
    }

    const saved = saveSunatPayloadFile(baseName, jsonText);
    if (!saved.url) {
      res.status(500).json({ ok: false, error: 'No se pudo guardar el JSON en el volumen persistente.' });
      return;
    }
    res.json({ ok: true, payloadUrl: saved.url, bytes: saved.bytes });
  });

  app.post('/api/sunat/migrate-blob', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const identity = await verifyFirebaseAuthIdentity(req.headers.authorization);
    if (!identity) {
      res.status(401).json({ ok: false, error: 'Sesión no válida.' });
      return;
    }
    const authz = await authorizeSuperAdmin(identity);
    if (!authz.allowed) {
      res.status(authz.status).json({
        ok: false,
        error: authz.error || 'Solo el administrador principal puede ejecutar la migración.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      kind?: unknown;
      baseName?: unknown;
      content?: unknown;
    };
    const kind = typeof body.kind === 'string' ? body.kind.trim().toLowerCase() : '';
    const baseName = typeof body.baseName === 'string' ? body.baseName.trim() : '';
    const content = typeof body.content === 'string' ? body.content : '';

    if ((kind !== 'xml' && kind !== 'cdr' && kind !== 'payload') || !baseName || !content.trim()) {
      res.status(400).json({ ok: false, error: 'Parámetros de migración inválidos.' });
      return;
    }

    if (kind === 'payload') {
      try {
        JSON.parse(content);
      } catch {
        res.status(400).json({ ok: false, error: 'El payload histórico no es JSON válido.' });
        return;
      }
      const saved = saveSunatPayloadFile(baseName, content);
      if (!saved.url) {
        res.status(500).json({ ok: false, error: 'No se pudo guardar el archivo JSON en Railway.' });
        return;
      }
      res.json({ ok: true, url: saved.url, bytes: saved.bytes });
      return;
    }

    const savedUrl = saveSunatDiskFile(kind, baseName, content);
    if (!savedUrl) {
      res.status(500).json({ ok: false, error: `No se pudo guardar el archivo ${kind.toUpperCase()} en Railway.` });
      return;
    }
    const rawLen = Buffer.from(content.trim(), 'base64').length;
    res.json({ ok: true, url: savedUrl, bytes: rawLen });
  });

  app.get('/api/lookup-document', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');

    const uid = await verifyFirebaseAuthHeader(req.headers.authorization);
    if (!uid) {
      res.status(401).json({ ok: false, error: 'Sesión no válida. Vuelve a iniciar sesión en el ERP.' });
      return;
    }

    const rawType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
    const rawNumber = typeof req.query.number === 'string' ? req.query.number.replace(/\s+/g, '') : '';

    if (rawType !== 'dni' && rawType !== 'ruc') {
      res.status(400).json({ ok: false, error: 'Solo se admite consulta automática para DNI o RUC.' });
      return;
    }

    if (rawType === 'dni' && !/^\d{8}$/.test(rawNumber)) {
      res.status(400).json({ ok: false, error: 'Ingresa un DNI válido de 8 dígitos numéricos.' });
      return;
    }

    if (rawType === 'ruc' && !/^\d{11}$/.test(rawNumber)) {
      res.status(400).json({ ok: false, error: 'Ingresa un RUC válido de 11 dígitos numéricos.' });
      return;
    }

    const decolectaToken = (process.env.DECOLECTA_API_TOKEN || '').trim();
    const apisPeruToken = (process.env.APISPERU_TOKEN || '').trim();

    if (!decolectaToken && !apisPeruToken) {
      res.status(503).json({
        ok: false,
        missingToken: true,
        error:
          'Falta configurar el token de consulta en el servidor (DECOLECTA_API_TOKEN o APISPERU_TOKEN). Puedes llenar los datos manualmente mientras tanto.',
      });
      return;
    }

    try {
      const result = decolectaToken
        ? await queryDecolecta(rawType, rawNumber, decolectaToken)
        : await queryApisPeru(rawType, rawNumber, apisPeruToken);

      res.json({ ok: true, data: result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo consultar el documento en este momento.';
      res.status(404).json({ ok: false, error: msg });
    }
  });

  const ALLOWED_PSE_HOSTS = new Set(['api.nubefact.com', 'demo.nubefact.com']);

  function resolveSafePseEndpoint(rawUrl: unknown): string {
    const serverOverride = (process.env.SUNAT_PSE_URL || '').trim();
    const candidate = serverOverride || (typeof rawUrl === 'string' ? rawUrl.trim() : '');
    if (!candidate) {
      throw new Error('Configura la URL Endpoint de NubeFact en Configuración → Facturación SUNAT.');
    }
    if (candidate.includes('demo-homologacion')) {
      throw new Error('Reemplaza la URL de ejemplo por la Ruta real que te entrega NubeFact en tu panel API.');
    }
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new Error('La URL del proveedor PSE no tiene un formato válido.');
    }
    if (parsed.protocol !== 'https:' || !ALLOWED_PSE_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new Error('Host PSE no permitido. Usa la URL oficial HTTPS de NubeFact (api.nubefact.com).');
    }
    if (parsed.username || parsed.password) {
      throw new Error('La URL PSE no debe contener credenciales embebidas.');
    }
    return parsed.toString();
  }

  function sanitizeHttpsLink(val: unknown, maxLen = 500): string {
    if (typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (!trimmed.startsWith('https://')) return '';
    return trimmed.slice(0, maxLen);
  }

  const MAX_CONCURRENT_GREENTER_JOBS = 2;
  const MAX_QUEUED_GREENTER_JOBS = 30;
  let activeGreenterJobs = 0;
  const greenterWaitQueue: Array<() => void> = [];

  function acquireGreenterSlot(): Promise<boolean> {
    if (activeGreenterJobs < MAX_CONCURRENT_GREENTER_JOBS) {
      activeGreenterJobs += 1;
      return Promise.resolve(true);
    }
    if (greenterWaitQueue.length >= MAX_QUEUED_GREENTER_JOBS) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const idx = greenterWaitQueue.indexOf(grant);
        if (idx >= 0) greenterWaitQueue.splice(idx, 1);
        resolve(false);
      }, 15000);

      const grant = () => {
        clearTimeout(timer);
        activeGreenterJobs += 1;
        resolve(true);
      };

      greenterWaitQueue.push(grant);
    });
  }

  function releaseGreenterSlot() {
    activeGreenterJobs = Math.max(0, activeGreenterJobs - 1);
    const next = greenterWaitQueue.shift();
    if (next) {
      next();
    }
  }

  function spawnGreenterPhp(inputObj: Record<string, unknown>): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      const scriptPath = path.resolve(__dirname, 'sunat', 'emit.php');
      if (!fs.existsSync(scriptPath)) {
        resolve({
          ok: false,
          missingEngine: true,
          pseStatus: 'pending_send',
          error: 'No se encontró sunat/emit.php en el servidor.',
        });
        return;
      }

      const child = spawn('php', [scriptPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env,
      });

      let stdout = '';
      let stderr = '';
      let finished = false;

      const timer = setTimeout(() => {
        if (!finished) {
          finished = true;
          child.kill('SIGKILL');
          resolve({
            ok: false,
            pseStatus: 'pending_send',
            error: 'Tiempo de espera agotado conectando con los servidores de SUNAT (20s). Reintenta en unos segundos.',
          });
        }
      }, 20000);

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });

      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      child.on('error', (err: NodeJS.ErrnoException) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (err.code === 'ENOENT') {
          resolve({
            ok: false,
            missingEngine: true,
            pseStatus: 'pending_send',
            error: 'PHP / Greenter no está instalado en este entorno local. En Railway (Dockerfile) funciona automáticamente.',
          });
          return;
        }
        resolve({
          ok: false,
          pseStatus: 'pending_send',
          error: 'No se pudo iniciar el motor SUNAT Greenter.',
        });
      });

      child.on('close', () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try {
          const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
          resolve(parsed);
        } catch {
          resolve({
            ok: false,
            pseStatus: 'observed',
            error: normalizeText(stderr || stdout || 'Respuesta inválida del motor SUNAT.', 280),
          });
        }
      });

      child.stdin.write(JSON.stringify(inputObj));
      child.stdin.end();
    });
  }

  async function runGreenterPhp(inputObj: Record<string, unknown>): Promise<Record<string, unknown>> {
    const acquired = await acquireGreenterSlot();
    if (!acquired) {
      return {
        ok: false,
        pseStatus: 'pending_send',
        error: 'Cola de emisión SUNAT ocupada por alto tráfico simultáneo. El comprobante quedó guardado para reenvío en segundos.',
      };
    }
    try {
      return await spawnGreenterPhp(inputObj);
    } finally {
      releaseGreenterSlot();
    }
  }

  app.get('/api/sunat/status', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const uid = await verifyFirebaseAuthHeader(req.headers.authorization);
    if (!uid) {
      res.status(401).json({ ok: false, error: 'Sesión no válida.' });
      return;
    }

    const vendorReady = fs.existsSync(path.resolve(__dirname, 'sunat', 'vendor', 'autoload.php'));
    const envRuc = (process.env.SUNAT_RUC || '').replace(/\D/g, '');
    const globalHasCert = Boolean(
      ((process.env.SUNAT_CERT_PFX_B64 || '').trim() &&
        (process.env.SUNAT_CERT_PASSWORD || '').trim()) ||
        (process.env.SUNAT_CERT_PEM_B64 || '').trim()
    );
    const globalHasSolCreds = Boolean(
      (process.env.SUNAT_SOL_USER || '').trim() &&
        (process.env.SUNAT_SOL_PASS || '').trim()
    );

    const rucMap = new Map<string, { ruc: string; hasCert: boolean; hasSolCreds: boolean }>();
    if (/^\d{11}$/.test(envRuc) && (globalHasCert || globalHasSolCreds)) {
      rucMap.set(envRuc, {
        ruc: envRuc,
        hasCert: globalHasCert,
        hasSolCreds: globalHasSolCreds,
      });
    }
    for (const [k, v] of Object.entries(process.env)) {
      if (!v || !v.trim()) continue;
      const m = k.match(/^SUNAT_(?:CERT_PFX_B64|CERT_PEM_B64|SOL_USER|SOL_PASS)_(\d{11})$/);
      if (!m) continue;
      const ruc = m[1];
      const hasCert = Boolean(
        ((process.env[`SUNAT_CERT_PFX_B64_${ruc}`] || '').trim() &&
          (process.env[`SUNAT_CERT_PASSWORD_${ruc}`] || '').trim()) ||
          (process.env[`SUNAT_CERT_PEM_B64_${ruc}`] || '').trim()
      );
      const hasSolCreds = Boolean(
        (process.env[`SUNAT_SOL_USER_${ruc}`] || '').trim() &&
          (process.env[`SUNAT_SOL_PASS_${ruc}`] || '').trim()
      );
      rucMap.set(ruc, { ruc, hasCert, hasSolCreds });
    }

    const configuredRucs = Array.from(rucMap.values());
    const hasCert = globalHasCert || configuredRucs.some((r) => r.hasCert);
    const hasSolCreds = globalHasSolCreds || configuredRucs.some((r) => r.hasSolCreds);
    const rucMasked = envRuc.length === 11 ? `${envRuc.slice(0, 4)}***${envRuc.slice(-2)}` : '';

    const xmlStats = getDirectoryStats(SUNAT_XML_DIR);
    const cdrStats = getDirectoryStats(SUNAT_CDR_DIR);
    const payloadStats = getDirectoryStats(SUNAT_PAYLOAD_DIR);
    const mediaProducts = getDirectoryStats(path.join(MEDIA_ROOT, 'products'));
    const mediaLogos = getDirectoryStats(path.join(MEDIA_ROOT, 'logos'));
    const mediaLogin = getDirectoryStats(path.join(MEDIA_ROOT, 'login'));
    const mediaFiles = mediaProducts.fileCount + mediaLogos.fileCount + mediaLogin.fileCount;
    const mediaBytes = mediaProducts.bytes + mediaLogos.bytes + mediaLogin.bytes;
    const sunatBytes = xmlStats.bytes + cdrStats.bytes + payloadStats.bytes;

    res.json({
      ok: true,
      greenterReady: vendorReady,
      hasCert,
      hasSolCreds,
      rucMasked,
      configuredRucs,
      hasNubefactToken: Boolean((process.env.SUNAT_PSE_TOKEN || '').trim()),
      storage: {
        isPersistentMount: DATA_ROOT_IS_PERSISTENT,
        xmlFiles: xmlStats.fileCount,
        cdrFiles: cdrStats.fileCount,
        payloadFiles: payloadStats.fileCount,
        mediaFiles,
        sunatBytes,
        mediaBytes,
        totalBytes: sunatBytes + mediaBytes,
      },
    });
  });

  app.post('/api/sunat/emit', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');

    const uid = await verifyFirebaseAuthHeader(req.headers.authorization);
    if (!uid) {
      res.status(401).json({ ok: false, error: 'Sesión no válida. Vuelve a iniciar sesión en el ERP.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      provider?: unknown;
      mode?: unknown;
      endpointUrl?: unknown;
      directPayload?: unknown;
      payload?: unknown;
    };

    const provider = typeof body.provider === 'string' ? body.provider : 'nubefact_sandbox';

    // MODO DIRECTO GRATIS A SUNAT (CDT + GREENTER SOAP)
    if (provider === 'sunat_beta' || provider === 'sunat_prod') {
      if (!body.directPayload || typeof body.directPayload !== 'object' || Array.isArray(body.directPayload)) {
        res.status(400).json({ ok: false, error: 'Faltan los datos estructurados del comprobante para SUNAT directo.' });
        return;
      }

      const mode = provider === 'sunat_prod' ? 'prod' : 'beta';
      const directResult = await runGreenterPhp({
        ...(body.directPayload as Record<string, unknown>),
        mode,
      });

      if (directResult.missingEngine) {
        res.status(503).json({
          ok: false,
          missingToken: true,
          pseStatus: 'pending_send',
          error: normalizeText(directResult.error, 280) || 'Motor Greenter PHP no disponible en este entorno.',
        });
        return;
      }

      const directObj = body.directPayload as Record<string, unknown>;
      const directComp = (directObj.company && typeof directObj.company === 'object'
        ? directObj.company
        : {}) as Record<string, unknown>;
      const rucStem = String(directComp.ruc || process.env.SUNAT_RUC || '00000000000').replace(/\D/g, '').slice(0, 11) || 'doc';
      const seriesStem = String(directObj.series || 'DOC').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8) || 'DOC';
      const corrStem = String(directObj.correlative || '0').replace(/\D/g, '').slice(0, 10) || '0';
      const uniqStem = `${rucStem}-${seriesStem}-${corrStem}-${Date.now().toString(36)}`;

      const rawXmlB64 = typeof directResult.xmlBase64 === 'string' ? directResult.xmlBase64 : '';
      const rawCdrB64 = typeof directResult.cdrBase64 === 'string' ? directResult.cdrBase64 : '';
      const payloadToPersist =
        body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
          ? JSON.stringify(body.payload, null, 2).slice(0, 198000)
          : JSON.stringify(directObj, null, 2).slice(0, 198000);
      const savedPayload = saveSunatPayloadFile(uniqStem, payloadToPersist);

      if (!directResult.ok) {
        const msg = normalizeText(directResult.pseMessage || directResult.error, 290) || 'Error al enviar a SUNAT.';
        const savedXmlUrl = rawXmlB64 ? saveSunatDiskFile('xml', uniqStem, rawXmlB64) : '';
        res.status(200).json({
          ok: false,
          acceptedBySunat: false,
          sunatCode: normalizeText(directResult.sunatCode, 16),
          pseStatus: typeof directResult.pseStatus === 'string' ? directResult.pseStatus : 'observed',
          pseMessage: msg,
          hash: normalizeText(directResult.hash, 128),
          qrCodeString: normalizeText(directResult.qrCodeString, 600),
          xmlBase64: savedXmlUrl ? '' : rawXmlB64.slice(0, 60000),
          cdrBase64: '',
          pdfUrl: '',
          xmlUrl: savedXmlUrl,
          cdrUrl: '',
          payloadUrl: savedPayload.url,
        });
        return;
      }

      const savedXmlUrl = rawXmlB64 ? saveSunatDiskFile('xml', uniqStem, rawXmlB64) : '';
      const savedCdrUrl = rawCdrB64 ? saveSunatDiskFile('cdr', `R-${uniqStem}`, rawCdrB64) : '';

      res.json({
        ok: true,
        acceptedBySunat: Boolean(directResult.acceptedBySunat),
        sunatCode: normalizeText(directResult.sunatCode, 16),
        pseStatus: typeof directResult.pseStatus === 'string' ? directResult.pseStatus : 'sent_accepted',
        pseMessage: normalizeText(directResult.pseMessage, 290) || 'Aceptado directamente por SUNAT.',
        hash: normalizeText(directResult.hash, 128),
        qrCodeString: normalizeText(directResult.qrCodeString, 600),
        xmlBase64: savedXmlUrl ? '' : rawXmlB64.slice(0, 60000),
        cdrBase64: savedCdrUrl ? '' : rawCdrB64.slice(0, 40000),
        pdfUrl: '',
        xmlUrl: savedXmlUrl,
        cdrUrl: savedCdrUrl,
        payloadUrl: savedPayload.url,
      });
      return;
    }

    // MODO PSE EXTERNO (NUBEFACT)
    const pseToken = (process.env.SUNAT_PSE_TOKEN || '').trim();
    if (!pseToken) {
      res.status(503).json({
        ok: false,
        missingToken: true,
        error:
          'Falta configurar la variable SUNAT_PSE_TOKEN en el servidor (Railway / .env). El comprobante quedó guardado como pendiente.',
      });
      return;
    }

    let targetUrl = '';
    try {
      targetUrl = resolveSafePseEndpoint(body.endpointUrl);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'URL PSE inválida.',
      });
      return;
    }

    if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) {
      res.status(400).json({ ok: false, error: 'El payload JSON del comprobante es inválido.' });
      return;
    }

    const payloadObj = body.payload as Record<string, unknown>;
    if (typeof payloadObj.operacion !== 'string' || !payloadObj.serie || !payloadObj.numero) {
      res.status(400).json({ ok: false, error: 'Faltan campos obligatorios del comprobante (operacion, serie, numero).' });
      return;
    }

    const pseStem = `${String(payloadObj.serie || 'DOC').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8)}-${String(payloadObj.numero || '0').replace(/\D/g, '').slice(0, 10)}-${Date.now().toString(36)}`;
    const savedPsePayload = saveSunatPayloadFile(pseStem, JSON.stringify(payloadObj, null, 2).slice(0, 198000));

    try {
      const pseResp = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Token token="${pseToken}"`,
        },
        body: JSON.stringify(payloadObj),
        signal: AbortSignal.timeout(15000),
      });

      const rawText = await pseResp.text();
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        data = {};
      }

      const apiErrors = normalizeText(data.errors, 280);
      if (!pseResp.ok || apiErrors) {
        const msg =
          apiErrors ||
          (pseResp.status === 401 || pseResp.status === 403
            ? 'Token de NubeFact (SUNAT_PSE_TOKEN) inválido o no corresponde a esa Ruta.'
            : `NubeFact devolvió HTTP ${pseResp.status}.`);
        res.status(200).json({
          ok: false,
          pseStatus: 'observed',
          pseMessage: msg,
          hash: '',
          pdfUrl: '',
          xmlUrl: '',
          cdrUrl: '',
          payloadUrl: savedPsePayload.url,
          qrCodeString: '',
        });
        return;
      }

      const acceptedBySunat = Boolean(data.aceptada_por_sunat);
      const sunatDesc =
        normalizeText(data.sunat_description, 280) ||
        normalizeText(data.sunat_note, 280) ||
        (acceptedBySunat
          ? 'Comprobante transmitido y aceptado por SUNAT vía NubeFact.'
          : 'Comprobante recibido por NubeFact; pendiente de confirmación SUNAT.');

      res.json({
        ok: true,
        acceptedBySunat,
        pseStatus: acceptedBySunat ? 'sent_accepted' : 'observed',
        pseMessage: sunatDesc,
        hash: normalizeText(data.codigo_hash, 128),
        pdfUrl: sanitizeHttpsLink(data.enlace_del_pdf || data.enlace, 500),
        xmlUrl: sanitizeHttpsLink(data.enlace_del_xml, 500),
        cdrUrl: sanitizeHttpsLink(data.enlace_del_cdr, 500),
        payloadUrl: savedPsePayload.url,
        qrCodeString: normalizeText(data.cadena_para_codigo_qr, 600),
      });
    } catch {
      res.status(502).json({
        ok: false,
        pseStatus: 'pending_send',
        payloadUrl: savedPsePayload.url,
        error: 'No se pudo conectar con NubeFact en este momento. Intenta reenviar en unos segundos.',
      });
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event === 'start' && fs.existsSync(distIndex));

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(distIndex);
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Servidor ERP activo en http://0.0.0.0:${port}`);
  });
}

void startServer();
