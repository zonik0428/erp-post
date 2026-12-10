import { INTERNAL_AUTH_DOMAIN } from '../types/erp.ts';

export const USERNAME_REGEX = /^[a-z0-9_]{4,20}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '');
}

export function validateUsernameFormat(raw: string): {
  ok: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizeUsername(raw);
  if (!normalized) {
    return { ok: false, normalized, error: 'Ingresa un nombre de usuario.' };
  }
  if (!USERNAME_REGEX.test(normalized)) {
    return {
      ok: false,
      normalized,
      error: 'El usuario debe tener entre 4 y 20 caracteres (solo letras minúsculas, números y guion bajo _).',
    };
  }
  return { ok: true, normalized };
}

export function usernameToInternalEmail(rawUsername: string): string {
  const normalized = normalizeUsername(rawUsername);
  return `${normalized}@${INTERNAL_AUTH_DOMAIN}`;
}

export function isInternalAuthEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(`@${INTERNAL_AUTH_DOMAIN}`);
}

export function validateRealEmailFormat(rawEmail: string): {
  ok: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized) {
    return { ok: false, normalized, error: 'Ingresa un correo electrónico.' };
  }
  if (!EMAIL_REGEX.test(normalized) || normalized.length > 160) {
    return { ok: false, normalized, error: 'El formato del correo electrónico no es válido.' };
  }
  if (isInternalAuthEmail(normalized)) {
    return {
      ok: false,
      normalized,
      error: `Usa un correo real (Gmail, Outlook, etc.), no el dominio interno @${INTERNAL_AUTH_DOMAIN}.`,
    };
  }
  return { ok: true, normalized };
}

export function resolveLoginIdentifier(identifier: string): {
  ok: boolean;
  email: string;
  isRealEmail: boolean;
  normalizedUsername?: string;
  error?: string;
} {
  const trimmed = identifier.trim().toLowerCase();
  if (!trimmed) {
    return {
      ok: false,
      email: '',
      isRealEmail: false,
      error: 'Ingresa tu usuario corto o correo electrónico.',
    };
  }

  if (trimmed.includes('@')) {
    if (!EMAIL_REGEX.test(trimmed) || trimmed.length > 160) {
      return {
        ok: false,
        email: '',
        isRealEmail: true,
        error: 'El correo electrónico ingresado no tiene un formato válido.',
      };
    }
    return {
      ok: true,
      email: trimmed,
      isRealEmail: !isInternalAuthEmail(trimmed),
    };
  }

  const fmt = validateUsernameFormat(trimmed);
  if (!fmt.ok) {
    return {
      ok: false,
      email: '',
      isRealEmail: false,
      error: fmt.error,
    };
  }

  return {
    ok: true,
    email: usernameToInternalEmail(fmt.normalized),
    isRealEmail: false,
    normalizedUsername: fmt.normalized,
  };
}

export function deriveUsernameFromEmail(email: string, fallback = 'admin_owner'): string {
  const localPart = email.split('@')[0] ?? fallback;
  const cleaned = normalizeUsername(localPart).replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_');
  if (cleaned.length >= 4) {
    return cleaned.slice(0, 20);
  }
  return `${cleaned || 'user'}_erp`.slice(0, 20);
}

export function generateSaltHex(bytesLen = 16): string {
  const arr = new Uint8Array(bytesLen);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytesLen; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// Fallback SHA-256 puro en JS para entornos LAN HTTP (ej. http://192.168.x.x:3000) donde crypto.subtle no existe
function sha256FallbackBytes(inputBytes: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));

  const bitLen = inputBytes.length * 8;
  const paddedLen = Math.ceil((inputBytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(inputBytes);
  padded[inputBytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(7, W[i - 15]) ^ rotr(18, W[i - 15]) ^ (W[i - 15] >>> 3);
      const s1 = rotr(17, W[i - 2]) ^ rotr(19, W[i - 2]) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export async function sha256Hex(payload: string): Promise<string> {
  const bytes = new TextEncoder().encode(payload);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256FallbackBytes(bytes);
}

export async function hashSupervisorPin(uid: string, salt: string, pin: string): Promise<string> {
  const cleanPin = pin.trim();
  const payload = `${uid}:${salt}:${cleanPin}`;
  return sha256Hex(payload);
}

export async function verifySupervisorPinHash(params: {
  uid: string;
  salt: string;
  expectedHash: string;
  candidatePin: string;
}): Promise<boolean> {
  if (!/^\d{4,6}$/.test(params.candidatePin.trim())) return false;
  const computed = await hashSupervisorPin(params.uid, params.salt, params.candidatePin);
  return computed === params.expectedHash;
}
