import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LifeBuoy,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  UserCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  LOGIN_APPEARANCE_CACHE_KEY,
  LOGIN_APPEARANCE_UPDATED_EVENT,
  forgetRememberedLoginUser,
  formatLoginWelcomeMessage,
  readLoginAppearanceCache,
  readLoginTerminalMeta,
  readRememberedLoginUsers,
  resolveLoginImage,
  type LoginAppearanceSettings,
  type LoginTerminalMeta,
  type RememberedLoginUser,
} from '../lib/loginAppearance.ts';
import { AnimatedWelcomeText } from './AnimatedWelcomeText.tsx';
import { subscribePublicLoginBranding } from '../services/erpStage5Service.ts';

type AuthPanelMode = 'login' | 'reset';

export function LoginView() {
  const {
    firebaseUser,
    profile,
    screenState,
    authError,
    clearAuthError,
    loginWithUsernamePassword,
    requestPasswordReset,
    resendVerificationEmail,
    refreshAuthSession,
    completeMandatoryPasswordChange,
    logout,
  } = useAuth();

  const [loginAppearance, setLoginAppearance] = useState<LoginAppearanceSettings>(() =>
    readLoginAppearanceCache()
  );
  const [imageLoadErrorSrc, setImageLoadErrorSrc] = useState<string | null>(null);

  const [panelMode, setPanelMode] = useState<AuthPanelMode>('login');
  const [rememberedUsers, setRememberedUsers] = useState<RememberedLoginUser[]>(() =>
    readRememberedLoginUsers()
  );
  const [terminalMeta, setTerminalMeta] = useState<LoginTerminalMeta | null>(() =>
    readLoginTerminalMeta()
  );
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [identifier, setIdentifier] = useState(() => readRememberedLoginUsers()[0]?.identifier || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockActive, setCapsLockActive] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [shakeOnError, setShakeOnError] = useState(false);

  const usernameInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  // Estado de cambio obligatorio de contraseña
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwFormError, setPwFormError] = useState<string | null>(null);

  useEffect(() => {
    const refreshAppearance = () => {
      setLoginAppearance(readLoginAppearanceCache());
      setTerminalMeta(readLoginTerminalMeta());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOGIN_APPEARANCE_CACHE_KEY || e.key === null) {
        refreshAppearance();
      }
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener(LOGIN_APPEARANCE_UPDATED_EVENT, refreshAppearance);
    window.addEventListener('storage', onStorage);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const unsubPublicBranding = subscribePublicLoginBranding((remoteAppearance) => {
      setLoginAppearance(remoteAppearance);
    });
    return () => {
      unsubPublicBranding();
      window.removeEventListener(LOGIN_APPEARANCE_UPDATED_EVENT, refreshAppearance);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!authError && !pwFormError) return;
    setShakeOnError(true);
    const timer = window.setTimeout(() => setShakeOnError(false), 380);
    return () => window.clearTimeout(timer);
  }, [authError, pwFormError]);

  const handlePasswordKeyEvent = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockActive(e.getModifierState('CapsLock'));
    }
  };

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
      setRememberedUsers(readRememberedLoginUsers());
    } catch {
      // Manejado en AuthContext
    } finally {
      setSubmitting(false);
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
        ? `La credencial (${firebaseUser.email || 'sin correo'}) no tiene un perfil activo asignado en la base de datos. Solicita al Administrador General que registre o habilite tu usuario en Personal.`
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

  const resolvedWelcomeMessage = formatLoginWelcomeMessage(
    loginAppearance.loginWelcomeText,
    loginAppearance.loginWelcomeDynamicGreeting
  );

  const renderWelcomeMessage = (variant: 'light_card' | 'split_panel' | 'dark_card') => {
    if (!loginAppearance.loginWelcomeEnabled || panelMode !== 'login') return null;
    return (
      <AnimatedWelcomeText
        text={resolvedWelcomeMessage}
        animation={loginAppearance.loginWelcomeAnimation}
        variant={variant}
        replayKey={`${design}-${loginAppearance.loginWelcomeAnimation}-${resolvedWelcomeMessage}`}
        className={variant === 'split_panel' ? 'mb-2.5' : 'mt-1.5'}
      />
    );
  };

  const renderStatusAndSupportFooter = () => (
    <div
      className={`mt-5 pt-4 border-t space-y-2 ${
        isDarkDesign ? 'border-white/10' : 'border-slate-200/80'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span
          className={`inline-flex items-center gap-1.5 font-medium truncate max-w-[230px] ${
            isDarkDesign ? 'text-slate-300' : 'text-slate-600'
          }`}
          title={
            terminalMeta
              ? `${terminalMeta.branchCode}${terminalMeta.branchName ? ` · ${terminalMeta.branchName}` : ''}`
              : 'Terminal comercial'
          }
        >
          <Building2
            className={`w-3.5 h-3.5 shrink-0 ${
              isDarkDesign ? 'text-emerald-300' : 'text-slate-500'
            }`}
          />
          <span className="truncate">
            {terminalMeta
              ? `Sede: ${terminalMeta.branchCode}${terminalMeta.branchName ? ` · ${terminalMeta.branchName}` : ''}`
              : 'Terminal listo para turno'}
          </span>
        </span>

        <span
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-medium border ${
            isOnline
              ? isDarkDesign
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : isDarkDesign
                ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                : 'bg-amber-50 border-amber-200 text-amber-700'
          }`}
        >
          {isOnline ? (
            <>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <Wifi className="w-3 h-3" />
              <span>En línea</span>
            </>
          ) : (
            <>
              <WifiOff className="w-3 h-3" />
              <span>Sin conexión</span>
            </>
          )}
        </span>
      </div>

      {loginAppearance.loginSupportText && (
        <p
          className={`flex items-center justify-center gap-1.5 text-[11px] text-center ${
            isDarkDesign ? 'text-slate-400' : 'text-slate-500'
          }`}
        >
          <LifeBuoy className="w-3 h-3 shrink-0 opacity-75" />
          <span className="truncate">{loginAppearance.loginSupportText}</span>
        </p>
      )}
    </div>
  );

  const renderFormBody = () => (
    <>
      <div className={design === 'split_photo' ? 'mb-6' : 'mb-6 text-center'}>
        {design === 'split_photo' && renderWelcomeMessage('split_panel')}
        <h2
          className={`text-xl font-semibold tracking-tight ${
            isDarkDesign ? '!text-white' : 'text-slate-900'
          }`}
        >
          {panelMode === 'reset' ? 'Recuperar contraseña' : 'Iniciar sesión'}
        </h2>
        {panelMode === 'reset' && (
          <p className={`mt-1 text-xs ${isDarkDesign ? 'text-slate-400' : 'text-slate-500'}`}>
            Ingresa tu correo registrado para recibir un enlace de restablecimiento o creación de contraseña.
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
          {rememberedUsers.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span
                  className={`text-[11px] font-medium inline-flex items-center gap-1 ${
                    isDarkDesign ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  <UserCheck className="w-3 h-3" />
                  Acceso rápido en este equipo
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {rememberedUsers.map((recent) => {
                  const isSelected =
                    identifier.trim().toLowerCase() === recent.identifier.toLowerCase();
                  return (
                    <div
                      key={recent.identifier}
                      className={`inline-flex items-center rounded-lg border text-[11px] transition-colors ${
                        isSelected
                          ? isDarkDesign
                            ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                            : 'bg-slate-900 border-slate-900 text-white'
                          : isDarkDesign
                            ? 'bg-slate-950/60 border-slate-700/80 text-slate-300 hover:border-slate-500'
                            : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          clearAuthError();
                          setIdentifier(recent.identifier);
                          setPassword('');
                          window.setTimeout(() => passwordInputRef.current?.focus(), 20);
                        }}
                        className="px-2.5 py-1 font-medium cursor-pointer truncate max-w-[165px]"
                        title={
                          recent.fullName
                            ? `${recent.fullName}${recent.roleName ? ` (${recent.roleName})` : ''}`
                            : recent.identifier
                        }
                      >
                        {recent.fullName
                          ? `${recent.fullName.split(' ')[0]} · ${recent.identifier}`
                          : recent.identifier}
                      </button>
                      <button
                        type="button"
                        aria-label={`Olvidar ${recent.identifier} de este equipo`}
                        onClick={() => {
                          const remaining = forgetRememberedLoginUser(recent.identifier);
                          setRememberedUsers(remaining);
                          if (isSelected) {
                            setIdentifier(remaining[0]?.identifier || '');
                            setPassword('');
                          }
                        }}
                        className="pr-1.5 pl-0.5 py-1 opacity-65 hover:opacity-100 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-username" className={labelClass}>
                Usuario o correo
              </label>
              <div className="relative">
                <input
                  ref={usernameInputRef}
                  id="login-username"
                  type="text"
                  required
                  autoFocus={!identifier}
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Ej. jose01 o correo@empresa.com"
                  className={`${inputClass} font-mono ${identifier ? 'pr-9' : ''}`}
                />
                {identifier && (
                  <button
                    type="button"
                    onClick={() => {
                      setIdentifier('');
                      setPassword('');
                      usernameInputRef.current?.focus();
                    }}
                    title="Cambiar de usuario"
                    aria-label="Cambiar de usuario"
                    className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1 cursor-pointer ${
                      isDarkDesign
                        ? 'text-slate-400 hover:text-slate-200'
                        : 'text-slate-400 hover:text-slate-700'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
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
                  ref={passwordInputRef}
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoFocus={Boolean(identifier)}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={handlePasswordKeyEvent}
                  onKeyUp={handlePasswordKeyEvent}
                  onBlur={() => setCapsLockActive(false)}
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
              {capsLockActive && (
                <p
                  className={`mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium ${
                    isDarkDesign ? 'text-amber-300' : 'text-amber-700'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Bloq Mayús activado</span>
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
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
      {renderStatusAndSupportFooter()}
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
            <div className="erp-logo-sheen-wrap inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-full bg-slate-950/45 backdrop-blur-md border border-white/15 text-xs font-medium text-emerald-300">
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
              <div className="erp-logo-sheen-wrap w-16 h-16 rounded-2xl overflow-hidden ring-2 ring-emerald-400/35 shadow-lg shadow-emerald-950/40 mb-3.5 bg-slate-950">
                <img
                  src={activeImage.src}
                  alt="Importaciones Verónica Valladares"
                  referrerPolicy="no-referrer"
                  onError={() => setImageLoadErrorSrc(activeImage.src)}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="erp-logo-sheen-wrap w-16 h-16 rounded-2xl bg-emerald-500/15 ring-2 ring-emerald-400/35 flex items-center justify-center mb-3.5">
                <Building2 className="w-7 h-7 text-emerald-300" />
              </div>
            )}
            <p className="text-[11px] font-medium tracking-wide text-emerald-300/90">
              Importaciones Verónica Valladares
            </p>
            {renderWelcomeMessage('dark_card')}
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
            <div className="erp-logo-sheen-wrap w-16 h-16 rounded-2xl overflow-hidden shadow-md ring-1 ring-black/10 dark:ring-white/15 mb-3.5 bg-slate-900">
              <img
                src={activeImage.src}
                alt="Importaciones Verónica Valladares"
                referrerPolicy="no-referrer"
                onError={() => setImageLoadErrorSrc(activeImage.src)}
                className="w-full h-full object-cover"
              />
            </div>
          ) : (
            <div className="erp-logo-sheen-wrap w-16 h-16 rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-3.5 shadow-md">
              <Building2 className="w-7 h-7" />
            </div>
          )}
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Importaciones Verónica Valladares
          </p>
          {renderWelcomeMessage('light_card')}
        </div>

        {renderFormBody()}
      </div>
    </div>
  );
}
