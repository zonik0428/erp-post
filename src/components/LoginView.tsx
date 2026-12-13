import React, { useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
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

  const [panelMode, setPanelMode] = useState<AuthPanelMode>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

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

  if (screenState === 'verify_owner_email' && firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-100/80 bg-[radial-gradient(ellipse_at_top,_rgba(15,23,42,0.06),_transparent_65%)] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl shadow-xl shadow-slate-900/5 p-8">
          <div className="flex items-center gap-3 mb-3">
            <Mail className="w-6 h-6 text-slate-800 shrink-0" />
            <h1 className="text-xl font-semibold text-slate-900">Verifica tu correo de Administrador</h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed mb-4">
            Por seguridad, antes de otorgar permisos de Administrador General a{' '}
            <span className="font-mono text-slate-900">{firebaseUser.email}</span>, haz clic en el enlace de verificación enviado a tu bandeja de Gmail.
          </p>

          {authError && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {authError}
            </div>
          )}
          {infoMessage && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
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
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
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
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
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
      </div>
    );
  }

  if (screenState === 'must_change_password' && firebaseUser && profile) {
    return (
      <div className="min-h-screen bg-slate-100/80 bg-[radial-gradient(ellipse_at_top,_rgba(15,23,42,0.06),_transparent_65%)] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl shadow-xl shadow-slate-900/5 p-8">
          <div className="flex items-center gap-3 mb-3">
            <KeyRound className="w-6 h-6 text-amber-600 shrink-0" />
            <h1 className="text-xl font-semibold text-slate-900">Cambio de contraseña obligatorio</h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed mb-5">
            Hola <span className="font-medium text-slate-900">{profile.fullName}</span> (
            <span className="font-mono text-slate-800">{profile.username}</span>). Por seguridad debes definir una nueva contraseña personal antes de ingresar al sistema.
          </p>

          {(authError || pwFormError) && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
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
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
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
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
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
      </div>
    );
  }

  if ((screenState === 'no_account' || screenState === 'blocked' || screenState === 'inactive') && firebaseUser) {
    const title =
      screenState === 'blocked'
        ? 'Acceso bloqueado por Administración'
        : screenState === 'inactive'
          ? 'Cuenta desactivada'
          : 'Usuario sin perfil activo en el ERP';
    const message =
      screenState === 'no_account'
        ? `La credencial (${firebaseUser.email || 'sin correo'}) no tiene un perfil asignado en la base de datos del ERP. Si eres trabajador, solicita al Administrador General que registre tu usuario en Personal. Si eres el propietario, inicia con Google usando ${OWNER_ADMIN_EMAIL}.`
        : 'Tu usuario ha sido bloqueado o desactivado. Comunícate con el Administrador General para restablecer el acceso.';

    return (
      <div className="min-h-screen bg-slate-100/80 bg-[radial-gradient(ellipse_at_top,_rgba(15,23,42,0.06),_transparent_65%)] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl shadow-xl shadow-slate-900/5 p-8">
          <div className="flex items-center gap-3 mb-4 text-red-700">
            <AlertCircle className="w-6 h-6 shrink-0" />
            <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed mb-6">{message}</p>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Volver al inicio de sesión
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100/80 bg-[radial-gradient(ellipse_at_top,_rgba(15,23,42,0.06),_transparent_65%)] flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 items-stretch bg-white border border-slate-200/90 rounded-2xl shadow-xl shadow-slate-900/5 overflow-hidden">
        {/* Columna informativa */}
        <div className="lg:col-span-5 bg-slate-900 bg-[radial-gradient(circle_at_15%_15%,rgba(16,185,129,0.16),transparent_55%),radial-gradient(circle_at_85%_85%,rgba(56,189,248,0.10),transparent_55%)] text-slate-100 p-8 sm:p-10 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-emerald-300/90 tracking-wide">
              Plataforma Comercial Multi-Sede
            </p>
            <h1 className="mt-2.5 text-2xl sm:text-[26px] font-semibold tracking-tight text-white text-balance leading-tight">
              Importaciones Verónica Valladares
            </h1>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              Sistema de gestión empresarial centralizado para el control de accesos, cajas, inventarios y facturación electrónica SUNAT.
            </p>

            <div className="mt-6 pt-5 border-t border-slate-800/90 space-y-2.5">
              <div className="flex items-start gap-2.5 text-xs text-slate-300">
                <Building2 className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-medium text-slate-100">Importaciones Verónica Valladares</p>
                  <p className="font-mono text-[11px] text-slate-400 tabular-nums">RUC 20613593692 · Sede Principal</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 text-xs text-slate-300">
                <Building2 className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-medium text-slate-100">Inversiones y Servicios Greitmy E.I.R.L.</p>
                  <p className="font-mono text-[11px] text-slate-400 tabular-nums">RUC 20616332920 · Sede Secundaria</p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-800/90 space-y-3 text-xs text-slate-300">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>Acceso híbrido: gerencia con Google o correo real y personal con usuario corto.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <span>Auditoría inmutable de operaciones críticas en horario de Perú (America/Lima).</span>
            </div>
          </div>
        </div>

        {/* Columna de acceso */}
        <div className="lg:col-span-7 p-8 sm:p-10 lg:p-11 flex flex-col justify-center">
          <div className="mb-6">
            <h2 className="text-xl font-semibold tracking-tight text-slate-900">
              {panelMode === 'bootstrap'
                ? 'Activación inicial de Administrador'
                : panelMode === 'reset'
                  ? 'Recuperar contraseña por correo'
                  : 'Iniciar sesión'}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {panelMode === 'bootstrap'
                ? 'Configura por única vez el acceso principal del Administrador General.'
                : panelMode === 'reset'
                  ? 'Ingresa tu correo real registrado para recibir un enlace de restablecimiento.'
                  : 'Ingresa con tu usuario corto (ej. jose01) o con tu correo real.'}
            </p>
          </div>

          {(authError || pwFormError) && (
            <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{pwFormError || authError}</span>
            </div>
          )}

          {infoMessage && (
            <div className="mb-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-start gap-2.5 text-sm text-emerald-700">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{infoMessage}</span>
            </div>
          )}

          {panelMode === 'login' && (
            <div className="space-y-4">
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-username" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Usuario corto o correo electrónico
                  </label>
                  <input
                    id="login-username"
                    type="text"
                    required
                    autoFocus
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Ej. jose01 o zonik201694@gmail.com"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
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
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer"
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
                      className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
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

                <button
                  type="submit"
                  disabled={submitting || googleSubmitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <KeyRound className="w-4 h-4" />
                  {submitting ? 'Validando acceso...' : 'Ingresar al ERP'}
                </button>
              </form>

              <div className="relative py-2">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-white px-2.5 text-slate-400">o acceso rápido de Gerencia</span>
                </div>
              </div>

              <button
                type="button"
                disabled={submitting || googleSubmitting}
                onClick={() => void handleGoogleLogin()}
                className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                <GoogleMarkIcon />
                {googleSubmitting ? 'Conectando con Google...' : 'Continuar con Google'}
              </button>
            </div>
          )}

          {panelMode === 'reset' && (
            <form onSubmit={handleResetSubmit} className="space-y-4">
              <div>
                <label htmlFor="reset-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Correo electrónico real registrado
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  autoFocus
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="Ej. zonik201694@gmail.com"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
                <p className="mt-1.5 text-xs text-slate-500">
                  Si usas usuario corto sin correo (ej. <span className="font-mono">jose01</span>), solicita al Administrador General el botón &ldquo;Forzar clave&rdquo; en el módulo de Personal.
                </p>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <Mail className="w-4 h-4" />
                {submitting ? 'Enviando enlace...' : 'Enviar enlace de recuperación'}
              </button>
              <button
                type="button"
                onClick={() => {
                  clearAuthError();
                  setInfoMessage(null);
                  setPanelMode('login');
                }}
                className="w-full text-center text-xs font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer pt-1"
              >
                Volver al inicio de sesión
              </button>
            </form>
          )}

          {panelMode === 'bootstrap' && (
            <form onSubmit={handleBootstrapAdminSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setBootstrapModeType('real_email')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    bootstrapModeType === 'real_email'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Correo real (Recomendado)
                </button>
                <button
                  type="button"
                  onClick={() => setBootstrapModeType('short_admin')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    bootstrapModeType === 'short_admin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Usuario corto ({INITIAL_ADMIN_USERNAME})
                </button>
              </div>

              {bootstrapModeType === 'real_email' ? (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Correo del Administrador General
                  </label>
                  <input
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder={OWNER_ADMIN_EMAIL}
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Usuario Administrador</label>
                  <input
                    type="text"
                    disabled
                    value={INITIAL_ADMIN_USERNAME}
                    className="w-full px-3.5 py-2 text-sm font-mono bg-slate-100 border border-slate-300 rounded-lg text-slate-700"
                  />
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Nombre completo del Administrador</label>
                <input
                  type="text"
                  required
                  value={adminFullName}
                  onChange={(e) => setAdminFullName(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Contraseña inicial</label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={adminInitialPw}
                      onChange={(e) => setAdminInitialPw(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="w-full pl-3.5 pr-10 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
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
                  <label className="block text-sm font-medium text-slate-700 mb-1">Confirmar contraseña</label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={adminConfirmPw}
                    onChange={(e) => setAdminConfirmPw(e.target.value)}
                    placeholder="Repite la clave"
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceNextChange}
                  onChange={(e) => setForceNextChange(e.target.checked)}
                />
                <span>Solicitar cambio de contraseña en el siguiente ingreso</span>
              </label>
              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <UserCheck className="w-4 h-4" />
                {submitting ? 'Activando sistema...' : 'Activar administrador e ingresar'}
              </button>
            </form>
          )}

          <div className="mt-6 pt-5 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500">
            <span>
              Gerencia puede usar Google o correo real; trabajadores ingresan con usuario corto.
            </span>
            <button
              type="button"
              onClick={() => {
                clearAuthError();
                setPwFormError(null);
                setInfoMessage(null);
                setPanelMode((prev) => (prev === 'bootstrap' ? 'login' : 'bootstrap'));
              }}
              className="font-medium text-slate-700 hover:text-slate-900 underline shrink-0 cursor-pointer text-left"
            >
              {panelMode === 'bootstrap' ? 'Volver al inicio de sesión' : 'Primer ingreso: Activar Administrador'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
