import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  linkWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut as signOutSecondary,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  deriveUsernameFromEmail,
  generateSaltHex,
  hashSupervisorPin,
  usernameToInternalEmail,
  validateRealEmailFormat,
  validateUsernameFormat,
  verifySupervisorPinHash,
} from '../lib/authUtils.ts';
import { auth, db, getSecondaryProvisioningApp } from '../lib/firebase.ts';
import { notifyErpRefreshed } from '../lib/erpRefreshBus.ts';
import { handleFirestoreError, isFirestoreOfflineError, OperationType } from '../lib/firestoreErrors.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  INITIAL_ADMIN_USERNAME,
  INITIAL_ROLES_SEED,
  OWNER_ADMIN_EMAIL,
  type AuditLogEntry,
  type ErpActionId,
  type ErpModuleId,
  type ErpRole,
  type RolePermissionsMap,
  type SupervisorPin,
  type UserPrivatePII,
  type UserProfile,
  type UserSession,
  type UserStatus,
} from '../types/erp.ts';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

const CACHED_PROFILE_PREFIX = 'erp_cached_profile_v1_';
const CACHED_ROLE_PREFIX = 'erp_cached_role_v1_';
const CACHED_ROLE_BY_ID_PREFIX = 'erp_cached_role_by_id_v1_';
const TAB_SESSION_PREFIX = 'erp_tab_session_v1_';

export function getTabSessionId(uid: string): string | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(`${TAB_SESSION_PREFIX}${uid}`);
  } catch {
    return null;
  }
}

export function setTabSessionId(uid: string, sessionId: string): void {
  if (!uid || !sessionId || typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(`${TAB_SESSION_PREFIX}${uid}`, sessionId);
  } catch {
    // Ignorar error de almacenamiento de sesión
  }
}

export function clearTabSessionId(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(`${TAB_SESSION_PREFIX}${uid}`);
  } catch {
    // Ignorar error de almacenamiento de sesión
  }
}

export function getCachedUserProfile(uid: string): UserProfile | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${CACHED_PROFILE_PREFIX}${uid}`);
    return raw ? (JSON.parse(raw) as UserProfile) : null;
  } catch {
    return null;
  }
}

export function setCachedUserProfile(uid: string, profile: UserProfile): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${CACHED_PROFILE_PREFIX}${uid}`, JSON.stringify(profile));
  } catch {
    // Ignorar error de cuota de almacenamiento local
  }
}

export function getCachedRoleById(roleId: string): ErpRole | null {
  if (!roleId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${CACHED_ROLE_BY_ID_PREFIX}${roleId}`);
    return raw ? (JSON.parse(raw) as ErpRole) : null;
  } catch {
    return null;
  }
}

export function setCachedRoleById(role: ErpRole): void {
  if (!role?.id || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${CACHED_ROLE_BY_ID_PREFIX}${role.id}`, JSON.stringify(role));
  } catch {
    // Ignorar error de cuota de almacenamiento local
  }
}

export function getCachedUserRole(uid: string): ErpRole | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${CACHED_ROLE_PREFIX}${uid}`);
    return raw ? (JSON.parse(raw) as ErpRole) : null;
  } catch {
    return null;
  }
}

export function setCachedUserRole(uid: string, role: ErpRole): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${CACHED_ROLE_PREFIX}${uid}`, JSON.stringify(role));
  } catch {
    // Ignorar error de cuota de almacenamiento local
  }
  setCachedRoleById(role);
}

export function clearCachedAuthData(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${CACHED_PROFILE_PREFIX}${uid}`);
    window.localStorage.removeItem(`${CACHED_ROLE_PREFIX}${uid}`);
  } catch {
    // Ignorar error de almacenamiento local
  }
  clearTabSessionId(uid);
}

function generateLogId(prefix = 'log'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

function truncate(val: string, max: number): string {
  return val.trim().slice(0, max);
}

let pendingAdminBootstrapHint: { fullName: string; mustChangePassword: boolean } | null = null;

export function getDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Terminal Web';
  const ua = navigator.userAgent;
  const os = ua.includes('Windows')
    ? 'Windows'
    : ua.includes('Mac')
      ? 'macOS'
      : ua.includes('Android')
        ? 'Android'
        : ua.includes('Linux')
          ? 'Linux'
          : 'Web';
  const browser = ua.includes('Edg')
    ? 'Edge'
    : ua.includes('Chrome')
      ? 'Chrome'
      : ua.includes('Firefox')
        ? 'Firefox'
        : ua.includes('Safari')
          ? 'Safari'
          : 'Navegador';
  return `${browser} · ${os}`.slice(0, 160);
}

export async function recordAuditLog(params: {
  actorUid: string;
  actorName: string;
  module: string;
  action: string;
  entityType: string;
  entityId: string;
  branchCode?: string;
  registerCode?: string;
  previousValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  result: 'success' | 'denied' | 'error';
  summary: string;
}): Promise<void> {
  const logId = generateLogId('aud');
  const path = `audit_logs/${logId}`;
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      actorUid: truncate(params.actorUid, 128),
      actorName: truncate(params.actorName || 'Sistema', 120),
      module: truncate(params.module, 64),
      action: truncate(params.action, 64),
      entityType: truncate(params.entityType, 64),
      entityId: truncate(params.entityId || 'none', 128),
      branchCode: truncate(params.branchCode ?? 'ALL', 32),
      registerCode: truncate(params.registerCode ?? 'ALL', 32),
      previousValues: params.previousValues ?? {},
      newValues: params.newValues ?? {},
      result: params.result,
      summary: truncate(params.summary, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function ensureInitialRolesSeeded(actorUid: string, actorName: string): Promise<void> {
  const rolesPath = 'roles';
  try {
    const existingSnap = await getDocs(collection(db, rolesPath));
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    const missingRoles = INITIAL_ROLES_SEED.filter((roleSeed) => !existingIds.has(roleSeed.id));
    if (missingRoles.length === 0) return;

    const batch = writeBatch(db);
    for (const roleSeed of missingRoles) {
      batch.set(doc(db, rolesPath, roleSeed.id), {
        name: roleSeed.name,
        description: roleSeed.description,
        permissions: roleSeed.permissions,
        isSystem: roleSeed.isSystem,
        isActive: roleSeed.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    await recordAuditLog({
      actorUid,
      actorName,
      module: 'usuarios_roles',
      action: 'SEED_ROLES',
      entityType: 'role_catalog',
      entityId: 'initial_7_roles',
      previousValues: {},
      newValues: { count: missingRoles.length },
      result: 'success',
      summary: 'Inicialización de los roles base del sistema ERP.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, rolesPath);
  }
}

export async function provisionInitialAdmin(params: {
  password: string;
  fullName: string;
  email?: string;
  mustChangePassword?: boolean;
}): Promise<void> {
  if (!params.password || params.password.length < 6) {
    throw new Error('La contraseña inicial debe tener al menos 6 caracteres.');
  }

  let targetEmail = BOOTSTRAPPED_ADMIN_EMAIL;
  const trimmedEmail = (params.email ?? '').trim().toLowerCase();
  if (trimmedEmail && trimmedEmail !== INITIAL_ADMIN_USERNAME && trimmedEmail !== BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    const emailFmt = validateRealEmailFormat(trimmedEmail);
    if (!emailFmt.ok) {
      throw new Error(emailFmt.error || 'Correo electrónico inválido.');
    }
    targetEmail = emailFmt.normalized;
  }

  const cleanName = truncate(params.fullName || 'Verónica Valladares (Admin)', 120);
  pendingAdminBootstrapHint = {
    fullName: cleanName,
    mustChangePassword: Boolean(params.mustChangePassword),
  };

  try {
    const cred = await createUserWithEmailAndPassword(auth, targetEmail, params.password);
    await updateProfile(cred.user, { displayName: cleanName }).catch(() => undefined);
    if (targetEmail !== BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase() && !cred.user.emailVerified) {
      await sendEmailVerification(cred.user).catch(() => undefined);
    }
  } catch (error) {
    pendingAdminBootstrapHint = null;
    throw error;
  }
}

export async function sendResetPasswordToEmail(rawEmail: string): Promise<void> {
  const emailFmt = validateRealEmailFormat(rawEmail);
  if (!emailFmt.ok) {
    throw new Error(emailFmt.error || 'Ingresa un correo real válido para recuperar tu contraseña.');
  }
  await sendPasswordResetEmail(auth, emailFmt.normalized);
}

export async function resendOwnerVerificationEmail(): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('No hay sesión activa para reenviar el correo de verificación.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function bootstrapOrLoadSession(
  firebaseUser: FirebaseUser,
  options?: { reuseTabSession?: boolean }
): Promise<{
  profile: UserProfile | null;
  role?: ErpRole | null;
  sessionId: string | null;
  deniedReason?: 'no_account' | 'blocked' | 'inactive' | 'must_change_password' | 'verify_owner_email' | 'revoked';
}> {
  const uid = firebaseUser.uid;
  const email = (firebaseUser.email ?? '').trim().toLowerCase();
  const userPath = `users/${uid}`;

  let profile: UserProfile | null = null;
  let serverCheckFailedOffline = false;
  const userDocRef = doc(db, 'users', uid);
  const isOnline = typeof navigator === 'undefined' || navigator.onLine;
  try {
    const userSnap = isOnline ? await getDocFromServer(userDocRef) : await getDoc(userDocRef);
    profile = userSnap.exists() ? (userSnap.data() as UserProfile) : null;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      serverCheckFailedOffline = true;
      try {
        const cachedSnap = await getDocFromCache(userDocRef);
        if (cachedSnap.exists()) {
          profile = cachedSnap.data() as UserProfile;
        }
      } catch {
        // Usar respaldo de localStorage si la caché aún no tiene el documento
      }
      if (!profile) {
        profile = getCachedUserProfile(uid);
      }
    } else {
      handleFirestoreError(error, OperationType.GET, userPath);
    }
  }

  if (!profile && !isOnline) {
    profile = getCachedUserProfile(uid);
  }

  if (!profile && (serverCheckFailedOffline || !isOnline)) {
    throw new Error('Sin conexión con el servidor para verificar tu cuenta. Reintenta en unos segundos.');
  }

  if (!profile) {
    const isOwnerEmail =
      email === 'zonik202004@gmail.com' ||
      email === 'zonik201694@gmail.com' ||
      email === OWNER_ADMIN_EMAIL.toLowerCase();
    const isVerifiedOwner = isOwnerEmail && firebaseUser.emailVerified;
    const isInternalAdminEmail = email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

    if (isOwnerEmail && !firebaseUser.emailVerified) {
      return { profile: null, sessionId: null, deniedReason: 'verify_owner_email' };
    }

    if (isVerifiedOwner || isInternalAdminEmail) {
      if (isVerifiedOwner) {
        const tokenResult = await firebaseUser.getIdTokenResult().catch(() => null);
        if (!tokenResult || tokenResult.claims?.email_verified !== true) {
          await firebaseUser.getIdToken(true).catch(() => undefined);
        }
      }

      let bootstrapClaimed = false;
      try {
        const bootstrapSnap = await getDocFromServer(doc(db, 'system', 'bootstrap'));
        bootstrapClaimed = bootstrapSnap.exists();
      } catch {
        const cachedBootstrap = await getDoc(doc(db, 'system', 'bootstrap')).catch(() => null);
        bootstrapClaimed = Boolean(cachedBootstrap && cachedBootstrap.exists());
      }

      if (isInternalAdminEmail && bootstrapClaimed) {
        return { profile: null, sessionId: null, deniedReason: 'no_account' };
      }

      const hint = pendingAdminBootstrapHint;
      pendingAdminBootstrapHint = null;
      const displayName = truncate(hint?.fullName || firebaseUser.displayName || 'Verónica Valladares (Admin)', 120);
      const mustChange = hint?.mustChangePassword ?? false;

      let chosenUsername = INITIAL_ADMIN_USERNAME;
      if (!isInternalAdminEmail) {
        const adminNameSnap = await getDocs(
          query(collection(db, 'users'), where('username', '==', INITIAL_ADMIN_USERNAME), limit(1))
        ).catch(() => null);
        if (adminNameSnap && !adminNameSnap.empty) {
          const candidate = deriveUsernameFromEmail(email, 'admin_owner');
          const candSnap = await getDocs(
            query(collection(db, 'users'), where('username', '==', candidate), limit(1))
          ).catch(() => null);
          chosenUsername =
            candSnap && !candSnap.empty ? `${candidate.slice(0, 15)}_adm` : candidate;
        }
      }

      const adminRef = doc(db, 'admins', uid);
      let adminExists = false;
      try {
        const adminSnap = await getDocFromServer(adminRef);
        adminExists = adminSnap.exists();
      } catch {
        const cachedAdmin = await getDoc(adminRef).catch(() => null);
        adminExists = Boolean(cachedAdmin && cachedAdmin.exists());
      }

      if (!adminExists) {
        try {
          await setDoc(adminRef, {
            uid,
            email: email || BOOTSTRAPPED_ADMIN_EMAIL,
            grantedBy: uid,
            createdAt: serverTimestamp(),
          });
        } catch (error) {
          // Si ya existía en servidor o faltaba refrescar token, verificar antes de fallar
          await firebaseUser.getIdToken(true).catch(() => undefined);
          const recheckAdmin = await getDocFromServer(adminRef).catch(() => null);
          if (!recheckAdmin || !recheckAdmin.exists()) {
            handleFirestoreError(error, OperationType.CREATE, `admins/${uid}`);
          }
        }
      }

      const newUserPayload = {
        uid,
        username: chosenUsername,
        fullName: displayName,
        roleId: 'admin_general',
        roleName: 'Administrador General',
        branchScope: ['ALL'],
        registerScope: ['ALL'],
        status: 'active' as const,
        isSuperAdmin: true,
        mustChangePassword: mustChange,
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      let userCreatedNow = false;
      try {
        await setDoc(userDocRef, newUserPayload);
        userCreatedNow = true;
      } catch (firstErr) {
        // Recuperación automática: refrescar token JWT y verificar si el documento ya existía en servidor
        await firebaseUser.getIdToken(true).catch(() => undefined);
        const serverCheck = await getDocFromServer(userDocRef).catch(() => null);
        if (serverCheck && serverCheck.exists()) {
          profile = serverCheck.data() as UserProfile;
        } else {
          try {
            await setDoc(userDocRef, newUserPayload);
            userCreatedNow = true;
          } catch (retryErr) {
            handleFirestoreError(retryErr || firstErr, OperationType.CREATE, userPath);
          }
        }
      }

      if (userCreatedNow) {
        const piiPath = `users/${uid}/private/pii`;
        try {
          await setDoc(doc(db, 'users', uid, 'private', 'pii'), {
            email: email || BOOTSTRAPPED_ADMIN_EMAIL,
            dni: '',
            phone: '',
            notes: isVerifiedOwner
              ? 'Administrador General vinculado por correo real verificado.'
              : 'Administrador General inicial del sistema.',
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, piiPath);
        }

        await ensureInitialRolesSeeded(uid, displayName);

        await recordAuditLog({
          actorUid: uid,
          actorName: displayName,
          module: 'usuarios_roles',
          action: 'BOOTSTRAP_ADMIN',
          entityType: 'user',
          entityId: uid,
          previousValues: {},
          newValues: { username: chosenUsername, roleId: 'admin_general', isSuperAdmin: true },
          result: 'success',
          summary: `Inicialización de Administrador General (${chosenUsername}).`,
        });

        if (!bootstrapClaimed) {
          try {
            await setDoc(doc(db, 'system', 'bootstrap'), {
              adminUid: uid,
              claimedAt: serverTimestamp(),
            });
          } catch {
            // Si otro administrador ya reclamó system/bootstrap concurrentemente, continuar normalmente.
          }
        }

        try {
          const freshSnap = await getDoc(userDocRef);
          profile = freshSnap.exists() ? (freshSnap.data() as UserProfile) : null;
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, userPath);
        }
      }
    } else {
      return { profile: null, sessionId: null, deniedReason: 'no_account' };
    }
  }

  if (!profile) {
    return { profile: null, sessionId: null, deniedReason: 'no_account' };
  }

  if (!profile.username) {
    profile = {
      ...profile,
      username: deriveUsernameFromEmail(email || INITIAL_ADMIN_USERNAME),
    };
  }

  if (profile.status === 'blocked') {
    return { profile, sessionId: null, deniedReason: 'blocked' };
  }
  if (profile.status === 'inactive') {
    return { profile, sessionId: null, deniedReason: 'inactive' };
  }

  if (profile.mustChangePassword) {
    return { profile, sessionId: null, deniedReason: 'must_change_password' };
  }

  setCachedUserProfile(uid, profile);

  let loadedRole: ErpRole | null = getCachedUserRole(uid);
  if (!loadedRole || loadedRole.id !== profile.roleId) {
    const byIdRole = getCachedRoleById(profile.roleId);
    if (byIdRole) {
      loadedRole = byIdRole;
      setCachedUserRole(uid, byIdRole);
    } else if (profile.isSuperAdmin) {
      const seedAdmin = INITIAL_ROLES_SEED.find((r) => r.id === profile.roleId);
      if (seedAdmin) {
        loadedRole = seedAdmin;
      }
    }
  }

  const offlineBoot = typeof navigator !== 'undefined' && !navigator.onLine;
  if (offlineBoot) {
    return { profile, role: loadedRole, sessionId: `offline_${uid}` };
  }

  const hasValidCachedRole = Boolean(loadedRole && loadedRole.id === profile.roleId);
  // Si el rol ya está en caché local (o es superadmin con plantilla base), se actualiza en segundo plano vía onSnapshot
  const rolePromise: Promise<ErpRole | null> = hasValidCachedRole
    ? Promise.resolve(loadedRole)
    : getDoc(doc(db, 'roles', profile.roleId))
        .then((rSnap) => {
          if (rSnap.exists()) {
            const r = { id: rSnap.id, ...(rSnap.data() as Omit<ErpRole, 'id'>) };
            setCachedUserRole(uid, r);
            return r;
          }
          return null;
        })
        .catch(() => null);

  const existingTabSessionId =
    options?.reuseTabSession !== false ? getTabSessionId(uid) : null;

  if (existingTabSessionId && !existingTabSessionId.startsWith('offline_')) {
    const [resolvedRole, existingSesSnap] = await Promise.all([
      rolePromise,
      getDocFromServer(doc(db, 'sessions', existingTabSessionId)).catch(() => null),
    ]);
    loadedRole = resolvedRole ?? loadedRole;

    if (existingSesSnap && existingSesSnap.exists()) {
      const sesData = existingSesSnap.data() as UserSession;
      if (sesData.status === 'revoked') {
        clearTabSessionId(uid);
        return { profile, role: loadedRole, sessionId: null, deniedReason: 'revoked' };
      }
      if (sesData.status === 'active') {
        void updateDoc(doc(db, 'sessions', existingTabSessionId), {
          lastActivityAt: serverTimestamp(),
        }).catch(() => undefined);
        return { profile, role: loadedRole, sessionId: existingTabSessionId };
      }
    }
  } else if (!hasValidCachedRole) {
    loadedRole = (await rolePromise) ?? loadedRole;
  }

  const sessionId = generateLogId('ses');
  setTabSessionId(uid, sessionId);

  // Registrar sesión, último ingreso y bitácora sin bloquear la entrada al ERP
  const deviceLabel = getDeviceLabel();
  void setDoc(doc(db, 'sessions', sessionId), {
    uid,
    userFullName: profile.fullName,
    roleName: profile.roleName,
    deviceLabel,
    status: 'active',
    startedAt: serverTimestamp(),
    lastActivityAt: serverTimestamp(),
  })
    .then(() =>
      updateDoc(doc(db, 'users', uid), {
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    )
    .catch(() => {
      clearTabSessionId(uid);
    });

  return { profile, role: loadedRole, sessionId };
}

export async function endSessionCleanly(sessionId: string, _uid: string, _actorName: string): Promise<void> {
  if (!sessionId || sessionId.startsWith('offline_')) return;
  try {
    await updateDoc(doc(db, 'sessions', sessionId), {
      status: 'ended',
      lastActivityAt: serverTimestamp(),
    });
  } catch {
    // Si la sesión ya fue revocada por el administrador, ignorar actualización en logout.
  }
}

export async function completeOwnPasswordChange(params: {
  uid: string;
  actorName: string;
  currentPassword?: string;
  newPassword: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('No hay sesión activa.');
  if (!params.newPassword || params.newPassword.length < 6) {
    throw new Error('La nueva contraseña debe tener al menos 6 caracteres.');
  }
  if (params.currentPassword && params.currentPassword === params.newPassword) {
    throw new Error('La nueva contraseña debe ser diferente a la actual.');
  }

  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');

  if (hasPasswordProvider) {
    if (params.currentPassword && user.email) {
      const cred = EmailAuthProvider.credential(user.email, params.currentPassword);
      await reauthenticateWithCredential(user, cred);
    }
    await updatePassword(user, params.newPassword);
  } else if (user.email) {
    // Cuenta iniciada solo con Google: vincula correo + contraseña para poder entrar también en red local
    const emailCred = EmailAuthProvider.credential(user.email, params.newPassword);
    try {
      await linkWithCredential(user, emailCred);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('requires-recent-login')) {
        await reauthenticateWithPopup(user, new GoogleAuthProvider());
        await linkWithCredential(user, emailCred);
      } else {
        throw err;
      }
    }
  } else {
    await updatePassword(user, params.newPassword);
  }

  await updateDoc(doc(db, 'users', params.uid), {
    mustChangePassword: false,
    updatedAt: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: params.uid,
    actorName: params.actorName,
    module: 'usuarios_roles',
    action: 'CHANGE_OWN_PASSWORD',
    entityType: 'user',
    entityId: params.uid,
    previousValues: {},
    newValues: { mustChangePassword: false },
    result: 'success',
    summary: `Cambio o vinculación de contraseña completado por ${params.actorName}.`,
  });
}

export async function forceWorkerPasswordChange(params: {
  actorUid: string;
  actorName: string;
  target: UserProfile;
}): Promise<void> {
  const path = `users/${params.target.uid}`;
  try {
    await updateDoc(doc(db, 'users', params.target.uid), {
      mustChangePassword: true,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'usuarios_roles',
      action: 'FORCE_PASSWORD_CHANGE',
      entityType: 'user',
      entityId: params.target.uid,
      previousValues: { mustChangePassword: Boolean(params.target.mustChangePassword) },
      newValues: { mustChangePassword: true },
      result: 'success',
      summary: `Cambio obligatorio de contraseña activado para ${params.target.fullName} (${params.target.username}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminResetWorkerPassword(params: {
  actorUid: string;
  actorName: string;
  target: UserProfile;
  newPassword: string;
  requirePasswordChange: boolean;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Tu sesión ha expirado. Vuelve a iniciar sesión.');
  }

  const idToken = await currentUser.getIdToken();
  const resp = await fetch('/api/admin/reset-user-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      targetUid: params.target.uid,
      newPassword: params.newPassword,
    }),
  });

  let payload: { ok?: boolean; error?: string } = {};
  try {
    payload = (await resp.json()) as { ok?: boolean; error?: string };
  } catch {
    payload = {};
  }

  if (!resp.ok || !payload.ok) {
    throw new Error(
      payload.error || 'No se pudo restablecer la contraseña del usuario en el servidor.'
    );
  }

  const path = `users/${params.target.uid}`;
  try {
    await updateDoc(doc(db, 'users', params.target.uid), {
      mustChangePassword: params.requirePasswordChange,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'usuarios_roles',
      action: 'ADMIN_RESET_PASSWORD',
      entityType: 'user',
      entityId: params.target.uid,
      previousValues: { mustChangePassword: Boolean(params.target.mustChangePassword) },
      newValues: { mustChangePassword: params.requirePasswordChange },
      result: 'success',
      summary: `Contraseña temporal asignada por administrador a ${params.target.fullName} (${params.target.username})${
        params.requirePasswordChange ? ' con cambio obligatorio al ingresar' : ''
      }.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeRoles(
  isAdminUser: boolean,
  onData: (roles: ErpRole[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'roles';
  const q = isAdminUser
    ? query(collection(db, path), limit(50))
    : query(collection(db, path), where('isActive', '==', true), limit(50));

  return onSnapshot(
    q,
    (snap) => {
      const items: ErpRole[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ErpRole, 'id'>),
      }));
      items.sort((a, b) => a.name.localeCompare(b.name, 'es'));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export function subscribeUsers(
  onData: (users: UserProfile[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'users';
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as UserProfile));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export function subscribeSupervisorPins(
  onData: (pins: SupervisorPin[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'supervisor_pins';
  const q = query(collection(db, path), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as SupervisorPin);
      list.sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export function subscribeSessions(
  isAdminUser: boolean,
  uid: string,
  onData: (sessions: UserSession[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'sessions';
  const q = isAdminUser
    ? query(collection(db, path), orderBy('startedAt', 'desc'), limit(100))
    : query(collection(db, path), where('uid', '==', uid), orderBy('startedAt', 'desc'), limit(30));

  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<UserSession, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

export function subscribeAuditLogs(
  isAdminUser: boolean,
  uid: string,
  onData: (logs: AuditLogEntry[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'audit_logs';
  const q = isAdminUser
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(80))
    : query(collection(db, path), where('actorUid', '==', uid), orderBy('createdAt', 'desc'), limit(40));

  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AuditLogEntry, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    }
  );
}

/** Convierte YYYY-MM-DD (America/Lima, UTC-5 sin horario de verano) al rango Timestamp exacto del día. */
function limaDateToTimestampRange(dateYmd: string): { start: Timestamp; end: Timestamp } {
  const start = new Date(`${dateYmd}T00:00:00.000-05:00`);
  const end = new Date(`${dateYmd}T23:59:59.999-05:00`);
  return { start: Timestamp.fromDate(start), end: Timestamp.fromDate(end) };
}

export async function fetchAuditLogsByLimaDate(
  isAdminUser: boolean,
  uid: string,
  dateYmd: string
): Promise<AuditLogEntry[]> {
  const path = 'audit_logs';
  const { start, end } = limaDateToTimestampRange(dateYmd);
  try {
    const q = isAdminUser
      ? query(
          collection(db, path),
          where('createdAt', '>=', start),
          where('createdAt', '<=', end),
          orderBy('createdAt', 'desc'),
          limit(500)
        )
      : query(
          collection(db, path),
          where('actorUid', '==', uid),
          where('createdAt', '>=', start),
          where('createdAt', '<=', end),
          orderBy('createdAt', 'desc'),
          limit(200)
        );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AuditLogEntry, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAuditLogsOnce(
  isAdminUser: boolean,
  uid: string,
  maxItems = 50
): Promise<AuditLogEntry[]> {
  const path = 'audit_logs';
  const safeLimit = Math.max(10, Math.min(120, maxItems));
  const q = isAdminUser
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(safeLimit))
    : query(collection(db, path), where('actorUid', '==', uid), orderBy('createdAt', 'desc'), limit(Math.min(40, safeLimit)));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<AuditLogEntry, 'id'>),
  }));
}

export async function fetchRolesOnce(isAdminUser: boolean): Promise<ErpRole[]> {
  const q = isAdminUser
    ? query(collection(db, 'roles'), limit(50))
    : query(collection(db, 'roles'), where('isActive', '==', true), limit(50));
  const snap = await getDocs(q);
  const items: ErpRole[] = snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<ErpRole, 'id'>),
  }));
  items.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return items;
}

export async function fetchUsersOnce(): Promise<UserProfile[]> {
  const snap = await getDocs(query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(200)));
  return snap.docs.map((d) => d.data() as UserProfile);
}

export async function fetchSupervisorPinsOnce(): Promise<SupervisorPin[]> {
  const snap = await getDocs(query(collection(db, 'supervisor_pins'), limit(50)));
  const list = snap.docs.map((d) => d.data() as SupervisorPin);
  list.sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
  return list;
}

export async function fetchSessionsOnce(isAdminUser: boolean, uid: string): Promise<UserSession[]> {
  const q = isAdminUser
    ? query(collection(db, 'sessions'), orderBy('startedAt', 'desc'), limit(100))
    : query(collection(db, 'sessions'), where('uid', '==', uid), orderBy('startedAt', 'desc'), limit(30));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<UserSession, 'id'>),
  }));
}

export async function deleteAuditLogsByIds(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const CHUNK_SIZE = 400;
  let deleted = 0;
  try {
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
      const chunk = ids.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(doc(db, 'audit_logs', id));
      }
      await batch.commit();
      deleted += chunk.length;
    }
    return deleted;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'audit_logs');
  }
}

export async function getUserPrivatePII(uid: string): Promise<UserPrivatePII | null> {
  const path = `users/${uid}/private/pii`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'pii'));
    return snap.exists() ? (snap.data() as UserPrivatePII) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createStaffWorker(params: {
  actorUid: string;
  actorName: string;
  username: string;
  optionalEmail?: string;
  password: string;
  mustChangePassword: boolean;
  fullName: string;
  dni: string;
  phone: string;
  notes: string;
  roleId: string;
  roleName: string;
  branchScope: string[];
  registerScope: string[];
  isSuperAdmin: boolean;
}): Promise<{ uid: string; username: string; authEmail: string }> {
  const fmt = validateUsernameFormat(params.username);
  if (!fmt.ok) {
    throw new Error(fmt.error || 'Usuario inválido.');
  }
  const cleanUsername = fmt.normalized;
  if (!params.password || params.password.length < 6) {
    throw new Error('La contraseña inicial debe tener al menos 6 caracteres.');
  }

  let authEmail = usernameToInternalEmail(cleanUsername);
  const rawOptionalEmail = (params.optionalEmail ?? '').trim();
  if (rawOptionalEmail) {
    const emailFmt = validateRealEmailFormat(rawOptionalEmail);
    if (!emailFmt.ok) {
      throw new Error(emailFmt.error || 'Correo electrónico inválido.');
    }
    authEmail = emailFmt.normalized;
  }

  // Verificar unicidad de usuario antes de crear cuenta en Firebase Auth
  const dupSnap = await getDocs(
    query(collection(db, 'users'), where('username', '==', cleanUsername), limit(1))
  );
  if (!dupSnap.empty) {
    throw new Error(`El usuario "${cleanUsername}" ya está registrado. Elige otro nombre corto.`);
  }

  const secondaryApp = getSecondaryProvisioningApp();
  const secondaryAuth = getAuth(secondaryApp);
  let newUid = '';

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, authEmail, params.password);
    newUid = cred.user.uid;
  } finally {
    await signOutSecondary(secondaryAuth).catch(() => undefined);
  }

  try {
    if (params.isSuperAdmin) {
      await setDoc(doc(db, 'admins', newUid), {
        uid: newUid,
        email: authEmail,
        grantedBy: params.actorUid,
        createdAt: serverTimestamp(),
      });
    }

    await setDoc(doc(db, 'users', newUid), {
      uid: newUid,
      username: cleanUsername,
      fullName: truncate(params.fullName, 120),
      roleId: params.roleId,
      roleName: truncate(params.roleName, 80),
      branchScope: params.branchScope.length ? params.branchScope : ['SEDE-01'],
      registerScope: params.registerScope.length ? params.registerScope : ['ALL'],
      status: 'active',
      isSuperAdmin: params.isSuperAdmin,
      mustChangePassword: params.mustChangePassword,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'users', newUid, 'private', 'pii'), {
      email: authEmail,
      dni: truncate(params.dni, 20),
      phone: truncate(params.phone, 30),
      notes: truncate(params.notes, 400),
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'usuarios_roles',
      action: 'CREATE_USER',
      entityType: 'user',
      entityId: newUid,
      branchCode: params.branchScope[0] ?? 'ALL',
      registerCode: params.registerScope[0] ?? 'ALL',
      previousValues: {},
      newValues: {
        username: cleanUsername,
        authMode: rawOptionalEmail ? 'correo_real' : 'usuario_corto',
        roleId: params.roleId,
        branchScope: params.branchScope,
        mustChangePassword: params.mustChangePassword,
        isSuperAdmin: params.isSuperAdmin,
      },
      result: 'success',
      summary: `Creación de trabajador ${params.fullName} (usuario: ${cleanUsername}, rol: ${params.roleName}).`,
    });

    notifyErpRefreshed('users');
    return { uid: newUid, username: cleanUsername, authEmail };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${newUid}`);
  }
}

export async function updateUserAccess(params: {
  actorUid: string;
  actorName: string;
  previous: UserProfile;
  updates: {
    fullName: string;
    username: string;
    roleId: string;
    roleName: string;
    branchScope: string[];
    registerScope: string[];
    status: UserStatus;
    isSuperAdmin: boolean;
  };
  pii?: {
    email?: string;
    dni: string;
    phone: string;
    notes: string;
  };
}): Promise<void> {
  const fmt = validateUsernameFormat(params.updates.username);
  if (!fmt.ok) {
    throw new Error(fmt.error || 'Usuario inválido.');
  }

  const path = `users/${params.previous.uid}`;
  try {
    await updateDoc(doc(db, 'users', params.previous.uid), {
      fullName: truncate(params.updates.fullName, 120),
      username: fmt.normalized,
      roleId: params.updates.roleId,
      roleName: truncate(params.updates.roleName, 80),
      branchScope: params.updates.branchScope,
      registerScope: params.updates.registerScope,
      status: params.updates.status,
      isSuperAdmin: params.updates.isSuperAdmin,
      updatedAt: serverTimestamp(),
    });

    const piiEmail = params.pii?.email?.trim()
      ? params.pii.email.trim().toLowerCase()
      : usernameToInternalEmail(fmt.normalized);

    if (params.pii) {
      await setDoc(
        doc(db, 'users', params.previous.uid, 'private', 'pii'),
        {
          email: truncate(piiEmail, 160),
          dni: truncate(params.pii.dni, 20),
          phone: truncate(params.pii.phone, 30),
          notes: truncate(params.pii.notes, 400),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    if (params.updates.isSuperAdmin && !params.previous.isSuperAdmin) {
      await setDoc(doc(db, 'admins', params.previous.uid), {
        uid: params.previous.uid,
        email: piiEmail,
        grantedBy: params.actorUid,
        createdAt: serverTimestamp(),
      });
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'usuarios_roles',
      action: 'UPDATE_USER',
      entityType: 'user',
      entityId: params.previous.uid,
      branchCode: params.updates.branchScope[0] ?? 'ALL',
      registerCode: params.updates.registerScope[0] ?? 'ALL',
      previousValues: {
        roleId: params.previous.roleId,
        status: params.previous.status,
        branchScope: params.previous.branchScope,
        registerScope: params.previous.registerScope,
      },
      newValues: {
        roleId: params.updates.roleId,
        status: params.updates.status,
        branchScope: params.updates.branchScope,
        registerScope: params.updates.registerScope,
      },
      result: 'success',
      summary: `Actualización de accesos y rol para ${params.updates.fullName}.`,
    });
    notifyErpRefreshed('users');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setUserStatusAndRevokeSessions(params: {
  actorUid: string;
  actorName: string;
  target: UserProfile;
  nextStatus: UserStatus;
}): Promise<void> {
  const path = `users/${params.target.uid}`;
  try {
    await updateDoc(doc(db, 'users', params.target.uid), {
      status: params.nextStatus,
      updatedAt: serverTimestamp(),
    });

    if (params.nextStatus !== 'active') {
      const activeSessionsSnap = await getDocs(
        query(collection(db, 'sessions'), where('uid', '==', params.target.uid), where('status', '==', 'active'), limit(30))
      );
      if (!activeSessionsSnap.empty) {
        const batch = writeBatch(db);
        activeSessionsSnap.docs.forEach((sDoc) => {
          batch.update(sDoc.ref, {
            status: 'revoked',
            revokedByUid: params.actorUid,
            lastActivityAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }

      const pinRef = doc(db, 'supervisor_pins', params.target.uid);
      const pinSnap = await getDoc(pinRef).catch(() => null);
      if (pinSnap && pinSnap.exists()) {
        await updateDoc(pinRef, {
          isActive: false,
          updatedByUid: params.actorUid,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
    }

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'usuarios_roles',
      action:
        params.nextStatus === 'blocked'
          ? 'BLOCK_USER'
          : params.nextStatus === 'inactive'
            ? 'DEACTIVATE_USER'
            : 'ACTIVATE_USER',
      entityType: 'user',
      entityId: params.target.uid,
      previousValues: { status: params.target.status },
      newValues: { status: params.nextStatus },
      result: 'success',
      summary: `Estado de ${params.target.fullName} cambiado a "${params.nextStatus}" con revocación de sesiones.`,
    });
    notifyErpRefreshed('users');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveSupervisorPin(params: {
  actorUid: string;
  actorName: string;
  targetUid: string;
  targetUsername: string;
  targetFullName: string;
  pin: string;
  isActive?: boolean;
}): Promise<void> {
  const cleanPin = params.pin.trim();
  if (!/^\d{4,6}$/.test(cleanPin)) {
    throw new Error('El PIN de supervisor debe tener entre 4 y 6 dígitos numéricos.');
  }

  const fmt = validateUsernameFormat(params.targetUsername);
  if (!fmt.ok) {
    throw new Error(fmt.error || 'Usuario del supervisor inválido.');
  }

  const pinSalt = generateSaltHex(16);
  const pinHash = await hashSupervisorPin(params.targetUid, pinSalt, cleanPin);
  const path = `supervisor_pins/${params.targetUid}`;

  try {
    await setDoc(doc(db, 'supervisor_pins', params.targetUid), {
      uid: params.targetUid,
      username: fmt.normalized,
      fullName: truncate(params.targetFullName, 120),
      pinSalt,
      pinHash,
      isActive: params.isActive ?? true,
      updatedByUid: params.actorUid,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'usuarios_roles',
      action: 'SET_SUPERVISOR_PIN',
      entityType: 'supervisor_pin',
      entityId: params.targetUid,
      previousValues: {},
      newValues: { targetUsername: fmt.normalized, isActive: params.isActive ?? true },
      result: 'success',
      summary: `PIN de autorización configurado con hash SHA-256 para ${params.targetFullName} (@${fmt.normalized}).`,
    });
    notifyErpRefreshed('users');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function verifySupervisorPinForUser(params: {
  supervisorUid: string;
  candidatePin: string;
  actorUid: string;
  actorName: string;
  branchCode: string;
  registerCode: string;
  discountTotal: number;
}): Promise<{
  authorized: boolean;
  supervisorUid: string;
  supervisorName: string;
  error?: string;
}> {
  if (!params.supervisorUid) {
    return {
      authorized: false,
      supervisorUid: '',
      supervisorName: '',
      error: 'Selecciona un supervisor con PIN configurado.',
    };
  }
  const cleanPin = params.candidatePin.trim();
  if (!/^\d{4,6}$/.test(cleanPin)) {
    return {
      authorized: false,
      supervisorUid: params.supervisorUid,
      supervisorName: '',
      error: 'Ingresa un PIN numérico de 4 a 6 dígitos.',
    };
  }

  const snap = await getDoc(doc(db, 'supervisor_pins', params.supervisorUid));
  if (!snap.exists()) {
    return {
      authorized: false,
      supervisorUid: params.supervisorUid,
      supervisorName: '',
      error: 'El supervisor seleccionado no tiene un PIN configurado.',
    };
  }

  const data = snap.data() as SupervisorPin;
  if (!data.isActive) {
    return {
      authorized: false,
      supervisorUid: data.uid,
      supervisorName: data.fullName,
      error: `El PIN de ${data.fullName} está deshabilitado.`,
    };
  }

  const valid = await verifySupervisorPinHash({
    uid: data.uid,
    salt: data.pinSalt,
    expectedHash: data.pinHash,
    candidatePin: cleanPin,
  });

  await recordAuditLog({
    actorUid: params.actorUid,
    actorName: params.actorName,
    module: 'pos_ventas',
    action: 'AUTHORIZE_DISCOUNT',
    entityType: 'supervisor_pin',
    entityId: data.uid,
    branchCode: params.branchCode,
    registerCode: params.registerCode,
    previousValues: {},
    newValues: {
      supervisorUid: data.uid,
      supervisorName: data.fullName,
      discountTotal: params.discountTotal,
    },
    result: valid ? 'success' : 'denied',
    summary: valid
      ? `Descuento de S/ ${params.discountTotal.toFixed(2)} autorizado por ${data.fullName} con PIN verificado.`
      : `Intento fallido de autorización de descuento con PIN de ${data.fullName}.`,
  });

  if (!valid) {
    return {
      authorized: false,
      supervisorUid: data.uid,
      supervisorName: data.fullName,
      error: 'PIN de supervisor incorrecto. No se aplicará el descuento.',
    };
  }

  return {
    authorized: true,
    supervisorUid: data.uid,
    supervisorName: data.fullName,
  };
}

export async function saveRoleDefinition(params: {
  actorUid: string;
  actorName: string;
  existingRole: ErpRole | null;
  roleId?: string;
  name: string;
  description: string;
  permissions: RolePermissionsMap;
  visibleSections?: Record<string, string[]>;
  isActive: boolean;
}): Promise<void> {
  const id = params.existingRole ? params.existingRole.id : sanitizeId(params.roleId || params.name.toLowerCase());
  const path = `roles/${id}`;
  const cleanSections: Record<string, string[]> = {};
  if (params.visibleSections) {
    for (const [group, list] of Object.entries(params.visibleSections)) {
      if (Array.isArray(list)) {
        cleanSections[group] = Array.from(new Set(list.filter((s) => typeof s === 'string' && s.trim())));
      }
    }
  }
  try {
    if (params.existingRole) {
      await updateDoc(doc(db, 'roles', id), {
        name: truncate(params.name, 80),
        description: truncate(params.description, 300),
        permissions: params.permissions,
        visibleSections: cleanSections,
        isActive: params.isActive,
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'usuarios_roles',
        action: 'UPDATE_ROLE',
        entityType: 'role',
        entityId: id,
        previousValues: { name: params.existingRole.name, isActive: params.existingRole.isActive },
        newValues: { name: params.name, isActive: params.isActive },
        result: 'success',
        summary: `Actualización de matriz de permisos del rol "${params.name}".`,
      });
    } else {
      await setDoc(doc(db, 'roles', id), {
        name: truncate(params.name, 80),
        description: truncate(params.description, 300),
        permissions: params.permissions,
        visibleSections: cleanSections,
        isSystem: false,
        isActive: params.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: params.actorUid,
        actorName: params.actorName,
        module: 'usuarios_roles',
        action: 'CREATE_ROLE',
        entityType: 'role',
        entityId: id,
        previousValues: {},
        newValues: { name: params.name, isActive: params.isActive },
        result: 'success',
        summary: `Creación de nuevo rol personalizado "${params.name}".`,
      });
    }
    notifyErpRefreshed('org');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function revokeUserSessionByAdmin(params: {
  actorUid: string;
  actorName: string;
  session: UserSession;
}): Promise<void> {
  const path = `sessions/${params.session.id}`;
  try {
    await updateDoc(doc(db, 'sessions', params.session.id), {
      status: 'revoked',
      revokedByUid: params.actorUid,
      lastActivityAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: params.actorUid,
      actorName: params.actorName,
      module: 'auditoria',
      action: 'REVOKE_SESSION',
      entityType: 'session',
      entityId: params.session.id,
      previousValues: { status: params.session.status },
      newValues: { status: 'revoked' },
      result: 'success',
      summary: `Sesión revocada remotamente para ${params.session.userFullName}.`,
    });
    notifyErpRefreshed('users');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function evaluatePermission(params: {
  user: UserProfile | null;
  role: ErpRole | null;
  module: ErpModuleId;
  action: ErpActionId;
  branchCode?: string;
  registerCode?: string;
}): { allowed: boolean; reason: string } {
  const { user, role, module, action, branchCode, registerCode } = params;
  if (!user) return { allowed: false, reason: 'Sin usuario autenticado.' };
  if (user.status !== 'active') return { allowed: false, reason: `Usuario en estado "${user.status}".` };
  if (!role || !role.isActive) return { allowed: false, reason: 'El rol asignado está inactivo o no existe.' };

  const hasAction = user.isSuperAdmin || Boolean(role.permissions[module]?.includes(action));
  if (!hasAction) {
    return {
      allowed: false,
      reason: `El rol "${role.name}" no tiene permiso "${action}" en el módulo "${module}".`,
    };
  }

  if (branchCode && branchCode !== 'ALL') {
    const branchAllowed = user.isSuperAdmin || user.branchScope.includes('ALL') || user.branchScope.includes(branchCode);
    if (!branchAllowed) {
      return {
        allowed: false,
        reason: `El usuario no tiene autorización operativa sobre la sede ${branchCode}.`,
      };
    }
  }

  if (registerCode && registerCode !== 'ALL') {
    const regAllowed = user.isSuperAdmin || user.registerScope.includes('ALL') || user.registerScope.includes(registerCode);
    if (!regAllowed) {
      return {
        allowed: false,
        reason: `El usuario no tiene autorización sobre la caja ${registerCode}.`,
      };
    }
  }

  return { allowed: true, reason: 'Operación autorizada por política RBAC y alcance.' };
}
