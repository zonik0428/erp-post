import React, { useMemo, useState } from 'react';
import { Building2, CheckCircle2, ChevronDown, ChevronUp, Edit3, FileText, Monitor, Plus, Sparkles, Trash2, Warehouse as WarehouseIcon, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { extractReadableError, formatLimaDateTime } from '../lib/firestoreErrors.ts';
import {
  applyMultiRucBranchPresets,
  deleteDocumentSeries,
  initializeBaseOrganizationStructure,
  saveBranch,
  saveCashRegister,
  saveDocumentSeries,
  saveDocumentSeriesBatch,
  saveWarehouse,
} from '../services/erpStage2Service.ts';
import { markRegisterDisconnected } from '../services/erpStage4Service.ts';
import {
  DOCUMENT_TYPE_LABELS,
  MULTI_RUC_BRANCH_PRESETS,
  type Branch,
  type CashRegister,
  type DocumentSeries,
  type DocumentType,
  type RegisterStatus,
  type UserProfile,
  type Warehouse,
} from '../types/erp.ts';

interface BranchesOrganizationViewProps {
  branches: Branch[];
  warehouses: Warehouse[];
  registers: CashRegister[];
  seriesList: DocumentSeries[];
  users: UserProfile[];
}

type OrgSubTab = 'branches' | 'warehouses' | 'registers' | 'series';

export function BranchesOrganizationView({
  branches,
  warehouses,
  registers,
  seriesList,
  users,
}: BranchesOrganizationViewProps) {
  const { profile, can } = useAuth();
  const isAdmin = Boolean(profile?.isSuperAdmin);
  const canCreate = isAdmin || can('sedes_cajas', 'crear');
  const canEdit = isAdmin || can('sedes_cajas', 'editar');

  const [subTab, setSubTab] = useState<OrgSubTab>('branches');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [initializing, setInitializing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal de Sede
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [bCode, setBCode] = useState('');
  const [bName, setBName] = useState('');
  const [bAddress, setBAddress] = useState('');
  const [bPhone, setBPhone] = useState('');
  const [bSunatCode, setBSunatCode] = useState('0000');
  const [bRuc, setBRuc] = useState('');
  const [bBusinessName, setBBusinessName] = useState('');
  const [bTradeName, setBTradeName] = useState('');
  const [bFiscalAddress, setBFiscalAddress] = useState('');
  const [bUbigeo, setBUbigeo] = useState('150801');
  const [bDepartment, setBDepartment] = useState('LIMA');
  const [bProvince, setBProvince] = useState('HUAURA');
  const [bDistrict, setBDistrict] = useState('HUACHO');
  const [bIsMain, setBIsMain] = useState(false);
  const [bIsActive, setBIsActive] = useState(true);

  // Modal de Almacén
  const [warehouseModalOpen, setWarehouseModalOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null);
  const [wBranchId, setWBranchId] = useState('');
  const [wCode, setWCode] = useState('');
  const [wName, setWName] = useState('');
  const [wLocationNote, setWLocationNote] = useState('');
  const [wIsPrimary, setWIsPrimary] = useState(true);
  const [wIsActive, setWIsActive] = useState(true);

  // Modal de Caja
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [editingRegister, setEditingRegister] = useState<CashRegister | null>(null);
  const [rBranchId, setRBranchId] = useState('');
  const [rCode, setRCode] = useState('');
  const [rName, setRName] = useState('');
  const [rStatus, setRStatus] = useState<RegisterStatus>('closed');
  const [rAssignedUid, setRAssignedUid] = useState('');
  const [rIsActive, setRIsActive] = useState(true);

  // Modal de Serie Documental (Edición individual + Creación múltiple por sede)
  type BatchSeriesRow = {
    key: string;
    label: string;
    hint: string;
    documentType: DocumentType;
    prefix: string;
    digits: number;
    included: boolean;
    series: string;
    correlative: number;
    isActive: boolean;
  };

  const BATCH_SERIES_TEMPLATES: Array<{
    key: string;
    label: string;
    hint: string;
    documentType: DocumentType;
    prefix: string;
    digits: number;
    defaultIncluded: boolean;
  }> = [
    {
      key: 'boleta',
      label: 'Boleta Electrónica',
      hint: 'Consumidor final / DNI',
      documentType: 'boleta',
      prefix: 'B',
      digits: 3,
      defaultIncluded: true,
    },
    {
      key: 'factura',
      label: 'Factura Electrónica',
      hint: 'Empresas / RUC',
      documentType: 'factura',
      prefix: 'F',
      digits: 3,
      defaultIncluded: true,
    },
    {
      key: 'nc_boleta',
      label: 'Nota de Crédito (Boleta)',
      hint: 'Anula boletas (BC...)',
      documentType: 'nota_credito',
      prefix: 'BC',
      digits: 2,
      defaultIncluded: true,
    },
    {
      key: 'nc_factura',
      label: 'Nota de Crédito (Factura)',
      hint: 'Anula facturas (FC...)',
      documentType: 'nota_credito',
      prefix: 'FC',
      digits: 2,
      defaultIncluded: true,
    },
    {
      key: 'ticket',
      label: 'Ticket Interno POS',
      hint: 'Uso interno sin SUNAT',
      documentType: 'ticket',
      prefix: 'TK',
      digits: 2,
      defaultIncluded: true,
    },
    {
      key: 'nd_boleta',
      label: 'Nota de Débito (Boleta)',
      hint: 'Opcional SUNAT (BD...)',
      documentType: 'nota_debito',
      prefix: 'BD',
      digits: 2,
      defaultIncluded: false,
    },
    {
      key: 'nd_factura',
      label: 'Nota de Débito (Factura)',
      hint: 'Opcional SUNAT (FD...)',
      documentType: 'nota_debito',
      prefix: 'FD',
      digits: 2,
      defaultIncluded: false,
    },
  ];

  const [seriesModalOpen, setSeriesModalOpen] = useState(false);
  const [editingSeries, setEditingSeries] = useState<DocumentSeries | null>(null);
  const [sBranchId, setSBranchId] = useState('');
  const [sDocType, setSDocType] = useState<DocumentType>('boleta');
  const [sSeries, setSSeries] = useState('');
  const [sCorrelative, setSCorrelative] = useState(0);
  const [sIsActive, setSIsActive] = useState(true);
  const [confirmDeleteSeries, setConfirmDeleteSeries] = useState(false);
  const [batchMasterNumber, setBatchMasterNumber] = useState(1);
  const [batchRows, setBatchRows] = useState<BatchSeriesRow[]>([]);

  const formatSeriesCode = (prefix: string, num: number, digits: number): string => {
    const safeNum = Math.max(1, Math.floor(num));
    return `${prefix}${String(safeNum).padStart(digits, '0')}`;
  };

  const getHighestSeriesSuggestion = (
    preferredBranchId?: string
  ): { nextNumber: number; basedOnSeries: string | null; basedOnBranchCode: string | null } => {
    let maxNum = 0;
    let basedOnSeries: string | null = null;
    let basedOnBranchCode: string | null = null;

    for (const item of seriesList) {
      const m = item.series.toUpperCase().match(/^(?:B|F|BC|FC|BD|FD|TK)(\d+)$/);
      if (!m) continue;
      const n = parseInt(m[1], 10) || 0;
      if (n > maxNum || (n === maxNum && item.branchId === preferredBranchId)) {
        maxNum = n;
        basedOnSeries = item.series.toUpperCase();
        basedOnBranchCode = item.branchCode;
      }
    }

    return {
      nextNumber: maxNum + 1,
      basedOnSeries,
      basedOnBranchCode,
    };
  };

  const buildBatchRowsForNumber = (num: number, prevRows?: BatchSeriesRow[]): BatchSeriesRow[] => {
    const prevByKey = new Map((prevRows ?? []).map((r) => [r.key, r]));
    return BATCH_SERIES_TEMPLATES.map((tpl) => {
      const prev = prevByKey.get(tpl.key);
      return {
        key: tpl.key,
        label: tpl.label,
        hint: tpl.hint,
        documentType: tpl.documentType,
        prefix: tpl.prefix,
        digits: tpl.digits,
        included: prev ? prev.included : tpl.defaultIncluded,
        series: formatSeriesCode(tpl.prefix, num, tpl.digits),
        correlative: prev ? prev.correlative : 0,
        isActive: prev ? prev.isActive : true,
      };
    });
  };

  const visibleBranches = useMemo(() => {
    if (!profile) return branches;
    if (profile.isSuperAdmin || profile.branchScope.includes('ALL')) return branches;
    return branches.filter((b) => profile.branchScope.includes(b.code));
  }, [branches, profile]);

  const filteredWarehouses = useMemo(() => {
    return warehouses.filter((w) => branchFilter === 'all' || w.branchId === branchFilter);
  }, [warehouses, branchFilter]);

  const filteredRegisters = useMemo(() => {
    return registers.filter((r) => branchFilter === 'all' || r.branchId === branchFilter);
  }, [registers, branchFilter]);

  const filteredSeries = useMemo(() => {
    return seriesList.filter((s) => branchFilter === 'all' || s.branchId === branchFilter);
  }, [seriesList, branchFilter]);

  const handleInitBase = async () => {
    if (!profile) return;
    setInitializing(true);
    setFeedback(null);
    try {
      const created = await initializeBaseOrganizationStructure(profile.uid, profile.fullName);
      if (created) {
        setFeedback({
          type: 'success',
          text: 'Estructura base inicializada: 2 sedes, 2 almacenes, 7 cajas registradoras y 6 series documentales.',
        });
      } else {
        setFeedback({ type: 'error', text: 'Ya existen sedes registradas en el sistema.' });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setInitializing(false);
    }
  };

  // Apertura de modales
  const openBranchModal = (b: Branch | null) => {
    setEditingBranch(b);
    setBCode(b?.code ?? `SEDE-0${branches.length + 1}`);
    setBName(b?.name ?? '');
    setBAddress(b?.address ?? '');
    setBPhone(b?.phone ?? '');
    setBSunatCode(b?.sunatEstablishmentCode ?? '0000');
    setBRuc(b?.ruc ?? '');
    setBBusinessName(b?.businessName ?? '');
    setBTradeName(b?.tradeName ?? '');
    setBFiscalAddress(b?.fiscalAddress ?? b?.address ?? '');
    setBUbigeo(b?.ubigeo ?? '150801');
    setBDepartment(b?.department ?? 'LIMA');
    setBProvince(b?.province ?? 'HUAURA');
    setBDistrict(b?.district ?? 'HUACHO');
    setBIsMain(b?.isMain ?? branches.length === 0);
    setBIsActive(b?.isActive ?? true);
    setBranchModalOpen(true);
  };

  const needsMultiRucSetup = useMemo(() => {
    if (!profile?.isSuperAdmin || branches.length === 0) return false;
    const s1 = branches.find((b) => b.code === 'SEDE-01') || branches[0];
    const s2 = branches.find((b) => b.code === 'SEDE-02') || branches[1];
    const ruc1Ok = s1?.ruc === MULTI_RUC_BRANCH_PRESETS[0].ruc;
    const ruc2Ok = !s2 || s2?.ruc === MULTI_RUC_BRANCH_PRESETS[1].ruc;
    return !ruc1Ok || !ruc2Ok;
  }, [branches, profile?.isSuperAdmin]);

  const handleApplyMultiRucPresets = async () => {
    if (!profile) return;
    setSaving(true);
    setFeedback(null);
    try {
      const count = await applyMultiRucBranchPresets({
        actorUid: profile.uid,
        actorName: profile.fullName,
        branches,
      });
      setFeedback({
        type: 'success',
        text: `Datos fiscales Multi-RUC aplicados a ${count} sedes (20613593692 Verónica Valladares S.A.C. y 20616332920 Greitmy E.I.R.L.).`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const openWarehouseModal = (w: Warehouse | null) => {
    setEditingWarehouse(w);
    setWBranchId(w?.branchId ?? visibleBranches[0]?.id ?? '');
    setWCode(w?.code ?? `ALM-0${warehouses.length + 1}`);
    setWName(w?.name ?? '');
    setWLocationNote(w?.locationNote ?? '');
    setWIsPrimary(w?.isPrimary ?? false);
    setWIsActive(w?.isActive ?? true);
    setWarehouseModalOpen(true);
  };

  const openRegisterModal = (r: CashRegister | null) => {
    setEditingRegister(r);
    setRBranchId(r?.branchId ?? visibleBranches[0]?.id ?? '');
    setRCode(r?.code ?? `CAJA-0${registers.length + 1}`);
    setRName(r?.name ?? '');
    setRStatus(r?.status ?? 'closed');
    setRAssignedUid(r?.assignedUserUid ?? '');
    setRIsActive(r?.isActive ?? true);
    setRegisterModalOpen(true);
  };

  const openSeriesModal = (s: DocumentSeries | null) => {
    setEditingSeries(s);
    if (s) {
      setSBranchId(s.branchId);
      setSDocType(s.documentType);
      setSSeries(s.series);
      setSCorrelative(s.currentCorrelative);
      setSIsActive(s.isActive);
    } else {
      const defaultBranchId =
        branchFilter !== 'all' && visibleBranches.some((b) => b.id === branchFilter)
          ? branchFilter
          : visibleBranches[0]?.id ?? '';
      const suggestion = getHighestSeriesSuggestion(defaultBranchId);
      setSBranchId(defaultBranchId);
      setBatchMasterNumber(suggestion.nextNumber);
      setBatchRows(buildBatchRowsForNumber(suggestion.nextNumber));
    }
    setConfirmDeleteSeries(false);
    setSeriesModalOpen(true);
  };

  const handleBatchBranchChange = (nextBranchId: string) => {
    setSBranchId(nextBranchId);
    const suggestion = getHighestSeriesSuggestion(nextBranchId);
    setBatchMasterNumber(suggestion.nextNumber);
    setBatchRows((prev) => buildBatchRowsForNumber(suggestion.nextNumber, prev));
  };

  const applyMasterSeriesNumber = (nextNumber: number) => {
    const safeNum = Math.max(1, Math.min(999, Math.floor(nextNumber) || 1));
    setBatchMasterNumber(safeNum);
    setBatchRows((prev) => buildBatchRowsForNumber(safeNum, prev));
  };

  const stepBatchRowSeries = (rowKey: string, delta: 1 | -1) => {
    setBatchRows((prev) =>
      prev.map((row) => {
        if (row.key !== rowKey) return row;
        const cleaned = row.series.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        const m = cleaned.match(/^([A-Z]+?)(\d+)$/);
        const prefix = m ? m[1] : row.prefix;
        const currentNum = m ? Math.max(1, parseInt(m[2], 10) || 1) : batchMasterNumber;
        const digits = m ? m[2].length : row.digits;
        const nextNum = Math.max(1, Math.min(999, currentNum + delta));
        return {
          ...row,
          series: formatSeriesCode(prefix, nextNum, digits),
        };
      })
    );
  };

  const updateBatchRowField = (
    rowKey: string,
    patch: Partial<Pick<BatchSeriesRow, 'included' | 'series' | 'correlative' | 'isActive'>>
  ) => {
    setBatchRows((prev) =>
      prev.map((row) => (row.key === rowKey ? { ...row, ...patch } : row))
    );
  };

  // Guardado de entidades
  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setFeedback(null);
    try {
      await saveBranch({
        actorUid: profile.uid,
        actorName: profile.fullName,
        existing: editingBranch,
        code: bCode,
        name: bName,
        address: bAddress,
        phone: bPhone,
        sunatEstablishmentCode: bSunatCode,
        ruc: bRuc,
        businessName: bBusinessName,
        tradeName: bTradeName,
        fiscalAddress: bFiscalAddress,
        ubigeo: bUbigeo,
        department: bDepartment,
        province: bProvince,
        district: bDistrict,
        isMain: bIsMain,
        isActive: bIsActive,
      });
      setBranchModalOpen(false);
      setFeedback({ type: 'success', text: `Sede "${bName}" guardada correctamente.` });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const branch = branches.find((b) => b.id === wBranchId);
    if (!branch) return;
    setSaving(true);
    setFeedback(null);
    try {
      await saveWarehouse({
        actorUid: profile.uid,
        actorName: profile.fullName,
        existing: editingWarehouse,
        branchId: branch.id,
        branchCode: branch.code,
        code: wCode,
        name: wName,
        locationNote: wLocationNote,
        isPrimary: wIsPrimary,
        isActive: wIsActive,
      });
      setWarehouseModalOpen(false);
      setFeedback({ type: 'success', text: `Almacén "${wName}" guardado correctamente.` });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const branch = branches.find((b) => b.id === rBranchId);
    if (!branch) return;
    const assignedUser = users.find((u) => u.uid === rAssignedUid);
    setSaving(true);
    setFeedback(null);
    try {
      await saveCashRegister({
        actorUid: profile.uid,
        actorName: profile.fullName,
        existing: editingRegister,
        branchId: branch.id,
        branchCode: branch.code,
        code: rCode,
        name: rName,
        status: rStatus,
        assignedUserUid: assignedUser?.uid ?? '',
        assignedUserName: assignedUser?.fullName ?? '',
        isActive: rIsActive,
      });
      setRegisterModalOpen(false);
      setFeedback({ type: 'success', text: `Caja "${rName}" guardada correctamente.` });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSeries = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const branch = branches.find((b) => b.id === sBranchId);
    if (!branch) return;
    setSaving(true);
    setFeedback(null);
    try {
      if (editingSeries) {
        await saveDocumentSeries({
          actorUid: profile.uid,
          actorName: profile.fullName,
          existing: editingSeries,
          branchId: branch.id,
          branchCode: branch.code,
          documentType: sDocType,
          series: sSeries,
          currentCorrelative: sCorrelative,
          isActive: sIsActive,
        });
        setSeriesModalOpen(false);
        setFeedback({ type: 'success', text: `Serie "${sSeries.toUpperCase()}" actualizada correctamente.` });
      } else {
        const selectedRows = batchRows.filter((r) => r.included);
        if (selectedRows.length === 0) {
          throw new Error('Marca al menos un tipo de comprobante para guardar.');
        }
        const res = await saveDocumentSeriesBatch({
          actorUid: profile.uid,
          actorName: profile.fullName,
          branchId: branch.id,
          branchCode: branch.code,
          items: selectedRows.map((r) => ({
            documentType: r.documentType,
            series: r.series,
            currentCorrelative: r.correlative,
            isActive: r.isActive,
          })),
        });
        setSeriesModalOpen(false);
        setFeedback({
          type: 'success',
          text: `Series guardadas en ${branch.code}: ${res.seriesCodes.join(', ')} (${res.created} nuevas${
            res.updated > 0 ? `, ${res.updated} actualizadas` : ''
          }).`,
        });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSeries = async () => {
    if (!profile || !editingSeries) return;
    setSaving(true);
    setFeedback(null);
    try {
      await deleteDocumentSeries({
        actorUid: profile.uid,
        actorName: profile.fullName,
        seriesRecord: editingSeries,
      });
      setSeriesModalOpen(false);
      setConfirmDeleteSeries(false);
      setFeedback({
        type: 'success',
        text: `Serie "${editingSeries.series}" (${editingSeries.branchCode}) eliminada permanentemente.`,
      });
    } catch (err) {
      setConfirmDeleteSeries(false);
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Etapa 2 · Estructura Física y Comercial</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">Sedes, Almacenes, Cajas y Series</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {branches.length === 0 && canCreate && (
            <button
              type="button"
              disabled={initializing}
              onClick={() => void handleInitBase()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4" />
              {initializing ? 'Inicializando...' : 'Inicializar 2 sedes y 7 cajas'}
            </button>
          )}
          {canCreate && subTab === 'branches' && branches.length > 0 && (
            <button
              type="button"
              onClick={() => openBranchModal(null)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Nueva sede
            </button>
          )}
          {canCreate && subTab === 'warehouses' && visibleBranches.length > 0 && (
            <button
              type="button"
              onClick={() => openWarehouseModal(null)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Nuevo almacén
            </button>
          )}
          {canCreate && subTab === 'registers' && visibleBranches.length > 0 && (
            <button
              type="button"
              onClick={() => openRegisterModal(null)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Nueva caja
            </button>
          )}
          {canCreate && subTab === 'series' && visibleBranches.length > 0 && (
            <button
              type="button"
              onClick={() => openSeriesModal(null)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Nueva serie
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-sm flex items-start justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Métricas reales de infraestructura */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Sedes activas</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {visibleBranches.filter((b) => b.isActive).length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Almacenes</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {warehouses.filter((w) => w.isActive).length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Cajas registradoras</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {registers.filter((r) => r.isActive).length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Series SUNAT / Tickets</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {seriesList.filter((s) => s.isActive).length}
          </p>
        </div>
      </div>

      {/* Pestañas y filtro por sede */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {(
            [
              { id: 'branches', label: 'Sedes', icon: Building2 },
              { id: 'warehouses', label: 'Almacenes', icon: WarehouseIcon },
              { id: 'registers', label: 'Cajas registradoras', icon: Monitor },
              { id: 'series', label: 'Series documentales', icon: FileText },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  subTab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {subTab !== 'branches' && visibleBranches.length > 0 && (
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="all">Todas las sedes</option>
            {visibleBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Contenido por sub-pestaña */}
      {subTab === 'branches' && (
        <div className="space-y-4">
          {needsMultiRucSetup && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-xs text-indigo-950 space-y-1">
                <p className="font-semibold">Configuración Multi-RUC lista para tus 2 empresas (Huacho)</p>
                <p className="text-indigo-800">
                  Asigna en 1 clic el RUC <strong>20613593692 (Importaciones Verónica Valladares S.A.C.)</strong> a Sede 1 y <strong>20616332920 (Inversiones y Servicios Greitmy E.I.R.L.)</strong> a Sede 2 con Ubigeo <code>150801</code>.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleApplyMultiRucPresets()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg cursor-pointer shrink-0 disabled:opacity-60"
              >
                <Sparkles className="w-4 h-4" />
                {saving ? 'Aplicando...' : 'Aplicar 2 RUC a Sedes'}
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Código / Sede</th>
                    <th className="py-3 px-4">Empresa / RUC Emisor</th>
                    <th className="py-3 px-4">Dirección fiscal y Ubigeo</th>
                    <th className="py-3 px-4">Capacidad</th>
                    <th className="py-3 px-4">Estado</th>
                    <th className="py-3 px-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleBranches.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                        No hay sedes registradas. Utiliza el botón superior para inicializar las 2 sedes y 7 cajas o crea una sede nueva.
                      </td>
                    </tr>
                  ) : (
                    visibleBranches.map((b) => {
                      const whCount = warehouses.filter((w) => w.branchId === b.id && w.isActive).length;
                      const regCount = registers.filter((r) => r.branchId === b.id && r.isActive).length;
                      return (
                        <tr key={b.id} className="hover:bg-slate-50/80">
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900">
                              {b.name}
                              {b.isMain && <span className="ml-2 text-xs text-slate-500 font-normal">Matriz</span>}
                            </p>
                            <p className="text-xs font-mono text-slate-500">
                              {b.code} · Local {b.sunatEstablishmentCode}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-xs">
                            {b.ruc ? (
                              <div>
                                <p className="font-mono font-semibold text-slate-900">RUC {b.ruc}</p>
                                <p className="text-slate-600 truncate max-w-[240px]">
                                  {b.businessName || b.tradeName || b.name}
                                </p>
                              </div>
                            ) : (
                              <span className="text-amber-700 font-medium">Usa RUC global (editar sede)</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            <div className="max-w-[260px] truncate">{b.fiscalAddress || b.address || 'Sin dirección registrada'}</div>
                            <div className="font-mono text-[11px] text-slate-400 mt-0.5">
                              Ubigeo {b.ubigeo || '150801'} · {b.district || 'HUACHO'}
                              {b.phone ? ` · ${b.phone}` : ''}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 tabular-nums">
                            {whCount} almacenes · {regCount} cajas
                          </td>
                          <td className="py-3 px-4 text-xs font-medium">
                            <span className={b.isActive ? 'text-emerald-700' : 'text-slate-400'}>
                              {b.isActive ? 'Activa' : 'Inactiva'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openBranchModal(b)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Editar
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'warehouses' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Almacén</th>
                  <th className="py-3 px-4">Sede</th>
                  <th className="py-3 px-4">Ubicación / Notas</th>
                  <th className="py-3 px-4">Tipo</th>
                  <th className="py-3 px-4">Estado</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredWarehouses.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                      No hay almacenes registrados para este filtro.
                    </td>
                  </tr>
                ) : (
                  filteredWarehouses.map((w) => (
                    <tr key={w.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{w.name}</p>
                        <p className="text-xs font-mono text-slate-500">{w.code}</p>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-700">{w.branchCode}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">{w.locationNote || '—'}</td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {w.isPrimary ? 'Almacén principal' : 'Secundario'}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span className={w.isActive ? 'text-emerald-700' : 'text-slate-400'}>
                          {w.isActive ? 'Activo' : 'Inactivo'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openWarehouseModal(w)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Editar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'registers' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Caja</th>
                  <th className="py-3 px-4">Sede</th>
                  <th className="py-3 px-4">Responsable asignado</th>
                  <th className="py-3 px-4">Estado operativo</th>
                  <th className="py-3 px-4">Habilitación</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRegisters.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                      No hay cajas registradoras para este filtro.
                    </td>
                  </tr>
                ) : (
                  filteredRegisters.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{r.name}</p>
                        <p className="text-xs font-mono text-slate-500">{r.code}</p>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-700">{r.branchCode}</td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {r.assignedUserName || <span className="text-slate-400">Sin cajero fijo asignado</span>}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        {r.status === 'open' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Abierta
                          </span>
                        ) : r.status === 'closed' ? (
                          <span className="text-slate-600">Cerrada</span>
                        ) : r.status === 'disconnected' ? (
                          <span className="text-amber-700">Desconectada</span>
                        ) : (
                          <span className="text-red-700">Inactiva</span>
                        )}
                        {r.lastHeartbeatAt && (
                          <p className="text-[11px] font-mono font-normal text-slate-400 mt-0.5">
                            Latido: {formatLimaDateTime(r.lastHeartbeatAt)}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span className={r.isActive ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                          {r.isActive ? 'Habilitada' : 'Deshabilitada'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {r.status === 'open' && (canEdit || can('pos_ventas', 'autorizar')) && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                if (!profile) return;
                                setSaving(true);
                                void markRegisterDisconnected({
                                  register: r,
                                  actorUid: profile.uid,
                                  actorName: profile.fullName,
                                  reason: `Caja ${r.code} marcada como desconectada desde Sedes y Cajas.`,
                                })
                                  .then(() => {
                                    setFeedback({
                                      type: 'success',
                                      text: `Caja ${r.code} marcada como desconectada.`,
                                    });
                                  })
                                  .catch((err) => setFeedback({ type: 'error', text: extractReadableError(err) }))
                                  .finally(() => setSaving(false));
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-300 rounded-md hover:bg-amber-100 cursor-pointer"
                            >
                              Desconectar
                            </button>
                          )}
                          {r.status === 'disconnected' && (isAdmin || canEdit || can('pos_ventas', 'autorizar')) && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                if (!profile) return;
                                setSaving(true);
                                void saveCashRegister({
                                  actorUid: profile.uid,
                                  actorName: profile.fullName,
                                  existing: r,
                                  branchId: r.branchId,
                                  branchCode: r.branchCode,
                                  code: r.code,
                                  name: r.name,
                                  status: 'closed',
                                  assignedUserUid: '',
                                  assignedUserName: '',
                                  isActive: r.isActive,
                                })
                                  .then(() => {
                                    setFeedback({
                                      type: 'success',
                                      text: `Caja ${r.code} liberada y marcada como cerrada.`,
                                    });
                                  })
                                  .catch((err) => setFeedback({ type: 'error', text: extractReadableError(err) }))
                                  .finally(() => setSaving(false));
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-md hover:bg-emerald-100 cursor-pointer"
                            >
                              Liberar a cerrada
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openRegisterModal(r)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Editar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'series' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Serie</th>
                  <th className="py-3 px-4">Tipo de comprobante</th>
                  <th className="py-3 px-4">Sede</th>
                  <th className="py-3 px-4 text-right">Correlativo actual</th>
                  <th className="py-3 px-4">Estado</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredSeries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                      No hay series documentales registradas para este filtro.
                    </td>
                  </tr>
                ) : (
                  filteredSeries.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900">{s.series}</td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {DOCUMENT_TYPE_LABELS[s.documentType]}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-700">{s.branchCode}</td>
                      <td className="py-3 px-4 text-right font-mono text-slate-900 tabular-nums">
                        {String(s.currentCorrelative).padStart(8, '0')}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span className={s.isActive ? 'text-emerald-700' : 'text-slate-400'}>
                          {s.isActive ? 'Activa' : 'Inactiva'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openSeriesModal(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Editar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Sede */}
      {branchModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <h2 className="text-base font-semibold text-slate-900">
                {editingBranch ? `Editar sede ${editingBranch.code}` : 'Nueva sede comercial'}
              </h2>
              <button type="button" onClick={() => setBranchModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveBranch} className="p-6 space-y-4 overflow-y-auto">
              <div className="flex flex-wrap gap-2">
                {MULTI_RUC_BRANCH_PRESETS.map((preset) => (
                  <button
                    key={preset.ruc}
                    type="button"
                    onClick={() => {
                      setBRuc(preset.ruc);
                      setBBusinessName(preset.businessName);
                      setBTradeName(preset.tradeName);
                      setBFiscalAddress(preset.fiscalAddress);
                      setBAddress(preset.fiscalAddress);
                      setBUbigeo(preset.ubigeo);
                      setBDepartment(preset.department);
                      setBProvince(preset.province);
                      setBDistrict(preset.district);
                      setBSunatCode(preset.sunatEstablishmentCode);
                      if (!bName.trim() || editingBranch) setBName(preset.name);
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-md hover:bg-indigo-100 cursor-pointer"
                  >
                    Llenar {preset.ruc} · {preset.tradeName}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Código de sede</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingBranch)}
                    value={bCode}
                    onChange={(e) => setBCode(e.target.value.toUpperCase())}
                    placeholder="SEDE-03"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Cód. Establecimiento SUNAT</label>
                  <input
                    type="text"
                    required
                    value={bSunatCode}
                    onChange={(e) => setBSunatCode(e.target.value)}
                    placeholder="0000"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nombre visible de la sede</label>
                <input
                  type="text"
                  required
                  value={bName}
                  onChange={(e) => setBName(e.target.value)}
                  placeholder="Ej. Sede Principal — Verónica Valladares S.A.C."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                <p className="text-xs font-semibold text-slate-800">Datos Fiscales Multi-RUC (SUNAT)</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">RUC Emisor (11 dígitos)</label>
                    <input
                      type="text"
                      maxLength={11}
                      value={bRuc}
                      onChange={(e) => setBRuc(e.target.value.replace(/\D/g, ''))}
                      placeholder="20613593692"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Nombre Comercial (Ticket)</label>
                    <input
                      type="text"
                      value={bTradeName}
                      onChange={(e) => setBTradeName(e.target.value)}
                      placeholder="Ej. Importaciones Verónica Valladares"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Razón Social SUNAT</label>
                  <input
                    type="text"
                    value={bBusinessName}
                    onChange={(e) => setBBusinessName(e.target.value)}
                    placeholder="IMPORTACIONES VERONICA VALLADARES S.A.C."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Dirección Fiscal (SUNAT)</label>
                  <input
                    type="text"
                    value={bFiscalAddress}
                    onChange={(e) => {
                      setBFiscalAddress(e.target.value);
                      setBAddress(e.target.value);
                    }}
                    placeholder="AV. GRAU NRO. 273 LIMA - HUAURA - HUACHO"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Ubigeo</label>
                    <input
                      type="text"
                      maxLength={6}
                      value={bUbigeo}
                      onChange={(e) => setBUbigeo(e.target.value.replace(/\D/g, ''))}
                      placeholder="150801"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Departamento</label>
                    <input
                      type="text"
                      value={bDepartment}
                      onChange={(e) => setBDepartment(e.target.value.toUpperCase())}
                      placeholder="LIMA"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Provincia</label>
                    <input
                      type="text"
                      value={bProvince}
                      onChange={(e) => setBProvince(e.target.value.toUpperCase())}
                      placeholder="HUAURA"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Distrito</label>
                    <input
                      type="text"
                      value={bDistrict}
                      onChange={(e) => setBDistrict(e.target.value.toUpperCase())}
                      placeholder="HUACHO"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Teléfono</label>
                <input
                  type="text"
                  value={bPhone}
                  onChange={(e) => setBPhone(e.target.value)}
                  placeholder="01 000 0000"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center gap-6 pt-1 text-sm text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={bIsMain} onChange={(e) => setBIsMain(e.target.checked)} />
                  <span>Sede principal</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={bIsActive} onChange={(e) => setBIsActive(e.target.checked)} />
                  <span>Sede activa</span>
                </label>
              </div>
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button type="button" onClick={() => setBranchModalOpen(false)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer">
                  {saving ? 'Guardando...' : 'Guardar sede'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Almacén */}
      {warehouseModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                {editingWarehouse ? `Editar almacén ${editingWarehouse.code}` : 'Nuevo almacén'}
              </h2>
              <button type="button" onClick={() => setWarehouseModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveWarehouse} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Sede</label>
                  <select
                    disabled={Boolean(editingWarehouse)}
                    value={wBranchId}
                    onChange={(e) => setWBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50"
                  >
                    {visibleBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Código de almacén</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingWarehouse)}
                    value={wCode}
                    onChange={(e) => setWCode(e.target.value.toUpperCase())}
                    placeholder="ALM-03"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg disabled:bg-slate-50"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nombre del almacén</label>
                <input
                  type="text"
                  required
                  value={wName}
                  onChange={(e) => setWName(e.target.value)}
                  placeholder="Ej. Almacén Navideño / Piso 2"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ubicación interna</label>
                <input
                  type="text"
                  value={wLocationNote}
                  onChange={(e) => setWLocationNote(e.target.value)}
                  placeholder="Piso, puerta o referencia física"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center gap-6 pt-1 text-sm text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={wIsPrimary} onChange={(e) => setWIsPrimary(e.target.checked)} />
                  <span>Almacén principal de sede</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={wIsActive} onChange={(e) => setWIsActive(e.target.checked)} />
                  <span>Activo</span>
                </label>
              </div>
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button type="button" onClick={() => setWarehouseModalOpen(false)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer">
                  {saving ? 'Guardando...' : 'Guardar almacén'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Caja Registradora */}
      {registerModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                {editingRegister ? `Editar caja ${editingRegister.code}` : 'Nueva caja registradora'}
              </h2>
              <button type="button" onClick={() => setRegisterModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveRegister} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Sede asignada</label>
                  <select
                    disabled={Boolean(editingRegister)}
                    value={rBranchId}
                    onChange={(e) => setRBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-50"
                  >
                    {visibleBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Código de caja</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingRegister)}
                    value={rCode}
                    onChange={(e) => setRCode(e.target.value.toUpperCase())}
                    placeholder="CAJA-08"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg disabled:bg-slate-50"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nombre descriptivo</label>
                <input
                  type="text"
                  required
                  value={rName}
                  onChange={(e) => setRName(e.target.value)}
                  placeholder="Ej. Caja 08 — Tecnología"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Responsable asignado</label>
                  <select
                    value={rAssignedUid}
                    onChange={(e) => setRAssignedUid(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">Sin asignación fija</option>
                    {users
                      .filter((u) => u.status === 'active')
                      .map((u) => (
                        <option key={u.uid} value={u.uid}>
                          {u.fullName} ({u.roleName})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Estado operativo</label>
                  <select
                    value={rStatus}
                    onChange={(e) => setRStatus(e.target.value as RegisterStatus)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="closed">Cerrada</option>
                    <option value="open">Abierta</option>
                    <option value="disconnected">Desconectada</option>
                    <option value="inactive">Inactiva</option>
                  </select>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input type="checkbox" checked={rIsActive} onChange={(e) => setRIsActive(e.target.checked)} />
                <span>Caja habilitada para operar en POS</span>
              </label>
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button type="button" onClick={() => setRegisterModalOpen(false)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer">
                  {saving ? 'Guardando...' : 'Guardar caja'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Serie Documental */}
      {seriesModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div
            className={`w-full ${
              editingSeries ? 'max-w-lg' : 'max-w-3xl'
            } bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[92vh] flex flex-col`}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {editingSeries
                    ? `Editar serie ${editingSeries.series}`
                    : 'Configurar series de comprobantes por sede'}
                </h2>
                {!editingSeries && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    Define o ajusta todas las series y correlativos iniciales de la sede en un solo paso.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSeriesModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editingSeries ? (
              <form onSubmit={handleSaveSeries} className="p-6 space-y-4 overflow-y-auto">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Sede</label>
                    <select
                      disabled
                      value={sBranchId}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg"
                    >
                      {visibleBranches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.code} — {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Tipo de comprobante</label>
                    <select
                      disabled
                      value={sDocType}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg"
                    >
                      {Object.entries(DOCUMENT_TYPE_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Serie (SUNAT)</label>
                    <input
                      type="text"
                      required
                      disabled
                      value={sSeries}
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Correlativo actual</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={sCorrelative}
                      onChange={(e) => setSCorrelative(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      {sCorrelative <= 0
                        ? 'Próximo comprobante: #00000001'
                        : `Próximo comprobante: #${String(Math.floor(sCorrelative) + 1).padStart(8, '0')}`}
                    </p>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={sIsActive} onChange={(e) => setSIsActive(e.target.checked)} />
                  <span>Serie activa para emisión</span>
                </label>
                {isAdmin && confirmDeleteSeries && (
                  <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-900 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      ¿Eliminar definitivamente la serie <strong>{editingSeries.series}</strong>? Solo se permite si no tiene ventas emitidas.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setConfirmDeleteSeries(false)}
                        className="px-2.5 py-1 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        No
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleDeleteSeries()}
                        className="px-2.5 py-1 bg-red-700 text-white font-medium rounded hover:bg-red-600 disabled:opacity-60 cursor-pointer"
                      >
                        {saving ? 'Eliminando...' : 'Sí, eliminar'}
                      </button>
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-200">
                  <div>
                    {isAdmin && !confirmDeleteSeries && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setConfirmDeleteSeries(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-60 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                        Eliminar
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setSeriesModalOpen(false)}
                      className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                    >
                      {saving ? 'Guardando...' : 'Guardar cambios'}
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSaveSeries} className="flex flex-col flex-1 min-h-0">
                <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">
                  {/* Barra superior: Sede + Nº maestro sincronizado */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 items-end">
                    <div className="sm:col-span-7">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Sede a configurar
                      </label>
                      <select
                        value={sBranchId}
                        onChange={(e) => handleBatchBranchChange(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                      >
                        {visibleBranches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.code} — {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-5">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Aplicar Nº a todas las filas
                      </label>
                      <div className="flex items-stretch">
                        <button
                          type="button"
                          onClick={() => applyMasterSeriesNumber(batchMasterNumber - 1)}
                          title="Bajar número para todas las series"
                          className="px-3 py-2 bg-white border border-slate-300 rounded-l-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <ChevronDown className="w-4 h-4" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={999}
                          value={batchMasterNumber}
                          onChange={(e) => applyMasterSeriesNumber(Number(e.target.value))}
                          className="w-full px-3 py-2 text-sm font-mono font-bold text-center bg-white border-y border-slate-300"
                        />
                        <button
                          type="button"
                          onClick={() => applyMasterSeriesNumber(batchMasterNumber + 1)}
                          title="Subir número para todas las series"
                          className="px-3 py-2 bg-white border border-slate-300 rounded-r-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <ChevronUp className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    {(() => {
                      const info = getHighestSeriesSuggestion(sBranchId);
                      return (
                        <div className="sm:col-span-12 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
                          <span>
                            {info.basedOnSeries && info.basedOnBranchCode ? (
                              <>
                                Última serie detectada:{' '}
                                <span className="font-mono font-semibold text-slate-700">
                                  {info.basedOnSeries}
                                </span>{' '}
                                ({info.basedOnBranchCode}) → sugerido Nº{' '}
                                <span className="font-mono font-semibold text-slate-700">
                                  {info.nextNumber}
                                </span>
                                .
                              </>
                            ) : (
                              'Usa ▲ / ▼ arriba para sincronizar todas juntas, o ajusta cada fila por separado.'
                            )}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setBatchRows((prev) =>
                                  prev.map((r) => ({ ...r, correlative: 0 }))
                                )
                              }
                              className="px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              Correlativos a 0
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setBatchRows((prev) =>
                                  prev.map((r) => ({ ...r, included: true }))
                                )
                              }
                              className="px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              Marcar todas
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Tabla de comprobantes */}
                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full min-w-[600px] text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase">
                          <th className="py-2.5 px-3 w-10 text-center">Usar</th>
                          <th className="py-2.5 px-3">Comprobante</th>
                          <th className="py-2.5 px-3 w-40">Serie (SUNAT)</th>
                          <th className="py-2.5 px-3 w-40">Correlativo actual</th>
                          <th className="py-2.5 px-3 w-16 text-center">Activa</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs">
                        {batchRows.map((row) => {
                          const normalizedSeries = row.series.trim().toUpperCase();
                          const existingMatch = seriesList.find(
                            (item) =>
                              item.branchId === sBranchId &&
                              item.documentType === row.documentType &&
                              item.series.toUpperCase() === normalizedSeries
                          );
                          return (
                            <tr
                              key={row.key}
                              className={row.included ? 'bg-white' : 'bg-slate-50/70 opacity-60'}
                            >
                              <td className="py-2.5 px-3 text-center">
                                <input
                                  type="checkbox"
                                  checked={row.included}
                                  onChange={(e) =>
                                    updateBatchRowField(row.key, { included: e.target.checked })
                                  }
                                  className="cursor-pointer"
                                />
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="font-semibold text-slate-900">{row.label}</div>
                                <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                                  <span>{row.hint}</span>
                                  {existingMatch && row.included && (
                                    <span className="text-amber-700 font-medium">
                                      · Ya existe en sede (actualizará correlativo)
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="flex items-stretch">
                                  <input
                                    type="text"
                                    disabled={!row.included}
                                    required={row.included}
                                    value={row.series}
                                    onChange={(e) =>
                                      updateBatchRowField(row.key, {
                                        series: e.target.value.toUpperCase(),
                                      })
                                    }
                                    className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold border border-slate-300 rounded-l-lg border-r-0 disabled:bg-slate-100"
                                  />
                                  <div className="flex flex-col border border-slate-300 rounded-r-lg overflow-hidden bg-slate-50 shrink-0">
                                    <button
                                      type="button"
                                      disabled={!row.included}
                                      onClick={() => stepBatchRowSeries(row.key, 1)}
                                      title="Subir serie"
                                      className="flex-1 px-1.5 flex items-center justify-center text-slate-700 hover:bg-slate-200 border-b border-slate-300 disabled:opacity-40 cursor-pointer"
                                    >
                                      <ChevronUp className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!row.included}
                                      onClick={() => stepBatchRowSeries(row.key, -1)}
                                      title="Bajar serie"
                                      className="flex-1 px-1.5 flex items-center justify-center text-slate-700 hover:bg-slate-200 disabled:opacity-40 cursor-pointer"
                                    >
                                      <ChevronDown className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <input
                                  type="number"
                                  min={0}
                                  disabled={!row.included}
                                  required={row.included}
                                  value={row.correlative}
                                  onChange={(e) =>
                                    updateBatchRowField(row.key, {
                                      correlative: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg disabled:bg-slate-100"
                                />
                                <p className="mt-0.5 text-[10px] font-mono text-slate-500">
                                  Próx: #{String(Math.floor(row.correlative) + 1).padStart(8, '0')}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <input
                                  type="checkbox"
                                  disabled={!row.included}
                                  checked={row.isActive}
                                  onChange={(e) =>
                                    updateBatchRowField(row.key, { isActive: e.target.checked })
                                  }
                                  className="cursor-pointer"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50 shrink-0">
                  <span className="text-xs text-slate-600">
                    <strong>{batchRows.filter((r) => r.included).length}</strong> de {batchRows.length} comprobantes seleccionados
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setSeriesModalOpen(false)}
                      className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving || batchRows.filter((r) => r.included).length === 0}
                      className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                    >
                      {saving
                        ? 'Guardando...'
                        : `Guardar ${batchRows.filter((r) => r.included).length} series`}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
