import React, { useMemo, useState } from 'react';
import { Download, Eye, Search, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { formatLimaDateTime } from '../lib/firestoreErrors.ts';
import { ERP_MODULES, type AuditLogEntry } from '../types/erp.ts';

interface AuditLogsViewProps {
  logs: AuditLogEntry[];
}

export function AuditLogsView({ logs }: AuditLogsViewProps) {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [resultFilter, setResultFilter] = useState<'all' | 'success' | 'denied' | 'error'>('all');
  const [selectedLog, setSelectedLog] = useState<AuditLogEntry | null>(null);

  const canExport = can('auditoria', 'exportar');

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
    const headers = ['Fecha (Lima)', 'Usuario', 'Módulo', 'Acción', 'Entidad', 'ID Entidad', 'Sede', 'Caja', 'Resultado', 'Resumen'];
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
    link.download = `auditoria_veronica_valladares_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Registro Inalterable de Operaciones Críticas</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">Historial de Auditoría</h1>
        </div>
        {canExport && (
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            Exportar CSV ({filtered.length})
          </button>
        )}
      </div>

      {/* Filtros */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por trabajador, acción o descripción..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
        </div>
        <div className="md:col-span-4">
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
        <div className="md:col-span-3">
          <select
            value={resultFilter}
            onChange={(e) => setResultFilter(e.target.value as 'all' | 'success' | 'denied' | 'error')}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="all">Todos los resultados</option>
            <option value="success">Exitoso</option>
            <option value="denied">Denegado</option>
            <option value="error">Error</option>
          </select>
        </div>
      </div>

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
              {filtered.length === 0 ? (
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
