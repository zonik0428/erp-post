import type { PurchaseExtraCost, PurchaseRecord } from '../types/erp.ts';
import type { ProrationLineInput } from '../services/erpStage5Service.ts';

const DRAFT_PREFIX = 'erp_compras_draft_v1_';

export interface ComprasDraftState {
  selectedOrderId: string;
  documentType: 'factura' | 'boleta';
  documentNumber: string;
  supplierId: string;
  branchId: string;
  warehouseId: string;
  prorationMethod: 'valor' | 'cantidad';
  notes: string;
  extraCosts: PurchaseExtraCost[];
  lines: ProrationLineInput[];
  editingPurchase?: PurchaseRecord | null;
  savedAtIso: string;
}

export function loadComprasDraft(uid: string | undefined): ComprasDraftState | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ComprasDraftState>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      selectedOrderId: typeof parsed.selectedOrderId === 'string' ? parsed.selectedOrderId : '',
      documentType: parsed.documentType === 'boleta' ? 'boleta' : 'factura',
      documentNumber: typeof parsed.documentNumber === 'string' ? parsed.documentNumber : '',
      supplierId: typeof parsed.supplierId === 'string' ? parsed.supplierId : '',
      branchId: typeof parsed.branchId === 'string' ? parsed.branchId : '',
      warehouseId: typeof parsed.warehouseId === 'string' ? parsed.warehouseId : '',
      prorationMethod: parsed.prorationMethod === 'cantidad' ? 'cantidad' : 'valor',
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
      extraCosts:
        Array.isArray(parsed.extraCosts) && parsed.extraCosts.length > 0
          ? parsed.extraCosts
          : [{ label: 'Flete / Transporte', amountPen: 0 }],
      lines: Array.isArray(parsed.lines) ? parsed.lines.filter((l) => l && l.product && l.product.id) : [],
      editingPurchase:
        parsed.editingPurchase && typeof parsed.editingPurchase === 'object' && parsed.editingPurchase.id
          ? parsed.editingPurchase
          : null,
      savedAtIso: typeof parsed.savedAtIso === 'string' ? parsed.savedAtIso : '',
    };
  } catch {
    return null;
  }
}

export function saveComprasDraft(uid: string | undefined, draft: ComprasDraftState): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const hasContent =
      draft.lines.length > 0 ||
      draft.documentNumber.trim() !== '' ||
      draft.supplierId !== '' ||
      draft.notes.trim() !== '' ||
      Boolean(draft.editingPurchase) ||
      draft.extraCosts.some((c) => Number(c.amountPen) > 0);
    if (!hasContent) {
      window.localStorage.removeItem(`${DRAFT_PREFIX}${uid}`);
      return;
    }
    window.localStorage.setItem(`${DRAFT_PREFIX}${uid}`, JSON.stringify(draft));
  } catch {
    // ignorar si localStorage está lleno o bloqueado
  }
}

export function clearComprasDraft(uid: string | undefined): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${DRAFT_PREFIX}${uid}`);
  } catch {
    // ignorar
  }
}
