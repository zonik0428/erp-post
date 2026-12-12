import React, { useEffect, useState } from 'react';
import { Check, Plus, RefreshCw, Save, Shield, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { extractReadableError } from '../lib/firestoreErrors.ts';
import { ensureInitialRolesSeeded, saveRoleDefinition } from '../services/erpStage1Service.ts';
import {
  ERP_ACTIONS,
  ERP_MODULES,
  INITIAL_ROLES_SEED,
  type ErpActionId,
  type ErpModuleId,
  type ErpRole,
  type RolePermissionsMap,
} from '../types/erp.ts';

interface RolesMatrixViewProps {
  roles: ErpRole[];
}

export function RolesMatrixView({ roles }: RolesMatrixViewProps) {
  const { profile, can } = useAuth();
  const canEditRoles = can('usuarios_roles', 'editar');
  const canCreateRoles = can('usuarios_roles', 'crear');

  const [selectedRoleId, setSelectedRoleId] = useState<string>(roles[0]?.id ?? '');
  const [creatingNew, setCreatingNew] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [permissions, setPermissions] = useState<RolePermissionsMap>({});
  const [saving, setSaving] = useState(false);
  const [syncingRoles, setSyncingRoles] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const missingSystemRoles = INITIAL_ROLES_SEED.filter(
    (seed) => !roles.some((r) => r.id === seed.id)
  );

  const handleSyncMissingRoles = async () => {
    if (!profile) return;
    setSyncingRoles(true);
    setFeedback(null);
    try {
      await ensureInitialRolesSeeded(profile.uid, profile.fullName);
      setFeedback({
        type: 'success',
        text: `Roles predefinidos sincronizados (${missingSystemRoles.map((r) => r.name).join(', ')}).`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSyncingRoles(false);
    }
  };

  const activeRole = creatingNew ? null : roles.find((r) => r.id === selectedRoleId) ?? roles[0] ?? null;

  useEffect(() => {
    if (creatingNew) return;
    if (!activeRole && roles.length > 0) {
      setSelectedRoleId(roles[0].id);
      return;
    }
    if (activeRole) {
      setName(activeRole.name);
      setDescription(activeRole.description);
      setIsActive(activeRole.isActive);
      setPermissions(JSON.parse(JSON.stringify(activeRole.permissions ?? {})) as RolePermissionsMap);
    }
  }, [activeRole, creatingNew, roles]);

  const startNewRole = () => {
    setCreatingNew(true);
    setName('');
    setDescription('');
    setIsActive(true);
    setPermissions({
      productos: ['ver'],
      inventario: ['ver'],
    });
    setFeedback(null);
  };

  const togglePermission = (mod: ErpModuleId, action: ErpActionId) => {
    if (!canEditRoles) return;
    setPermissions((prev) => {
      const current = prev[mod] ?? [];
      const exists = current.includes(action);
      const next = exists ? current.filter((a) => a !== action) : [...current, action];
      const copy = { ...prev };
      if (next.length === 0) {
        delete copy[mod];
      } else {
        copy[mod] = next;
      }
      return copy;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setFeedback(null);

    try {
      const slug = creatingNew
        ? `rol_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}_${Date.now().toString(36).slice(-4)}`
        : undefined;

      await saveRoleDefinition({
        actorUid: profile.uid,
        actorName: profile.fullName,
        existingRole: activeRole,
        roleId: slug,
        name,
        description,
        permissions,
        isActive,
      });

      if (creatingNew && slug) {
        setCreatingNew(false);
        setSelectedRoleId(slug);
      }
      setFeedback({ type: 'success', text: `Permisos del rol "${name}" guardados y auditados.` });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Seguridad Granular por Módulo y Operación</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">Roles y Matriz de Permisos</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCreateRoles && missingSystemRoles.length > 0 && (
            <button
              type="button"
              disabled={syncingRoles}
              onClick={() => void handleSyncMissingRoles()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingRoles ? 'animate-spin' : ''}`} />
              {syncingRoles
                ? 'Sincronizando...'
                : `Añadir roles faltantes (${missingSystemRoles.map((r) => r.name).join(', ')})`}
            </button>
          )}
          {canCreateRoles && (
            <button
              type="button"
              onClick={startNewRole}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Crear nuevo rol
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Lista de roles */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 self-start">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
            <p className="text-xs font-medium text-slate-600">Roles del sistema ({roles.length})</p>
          </div>
          {roles.map((r) => {
            const selected = !creatingNew && activeRole?.id === r.id;
            const totalPerms = Object.values(r.permissions ?? {}).reduce((acc, list) => acc + (list?.length ?? 0), 0);
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setCreatingNew(false);
                  setSelectedRoleId(r.id);
                  setFeedback(null);
                }}
                className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                  selected ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{r.name}</span>
                  <span className={`text-xs font-mono tabular-nums ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                    {totalPerms} perm.
                  </span>
                </div>
                <p className={`text-xs mt-1 line-clamp-1 ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                  {r.isSystem ? 'Rol base' : 'Personalizado'} · {r.isActive ? 'Activo' : 'Inactivo'}
                </p>
              </button>
            );
          })}
        </div>

        {/* Editor de matriz RBAC */}
        <form onSubmit={handleSave} className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <Shield className="w-5 h-5 text-slate-700" />
              <h2 className="text-base font-semibold text-slate-900">
                {creatingNew ? 'Nuevo rol personalizado' : `Configuración: ${activeRole?.name ?? ''}`}
              </h2>
            </div>
            {creatingNew && (
              <button
                type="button"
                onClick={() => setCreatingNew(false)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Cancelar creación
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nombre del rol</label>
              <input
                type="text"
                required
                disabled={!canEditRoles}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Supervisor de Importaciones"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditRoles}
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                />
                <span>Rol habilitado para asignación</span>
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Descripción de alcance</label>
            <input
              type="text"
              disabled={!canEditRoles}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe las responsabilidades y límites operativos del rol"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          {/* Matriz de permisos */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                    <th className="py-2.5 px-3">Módulo del ERP</th>
                    {ERP_ACTIONS.map((act) => (
                      <th key={act.id} className="py-2.5 px-2 text-center whitespace-nowrap">
                        {act.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {ERP_MODULES.map((mod) => (
                    <tr key={mod.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <p className="font-medium text-slate-900">{mod.label}</p>
                        <p className="text-slate-400">{mod.description}</p>
                      </td>
                      {ERP_ACTIONS.map((act) => {
                        const checked = Boolean(permissions[mod.id]?.includes(act.id));
                        return (
                          <td key={act.id} className="py-2.5 px-2 text-center">
                            <button
                              type="button"
                              disabled={!canEditRoles}
                              onClick={() => togglePermission(mod.id, act.id)}
                              aria-label={`${act.label} en ${mod.label}`}
                              className={`w-6 h-6 rounded border inline-flex items-center justify-center transition-colors ${
                                checked
                                  ? 'bg-slate-900 border-slate-900 text-white'
                                  : 'bg-white border-slate-300 text-transparent hover:border-slate-400'
                              } ${canEditRoles ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'}`}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {canEditRoles && (
            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Guardando...' : creatingNew ? 'Crear rol y auditar' : 'Guardar matriz de permisos'}
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
