import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  FileSearch,
  Shield,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useUiSettings } from '../context/UiSettingsContext.tsx';
import { AuditLogsView } from './AuditLogsView.tsx';
import { BranchesOrganizationView } from './BranchesOrganizationView.tsx';
import { RolesMatrixView } from './RolesMatrixView.tsx';
import { SessionsView } from './SessionsView.tsx';
import { UsersManagementView } from './UsersManagementView.tsx';
import type {
  Branch,
  CashRegister,
  DocumentSeries,
  ErpRole,
  SupervisorPin,
  UserProfile,
  UserSession,
  Warehouse,
} from '../types/erp.ts';

export type AdminHubSubTab = 'branches' | 'users' | 'roles' | 'sessions' | 'audit';

interface AdminHubViewProps {
  branches: Branch[];
  warehouses: Warehouse[];
  registers: CashRegister[];
  seriesList: DocumentSeries[];
  users: UserProfile[];
  supervisorPins: SupervisorPin[];
  roles: ErpRole[];
  sessions: UserSession[];
  preferredSubTab?: AdminHubSubTab;
}

export function AdminHubView({
  branches,
  warehouses,
  registers,
  seriesList,
  users,
  supervisorPins,
  roles,
  sessions,
  preferredSubTab,
}: AdminHubViewProps) {
  const { profile, can, canViewSection } = useAuth();
  const { accent } = useUiSettings();
  const isAdmin = Boolean(profile?.isSuperAdmin);

  const tabs = useMemo(
    () =>
      [
        {
          id: 'branches' as AdminHubSubTab,
          label: 'Sedes, Almacenes y Cajas',
          icon: <Building2 className="w-3.5 h-3.5" />,
          visible: (isAdmin || can('sedes_cajas', 'ver')) && canViewSection('admin_hub', 'branches'),
        },
        {
          id: 'users' as AdminHubSubTab,
          label: 'Usuarios y PIN',
          icon: <Users className="w-3.5 h-3.5" />,
          visible: (isAdmin || can('usuarios_roles', 'ver')) && canViewSection('admin_hub', 'users'),
        },
        {
          id: 'roles' as AdminHubSubTab,
          label: 'Roles y Permisos',
          icon: <Shield className="w-3.5 h-3.5" />,
          visible: (isAdmin || can('usuarios_roles', 'ver')) && canViewSection('admin_hub', 'roles'),
        },
        {
          id: 'sessions' as AdminHubSubTab,
          label: 'Sesiones Activas',
          icon: <Activity className="w-3.5 h-3.5" />,
          visible:
            (isAdmin || can('usuarios_roles', 'ver') || can('auditoria', 'ver')) &&
            canViewSection('admin_hub', 'sessions'),
        },
        {
          id: 'audit' as AdminHubSubTab,
          label: 'Auditoría',
          icon: <FileSearch className="w-3.5 h-3.5" />,
          visible: (isAdmin || can('auditoria', 'ver')) && canViewSection('admin_hub', 'audit'),
        },
      ].filter((t) => t.visible),
    [isAdmin, can, canViewSection]
  );

  const [subTab, setSubTab] = useState<AdminHubSubTab>(
    () => (preferredSubTab && tabs.some((t) => t.id === preferredSubTab) ? preferredSubTab : tabs[0]?.id ?? 'sessions')
  );

  useEffect(() => {
    if (preferredSubTab && tabs.some((t) => t.id === preferredSubTab)) {
      setSubTab(preferredSubTab);
    } else if (tabs.length > 0 && !tabs.some((t) => t.id === subTab)) {
      setSubTab(tabs[0].id);
    }
  }, [preferredSubTab, tabs, subTab]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-4">
        {tabs.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                active
                  ? `${accent.navActive} border-transparent`
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          );
        })}
      </div>

      {subTab === 'branches' && (
        <BranchesOrganizationView
          branches={branches}
          warehouses={warehouses}
          registers={registers}
          seriesList={seriesList}
          users={users}
        />
      )}
      {subTab === 'users' && (
        <UsersManagementView
          users={users}
          supervisorPins={supervisorPins}
          roles={roles}
          branches={branches}
          registers={registers}
        />
      )}
      {subTab === 'roles' && <RolesMatrixView roles={roles} />}
      {subTab === 'sessions' && <SessionsView sessions={sessions} />}
      {subTab === 'audit' && <AuditLogsView />}
    </div>
  );
}
