import React, { useState } from 'react';
import { Monitor, ShieldOff, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { extractReadableError, formatLimaDateTime } from '../lib/firestoreErrors.ts';
import { revokeUserSessionByAdmin } from '../services/erpStage1Service.ts';
import type { UserSession } from '../types/erp.ts';

interface SessionsViewProps {
  sessions: UserSession[];
}

export function SessionsView({ sessions }: SessionsViewProps) {
  const { profile, sessionId: currentSessionId, can } = useAuth();
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'revoked' | 'ended'>('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const canRevoke = can('usuarios_roles', 'desactivar') || Boolean(profile?.isSuperAdmin);

  const filtered = sessions.filter((s) => filterStatus === 'all' || s.status === filterStatus);

  const handleRevoke = async (session: UserSession) => {
    if (!profile) return;
    setRevokingId(session.id);
    setFeedback(null);
    try {
      await revokeUserSessionByAdmin({
        actorUid: profile.uid,
        actorName: profile.fullName,
        session,
      });
      setFeedback({
        type: 'success',
        text: `Sesión de ${session.userFullName} revocada. El terminal cerrará acceso automáticamente.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: extractReadableError(err) });
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Supervisión de Terminales Conectadas</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">Sesiones Activas e Historial</h1>
        </div>
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {(
            [
              { id: 'all', label: 'Todas' },
              { id: 'active', label: 'Activas' },
              { id: 'revoked', label: 'Revocadas' },
              { id: 'ended', label: 'Cerradas' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterStatus(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                filterStatus === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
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

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Trabajador</th>
                <th className="py-3 px-4">Dispositivo</th>
                <th className="py-3 px-4">Inicio (America/Lima)</th>
                <th className="py-3 px-4">Estado</th>
                <th className="py-3 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                    No hay sesiones registradas para este filtro.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const isCurrent = s.id === currentSessionId;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">
                          {s.userFullName}
                          {isCurrent && <span className="ml-2 text-xs text-slate-500 font-normal">(Esta sesión)</span>}
                        </p>
                        <p className="text-xs text-slate-500">{s.roleName}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        <span className="inline-flex items-center gap-1.5">
                          <Monitor className="w-3.5 h-3.5 text-slate-400" />
                          {s.deviceLabel}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-600 tabular-nums">
                        {formatLimaDateTime(s.startedAt)}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        {s.status === 'active' ? (
                          <span className="text-emerald-700">Activa</span>
                        ) : s.status === 'revoked' ? (
                          <span className="text-red-700">Revocada</span>
                        ) : (
                          <span className="text-slate-500">Finalizada</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {s.status === 'active' && canRevoke && !isCurrent && (
                          <button
                            type="button"
                            disabled={revokingId === s.id}
                            onClick={() => void handleRevoke(s)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-60 cursor-pointer"
                          >
                            <ShieldOff className="w-3.5 h-3.5" />
                            {revokingId === s.id ? 'Cerrando...' : 'Revocar sesión'}
                          </button>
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
    </div>
  );
}
