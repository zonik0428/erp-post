import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db } from '../lib/firebase.ts';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors.ts';
import type { DiscountRequest, DiscountRequestStatus } from '../types/erp.ts';

const COLLECTION = 'discount_requests';
const round2 = (n: number): number => Math.round(n * 100) / 100;
const truncate = (s: string, max: number): string => s.trim().slice(0, max);

function mapDocToDiscountRequest(id: string, data: Record<string, unknown>): DiscountRequest {
  return {
    id,
    branchId: String(data.branchId ?? ''),
    branchCode: String(data.branchCode ?? ''),
    registerId: String(data.registerId ?? ''),
    registerCode: String(data.registerCode ?? ''),
    requesterUid: String(data.requesterUid ?? ''),
    requesterName: String(data.requesterName ?? ''),
    subtotal: Number(data.subtotal) || 0,
    lineDiscountTotal: Number(data.lineDiscountTotal) || 0,
    globalDiscountAmount: Number(data.globalDiscountAmount) || 0,
    requestedDiscountTotal: Number(data.requestedDiscountTotal) || 0,
    requestedDiscountPct: Number(data.requestedDiscountPct) || 0,
    reason: String(data.reason ?? ''),
    itemsSummary: String(data.itemsSummary ?? ''),
    itemCount: Number(data.itemCount) || 1,
    status: (['pending', 'approved', 'rejected', 'cancelled', 'used'].includes(String(data.status))
      ? String(data.status)
      : 'pending') as DiscountRequestStatus,
    expiresAtMs: Number(data.expiresAtMs) || 0,
    approvedMaxDiscount: Number(data.approvedMaxDiscount) || 0,
    respondedByUid: String(data.respondedByUid ?? ''),
    respondedByName: String(data.respondedByName ?? ''),
    responseNote: String(data.responseNote ?? ''),
    usedSaleId: String(data.usedSaleId ?? ''),
    createdAt: (data.createdAt as Timestamp | null | undefined) ?? null,
    updatedAt: (data.updatedAt as Timestamp | null | undefined) ?? null,
  };
}

export async function createDiscountRequest(params: {
  branchId: string;
  branchCode: string;
  registerId: string;
  registerCode: string;
  requesterUid: string;
  requesterName: string;
  subtotal: number;
  lineDiscountTotal: number;
  globalDiscountAmount: number;
  requestedDiscountTotal: number;
  reason: string;
  itemsSummary: string;
  itemCount: number;
  ttlMinutes?: number;
}): Promise<DiscountRequest> {
  const path = COLLECTION;
  const subtotal = round2(Math.max(0, params.subtotal));
  const lineDiscountTotal = round2(Math.max(0, params.lineDiscountTotal));
  const globalDiscountAmount = round2(Math.max(0, params.globalDiscountAmount));
  const requestedDiscountTotal = round2(Math.max(0.01, params.requestedDiscountTotal));
  const requestedDiscountPct =
    subtotal > 0 ? Math.min(100, round2((requestedDiscountTotal / subtotal) * 100)) : 0;
  const ttlMs = Math.min(30, Math.max(1, params.ttlMinutes ?? 5)) * 60 * 1000;
  const expiresAtMs = Date.now() + ttlMs;

  const payload = {
    branchId: truncate(params.branchId, 128),
    branchCode: truncate(params.branchCode, 32),
    registerId: truncate(params.registerId, 128),
    registerCode: truncate(params.registerCode, 32),
    requesterUid: params.requesterUid,
    requesterName: truncate(params.requesterName, 120),
    subtotal,
    lineDiscountTotal,
    globalDiscountAmount,
    requestedDiscountTotal,
    requestedDiscountPct,
    reason: truncate(params.reason || '', 240),
    itemsSummary: truncate(params.itemsSummary || '', 400),
    itemCount: Math.max(1, Math.min(200, Math.round(params.itemCount))),
    status: 'pending' as const,
    expiresAtMs,
    approvedMaxDiscount: 0,
    respondedByUid: '',
    respondedByName: '',
    responseNote: '',
    usedSaleId: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const ref = await addDoc(collection(db, COLLECTION), payload);
    return mapDocToDiscountRequest(ref.id, {
      ...payload,
      createdAt: null,
      updatedAt: null,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function respondDiscountRequest(params: {
  requestId: string;
  decision: 'approved' | 'rejected';
  approvedMaxDiscount?: number;
  respondedByUid: string;
  respondedByName: string;
  responseNote?: string;
}): Promise<void> {
  const path = `${COLLECTION}/${params.requestId}`;
  const cleanApproved =
    params.decision === 'approved'
      ? round2(Math.max(0.01, Number(params.approvedMaxDiscount) || 0))
      : 0;
  try {
    await updateDoc(doc(db, COLLECTION, params.requestId), {
      status: params.decision,
      approvedMaxDiscount: cleanApproved,
      respondedByUid: params.respondedByUid,
      respondedByName: truncate(params.respondedByName, 120),
      responseNote: truncate(params.responseNote || '', 240),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelDiscountRequest(requestId: string): Promise<void> {
  const path = `${COLLECTION}/${requestId}`;
  try {
    await updateDoc(doc(db, COLLECTION, requestId), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markDiscountRequestUsed(requestId: string, saleId: string): Promise<void> {
  const path = `${COLLECTION}/${requestId}`;
  try {
    await updateDoc(doc(db, COLLECTION, requestId), {
      status: 'used',
      usedSaleId: truncate(saleId, 128),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribePendingDiscountRequests(
  onData: (items: DiscountRequest[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, COLLECTION), where('status', '==', 'pending'), limit(20));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => mapDocToDiscountRequest(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.expiresAtMs || 0) - (a.expiresAtMs || 0));
      onData(items);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        console.error('Error escuchando solicitudes de descuento:', error);
      }
    }
  );
}

export function subscribeDiscountRequestById(
  requestId: string,
  onData: (item: DiscountRequest | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `${COLLECTION}/${requestId}`;
  return onSnapshot(
    doc(db, COLLECTION, requestId),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      onData(mapDocToDiscountRequest(snapshot.id, snapshot.data() as Record<string, unknown>));
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.GET, path);
      }
    }
  );
}

let alertAudioCtx: AudioContext | null = null;

export function playDiscountAlertChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!alertAudioCtx) alertAudioCtx = new AudioCtx();
    if (alertAudioCtx.state === 'suspended') {
      void alertAudioCtx.resume();
    }
    const ctx = alertAudioCtx;
    const now = ctx.currentTime;
    const beep = (freq: number, offset: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.02);
    };
    beep(740, 0, 0.14);
    beep(987.77, 0.16, 0.22);
  } catch {
    // ignorar si el navegador bloquea sonido automático
  }
}
