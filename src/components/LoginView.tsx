import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  LOGIN_APPEARANCE_CACHE_KEY,
  LOGIN_APPEARANCE_UPDATED_EVENT,
  readLoginAppearanceCache,
  resolveLoginImage,
  type LoginAppearanceSettings,
} from '../lib/loginAppearance.ts';
import { INITIAL_ADMIN_USERNAME, OWNER_ADMIN_EMAIL } from '../types/erp.ts';

function GoogleMarkIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.88-3.01c-1.07.72-2.44 1.15-4.05 1.15-3.11 0-5.75-2.1-6.69-4.93H1.3v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.31 14.3A7.2 7.2 0 0 1 4.94 12c0-.8.14-1.57.37-2.3V6.6H1.3A12 12 0 0 0 0 12c0 1.94.46 3.77 1.3 5.4l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.3 6.6l4.01 3.1C6.25 6.87 8.89 4.77 12 4.77Z"
      />
    </svg>
  );
}

type AuthPanelMode = 'login' | 'reset' | 'bootstrap';

export function LoginView() {
  const {
    firebaseUser,
    profile,
    screenState,
    authError,
    clearAuthError,
    loginWithUsernamePassword,
    loginWithGoogle,
    requestPasswordReset,
    resendVerificationEmail,
    refreshAuthSession,
    activateInitialAdmin,
    completeMandatoryPasswordChange,
    logout,
  } = useAuth();

  const [loginAppearance, setLoginAppearance] = useState<LoginAppearanceSettings>(() =>
    readLoginAppearanceCache()
  );
  const [imageLoadErrorSrc, setImageLoadErrorSrc] = useState<string | null>(null);

  const [panelMode, setPanelMode] = useState<AuthPanelMode>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [shakeOnError, setShakeOnError] = useState(false);

  // Estado de cambio obligatorio de contraseña
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwFormError, setPwFormError] = useState<string | null>(null);

  // Estado de activación inicial de administrador
  const [bootstrapModeType, setBootstrapModeType] = useState<'real_email' | 'short_admin'>('real_email');
  const [adminEmail, setAdminEmail] = useState(OWNER_ADMIN_EMAIL);
  const [adminFullName, setAdminFullName] = useState('Verónica Valladares');
  const [adminInitialPw, setAdminInitialPw] = useState('');
  const [adminConfirmPw, setAdminConfirmPw] = useState('');
  const [forceNextChange, setForceNextChange] = useState(false);

  useEffect(() => {
    const refreshAppearance = () => setLoginAppearance(readLoginAppearanceCache());
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOGIN_APPEARANCE_CACHE_KEY || e.key === null) {
        refreshAppearance();
      }
    };
    window.addEventListener(LOGIN_APPEARANCE_UPDATED_EVENT, refreshAppearance);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LOGIN_APPEARANCE_UPDATED_EVENT, refreshAppearance);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (!authError && !pwFormError) return;
    setShakeOnError(true);
    const timer = window.setTimeout(() => setShakeOnError(false), 380);
    return () => window.clearTimeout(timer);
  }, [authError, pwFormError]);

  const design = loginAppearance.loginDesign;
  const isDarkDesign = design === 'dark_aurora';
  const activeImage = resolveLoginImage(design, loginAppearance);
  const imageFailed = imageLoadErrorSrc === activeImage.src;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setInfoMessage(null);
    setPwFormError(null);
    clearAuthError();
    if (!identifier.trim() || !password) return;

    setSubmitting(true);
    try {
      await loginWithUsernamePassword(identifier, password);
    } catch {
      // Manejado en AuthContext
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setInfoMessage(null);
    setPwFormError(null);
    clearAuthError();
    setGoogleSubmitting(true);
    try {
      await loginWithGoogle();
    } catch {
      // Manejado en AuthContext
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setInfoMessage(null);
    setPwFormError(null);
    clearAuthError();
    if (!resetEmail.trim()) return;

    setSubmitting(true);
    try {
      await requestPasswordReset(resetEmail);
      setInfoMessage(
        `Enviamos un enlace de recuperación a ${resetEmail.trim().toLowerCase()}. Revisa tu bandeja de entrada o carpeta de Spam.`
      );
    } catch {
      // Manejado en AuthContext
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrapAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setInfoMessage(null);
    clearAuthError();
    if (adminInitialPw.length < 6) {
      setPwFormError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (adminInitialPw !== adminConfirmPw) {
      setPwFormError('Las contraseñas no coinciden.');
      return;
    }
    setPwFormError(null);
    setSubmitting(true);
    try {
      const targetEmail = bootstrapModeType === 'real_email' ? adminEmail : INITIAL_ADMIN_USERNAME;
      await activateInitialAdmin(adminInitialPw, adminFullName, forceNextChange, targetEmail);
      setPanelMode('login');
    } catch {
      // Manejado en AuthContext
    } finally {
      setSubmitting(false);
    }
  };

  const handleMandatoryPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwFormError(null);
    clearAuthError();
    if (newPassword.length < 6) {
      setPwFormError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwFormError('Las contraseñas ingresadas no coinciden.');
      return;
    }

    setSubmitting(true);
    try {
      await completeMandatoryPasswordChange(newPassword);
      setNewPassword('');
      setConfirmNewPassword('');
    } catch {
      // Manejado en AuthContext
    } finally {
      setSubmitting(false);
    }
  };

  const renderBackdropLayer = (children: React.ReactNode) => {
    if (design === 'dark_aurora') {
      return (
        <div className="relative min-h-screen overflow-hidden bg-[#060b16] text-slate-100 flex items-center justify-center p-4 sm:p-6">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_18%,rgba(16,185,129,0.22),transparent_48%),radial-gradient(circle_at_82%_82%,rgba(56,189,248,0.16),transparent_50%),radial-gradient(circle_at_50%_50%,rgba(99,102,241,0.08),transparent_65%)]"
          />
          <div className="relative z-10 w-full flex justify-center">{children}</div>
        </div>
      );
    }

    const glassBg = resolveLoginImage('glass_blur', loginAppearance);
    const glassFailed = imageLoadErrorSrc === glassBg.src;

    return (
      <div className="relative min-h-screen overflow-hidden bg-slate-950 flex items-center justify-center p-4 sm:p-6">
        {!glassFailed ? (
          <img
            src={glassBg.src}
            alt="Fondo empresarial"
            referrerPolicy="no-referrer"
            onError={() => setImageLoadErrorSrc(glassBg.src)}
            className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-110 blur-[14px] brightness-[0.6] saturate-125"
          />
        ) : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(16,185,129,0.25),transparent_50%),radial-gradient(circle_at_80%_80%,rgba(56,189,248,0.2),transparent_50%),linear-gradient(135deg,#0f172a,#1e293b)]"
          />
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-br from-slate-950/60 via-slate-900/45 to-slate-950/75"
        />
        <div className="relative z-10 w-full flex justify-center">{children}</div>
      </div>
    );
  };

  if (screenState === 'verify_owner_email' && firebaseUser) {
    return renderBackdropLayer(
      <div className="w-full max-w-md erp-login-card-enter backdrop-blur-2xl bg-white/90 dark:bg-slate-950/85 border border-white/55 dark:border-white/15 rounded-3xl shadow-2xl p-8">
        <div className="flex items-center gap-3 mb-3">
          <Mail className="w-6 h-6 text-slate-800 shrink-0" />
          <h1 className="text-xl font-semibold text-slate-900">Verifica tu correo de Administrador</h1>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed mb-4">
          Por seguridad, antes de otorgar permisos de Administrador General a{' '}
          <span className="font-mono text-slate-900">{firebaseUser.email}</span>, haz clic en el enlace de verificación enviado a tu bandeja de Gmail.
        </p>

        {authError && (
          <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {authError}
          </div>
        )}
        {infoMessage && (
          <div className="mb-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
            {infoMessage}
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={async () => {
              setSubmitting(true);
              setInfoMessage(null);
              try {
                await refreshAuthSession();
              } finally {
                setSubmitting(false);
              }
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-xl hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            {submitting ? 'Verificando...' : 'Ya verifiqué mi correo, ingresar'}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={async () => {
              setSubmitting(true);
              setInfoMessage(null);
              try {
                await resendVerificationEmail();
                setInfoMessage('Nuevo correo de verificación enviado. Revisa tu Gmail.');
              } finally {
                setSubmitting(false);
              }
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 cursor-pointer"
          >
            <Mail className="w-3.5 h-3.5" />
            Reenviar correo de verificación
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Volver al inicio de sesión
          </button>
        </div>
      </div>
    );
  }

  if (screenState === 'must_change_password' && firebaseUser && profile) {
    return renderBackdropLayer(
      <div className="w-full max-w-md erp-login-card-enter backdrop-blur-2xl bg-white/90 dark:bg-slate-950/85 border border-white/55 dark:border-white/15 rounded-3xl shadow-2xl p-8">
        <div className="flex items-center gap-3 mb-3">
          <KeyRound className="w-6 h-6 text-amber-600 shrink-0" />
          <h1 className="text-xl font-semibold text-slate-900">Cambio de contraseña obligatorio</h1>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed mb-5">
          Hola <span className="font-medium text-slate-900">{profile.fullName}</span> (
          <span className="font-mono text-slate-800">{profile.username}</span>). Por seguridad debes definir una nueva contraseña personal antes de ingresar.
        </p>

        {(authError || pwFormError) && (
          <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {pwFormError || authError}
          </div>
        )}

        <form onSubmit={handleMandatoryPasswordSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Nueva contraseña personal</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Confirmar nueva contraseña</label>
            <input
              type={showPassword ? 'text' : 'password'}
              required
              minLength={6}
              autoComplete="new-password"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              placeholder="Repite tu contraseña"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-xl hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {submitting ? 'Actualizando...' : 'Guardar contraseña e ingresar'}
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Cancelar y salir
          </button>
        </form>
      </div>
    );
  }

  if ((screenState === 'no_account' || screenState === 'blocked' || screenState === 'inactive') && firebaseUser) {
    const title =
      screenState === 'blocked'
        ? 'Acceso bloqueado por Administración'
        : screenState === 'inactive'
          ? 'Cuenta desactivada'
          : 'Usuario sin perfil activo';
    const message =
      screenState === 'no_account'
        ? `La credencial (${firebaseUser.email || 'sin correo'}) no tiene un perfil asignado en la base de datos. Si eres trabajador, solicita al Administrador General que registre tu usuario en Personal. Si eres el propietario, inicia con Google usando ${OWNER_ADMIN_EMAIL}.`
        : 'Tu usuario ha sido bloqueado o desactivado. Comunícate con el Administrador General para restablecer el acceso.';

    return renderBackdropLayer(
      <div className="w-full max-w-md erp-login-card-enter backdrop-blur-2xl bg-white/90 dark:bg-slate-950/85 border border-white/55 dark:border-white/15 rounded-3xl shadow-2xl p-8">
        <div className="flex items-center gap-3 mb-4 text-red-700">
          <AlertCircle className="w-6 h-6 shrink-0" />
          <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed mb-6">{message}</p>
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          Volver al inicio de sesión
        </button>
      </div>
    );
  }

  const labelClass = isDarkDesign
    ? 'block text-xs font-medium text-slate-300 mb-1.5'
    : 'block text-xs font-medium text-slate-700 mb-1.5';

  const inputClass = isDarkDesign
    ? 'w-full px-3.5 py-2.5 text-sm !bg-slate-950/75 !border-slate-700/80 !text-white placeholder:!text-slate-400 rounded-xl border focus:outline-none focus:ring-2 focus:ring-emerald-400/25 focus:!border-emerald-400 transition-all'
    : 'w-full px-3.5 py-2.5 text-sm bg-white/95 border border-slate-300/90 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-all';

  const primaryBtnClass = isDarkDesign
    ? 'relative overflow-hidden w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-950 bg-emerald-400 rounded-xl hover:bg-emerald-300 active:scale-[0.985] disabled:opacity-75 transition-all shadow-lg shadow-emerald-500/20 cursor-pointer whitespace-nowrap'
    : 'relative overflow-hidden w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-xl hover:bg-slate-800 active:scale-[0.985] disabled:opacity-75 transition-all shadow-md shadow-slate-900/15 cursor-pointer whitespace-nowrap';

  const googleBtnClass = isDarkDesign
    ? 'w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-slate-100 bg-white/5 border border-white/15 rounded-xl hover:bg-white/10 active:scale-[0.985] disabled:opacity-60 transition-all cursor-pointer whitespace-nowrap'
    : 'w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white/95 border border-slate-300/90 rounded-xl hover:bg-slate-50 active:scale-[0.985] disabled:opacity-60 transition-all cursor-pointer whitespace-nowrap';

  const renderFormBody = () => (
    <>
      <div className={design === 'split_photo' ? 'mb-6' : 'mb-6 text-center'}>
        <h2
          className={`text-xl font-semibold tracking-tight ${
            isDarkDesign ? '!text-white' : 'text-slate-900'
          }`}
        >
          {panelMode === 'bootstrap'
            ? 'Activación inicial de Administrador'
            : panelMode === 'reset'
              ? 'Recuperar contraseña'
              : 'Iniciar sesión'}
        </h2>
        {panelMode !== 'login' && (
          <p className={`mt-1 text-xs ${isDarkDesign ? 'text-slate-400' : 'text-slate-500'}`}>
            {panelMode === 'bootstrap'
              ? 'Configura por única vez el acceso principal del Administrador General.'
              : 'Ingresa tu correo registrado para recibir un enlace de restablecimiento.'}
          </p>
        )}
      </div>

      {(authError || pwFormError) && (
        <div
          className={`mb-5 p-3.5 rounded-xl border flex items-start gap-2.5 text-xs ${
            isDarkDesign
              ? 'bg-red-500/15 border-red-400/35 text-red-200'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{pwFormError || authError}</span>
        </div>
      )}

      {infoMessage && (
        <div
          className={`mb-5 p-3.5 rounded-xl border flex items-start gap-2.5 text-xs ${
            isDarkDesign
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
              : 'bg-emerald-50 border-emerald-200 text-emerald-700'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{infoMessage}</span>
        </div>
      )}

      {panelMode === 'login' && (
        <div className="space-y-4">
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-username" className={labelClass}>
                Usuario o correo
              </label>
              <input
                id="login-username"
                type="text"
                required
                autoFocus
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Ej. jose01 o correo@empresa.com"
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="login-password"
                  className={isDarkDesign ? 'text-xs font-medium text-slate-300' : 'text-xs font-medium text-slate-700'}
                >
                  Contraseña
                </label>
                <button
                  type="button"
                  onClick={() => {
                    clearAuthError();
                    setPwFormError(null);
                    setInfoMessage(null);
                    if (identifier.includes('@')) setResetEmail(identifier.trim());
                    setPanelMode('reset');
                  }}
                  className={`text-[11px] font-medium underline cursor-pointer ${
                    isDarkDesign ? 'text-slate-400 hover:text-white' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  ¿Olvidaste tu contraseña?
                </button>
              </div>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`${inputClass} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1 cursor-pointer ${
                    isDarkDesign ? 'text-slate-400 hover:text-slate-200' : 'text-slate-400 hover:text-slate-700'
                  }`}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || googleSubmitting}
              className={primaryBtnClass}
            >
              {submitting && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent erp-btn-shimmer"
                />
              )}
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Ingresando...</span>
                </>
              ) : (
                <>
                  <span>Ingresar</span>
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                </>
              )}
            </button>
          </form>

          <div className="relative py-1.5">
            <div className="absolute inset-0 flex items-center">
              <div
                className={`w-full border-t ${
                  isDarkDesign ? 'border-white/10' : 'border-slate-200/80'
                }`}
              />
            </div>
            <div className="relative flex justify-center text-[11px]">
              <span
                className={`px-2.5 rounded-full ${
                  isDarkDesign
                    ? 'bg-slate-900 text-slate-400'
                    : design === 'glass_blur'
                      ? 'bg-white/80 text-slate-500'
                      : 'bg-white text-slate-400'
                }`}
              >
                o
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting || googleSubmitting}
            onClick={() => void handleGoogleLogin()}
            className={googleBtnClass}
          >
            {googleSubmitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <GoogleMarkIcon />
            )}
            <span>{googleSubmitting ? 'Conectando...' : 'Continuar con Google'}</span>
          </button>
        </div>
      )}

      {panelMode === 'reset' && (
        <form onSubmit={handleResetSubmit} className="space-y-4">
          <div>
            <label htmlFor="reset-email" className={labelClass}>
              Correo electrónico registrado
            </label>
            <input
              id="reset-email"
              type="email"
              required
              autoFocus
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              placeholder="correo@empresa.com"
              className={inputClass}
            />
          </div>
          <button type="submit" disabled={submitting} className={primaryBtnClass}>
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
            <span>{submitting ? 'Enviando enlace...' : 'Enviar enlace de recuperación'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              clearAuthError();
              setInfoMessage(null);
              setPanelMode('login');
            }}
            className={`w-full text-center text-xs font-medium underline cursor-pointer pt-1 ${
              isDarkDesign ? 'text-slate-300 hover:text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Volver al inicio de sesión
          </button>
        </form>
      )}

      {panelMode === 'bootstrap' && (
        <form onSubmit={handleBootstrapAdminSubmit} className="space-y-3.5">
          <div
            className={`grid grid-cols-2 gap-1.5 p-1 rounded-xl ${
              isDarkDesign ? 'bg-slate-950/80 border border-white/10' : 'bg-slate-100'
            }`}
          >
            <button
              type="button"
              onClick={() => setBootstrapModeType('real_email')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                bootstrapModeType === 'real_email'
                  ? isDarkDesign
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-white text-slate-900 shadow-xs'
                  : isDarkDesign
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Correo real
            </button>
            <button
              type="button"
              onClick={() => setBootstrapModeType('short_admin')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                bootstrapModeType === 'short_admin'
                  ? isDarkDesign
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-white text-slate-900 shadow-xs'
                  : isDarkDesign
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Usuario ({INITIAL_ADMIN_USERNAME})
            </button>
          </div>

          {bootstrapModeType === 'real_email' ? (
            <div>
              <label className={labelClass}>Correo del Administrador General</label>
              <input
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder={OWNER_ADMIN_EMAIL}
                className={inputClass}
              />
            </div>
          ) : (
            <div>
              <label className={labelClass}>Usuario Administrador</label>
              <input type="text" disabled value={INITIAL_ADMIN_USERNAME} className={`${inputClass} opacity-75 font-mono`} />
            </div>
          )}

          <div>
            <label className={labelClass}>Nombre completo</label>
            <input
              type="text"
              required
              value={adminFullName}
              onChange={(e) => setAdminFullName(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Contraseña inicial</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={adminInitialPw}
                  onChange={(e) => setAdminInitialPw(e.target.value)}
                  placeholder="Mín. 6 caracteres"
                  className={`${inputClass} pr-9`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div>
              <label className={labelClass}>Confirmar</label>
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                value={adminConfirmPw}
                onChange={(e) => setAdminConfirmPw(e.target.value)}
                placeholder="Repite la clave"
                className={inputClass}
              />
            </div>
          </div>
          <label
            className={`flex items-center gap-2 text-xs cursor-pointer ${
              isDarkDesign ? 'text-slate-300' : 'text-slate-600'
            }`}
          >
            <input
              type="checkbox"
              checked={forceNextChange}
              onChange={(e) => setForceNextChange(e.target.checked)}
            />
            <span>Solicitar cambio de contraseña en el siguiente ingreso</span>
          </label>
          <button type="submit" disabled={submitting} className={primaryBtnClass}>
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
            <span>{submitting ? 'Activando...' : 'Activar administrador'}</span>
          </button>
        </form>
      )}

      <div
        className={`mt-6 pt-4 border-t flex items-center justify-center ${
          isDarkDesign ? 'border-white/10' : 'border-slate-200/80'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            clearAuthError();
            setPwFormError(null);
            setInfoMessage(null);
            setPanelMode((prev) => (prev === 'bootstrap' ? 'login' : 'bootstrap'));
          }}
          className={`text-xs font-medium underline cursor-pointer ${
            isDarkDesign ? 'text-slate-400 hover:text-white' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          {panelMode === 'bootstrap'
            ? 'Volver al inicio de sesión'
            : 'Primer ingreso: Activar Administrador'}
        </button>
      </div>
    </>
  );

  // ============================================================
  // OPCIÓN 2: PANTALLA DIVIDIDA EDITORIAL (split_photo)
  // ============================================================
  if (design === 'split_photo') {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col lg:grid lg:grid-cols-12">
        {/* Columna izquierda: fotografía empresarial nítida */}
        <div className="relative lg:col-span-7 min-h-[250px] sm:min-h-[320px] lg:min-h-screen overflow-hidden bg-slate-900">
          {!imageFailed ? (
            <img
              src={activeImage.src}
              alt="Importaciones Verónica Valladares"
              referrerPolicy="no-referrer"
              onError={() => setImageLoadErrorSrc(activeImage.src)}
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(16,185,129,0.22),transparent_50%),linear-gradient(155deg,#0f172a,#1e293b)]"
            />
          )}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/30 to-slate-950/20"
          />

          <div className="relative z-10 h-full flex flex-col justify-between p-6 sm:p-10 lg:p-12 text-white">
            <div className="inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-full bg-slate-950/45 backdrop-blur-md border border-white/15 text-xs font-medium text-emerald-300">
              <Building2 className="w-3.5 h-3.5" />
              <span>Plataforma Comercial Multi-Sede</span>
            </div>

            <div className="max-w-xl space-y-4">
              <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-white leading-tight">
                Importaciones Verónica Valladares
              </h1>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div className="p-3.5 rounded-2xl bg-slate-950/50 backdrop-blur-md border border-white/15">
                  <p className="text-xs font-semibold text-white">Importaciones Verónica Valladares</p>
                  <p className="font-mono text-[11px] text-slate-300 tabular-nums mt-0.5">
                    RUC 20613593692 · Sede Principal
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-950/50 backdrop-blur-md border border-white/15">
                  <p className="text-xs font-semibold text-white">Inversiones y Servicios Greitmy E.I.R.L.</p>
                  <p className="font-mono text-[11px] text-slate-300 tabular-nums mt-0.5">
                    RUC 20616332920 · Sede Secundaria
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Columna derecha: formulario limpio */}
        <div className="lg:col-span-5 bg-white flex items-center justify-center p-6 sm:p-10 lg:p-12">
          <div className={`w-full max-w-[400px] erp-login-card-enter ${shakeOnError ? 'erp-login-shake' : ''}`}>
            {renderFormBody()}
          </div>
        </div>
      </div>
    );
  }

  // ============================================================
  // OPCIÓN 3: AURORA OSCURA EJECUTIVA (dark_aurora)
  // ============================================================
  if (design === 'dark_aurora') {
    return (
      <div className="relative min-h-screen overflow-hidden bg-[#060b16] text-slate-100 flex items-center justify-center p-4 sm:p-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_18%,rgba(16,185,129,0.22),transparent_48%),radial-gradient(circle_at_82%_82%,rgba(56,189,248,0.16),transparent_50%),radial-gradient(circle_at_50%_50%,rgba(99,102,241,0.08),transparent_65%)]"
        />

        <div
          className={`relative z-10 w-full max-w-[430px] erp-login-card-enter backdrop-blur-2xl bg-slate-900/78 border border-white/12 rounded-3xl shadow-[0_28px_90px_-18px_rgba(0,0,0,0.85)] p-7 sm:p-9 ${
            shakeOnError ? 'erp-login-shake' : ''
          }`}
        >
          <div className="flex flex-col items-center text-center mb-5">
            {!imageFailed ? (
              <div className="w-16 h-16 rounded-2xl overflow-hidden ring-2 ring-emerald-400/35 shadow-lg shadow-emerald-950/40 mb-3.5 bg-slate-950">
                <img
                  src={activeImage.src}
                  alt="Importaciones Verónica Valladares"
                  referrerPolicy="no-referrer"
                  onError={() => setImageLoadErrorSrc(activeImage.src)}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 ring-2 ring-emerald-400/35 flex items-center justify-center mb-3.5">
                <Building2 className="w-7 h-7 text-emerald-300" />
              </div>
            )}
            <p className="text-[11px] font-medium tracking-wide text-emerald-300/90">
              Importaciones Verónica Valladares
            </p>
          </div>

          {renderFormBody()}
        </div>
      </div>
    );
  }

  // ============================================================
  // OPCIÓN 1 (PREDETERMINADO): CRISTAL ESMERILADO SOBRE FOTO (glass_blur)
  // ============================================================
  return (
    <div className="relative min-h-screen overflow-hidden bg-slate-950 flex items-center justify-center p-4 sm:p-6">
      {!imageFailed ? (
        <img
          src={activeImage.src}
          alt="Fondo corporativo"
          referrerPolicy="no-referrer"
          onError={() => setImageLoadErrorSrc(activeImage.src)}
          className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-110 blur-[14px] brightness-[0.6] saturate-125"
        />
      ) : (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_22%_20%,rgba(16,185,129,0.28),transparent_52%),radial-gradient(circle_at_78%_80%,rgba(56,189,248,0.2),transparent_50%),linear-gradient(135deg,#0f172a,#1e293b)]"
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-br from-slate-950/60 via-slate-900/45 to-slate-950/75"
      />

      <div
        className={`relative z-10 w-full max-w-[430px] erp-login-card-enter backdrop-blur-2xl bg-white/85 dark:bg-slate-950/80 border border-white/55 dark:border-white/15 rounded-3xl shadow-[0_24px_70px_-16px_rgba(2,6,23,0.65)] p-7 sm:p-9 ${
          shakeOnError ? 'erp-login-shake' : ''
        }`}
      >
        <div className="flex flex-col items-center text-center mb-5">
          {!imageFailed ? (
            <div className="w-16 h-16 rounded-2xl overflow-hidden shadow-md ring-1 ring-black/10 dark:ring-white/15 mb-3.5 bg-slate-900">
              <img
                src={activeImage.src}
                alt="Importaciones Verónica Valladares"
                referrerPolicy="no-referrer"
                onError={() => setImageLoadErrorSrc(activeImage.src)}
                className="w-full h-full object-cover"
              />
            </div>
          ) : (
            <div className="w-16 h-16 rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-3.5 shadow-md">
              <Building2 className="w-7 h-7" />
            </div>
          )}
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Importaciones Verónica Valladares
          </p>
        </div>

        {renderFormBody()}
      </div>
    </div>
  );
}
