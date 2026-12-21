import React from 'react';
import { Moon, Play } from 'lucide-react';

interface SleepOverlayProps {
  open: boolean;
  mode: 'pos' | 'admin';
  timeoutMinutes: number;
  userName?: string;
  onResume: () => void;
}

export function SleepOverlay({
  open,
  mode,
  timeoutMinutes,
  userName,
  onResume,
}: SleepOverlayProps) {
  if (!open) return null;

  const isPos = mode === 'pos';

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={isPos ? 'Caja en modo espera' : 'Sesión en modo espera'}
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl max-w-sm w-full p-6 text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800/70 flex items-center justify-center mx-auto text-indigo-600 dark:text-indigo-300">
          <Moon className="w-7 h-7" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            {isPos ? 'Terminal en espera' : 'Sistema en modo espera'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {userName ? `${userName} · ` : ''}Sin actividad durante {timeoutMinutes} min
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300 pt-1 leading-relaxed">
            {isPos
              ? 'La sincronización en tiempo real se pausó para optimizar el rendimiento. Tu turno y tu carrito siguen intactos.'
              : 'La sincronización en tiempo real se pausó para optimizar el rendimiento. Tu sesión y tu trabajo siguen intactos.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onResume}
          className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-sm transition-colors cursor-pointer"
        >
          <Play className="w-4 h-4 fill-current" />
          Reanudar
        </button>
      </div>
    </div>
  );
}
