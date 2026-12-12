import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { resolveLoginIdentifier } from '../lib/authUtils.ts';
import { auth, db } from '../lib/firebase.ts';
import {
  extractReadableError,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from '../lib/firestoreErrors.ts';
import {
  bootstrapOrLoadSession,
  clearCachedAuthData,
  completeOwnPasswordChange,
  endSessionCleanly,
  evaluatePermission,
  getCachedUserProfile,
  getCachedUserRole,
  getTabSessionId,
  provisionInitialAdmin,
  resendOwnerVerificationEmail,
  sendResetPasswordToEmail,
  setCachedUserProfile,
  setCachedUserRole,
} from '../services/erpStage1Service.ts';
import type { ErpActionId, ErpModuleId, ErpRole, UserProfile, UserSession } from '../types/erp.ts';

export type AuthScreenState =
  | 'loading'
  | 'signed_out'
  | 'no_account'
  | 'blocked'
  | 'inactive'
  | 'must_change_password'
  | 'verify_owner_email'
  | 'ready';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  profile: UserProfile | null;
  role: ErpRole | null;
  sessionId: string | null;
  screenState: AuthScreenState;
  authError: string | null;
  failedAttempts: number;
  lockoutUntilMs: number;
  hasPasswordAuth: boolean;
  clearAuthError: () => void;
  loginWithUsernamePassword: (identifier: string, password: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  requestPasswordReset: (emailOrIdentifier: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshAuthSession: () => Promise<void>;
  activateInitialAdmin: (
    password: string,
    fullName: string,
    mustChangePassword?: boolean,
    email?: string
  ) => Promise<void>;
  completeMandatoryPasswordChange: (newPassword: string) => Promise<void>;
  changeOwnPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (module: ErpModuleId, action: ErpActionId, branchCode?: string, registerCode?: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [role, setRole] = useState<ErpRole | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [screenState, setScreenState] = useState<AuthScreenState>('loading');
  const [authError, setAuthError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutUntilMs, setLockoutUntilMs] = useState(0);

  const sessionIdRef = useRef<string | null>(null);
  const profileRef = useRef<UserProfile | null>(null);
  const hydratingRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  const hydrateUser = useCallback(async (fbUser: FirebaseUser, options?: { reuseTabSession?: boolean }) => {
    if (hydratingRef.current && hydratingRef.current.uid === fbUser.uid) {
      return hydratingRef.current.promise;
    }

    const cachedProfile = getCachedUserProfile(fbUser.uid);
    const cachedRole = getCachedUserRole(fbUser.uid);
    const tabSessionId = getTabSessionId(fbUser.uid);
    const canOptimisticEnter =
      Boolean(cachedProfile) &&
      cachedProfile!.status === 'active' &&
      !cachedProfile!.mustChangePassword;

    if (canOptimisticEnter && cachedProfile) {
      setAuthError(null);
      setProfile(cachedProfile);
      if (cachedRole) {
        setRole(cachedRole);
      }
      if (tabSessionId) {
        setSessionId(tabSessionId);
      }
      setFailedAttempts(0);
      setLockoutUntilMs(0);
      setScreenState('ready');
    } else {
      setAuthError(null);
      if (cachedRole) {
        setRole(cachedRole);
      }
    }

    const run = (async () => {
      try {
        const result = await bootstrapOrLoadSession(fbUser, {
          reuseTabSession: options?.reuseTabSession ?? true,
        });
        if (result.deniedReason) {
          if (result.deniedReason === 'revoked') {
            setAuthError('Tu sesión fue cerrada remotamente por el Administrador General.');
            setProfile(null);
            setSessionId(null);
            setScreenState('signed_out');
            void signOut(auth);
            return;
          }
          setProfile(result.profile);
          setSessionId(null);
          setScreenState(result.deniedReason);
          return;
        }
        if (result.role) {
          setRole(result.role);
        }
        setProfile(result.profile);
        setSessionId(result.sessionId);
        setFailedAttempts(0);
        setLockoutUntilMs(0);
        setScreenState('ready');
      } catch (error) {
        if (!canOptimisticEnter) {
          setAuthError(extractReadableError(error));
          setProfile(null);
          setSessionId(null);
          setScreenState('signed_out');
        }
      } finally {
        if (hydratingRef.current?.uid === fbUser.uid) {
          hydratingRef.current = null;
        }
      }
    })();

    hydratingRef.current = { uid: fbUser.uid, promise: run };
    return canOptimisticEnter ? Promise.resolve() : run;
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      if (!fbUser) {
        hydratingRef.current = null;
        setProfile(null);
        setRole(null);
        setSessionId(null);
        setScreenState('signed_out');
        return;
      }
      void hydrateUser(fbUser);
    });
    return unsubscribe;
  }, [hydrateUser]);

  // Suscripción en tiempo real al perfil para aplicar bloqueo o cambio de contraseña inmediato
  useEffect(() => {
    if (screenState !== 'ready' || !firebaseUser?.uid) return;
    const path = `users/${firebaseUser.uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      (snap) => {
        if (!snap.exists()) return;
        const nextProfile = snap.data() as UserProfile;
        setProfile(nextProfile);
        setCachedUserProfile(firebaseUser.uid, nextProfile);
        if (nextProfile.status === 'blocked') {
          setAuthError('Tu acceso ha sido bloqueado por un Administrador General.');
          setScreenState('blocked');
          void signOut(auth);
        } else if (nextProfile.status === 'inactive') {
          setAuthError('Tu cuenta fue desactivada por administración.');
          setScreenState('inactive');
          void signOut(auth);
        } else if (nextProfile.mustChangePassword) {
          setScreenState('must_change_password');
        }
      },
      (error) => {
        if (isFirestoreOfflineError(error)) return;
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
    return unsub;
  }, [screenState, firebaseUser?.uid]);

  // Suscripción en tiempo real al rol asignado
  useEffect(() => {
    if (screenState !== 'ready' || !profile?.roleId || !firebaseUser?.uid) return;
    const path = `roles/${profile.roleId}`;
    const unsub = onSnapshot(
      doc(db, 'roles', profile.roleId),
      (snap) => {
        if (snap.exists()) {
          const nextRole = { id: snap.id, ...(snap.data() as Omit<ErpRole, 'id'>) };
          setRole(nextRole);
          setCachedUserRole(firebaseUser.uid, nextRole);
        }
      },
      (error) => {
        if (isFirestoreOfflineError(error)) return;
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
    return unsub;
  }, [screenState, profile?.roleId, firebaseUser?.uid]);

  // Suscripción en tiempo real a la sesión actual para expulsión remota inmediata
  useEffect(() => {
    if (screenState !== 'ready' || !sessionId || sessionId.startsWith('offline_')) return;
    const path = `sessions/${sessionId}`;
    const unsub = onSnapshot(
      doc(db, 'sessions', sessionId),
      (snap) => {
        if (!snap.exists()) return;
        const sess = snap.data() as UserSession;
        if (sess.status === 'revoked') {
          setAuthError('Tu sesión fue cerrada remotamente por el Administrador General.');
          setSessionId(null);
          setScreenState('signed_out');
          void signOut(auth);
        }
      },
      (error) => {
        if (isFirestoreOfflineError(error)) return;
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
    return unsub;
  }, [screenState, sessionId]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const loginWithUsernamePassword = useCallback(
    async (identifier: string, password: string) => {
      setAuthError(null);
      if (Date.now() < lockoutUntilMs) {
        const secs = Math.ceil((lockoutUntilMs - Date.now()) / 1000);
        const msg = `Demasiados intentos fallidos en este dispositivo. Espera ${secs} segundos antes de reintentar.`;
        setAuthError(msg);
        throw new Error(msg);
      }

      const resolved = resolveLoginIdentifier(identifier);
      if (!resolved.ok) {
        setAuthError(resolved.error || 'Usuario o correo inválido.');
        throw new Error(resolved.error || 'Usuario o correo inválido.');
      }

      try {
        const cred = await signInWithEmailAndPassword(auth, resolved.email, password);
        setFailedAttempts(0);
        setLockoutUntilMs(0);
        await hydrateUser(cred.user, { reuseTabSession: false });
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        if (raw.includes('operation-not-allowed')) {
          const msg =
            'El acceso con correo y contraseña aún no está habilitado en Firebase Authentication. Actívalo en Firebase Console > Authentication > Sign-in method.';
          setAuthError(msg);
          throw new Error(msg);
        }

        const nextAttempts = failedAttempts + 1;
        setFailedAttempts(nextAttempts);
        if (nextAttempts >= 5) {
          setLockoutUntilMs(Date.now() + 60_000);
          setAuthError('Credenciales incorrectas. Se activó una pausa de seguridad de 60 segundos.');
        } else {
          setAuthError(`Usuario, correo o contraseña incorrectos (intento ${nextAttempts}/5).`);
        }
        throw new Error('Credenciales inválidas.');
      }
    },
    [failedAttempts, lockoutUntilMs, hydrateUser]
  );

  const loginWithGoogle = useCallback(async () => {
    setAuthError(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      const cred = await signInWithPopup(auth, provider);
      setFailedAttempts(0);
      setLockoutUntilMs(0);
      await hydrateUser(cred.user, { reuseTabSession: false });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      let friendly = extractReadableError(err);
      if (raw.includes('popup-closed-by-user')) {
        friendly = 'Se cerró la ventana de Google antes de completar el ingreso.';
      } else if (raw.includes('popup-blocked')) {
        friendly = 'El navegador bloqueó la ventana emergente de Google. Permite popups para este sitio o ingresa con correo y contraseña.';
      } else if (raw.includes('unauthorized-domain')) {
        friendly =
          'El inicio con Google requiere usar localhost o un dominio HTTPS autorizado en Firebase Console. En red local por IP (http://192.168.x.x), inicia sesión con tu correo y contraseña.';
      } else if (raw.includes('operation-not-allowed')) {
        friendly =
          'El proveedor Google aún no está habilitado en Firebase Console > Authentication > Sign-in method.';
      }
      setAuthError(friendly);
      throw new Error(friendly);
    }
  }, [hydrateUser]);

  const requestPasswordReset = useCallback(async (emailOrIdentifier: string) => {
    setAuthError(null);
    const trimmed = emailOrIdentifier.trim().toLowerCase();
    if (!trimmed.includes('@')) {
      const msg =
        'Los usuarios cortos internos (ej. jose01) no tienen buzón de correo. Pide al Administrador General que active "Forzar clave" en Personal, o ingresa tu correo real (ej. Gmail).';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      await sendResetPasswordToEmail(trimmed);
    } catch (err) {
      const msg = extractReadableError(err);
      setAuthError(msg);
      throw err;
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    setAuthError(null);
    try {
      await resendOwnerVerificationEmail();
    } catch (err) {
      const msg = extractReadableError(err);
      setAuthError(msg);
      throw err;
    }
  }, []);

  const refreshAuthSession = useCallback(async () => {
    if (!auth.currentUser) return;
    setAuthError(null);
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true).catch(() => undefined);
    setFirebaseUser(auth.currentUser);
    await hydrateUser(auth.currentUser);
  }, [hydrateUser]);

  const activateInitialAdmin = useCallback(
    async (password: string, fullName: string, mustChangePassword = false, email?: string) => {
      setAuthError(null);
      try {
        await provisionInitialAdmin({ password, fullName, mustChangePassword, email });
      } catch (error) {
        const raw = extractReadableError(error);
        const friendly = raw.includes('email-already-in-use')
          ? 'Ese correo o usuario administrador ya existe en Firebase Authentication. Vuelve al inicio de sesión e ingresa con tu correo o usa "¿Olvidaste tu contraseña?".'
          : raw;
        setAuthError(friendly);
        throw error;
      }
    },
    []
  );

  const completeMandatoryPasswordChange = useCallback(
    async (newPassword: string) => {
      if (!auth.currentUser || !profile) {
        throw new Error('Sesión no encontrada para actualizar contraseña.');
      }
      setAuthError(null);
      try {
        await completeOwnPasswordChange({
          uid: profile.uid,
          actorName: profile.fullName,
          newPassword,
        });
        await hydrateUser(auth.currentUser);
      } catch (error) {
        setAuthError(extractReadableError(error));
        throw error;
      }
    },
    [profile, hydrateUser]
  );

  const changeOwnPassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!auth.currentUser || !profile) {
        throw new Error('Sesión no encontrada.');
      }
      await completeOwnPasswordChange({
        uid: profile.uid,
        actorName: profile.fullName,
        currentPassword,
        newPassword,
      });
    },
    [profile]
  );

  const logout = useCallback(async () => {
    const activeSessionId = sessionIdRef.current;
    const activeProfile = profileRef.current;
    if (activeSessionId && activeProfile) {
      await endSessionCleanly(activeSessionId, activeProfile.uid, activeProfile.fullName);
    }
    if (activeProfile?.uid) {
      clearCachedAuthData(activeProfile.uid);
    }
    setSessionId(null);
    setProfile(null);
    setRole(null);
    await signOut(auth);
  }, []);

  const can = useCallback(
    (module: ErpModuleId, action: ErpActionId, branchCode?: string, registerCode?: string) => {
      return evaluatePermission({
        user: profile,
        role,
        module,
        action,
        branchCode,
        registerCode,
      }).allowed;
    },
    [profile, role]
  );

  const hasPasswordAuth = Boolean(
    firebaseUser?.providerData.some((p) => p.providerId === 'password')
  );

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        role,
        sessionId,
        screenState,
        authError,
        failedAttempts,
        lockoutUntilMs,
        hasPasswordAuth,
        clearAuthError,
        loginWithUsernamePassword,
        loginWithGoogle,
        requestPasswordReset,
        resendVerificationEmail,
        refreshAuthSession,
        activateInitialAdmin,
        completeMandatoryPasswordChange,
        changeOwnPassword,
        logout,
        can,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe utilizarse dentro de AuthProvider.');
  return ctx;
}
