import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  LayoutDashboard,
  Monitor,
  Package,
  Plus,
  ReceiptText,
  RefreshCw,
  Save,
  Settings,
  Shield,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { extractReadableError } from '../lib/firestoreErrors.ts';
import {
  computeSidebarPreview,
  ROLE_ACTION_LABELS,
  ROLE_EDITOR_PRESETS,
  ROLE_MENU_GROUP_SECTIONS,
  ROLE_MENU_TREE,
  type RoleEditorPreset,
  type RoleMenuItem,
} from '../lib/roleMenuConfig.ts';
import { ensureInitialRolesSeeded, saveRoleDefinition } from '../services/erpStage1Service.ts';
import {
  ERP_ACTIONS,
  ERP_MODULES,
  INITIAL_ROLES_SEED,
  type ErpActionId,
  type ErpModuleId,
  type ErpRole,
  type ErpSectionGroupId,
  type RolePermissionsMap,
  type RoleVisibleSectionsMap,
} from '../types/erp.ts';

interface RolesMatrixViewProps {
  roles: ErpRole[];
}

function renderMenuIcon(iconKey: RoleMenuItem['iconKey'], className = 'w-4 h-4 shrink-0') {
  switch (iconKey) {
    case 'overview':
      return <LayoutDashboard className={className} />;
    case 'pos':
      return <Monitor className={className} />;
    case 'sales_cash':
      return <ReceiptText className={className} />;
    case 'catalog':
      return <Package className={className} />;
    case 'inventory':
      return <Boxes className={className} />;
    case 'compras':
      return <ShoppingBag className={className} />;
    case 'reports':
      return <BarChart3 className={className} />;
    case 'admin_hub':
      return <Building2 className={className} />;
    case 'settings':
      return <Settings className={className} />;
  }
}

function getModuleLabel(moduleId: ErpModuleId): string {
  return ERP_MODULES.find((m) => m.id === moduleId)?.label ?? moduleId;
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
  const [visibleSections, setVisibleSections] = useState<RoleVisibleSectionsMap>({});
  const [expandedItems, setExpandedItems] = useState<Record<string, boolean>>({
    reports: true,
    sales_cash: true,
  });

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
      setVisibleSections(
        JSON.parse(JSON.stringify(activeRole.visibleSections ?? {})) as RoleVisibleSectionsMap
      );
    }
  }, [activeRole, creatingNew, roles]);

  const startNewRole = () => {
    setCreatingNew(true);
    setName('');
    setDescription('');
    setIsActive(true);
    setPermissions({
      reportes: ['ver', 'exportar', 'reportes'],
    });
    setVisibleSections({});
    setExpandedItems({ reports: true, sales_cash: false, catalog: false, inventory: false, compras: false, admin_hub: false });
    setFeedback(null);
  };

  const toggleExpand = (itemId: string) => {
    setExpandedItems((prev) => ({ ...prev, [itemId]: !prev[itemId] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    for (const item of ROLE_MENU_TREE) {
      next[item.id] = true;
    }
    setExpandedItems(next);
  };

  const collapseAll = () => {
    setExpandedItems({});
  };

  const isMenuItemEnabled = (item: RoleMenuItem): boolean => {
    if (item.requiredAction) {
      return Boolean(permissions[item.requiredAction.module]?.includes(item.requiredAction.action));
    }
    if (item.id === 'overview') {
      return (
        Boolean(permissions.panel_admin?.includes('ver')) ||
        Boolean(permissions.panel_admin?.includes('reportes'))
      );
    }
    return item.moduleIds.some((m) => (permissions[m]?.length ?? 0) > 0);
  };

  const toggleMenuItemEnabled = (item: RoleMenuItem) => {
    if (!canEditRoles) return;
    const currentlyEnabled = isMenuItemEnabled(item);

    setPermissions((prev) => {
      const next: RolePermissionsMap = { ...prev };

      if (currentlyEnabled) {
        if (item.id === 'overview') {
          const cur = (next.panel_admin ?? []).filter((a) => a !== 'ver' && a !== 'reportes');
          if (cur.length === 0) delete next.panel_admin;
          else next.panel_admin = cur;
        } else if (item.id === 'settings') {
          const cur = (next.panel_admin ?? []).filter((a) => a !== 'editar');
          if (cur.length === 0) delete next.panel_admin;
          else next.panel_admin = cur;
        } else if (item.id === 'pos') {
          const cur = (next.pos_ventas ?? []).filter((a) => a !== 'crear');
          if (cur.length === 0) delete next.pos_ventas;
          else next.pos_ventas = cur;
        } else {
          for (const mod of item.moduleIds) {
            if (mod === 'pos_ventas' && next.pos_ventas?.includes('crear')) {
              // Si también tiene Punto de Venta activo, dejamos crear para no romper el botón POS sin aviso
              continue;
            }
            delete next[mod];
          }
        }
      } else {
        if (item.defaultEnablePermissions) {
          for (const [modKey, actions] of Object.entries(item.defaultEnablePermissions)) {
            const mod = modKey as ErpModuleId;
            const existing = new Set<ErpActionId>(next[mod] ?? []);
            for (const act of actions ?? []) existing.add(act);
            next[mod] = Array.from(existing);
          }
        }
      }

      return next;
    });

    if (!currentlyEnabled) {
      setExpandedItems((prev) => ({ ...prev, [item.id]: true }));
    }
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

  const getSelectedSectionIds = (group: ErpSectionGroupId): string[] => {
    const allIds = ROLE_MENU_GROUP_SECTIONS[group].map((s) => s.id);
    const saved = visibleSections[group];
    if (!Array.isArray(saved)) return allIds;
    return saved.filter((id) => allIds.includes(id));
  };

  const toggleSection = (group: ErpSectionGroupId, sectionId: string, item: RoleMenuItem) => {
    if (!canEditRoles) return;
    const allIds = ROLE_MENU_GROUP_SECTIONS[group].map((s) => s.id);
    const current = getSelectedSectionIds(group);
    const exists = current.includes(sectionId);
    const next = exists ? current.filter((id) => id !== sectionId) : [...current, sectionId];

    setVisibleSections((prev) => {
      const copy = { ...prev };
      if (next.length === allIds.length) {
        delete copy[group];
      } else {
        copy[group] = next;
      }
      return copy;
    });

    // Si activó un apartado y el módulo que lo requiere aún no tiene permiso "ver", activarlo automáticamente
    if (!exists) {
      const secMeta = item.sections.find((s) => s.id === sectionId);
      const modsToCheck = secMeta?.modules ?? item.moduleIds;
      setPermissions((prev) => {
        const copy = { ...prev };
        for (const mod of modsToCheck) {
          const cur = copy[mod] ?? [];
          if (!cur.includes('ver')) {
            // Para módulos de un solo apartado (ej. Reportes, Productos) o cuando se marca explícitamente el apartado
            if (modsToCheck.length === 1) {
              copy[mod] = Array.from(new Set<ErpActionId>([...cur, 'ver']));
            }
          }
        }
        return copy;
      });
    }
  };

  const setGroupSections = (group: ErpSectionGroupId, ids: string[] | 'ALL') => {
    if (!canEditRoles) return;
    setVisibleSections((prev) => {
      const copy = { ...prev };
      if (ids === 'ALL' || ids.length === ROLE_MENU_GROUP_SECTIONS[group].length) {
        delete copy[group];
      } else {
        copy[group] = ids;
      }
      return copy;
    });
  };

  const applyPreset = (preset: RoleEditorPreset) => {
    if (!canEditRoles) return;
    setPermissions(JSON.parse(JSON.stringify(preset.permissions)) as RolePermissionsMap);
    setVisibleSections(JSON.parse(JSON.stringify(preset.visibleSections)) as RoleVisibleSectionsMap);

    if (creatingNew && !name.trim()) {
      setName(preset.id === 'contador_solo' ? 'Contador' : preset.label);
      setDescription(preset.description);
    }

    const nextExpanded: Record<string, boolean> = {};
    for (const item of ROLE_MENU_TREE) {
      const hasMod = item.moduleIds.some((m) => (preset.permissions[m]?.length ?? 0) > 0);
      if (hasMod && item.sections.length > 0) nextExpanded[item.id] = true;
    }
    setExpandedItems(nextExpanded);
    setFeedback({
      type: 'success',
      text: `Plantilla "${preset.label}" aplicada. Revisa la vista previa del menú y guarda los cambios.`,
    });
  };

  const sidebarPreview = useMemo(
    () => computeSidebarPreview(permissions, visibleSections),
    [permissions, visibleSections]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setFeedback(null);

    try {
      const normalizedSections: Record<string, string[]> = {};
      for (const group of Object.keys(ROLE_MENU_GROUP_SECTIONS) as ErpSectionGroupId[]) {
        const allIds = ROLE_MENU_GROUP_SECTIONS[group].map((s) => s.id);
        const saved = visibleSections[group];
        if (Array.isArray(saved) && saved.length < allIds.length) {
          normalizedSections[group] = Array.from(new Set(saved.filter((id) => allIds.includes(id))));
        }
      }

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
        visibleSections: normalizedSections,
        isActive,
      });

      if (creatingNew && slug) {
        setCreatingNew(false);
        setSelectedRoleId(slug);
      }
      setFeedback({ type: 'success', text: `Permisos y apartados del rol "${name}" guardados.` });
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
          <p className="text-xs font-medium text-slate-500">
            Control exacto de menús, apartados internos y acciones
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">Roles y Permisos</h1>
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Columna izquierda: Lista de roles + Vista previa del menú (fija al hacer scroll) */}
        <div className="xl:col-span-4 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] flex flex-col gap-4">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col min-h-0">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 shrink-0">
              <p className="text-xs font-medium text-slate-600">Roles del sistema ({roles.length})</p>
            </div>
            <div className="divide-y divide-slate-100 max-h-[340px] xl:max-h-[38vh] overflow-y-auto">
              {roles.map((r) => {
                const selected = !creatingNew && activeRole?.id === r.id;
                const totalPerms = Object.values(r.permissions ?? {}).reduce(
                  (acc, list) => acc + (list?.length ?? 0),
                  0
                );
                const hasCustomSections = Boolean(
                  r.visibleSections && Object.keys(r.visibleSections).length > 0
                );
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setCreatingNew(false);
                      setSelectedRoleId(r.id);
                      setFeedback(null);
                    }}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      selected ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{r.name}</span>
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          selected ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {totalPerms} acc.
                      </span>
                    </div>
                    <p
                      className={`text-xs mt-0.5 line-clamp-1 ${
                        selected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {r.isSystem ? 'Rol base' : 'Personalizado'} · {r.isActive ? 'Activo' : 'Inactivo'}
                      {hasCustomSections ? ' · Menú personalizado' : ''}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Vista previa en vivo del menú lateral */}
          <div className="bg-slate-900 text-slate-100 border border-slate-800 rounded-lg overflow-hidden flex flex-col min-h-0">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center gap-2 shrink-0">
              <Eye className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-white">Vista previa del menú</p>
                <p className="text-[11px] text-slate-400">
                  Así verá el usuario su barra lateral al iniciar sesión
                </p>
              </div>
            </div>
            <div className="p-3 space-y-1.5 max-h-[380px] xl:max-h-[42vh] overflow-y-auto">
              {sidebarPreview.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 px-2 text-center">
                  Este rol no tiene ningún módulo visible todavía.
                </p>
              ) : (
                sidebarPreview.map((entry) => (
                  <div key={entry.id} className="rounded-md bg-slate-800/70 border border-slate-700/60 px-3 py-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-white">
                      {renderMenuIcon(entry.iconKey, 'w-3.5 h-3.5 text-emerald-400 shrink-0')}
                      <span>{entry.label}</span>
                    </div>
                    {entry.visibleSections.length > 0 && (
                      <ul className="mt-1.5 ml-5 space-y-0.5 border-l border-slate-600 pl-2.5">
                        {entry.visibleSections.map((secLabel) => (
                          <li key={secLabel} className="text-[11px] text-slate-300">
                            {secLabel}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Columna derecha: Editor tipo árbol igual al menú lateral */}
        <form
          onSubmit={handleSave}
          className="xl:col-span-8 bg-white border border-slate-200 rounded-lg p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <Shield className="w-5 h-5 text-slate-700" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {creatingNew ? 'Nuevo rol personalizado' : `Configuración: ${activeRole?.name ?? ''}`}
                </h2>
                <p className="text-xs text-slate-500">
                  Despliega cada menú para elegir exactamente qué apartados y acciones tendrá este rol
                </p>
              </div>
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
                placeholder="Ej. Contador, Cajero Turno Noche..."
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
              placeholder="Ej. Acceso únicamente a Contabilidad / Contador para descargar libros PLE"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          {/* Plantillas rápidas */}
          {canEditRoles && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <Sparkles className="w-3.5 h-3.5 text-slate-500" />
                <span>Plantillas rápidas (reemplaza la selección actual)</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {ROLE_EDITOR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    title={preset.description}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-900 hover:text-white hover:border-slate-900 transition-colors cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Barra de acciones del árbol */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-xs font-semibold text-slate-800">
              Menú lateral y apartados permitidos
            </p>
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={expandAll}
                className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Desplegar todo
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={collapseAll}
                className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Contraer todo
              </button>
            </div>
          </div>

          {/* Árbol desplegable idéntico a la barra lateral */}
          <div className="space-y-2.5">
            {ROLE_MENU_TREE.map((item) => {
              const enabled = isMenuItemEnabled(item);
              const expanded = Boolean(expandedItems[item.id]);
              const selectedSections = item.sectionGroup
                ? getSelectedSectionIds(item.sectionGroup)
                : [];
              const totalSections = item.sections.length;
              const hasRestriction =
                item.sectionGroup !== undefined && Array.isArray(visibleSections[item.sectionGroup]);

              return (
                <div
                  key={item.id}
                  className={`border rounded-lg transition-colors overflow-hidden ${
                    enabled ? 'border-slate-300 bg-white' : 'border-slate-200 bg-slate-50/70'
                  }`}
                >
                  {/* Cabecera del menú */}
                  <div className="flex items-center gap-3 px-3.5 py-3">
                    <button
                      type="button"
                      disabled={!canEditRoles}
                      onClick={() => toggleMenuItemEnabled(item)}
                      aria-label={`${enabled ? 'Desactivar' : 'Activar'} ${item.label}`}
                      className={`w-5 h-5 rounded border inline-flex items-center justify-center shrink-0 transition-colors ${
                        enabled
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-300 text-transparent hover:border-slate-400'
                      } ${canEditRoles ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'}`}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleExpand(item.id)}
                      className="flex-1 flex items-center justify-between gap-3 text-left cursor-pointer min-w-0"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`p-1.5 rounded-md ${
                            enabled ? 'bg-slate-900 text-white' : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {renderMenuIcon(item.iconKey, 'w-4 h-4')}
                        </span>
                        <div className="min-w-0">
                          <p
                            className={`text-sm font-semibold truncate ${
                              enabled ? 'text-slate-900' : 'text-slate-600'
                            }`}
                          >
                            {item.label}
                          </p>
                          <p className="text-xs text-slate-500 truncate">{item.description}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {totalSections > 0 && (
                          <span
                            className={`text-xs font-medium px-2 py-0.5 rounded border whitespace-nowrap ${
                              !enabled
                                ? 'bg-slate-100 text-slate-500 border-slate-200'
                                : selectedSections.length === 0
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : hasRestriction
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {selectedSections.length === totalSections
                              ? `Todos (${totalSections})`
                              : `${selectedSections.length} de ${totalSections}`}
                          </span>
                        )}
                        {expanded ? (
                          <ChevronDown className="w-4 h-4 text-slate-500" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </button>
                  </div>

                  {/* Contenido desplegable */}
                  {expanded && (
                    <div className="border-t border-slate-200 bg-slate-50/50 px-4 py-4 space-y-4">
                      {/* Apartados visibles dentro del menú */}
                      {item.sectionGroup && item.sections.length > 0 && (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-700">
                              Apartados visibles dentro de {item.label}
                            </p>
                            {canEditRoles && (
                              <div className="flex items-center gap-2 text-xs">
                                <button
                                  type="button"
                                  onClick={() => setGroupSections(item.sectionGroup!, 'ALL')}
                                  className="text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
                                >
                                  Marcar todos
                                </button>
                                <span className="text-slate-300">·</span>
                                <button
                                  type="button"
                                  onClick={() => setGroupSections(item.sectionGroup!, [])}
                                  className="text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
                                >
                                  Ninguno
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {item.sections.map((sec) => {
                              const secChecked = selectedSections.includes(sec.id);
                              return (
                                <div
                                  key={sec.id}
                                  className={`flex items-start justify-between gap-2 p-2.5 rounded-lg border transition-colors ${
                                    secChecked
                                      ? 'bg-white border-slate-900/30'
                                      : 'bg-white/60 border-slate-200 opacity-75'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    disabled={!canEditRoles}
                                    onClick={() => toggleSection(item.sectionGroup!, sec.id, item)}
                                    className="flex items-start gap-2.5 text-left flex-1 min-w-0 cursor-pointer disabled:cursor-not-allowed"
                                  >
                                    <span
                                      className={`mt-0.5 w-4 h-4 rounded border inline-flex items-center justify-center shrink-0 transition-colors ${
                                        secChecked
                                          ? 'bg-emerald-600 border-emerald-600 text-white'
                                          : 'bg-white border-slate-300 text-transparent'
                                      }`}
                                    >
                                      <Check className="w-3 h-3" />
                                    </span>
                                    <div className="min-w-0">
                                      <p className="text-xs font-medium text-slate-900 leading-tight">
                                        {sec.label}
                                      </p>
                                      {sec.description && (
                                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                          {sec.description}
                                        </p>
                                      )}
                                    </div>
                                  </button>

                                  {canEditRoles && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setGroupSections(item.sectionGroup!, [sec.id]);
                                        if (!enabled) toggleMenuItemEnabled(item);
                                      }}
                                      title="Mostrar únicamente este apartado"
                                      className="text-[11px] font-medium text-slate-500 hover:text-slate-900 px-1.5 py-0.5 rounded hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      Solo este
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Acciones permitidas por módulo */}
                      <div className="space-y-2.5 pt-2 border-t border-slate-200/80">
                        <p className="text-xs font-semibold text-slate-700">
                          Acciones permitidas
                        </p>
                        {item.moduleIds.map((modId) => (
                          <div key={modId} className="space-y-1.5">
                            {item.moduleIds.length > 1 && (
                              <p className="text-[11px] font-medium text-slate-500">
                                {getModuleLabel(modId)}
                              </p>
                            )}
                            <div className="flex flex-wrap gap-1.5">
                              {ERP_ACTIONS.map((act) => {
                                const checked = Boolean(permissions[modId]?.includes(act.id));
                                const meta = ROLE_ACTION_LABELS[act.id];
                                return (
                                  <button
                                    key={act.id}
                                    type="button"
                                    disabled={!canEditRoles}
                                    title={meta.hint}
                                    onClick={() => togglePermission(modId, act.id)}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                                      checked
                                        ? 'bg-slate-900 border-slate-900 text-white'
                                        : 'bg-white border-slate-300 text-slate-700 hover:border-slate-400'
                                    } ${canEditRoles ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'}`}
                                  >
                                    <Check
                                      className={`w-3 h-3 ${checked ? 'opacity-100' : 'opacity-20'}`}
                                    />
                                    <span>{meta.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                        {(item.id === 'overview' || item.id === 'settings') && (
                          <p className="text-[11px] text-slate-500">
                            Nota: Resumen Ejecutivo usa Ver/Reportes de Panel Ejecutivo; Configuración e Interfaz requiere la acción Editar.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {canEditRoles && (
            <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-200">
              <p className="text-xs text-slate-500">
                Los cambios se aplican en tiempo real a los usuarios con este rol.
              </p>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer shrink-0"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Guardando...' : creatingNew ? 'Crear rol y guardar' : 'Guardar cambios'}
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
