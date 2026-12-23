import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Download, Eye, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { extractReadableError, formatLimaDateTime } from '../lib/firestoreErrors.ts';
import {
  deleteAuditLogsByIds,
  fetchAuditLogsByLimaDate,
  fetchAuditLogsOnce,
} from '../services/erpStage1Service.ts';
import { ERP_MODULES, type AuditLogEntry } from '../types/erp.ts';

function getTodayLimaYmd(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function AuditLogsView() {
  const { profile, can } = useAuth();
  const isAdmin = Boolean(profile?.isSuperAdmin);
  const uid = profile?.uid ?? '';
  const canExport = can('auditoria', 'exportar');

  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [feedback, setFeedback] = useState('');

  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [hasQueriedRecent, setHasQueriedRecent] = useState(false);
  const [moduleFilter, setModuleFilter] = useState('all');
  const [resultFilter, setResultFilter] = useState<'all' | 'success' | 'denied' | 'error'>('all');
  const [selectedLog, setSelectedLog] = useState<AuditLogEntry | null>(null);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Carga bajo demanda: solo consulta Firestore mientras esta pestaña está abierta
  useEffect(() => {
    if (!uid) {
      setLogs([]);
      setLoading(false);
      return;
    }

    setErrorMsg('');
    setLoading(true);
    setConfirmClearOpen(false);

    if (!dateFilter) {
      if (!hasQueriedRecent) {
        setLogs([]);
        setLoading(false);
        return;
      }
      let cancelled = false;
      void fetchAuditLogsOnce(isAdmin, uid, 50)
        .then((items) => {
          if (!cancelled) {
            setLogs(items);
            setLoading(false);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setErrorMsg(extractReadableError(err));
            setLoading(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    void fetchAuditLogsByLimaDate(isAdmin, uid, dateFilter)
      .then((items) => {
        if (!cancelled) {
          setLogs(items);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(extractReadableError(err));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isAdmin, uid, dateFilter, hasQueriedRecent, reloadNonce]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (moduleFilter !== 'all' && entry.module !== moduleFilter) return false;
      if (resultFilter !== 'all' && entry.result !== resultFilter) return false;
      if (!q) return true;
      return (
        entry.actorName.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.entityId.toLowerCase().includes(q)
      );
    });
  }, [logs, moduleFilter, resultFilter, search]);

  const handleExportCsv = () => {
    const headers = [
      'Fecha (Lima)',
      'Usuario',
      'Módulo',
      'Acción',
      'Entidad',
      'ID Entidad',
      'Sede',
      'Caja',
      'Resultado',
      'Resumen',
    ];
    const rows = filtered.map((l) => [
      formatLimaDateTime(l.createdAt),
      l.actorName,
      l.module,
      l.action,
      l.entityType,
      l.entityId,
      l.branchCode,
      l.registerCode,
      l.result,
      l.summary,
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');

    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `auditoria_${dateFilter || new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleConfirmClearDate = async () => {
    if (!isAdmin || !dateFilter || logs.length === 0) return;
    setClearing(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const ids = logs.map((l) => l.id);
      const count = await deleteAuditLogsByIds(ids);
      setLogs([]);
      setConfirmClearOpen(false);
      setFeedback(`Se eliminaron ${count} registro(s) de auditoría del ${dateFilter}.`);
    } catch (err) {
      setErrorMsg(extractReadableError(err));
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Solo acciones críticas y de administración · Consulta bajo demanda
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">Historial de Auditoría</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setDateFilter('');
              setHasQueriedRecent(true);
              setReloadNonce((n) => n + 1);
            }}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            Últimos 50
          </button>
          {dateFilter && (
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
          )}
          {isAdmin && dateFilter && (
            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              disabled={loading || clearing || logs.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpiar fecha ({logs.length})
            </button>
          )}
          {canExport && (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar CSV ({filtered.length})
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-2">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback('')}
            className="text-emerald-700 hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {confirmClearOpen && isAdmin && dateFilter && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-red-900">
            <p className="font-semibold">
              ¿Eliminar los {logs.length} registro(s) de auditoría del {dateFilter}?
            </p>
            <p className="text-red-700 mt-0.5">
              Esta acción borra permanentemente los registros de esa fecha en Firebase. No afecta ventas ni reportes.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={clearing}
              onClick={() => setConfirmClearOpen(false)}
              className="px-3 py-1.5 text-xs font-medium bg-white text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleConfirmClearDate()}
              className="px-3.5 py-1.5 text-xs font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-60 cursor-pointer"
            >
              {clearing ? 'Eliminando...' : 'Sí, limpiar fecha'}
            </button>
          </div>
        </div>
      )}

      {/* Filtros */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-4 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por trabajador, acción o descripción..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
        </div>
        <div className="md:col-span-3 flex items-center gap-1.5">
          <div className="relative flex-1">
            <Calendar className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="date"
              value={dateFilter}
              max={getTodayLimaYmd()}
              onChange={(e) => {
                setFeedback('');
                setDateFilter(e.target.value);
              }}
              title="Filtrar por fecha (hora de Lima)"
              className="w-full pl-8 pr-2.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          {dateFilter && (
            <button
              type="button"
              onClick={() => {
                setFeedback('');
                setDateFilter('');
              }}
              title="Volver a últimos registros"
              className="px-2 py-2 text-slate-500 hover:text-slate-800 bg-white border border-slate-300 rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="md:col-span-3">
          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="all">Todos los módulos</option>
            {ERP_MODULES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-2">
          <select
            value={resultFilter}
            onChange={(e) =>
              setResultFilter(e.target.value as 'all' | 'success' | 'denied' | 'error')
            }
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="all">Todos</option>
            <option value="success">Exitoso</option>
            <option value="denied">Denegado</option>
            <option value="error">Error</option>
          </select>
        </div>
      </div>

      <p className="text-[11px] text-slate-500">
        {dateFilter
          ? `Mostrando registros del ${dateFilter} (hora de Lima).`
          : hasQueriedRecent
            ? `Mostrando los últimos ${isAdmin ? 50 : 40} registros. Selecciona una fecha para consultar o limpiar un día específico.`
            : 'Sin consumo automático: pulsa "Últimos 50" o selecciona una fecha para consultar auditoría.'}
      </p>

      {/* Tabla de eventos */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto max-h-[68vh] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Fecha y hora (Lima)</th>
                <th className="py-3 px-4">Usuario</th>
                <th className="py-3 px-4">Módulo / Operación</th>
                <th className="py-3 px-4">Resumen</th>
                <th className="py-3 px-4">Resultado</th>
                <th className="py-3 px-4 text-right">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    Cargando registros de auditoría...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    No existen registros de auditoría para los filtros seleccionados.
                  </td>
                </tr>
              ) : (
                filtered.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-4 text-xs font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {formatLimaDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{log.actorName}</p>
                      <p className="text-xs font-mono text-slate-400">
                        {log.branchCode} · {log.registerCode}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-xs font-mono font-medium text-slate-800">{log.action}</p>
                      <p className="text-xs text-slate-500">{log.module}</p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-md">{log.summary}</td>
                    <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                      {log.result === 'success' ? (
                        <span className="text-emerald-700">Exitoso</span>
                      ) : log.result === 'denied' ? (
                        <span className="text-amber-700">Denegado</span>
                      ) : (
                        <span className="text-red-700">Error</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedLog(log)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Ver
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal de valores anteriores vs nuevos */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Detalle de evento auditado</h2>
                <p className="text-xs font-mono text-slate-500 mt-0.5">
                  {selectedLog.id} · {formatLimaDateTime(selectedLog.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-slate-500">Actor</span>
                  <p className="font-medium text-slate-900 mt-0.5">{selectedLog.actorName}</p>
                </div>
                <div>
                  <span className="text-slate-500">Entidad afectada</span>
                  <p className="font-mono text-slate-900 mt-0.5">
                    {selectedLog.entityType} / {selectedLog.entityId}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50">
                  <p className="text-xs font-medium text-slate-600 mb-2">Valores anteriores</p>
                  <pre className="text-xs font-mono text-slate-700 overflow-x-auto whitespace-pre-wrap">
                    {JSON.stringify(selectedLog.previousValues ?? {}, null, 2)}
                  </pre>
                </div>
                <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50">
                  <p className="text-xs font-medium text-slate-600 mb-2">Valores nuevos</p>
                  <pre className="text-xs font-mono text-slate-700 overflow-x-auto whitespace-pre-wrap">
                    {JSON.stringify(selectedLog.newValues ?? {}, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
