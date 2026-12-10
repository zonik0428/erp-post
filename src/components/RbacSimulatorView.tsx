import React, { useState } from 'react';
import { CheckCircle2, Play, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { extractReadableError } from '../lib/firestoreErrors.ts';
import { evaluatePermission, recordAuditLog } from '../services/erpStage1Service.ts';
import {
  BRANCH_SCOPE_OPTIONS,
  ERP_ACTIONS,
  ERP_MODULES,
  REGISTER_SCOPE_OPTIONS,
  type Branch,
  type CashRegister,
  type ErpActionId,
  type ErpModuleId,
  type ErpRole,
  type UserProfile,
} from '../types/erp.ts';

interface RbacSimulatorViewProps {
  users: UserProfile[];
  roles: ErpRole[];
  branches: Branch[];
  registers: CashRegister[];
}

export function RbacSimulatorView({ users, roles, branches, registers }: RbacSimulatorViewProps) {
  const { profile: currentUser } = useAuth();

  const candidateUsers = users.length > 0 ? users : currentUser ? [currentUser] : [];
  const [selectedUid, setSelectedUid] = useState(candidateUsers[0]?.uid ?? '');
  const [selectedModule, setSelectedModule] = useState<ErpModuleId>('pos_ventas');
  const [selectedAction, setSelectedAction] = useState<ErpActionId>('anular');
  const [selectedBranch, setSelectedBranch] = useState('SEDE-01');
  const [selectedRegister, setSelectedRegister] = useState('CAJA-01');
  const [logging, setLogging] = useState(false);
  const [lastEvaluation, setLastEvaluation] = useState<{ allowed: boolean; reason: string; audited: boolean } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const targetUser = candidateUsers.find((u) => u.uid === selectedUid) ?? currentUser;
  const targetRole = roles.find((r) => r.id === targetUser?.roleId) ?? null;

  const handleRunVerification = async (writeAudit: boolean) => {
    setErrorMsg(null);
    const evaluation = evaluatePermission({
      user: targetUser,
      role: targetRole,
      module: selectedModule,
      action: selectedAction,
      branchCode: selectedBranch,
      registerCode: selectedRegister,
    });

    if (writeAudit && currentUser) {
      setLogging(true);
      try {
        await recordAuditLog({
          actorUid: currentUser.uid,
          actorName: currentUser.fullName,
          module: 'auditoria',
          action: 'VERIFY_RBAC',
          entityType: 'rbac_policy',
          entityId: targetUser?.uid ?? 'self',
          branchCode: selectedBranch,
          registerCode: selectedRegister,
          previousValues: {},
          newValues: {
            evaluatedUser: targetUser?.username ?? '',
            evaluatedRole: targetRole?.name ?? '',
            targetModule: selectedModule,
            targetAction: selectedAction,
          },
          result: evaluation.allowed ? 'success' : 'denied',
          summary: `Verificación RBAC para ${targetUser?.fullName ?? 'usuario'}: ${selectedAction} en ${selectedModule} (${selectedBranch}/${selectedRegister}) — ${evaluation.allowed ? 'AUTORIZADO' : 'DENEGADO'}.`,
        });
        setLastEvaluation({ ...evaluation, audited: true });
      } catch (err) {
        setErrorMsg(extractReadableError(err));
      } finally {
        setLogging(false);
      }
    } else {
      setLastEvaluation({ ...evaluation, audited: false });
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <p className="text-xs font-medium text-slate-500">Pruebas Funcionales de Seguridad — Etapa 1</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">Verificador de Permisos por Sede y Caja</h1>
        <p className="mt-1 text-sm text-slate-500">
          Comprueba las reglas reales de autorización entre trabajadores, roles, sedes y cajas antes de habilitar las operaciones comerciales.
        </p>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Trabajador a evaluar</label>
              <select
                value={targetUser?.uid ?? ''}
                onChange={(e) => setSelectedUid(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {candidateUsers.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.fullName} — {u.roleName} ({u.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Módulo</label>
              <select
                value={selectedModule}
                onChange={(e) => setSelectedModule(e.target.value as ErpModuleId)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {ERP_MODULES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Operación</label>
              <select
                value={selectedAction}
                onChange={(e) => setSelectedAction(e.target.value as ErpActionId)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {ERP_ACTIONS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Sede destino</label>
              <select
                value={selectedBranch}
                onChange={(e) => setSelectedBranch(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {(branches.length > 0
                  ? branches.filter((b) => b.isActive).map((b) => ({ code: b.code, label: `${b.code} — ${b.name}` }))
                  : BRANCH_SCOPE_OPTIONS.filter((b) => b.code !== 'ALL')
                ).map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Caja destino</label>
              <select
                value={selectedRegister}
                onChange={(e) => setSelectedRegister(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {(registers.length > 0
                  ? registers.filter((r) => r.isActive).map((r) => ({ code: r.code, label: `${r.code} — ${r.name}` }))
                  : REGISTER_SCOPE_OPTIONS.filter((r) => r.code !== 'ALL')
                ).map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              disabled={logging}
              onClick={() => void handleRunVerification(false)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              Evaluar permiso
            </button>
            <button
              type="button"
              disabled={logging}
              onClick={() => void handleRunVerification(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {logging ? 'Registrando...' : 'Evaluar y registrar en auditoría'}
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6">
          <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">
            Resultado de evaluación
          </h2>

          {!lastEvaluation ? (
            <p className="py-8 text-sm text-slate-500">
              Selecciona un trabajador, módulo, sede y caja para comprobar si la política RBAC autoriza o bloquea la operación.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <div
                className={`p-4 rounded-lg border ${
                  lastEvaluation.allowed
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-sm">
                  {lastEvaluation.allowed ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-700" />
                  ) : (
                    <ShieldAlert className="w-5 h-5 text-red-700" />
                  )}
                  <span>{lastEvaluation.allowed ? 'Operación Autorizada' : 'Operación Denegada'}</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed">{lastEvaluation.reason}</p>
              </div>

              {lastEvaluation.audited && (
                <p className="text-xs text-slate-500">
                  El evento quedó guardado de forma inmutable en el Historial de Auditoría.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
