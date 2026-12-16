import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';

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

function getFirebaseApiKey(): string {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    return typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
  } catch {
    return '';
  }
}

const FIREBASE_WEB_API_KEY = getFirebaseApiKey();

async function verifyFirebaseAuthHeader(authHeader: string | undefined): Promise<string | null> {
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
    const data = (await resp.json()) as { users?: Array<{ localId?: string; disabled?: boolean }> };
    const user = data.users?.[0];
    if (!user?.localId || user.disabled) return null;
    return user.localId;
  } catch {
    return null;
  }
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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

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
      (process.env.SUNAT_CERT_PFX_B64 || '').trim() ||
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
        (process.env[`SUNAT_CERT_PFX_B64_${ruc}`] || '').trim() ||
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

    res.json({
      ok: true,
      greenterReady: vendorReady,
      hasCert,
      hasSolCreds,
      rucMasked,
      configuredRucs,
      hasNubefactToken: Boolean((process.env.SUNAT_PSE_TOKEN || '').trim()),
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

      if (!directResult.ok) {
        const msg = normalizeText(directResult.pseMessage || directResult.error, 290) || 'Error al enviar a SUNAT.';
        res.status(200).json({
          ok: false,
          acceptedBySunat: false,
          sunatCode: normalizeText(directResult.sunatCode, 16),
          pseStatus: typeof directResult.pseStatus === 'string' ? directResult.pseStatus : 'observed',
          pseMessage: msg,
          hash: normalizeText(directResult.hash, 128),
          qrCodeString: normalizeText(directResult.qrCodeString, 600),
          xmlBase64: typeof directResult.xmlBase64 === 'string' ? directResult.xmlBase64.slice(0, 60000) : '',
          cdrBase64: '',
          pdfUrl: '',
          xmlUrl: '',
          cdrUrl: '',
        });
        return;
      }

      res.json({
        ok: true,
        acceptedBySunat: Boolean(directResult.acceptedBySunat),
        sunatCode: normalizeText(directResult.sunatCode, 16),
        pseStatus: typeof directResult.pseStatus === 'string' ? directResult.pseStatus : 'sent_accepted',
        pseMessage: normalizeText(directResult.pseMessage, 290) || 'Aceptado directamente por SUNAT.',
        hash: normalizeText(directResult.hash, 128),
        qrCodeString: normalizeText(directResult.qrCodeString, 600),
        xmlBase64: typeof directResult.xmlBase64 === 'string' ? directResult.xmlBase64.slice(0, 60000) : '',
        cdrBase64: typeof directResult.cdrBase64 === 'string' ? directResult.cdrBase64.slice(0, 40000) : '',
        pdfUrl: '',
        xmlUrl: '',
        cdrUrl: '',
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
        qrCodeString: normalizeText(data.cadena_para_codigo_qr, 600),
      });
    } catch {
      res.status(502).json({
        ok: false,
        pseStatus: 'pending_send',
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
