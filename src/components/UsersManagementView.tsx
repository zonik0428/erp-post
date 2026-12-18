import React, { useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { normalizeUsername, validateUsernameFormat } from '../lib/authUtils.ts';
import { extractReadableError, formatLimaDateTime } from '../lib/firestoreErrors.ts';
import {
  adminResetWorkerPassword,
  createStaffWorker,
  forceWorkerPasswordChange,
  getUserPrivatePII,
  saveSupervisorPin,
  setUserStatusAndRevokeSessions,
  updateUserAccess,
} from '../services/erpStage1Service.ts';
import {
  BRANCH_SCOPE_OPTIONS,
  REGISTER_SCOPE_OPTIONS,
  type Branch,
  type CashRegister,
  type ErpRole,
  type SupervisorPin,
  type UserProfile,
  type UserStatus,
} from '../types/erp.ts';

interface UsersManagementViewProps {
  users: UserProfile[];
  supervisorPins: SupervisorPin[];
  roles: ErpRole[];
  branches: Branch[];
  registers: CashRegister[];
}

export function UsersManagementView({
  users,
  supervisorPins,
  roles,
  branches,
  registers,
}: UsersManagementViewProps) {
  const { profile: currentUser, can } = useAuth();
  const [statusFilter, setStatusFilter] = useState<'all' | UserStatus>('all');
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal creación / edición de trabajador
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [loadingPii, setLoadingPii] = useState(false);
  const [saving, setSaving] = useState(false);

  const [username, setUsername] = useState('');
  const [optionalEmail, setOptionalEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(true);
  const [fullName, setFullName] = useState('');
  const [dni, setDni] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [roleId, setRoleId] = useState('cajero');
  const [branchScope, setBranchScope] = useState<string[]>(['SEDE-01']);
  const [registerScope, setRegisterScope] = useState<string[]>(['CAJA-01']);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [userStatus, setUserStatus] = useState<UserStatus>('active');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [forceChangeAfterReset, setForceChangeAfterReset] = useState(true);

  // Modal PIN Supervisor
  const [pinModalUser, setPinModalUser] = useState<UserProfile | null>(null);
  const [pinValue, setPinValue] = useState('');
  const [pinActive, setPinActive] = useState(true);
  const [savingPin, setSavingPin] = useState(false);

  const canCreate = Boolean(currentUser?.isSuperAdmin || can('usuarios_roles', 'crear'));
  const canEdit = Boolean(currentUser?.isSuperAdmin || can('usuarios_roles', 'editar'));
  const canDeactivate = Boolean(currentUser?.isSuperAdmin || can('usuarios_roles', 'desactivar'));

  const pinByUid = useMemo(() => {
    const map = new Map<string, SupervisorPin>();
    supervisorPins.forEach((p) => map.set(p.uid, p));
    return map;
  }, [supervisorPins]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter !== 'all' && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q) ||
        u.roleName.toLowerCase().includes(q)
      );
    });
  }, [users, statusFilter, search]);

  const openCreateModal = () => {
    setEditingUser(null);
    setUsername('');
    setOptionalEmail('');
    setPassword('');
    setMustChangePassword(true);
    setFullName('');
    setDni('');
    setPhone('');
    setNotes('');
    const defaultRole = roles.find((r) => r.id === 'cajero') ?? roles[0];
    setRoleId(defaultRole?.id ?? 'cajero');
    setBranchScope(['SEDE-01']);
    setRegisterScope(['CAJA-01']);
    setIsSuperAdmin(false);
    setUserStatus('active');
    setResetNewPassword('');
    setShowResetPassword(false);
    setForceChangeAfterReset(true);
    setFeedback(null);
    setModalOpen(true);
  };

  const openEditModal = async (target: UserProfile) => {
    setEditingUser(target);
    setFullName(target.fullName);
    setUsername(target.username || '');
    setOptionalEmail('');
    setPassword('');
    setMustChangePassword(Boolean(target.mustChangePassword));
    setRoleId(target.roleId);
    setBranchScope(target.branchScope.length ? target.branchScope : ['SEDE-01']);
    setRegisterScope(target.registerScope.length ? target.registerScope : ['ALL']);
    setIsSuperAdmin(target.isSuperAdmin);
    setUserStatus(target.status);
    setResetNewPassword('');
    setShowResetPassword(false);
    setForceChangeAfterReset(true);
    setDni('');
    setPhone('');
    setNotes('');
    setFeedback(null);
    setModalOpen(true);
    setLoadingPii(true);
    try {
      const pii = await getUserPrivatePII(target.uid);
      if (pii) {
        setOptionalEmail(pii.email || '');
        setDni(pii.dni);
        setPhone(pii.phone);
        setNotes(pii.notes);
      }
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setLoadingPii(false);
    }
  };

  const toggleScopeValue = (current: string[], value: string): string[] => {
    if (value === 'ALL') return ['ALL'];
    const withoutAll = current.filter((item) => item !== 'ALL');
    const exists = withoutAll.includes(value);
    const next = exists ? withoutAll.filter((item) => item !== value) : [...withoutAll, value];
    return next.length === 0 ? ['ALL'] : next;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setFeedback(null);

    const fmt = validateUsernameFormat(username);
    if (!fmt.ok) {
      setFeedback({ type: 'error', text: fmt.error || 'Usuario inválido.' });
      return;
    }

    if (editingUser && resetNewPassword.length > 0) {
      if (
        !resetNewPassword.trim() ||
        resetNewPassword.length < 6 ||
        resetNewPassword.length > 128
      ) {
        setFeedback({
          type: 'error',
          text: 'La nueva contraseña temporal debe tener entre 6 y 128 caracteres.',
        });
        return;
      }
    }

    setSaving(true);
    const selectedRole = roles.find((r) => r.id === roleId);
    const roleName = selectedRole?.name ?? roleId;

    try {
      if (editingUser) {
        await updateUserAccess({
          actorUid: currentUser.uid,
          actorName: currentUser.fullName,
          previous: editingUser,
          updates: {
            fullName,
            username: fmt.normalized,
            roleId,
            roleName,
            branchScope,
            registerScope,
            status: userStatus,
            isSuperAdmin,
          },
          pii: {
            email: optionalEmail,
            dni,
            phone,
            notes,
          },
        });

        const shouldResetPwd =
          Boolean(currentUser.isSuperAdmin) &&
          editingUser.uid !== currentUser.uid &&
          resetNewPassword.length > 0;

        if (shouldResetPwd) {
          try {
            await adminResetWorkerPassword({
              actorUid: currentUser.uid,
              actorName: currentUser.fullName,
              target: editingUser,
              newPassword: resetNewPassword,
              requirePasswordChange: forceChangeAfterReset,
            });
            setResetNewPassword('');
            setFeedback({
              type: 'success',
              text: `Accesos y nueva contraseña temporal guardados para ${fullName} (@${fmt.normalized}).${
                forceChangeAfterReset
                  ? ' Al iniciar sesión deberá crear su propia clave.'
                  : ''
              }`,
            });
          } catch (pwdErr) {
            setFeedback({
              type: 'error',
              text: `Se guardaron los accesos de ${fullName}, pero no se pudo cambiar la contraseña: ${extractReadableError(
                pwdErr
              )}`,
            });
            return;
          }
        } else {
          setFeedback({
            type: 'success',
            text: `Accesos actualizados para ${fullName} (@${fmt.normalized}).`,
          });
        }
      } else {
        const res = await createStaffWorker({
          actorUid: currentUser.uid,
          actorName: currentUser.fullName,
          username: fmt.normalized,
          optionalEmail,
          password,
          mustChangePassword,
          fullName,
          dni,
          phone,
          notes,
          roleId,
          roleName,
          branchScope,
          registerScope,
          isSuperAdmin,
        });
        setFeedback({
          type: 'success',
          text: `Trabajador ${fullName} creado correctamente. ${
            optionalEmail.trim()
              ? `Ingresa con su correo (${res.authEmail})`
              : `Usuario corto: ${res.username}`
          }${mustChangePassword ? ' (cambiará su clave en el primer ingreso)' : ''}.`,
        });
      }
      setModalOpen(false);
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatusChange = async (target: UserProfile, nextStatus: UserStatus) => {
    if (!currentUser) return;
    if (target.uid === currentUser.uid && nextStatus !== 'active') {
      setFeedback({ type: 'error', text: 'No puedes bloquear o desactivar tu propia cuenta en sesión.' });
      return;
    }
    setFeedback(null);
    try {
      await setUserStatusAndRevokeSessions({
        actorUid: currentUser.uid,
        actorName: currentUser.fullName,
        target,
        nextStatus,
      });
      setFeedback({
        type: 'success',
        text: `Cuenta de ${target.fullName} actualizada a ${
          nextStatus === 'active' ? 'Activa' : nextStatus === 'blocked' ? 'Bloqueada (sesiones revocadas)' : 'Inactiva'
        }.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    }
  };

  const handleForcePasswordChange = async (target: UserProfile) => {
    if (!currentUser) return;
    setFeedback(null);
    try {
      await forceWorkerPasswordChange({
        actorUid: currentUser.uid,
        actorName: currentUser.fullName,
        target,
      });
      setFeedback({
        type: 'success',
        text: `Se activó cambio obligatorio de contraseña para ${target.fullName} (@${target.username}) en su próximo ingreso.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    }
  };

  const openPinModal = (target: UserProfile) => {
    const existingPin = pinByUid.get(target.uid);
    setPinModalUser(target);
    setPinValue('');
    setPinActive(existingPin ? existingPin.isActive : true);
    setFeedback(null);
  };

  const handleSaveSupervisorPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !pinModalUser) return;
    setSavingPin(true);
    setFeedback(null);
    try {
      await saveSupervisorPin({
        actorUid: currentUser.uid,
        actorName: currentUser.fullName,
        targetUid: pinModalUser.uid,
        targetUsername: pinModalUser.username,
        targetFullName: pinModalUser.fullName,
        pin: pinValue,
        isActive: pinActive,
      });
      setFeedback({
        type: 'success',
        text: `PIN de supervisor guardado (SHA-256) para ${pinModalUser.fullName}.`,
      });
      setPinModalUser(null);
      setPinValue('');
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setSavingPin(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Acceso Híbrido · Usuario corto para personal y correo real opcional</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">Usuarios, Credenciales y PIN Supervisor</h1>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Nuevo trabajador
          </button>
        )}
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

      <div className="p-3.5 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-600 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <span>
          El personal puede entrar con <span className="font-mono font-medium text-slate-800">usuario corto</span> (4–20 caracteres) o con correo real si se registra opcionalmente.
        </span>
        <span className="text-slate-500">
          Para forzar renovación en usuarios cortos usa &ldquo;Forzar clave&rdquo;; con correo real también tienen recuperación automática.
        </span>
      </div>

      {/* Filtros y buscador */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(
            [
              { id: 'all', label: `Todos (${users.length})` },
              { id: 'active', label: 'Activos' },
              { id: 'blocked', label: 'Bloqueados' },
              { id: 'inactive', label: 'Inactivos' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === item.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar trabajador, usuario o rol..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
        </div>
      </div>

      {/* Tabla principal de usuarios */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Trabajador</th>
                <th className="py-3 px-4">Rol / PIN</th>
                <th className="py-3 px-4">Sedes / Cajas</th>
                <th className="py-3 px-4">Estado</th>
                <th className="py-3 px-4">Último ingreso</th>
                <th className="py-3 px-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    No se encontraron trabajadores con los filtros aplicados.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const supPin = pinByUid.get(u.uid);
                  return (
                    <tr key={u.uid} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{u.fullName}</p>
                        <p className="text-xs font-mono text-slate-500">@{u.username}</p>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span className="text-sm text-slate-800">{u.roleName}</span>
                        {u.isSuperAdmin && (
                          <span className="block text-slate-500">Administrador General</span>
                        )}
                        {supPin?.isActive && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 mt-0.5">
                            <ShieldCheck className="w-3 h-3" /> PIN activo
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-700">
                        <div>{u.branchScope.join(', ')}</div>
                        <div className="text-slate-400 mt-0.5">{u.registerScope.join(', ')}</div>
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        {u.status === 'active' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Activo
                          </span>
                        ) : u.status === 'blocked' ? (
                          <span className="inline-flex items-center gap-1 text-red-700">
                            <Ban className="w-3.5 h-3.5" /> Bloqueado
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <ShieldAlert className="w-3.5 h-3.5" /> Inactivo
                          </span>
                        )}
                        {u.mustChangePassword && (
                          <span className="block text-amber-700 mt-0.5">Cambio clave pendiente</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-500 tabular-nums">
                        {formatLimaDateTime(u.lastLoginAt)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => void openEditModal(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleForcePasswordChange(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-700 bg-white border border-amber-200 rounded-md hover:bg-amber-50 cursor-pointer"
                              title="Obliga al trabajador a cambiar su clave en el próximo ingreso"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              Forzar clave
                            </button>
                            <button
                              type="button"
                              onClick={() => openPinModal(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                              title="Configurar PIN de autorización de descuentos en POS"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              PIN Sup.
                            </button>
                          </>
                        )}
                        {canDeactivate && u.uid !== currentUser?.uid && (
                          u.status === 'active' ? (
                            <button
                              type="button"
                              onClick={() => void handleQuickStatusChange(u, 'blocked')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              Bloquear
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleQuickStatusChange(u, 'active')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-white border border-emerald-200 rounded-md hover:bg-emerald-50 cursor-pointer"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              Reactivar
                            </button>
                          )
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

      {/* Modal Crear / Editar Trabajador */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden my-8">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <UserPlus className="w-5 h-5 text-slate-700" />
                <h2 className="text-lg font-semibold text-slate-900">
                  {editingUser ? `Editar accesos: ${editingUser.fullName}` : 'Registrar nuevo trabajador'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              {feedback?.type === 'error' && (
                <div className="px-3.5 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">
                  {feedback.text}
                </div>
              )}
              {loadingPii ? (
                <p className="text-xs text-slate-500">Cargando datos personales aislados...</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Nombre completo *</label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Ej. José Luis Paredes"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Usuario corto (4-20, a-z 0-9 _) *
                    </label>
                    <input
                      type="text"
                      required
                      disabled={Boolean(editingUser)}
                      value={username}
                      onChange={(e) => setUsername(normalizeUsername(e.target.value))}
                      placeholder="jose01"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  {!editingUser && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Contraseña inicial *</label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Mínimo 6 caracteres"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Correo real {editingUser ? '(credencial registrada)' : '(opcional · p/ recuperar clave)'}
                    </label>
                    <input
                      type="email"
                      disabled={Boolean(editingUser)}
                      value={optionalEmail}
                      onChange={(e) => setOptionalEmail(e.target.value)}
                      placeholder="Vacío = solo usuario corto"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">DNI / Documento</label>
                    <input
                      type="text"
                      value={dni}
                      onChange={(e) => setDni(e.target.value)}
                      placeholder="8 dígitos"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Teléfono</label>
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="999 000 000"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Rol asignado *</label>
                    <select
                      value={roleId}
                      onChange={(e) => setRoleId(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {editingUser && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Estado de acceso</label>
                      <select
                        value={userStatus}
                        onChange={(e) => setUserStatus(e.target.value as UserStatus)}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      >
                        <option value="active">Activo</option>
                        <option value="blocked">Bloqueado</option>
                        <option value="inactive">Inactivo</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

              {!editingUser && (
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                  <input
                    type="checkbox"
                    checked={mustChangePassword}
                    onChange={(e) => setMustChangePassword(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span>Exigir cambio de contraseña en el primer ingreso</span>
                </label>
              )}

              {editingUser && currentUser?.isSuperAdmin && editingUser.uid !== currentUser.uid && (
                <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <KeyRound className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
                    <div>
                      <h3 className="text-xs font-semibold text-amber-950">
                        Restablecer contraseña de acceso (opcional)
                      </h3>
                      <p className="text-[11px] text-amber-800 mt-0.5">
                        Déjalo en blanco para conservar su clave actual. Si escribes una nueva, se cerrarán sus sesiones activas y deberá ingresar con esta clave temporal.
                      </p>
                    </div>
                  </div>
                  <div className="relative">
                    <input
                      type={showResetPassword ? 'text' : 'password'}
                      value={resetNewPassword}
                      onChange={(e) => setResetNewPassword(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Nueva contraseña temporal (mínimo 6 caracteres)"
                      className="w-full pr-10 px-3 py-2 text-sm bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPassword((prev) => !prev)}
                      aria-label={showResetPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {showResetPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-amber-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={forceChangeAfterReset}
                      onChange={(e) => setForceChangeAfterReset(e.target.checked)}
                      className="rounded border-amber-400 text-amber-700 focus:ring-amber-600"
                    />
                    <span>
                      Exigir que el usuario cambie esta contraseña por su propia clave al ingresar
                    </span>
                  </label>
                </div>
              )}

              {/* Alcance por sedes */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">Sedes autorizadas</label>
                <div className="flex flex-wrap gap-2">
                  {(branches.length > 0
                    ? [
                        { code: 'ALL', label: 'Todas las sedes (Corporativo)' },
                        ...branches.filter((b) => b.isActive).map((b) => ({ code: b.code, label: `${b.code} — ${b.name}` })),
                      ]
                    : BRANCH_SCOPE_OPTIONS
                  ).map((opt) => {
                    const active = branchScope.includes(opt.code);
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => setBranchScope((prev) => toggleScopeValue(prev, opt.code))}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Alcance por cajas */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">Cajas autorizadas</label>
                <div className="flex flex-wrap gap-2">
                  {(registers.length > 0
                    ? [
                        { code: 'ALL', label: 'Todas las cajas autorizadas' },
                        ...registers
                          .filter((r) => r.isActive)
                          .map((r) => ({ code: r.code, label: `${r.code} (${r.branchCode})` })),
                      ]
                    : REGISTER_SCOPE_OPTIONS
                  ).map((opt) => {
                    const active = registerScope.includes(opt.code);
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => setRegisterScope((prev) => toggleScopeValue(prev, opt.code))}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Observaciones internas</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Turno, área o notas administrativas"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isSuperAdmin}
                  onChange={(e) => setIsSuperAdmin(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                />
                <span>Otorgar privilegios de Administrador General (acceso total a ambas sedes y auditoría)</span>
              </label>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Guardando...' : editingUser ? 'Guardar cambios' : 'Registrar trabajador'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal PIN de Supervisor */}
      {pinModalUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-slate-700" />
                <h2 className="text-base font-semibold text-slate-900">
                  PIN Supervisor · @{pinModalUser.username}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setPinModalUser(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSupervisorPin} className="p-6 space-y-4">
              <p className="text-xs text-slate-600">
                Trabajador: <span className="font-semibold text-slate-900">{pinModalUser.fullName}</span>. El PIN se almacena con sal criptográfica y hash SHA-256 para autorizar descuentos en POS.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nuevo PIN numérico (4 a 6 dígitos) *
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="^\d{4,6}$"
                  required
                  value={pinValue}
                  onChange={(e) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Ej. 4829"
                  className="w-full px-3 py-2 text-sm font-mono tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pinActive}
                  onChange={(e) => setPinActive(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>PIN activo para autorizar descuentos en Punto de Venta</span>
              </label>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setPinModalUser(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPin}
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {savingPin ? 'Guardando...' : 'Guardar PIN SHA-256'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
