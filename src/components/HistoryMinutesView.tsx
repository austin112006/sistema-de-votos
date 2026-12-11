import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import type { ParliamentState } from '../types/parliament';
import {
  formatVoteLabel,
  generateSessionCsv,
  generateSessionMinutesText,
  getMajorityRuleLabel,
} from '../utils/parliamentLogic';

interface HistoryMinutesViewProps {
  state: ParliamentState;
}

function downloadFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const HistoryMinutesView: React.FC<HistoryMinutesViewProps> = ({ state }) => {
  const [expandedId, setExpandedId] = useState<string | null>(
    state.history[0]?.id ?? null
  );
  const [copiedActa, setCopiedActa] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<'log' | 'acta'>('log');

  const minutesText = useMemo(() => generateSessionMinutesText(state), [state]);
  const csvContent = useMemo(() => generateSessionCsv(state), [state]);

  const handleCopyActa = async () => {
    try {
      await navigator.clipboard.writeText(minutesText);
      setCopiedActa(true);
      setTimeout(() => setCopiedActa(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="bg-[#131C30] border border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('log')}
            className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
              activeSubTab === 'log'
                ? 'bg-amber-600 text-slate-950 font-semibold'
                : 'bg-[#1E293B] text-slate-200 hover:bg-slate-700'
            }`}
          >
            Bitácora de Votaciones ({state.history.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('acta')}
            className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
              activeSubTab === 'acta'
                ? 'bg-amber-600 text-slate-950 font-semibold'
                : 'bg-[#1E293B] text-slate-200 hover:bg-slate-700'
            }`}
          >
            Acta Oficial de Sesión
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCopyActa}
            className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 inline-flex items-center gap-2"
          >
            {copiedActa ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copiedActa ? 'Acta copiada' : 'Copiar Acta'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              downloadFile(
                `Acta-${state.session.code}.txt`,
                minutesText,
                'text/plain;charset=utf-8'
              )
            }
            className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 inline-flex items-center gap-2"
          >
            <FileText className="w-4 h-4 text-amber-400" />
            <span>Descargar TXT</span>
          </button>

          <button
            type="button"
            onClick={() =>
              downloadFile(
                `Votaciones-Nominales-${state.session.code}.csv`,
                csvContent,
                'text/csv;charset=utf-8'
              )
            }
            className="min-h-[44px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-slate-950 inline-flex items-center gap-2"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {/* LOG TAB */}
      {activeSubTab === 'log' && (
        <section className="space-y-4">
          {state.history.length === 0 ? (
            <div className="bg-[#131C30] border border-slate-800 rounded-xl p-8 text-center text-sm text-slate-400">
              Aún no hay votaciones cerradas en la bitácora oficial de esta sesión.
            </div>
          ) : (
            state.history.map((h) => {
              const isExpanded = expandedId === h.id;
              const castTotal = Math.max(1, h.favorCount + h.contraCount + h.abstencionCount);
              const favorPct = ((h.favorCount / castTotal) * 100).toFixed(1);
              const contraPct = ((h.contraCount / castTotal) * 100).toFixed(1);
              const abstPct = ((h.abstencionCount / castTotal) * 100).toFixed(1);

              return (
                <article
                  key={h.id}
                  className="bg-[#131C30] border border-slate-800 rounded-xl overflow-hidden"
                >
                  <div className="p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span className="font-semibold text-amber-400">{h.code}</span>
                        <span aria-hidden="true">·</span>
                        <span>Ronda {h.round}</span>
                        <span aria-hidden="true">·</span>
                        <span>{h.motionType}</span>
                        <span aria-hidden="true">·</span>
                        <span>{getMajorityRuleLabel(h.majorityRule)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Cierre {new Date(h.closedAt).toLocaleTimeString('es-ES')}
                        </span>
                      </div>
                      <h2 className="text-base sm:text-lg font-bold text-white">{h.title}</h2>
                      {(h.secret || h.blockItems?.length || h.blockCode) && (
                        <p className="text-xs text-slate-300">
                          {h.secret && 'Voto secreto. '}
                          {h.blockCode && `Aprobado dentro de ${h.blockCode}. `}
                          {h.blockItems?.length ? `Incluye: ${h.blockItems.map((x) => x.code).join(', ')}.` : ''}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-4 text-xs pt-1 tabular-nums">
                        <span className="text-emerald-400 font-semibold">
                          A Favor: {h.favorCount} ({favorPct}%)
                        </span>
                        <span className="text-rose-400 font-semibold">
                          En Contra: {h.contraCount} ({contraPct}%)
                        </span>
                        <span className="text-amber-400 font-semibold">
                          Abstención: {h.abstencionCount} ({abstPct}%)
                        </span>
                        <span className="text-slate-400">
                          Presentes: {h.presentCount}/{h.totalMembers}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div
                        className={`font-condensed text-2xl font-bold px-4 py-1.5 rounded-lg border ${
                          h.result === 'APROBADO'
                            ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-400'
                            : h.result === 'RECHAZADO'
                              ? 'bg-rose-500/15 border-rose-500/50 text-rose-400'
                              : 'bg-amber-500/15 border-amber-500/50 text-amber-400'
                        }`}
                      >
                        {h.result}
                        {!h.declaredAt && (
                          <span className="block font-sans text-xs font-medium text-slate-300">Pendiente de ratificar</span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : h.id)}
                        className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5"
                      >
                        <span>{isExpanded ? 'Ocultar nominal' : 'Ver voto nominal'}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-slate-800 bg-[#0B1120]/60 p-5 overflow-x-auto">
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400">
                            <th className="py-2 pr-3 font-medium">Curul</th>
                            <th className="py-2 px-2 font-medium">Integrante</th>
                            <th className="py-2 px-2 font-medium">Bancada</th>
                            <th className="py-2 px-2 font-medium">Rol</th>
                            <th className="py-2 pl-2 text-right font-medium">Voto Emitido</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {h.nominalVotes.map((nv) => (
                            <tr key={nv.memberId}>
                              <td className="py-2 pr-3 font-condensed text-base font-bold text-slate-200">
                                #{nv.seatNumber}
                              </td>
                              <td className="py-2 px-2 font-medium text-slate-100">
                                {nv.fullName}
                              </td>
                              <td className="py-2 px-2 text-slate-300">
                                <span className="inline-flex items-center gap-1.5">
                                  <span
                                    className="w-2 h-2 rounded-full"
                                    style={{ backgroundColor: nv.factionColor }}
                                  />
                                  {nv.faction}
                                </span>
                              </td>
                              <td className="py-2 px-2 text-slate-400">{nv.role}</td>
                              <td
                                className={`py-2 pl-2 text-right font-semibold ${
                                  nv.attendance === 'absent'
                                    ? 'text-slate-500'
                                    : nv.choice === 'favor'
                                      ? 'text-emerald-400'
                                      : nv.choice === 'contra'
                                        ? 'text-rose-400'
                                        : nv.choice === 'abstencion'
                                          ? 'text-amber-400'
                                          : 'text-slate-400'
                                }`}
                              >
                                {h.secret && nv.attendance === 'present' ? (nv.voted ? 'VOTÓ (SECRETO)' : 'NO VOTÓ') : formatVoteLabel(nv.choice, nv.attendance)}
                                {nv.via === 'mesa' && (
                                  <span className="block text-xs font-normal text-slate-400">registrado por la Mesa</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {/* ACTA TAB */}
      {activeSubTab === 'acta' && (
        <section className="bg-[#131C30] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">Vista Previa del Acta Formal</h2>
              <p className="text-xs text-slate-400">
                Lista para copiar al portapapeles o descargar en formato TXT o CSV nominal.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadFile(
                  `Acta-${state.session.code}.txt`,
                  minutesText,
                  'text/plain;charset=utf-8'
                )
              }
              className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Descargar</span>
            </button>
          </div>
          <pre className="bg-[#0B1120] border border-slate-800 rounded-xl p-4 text-xs text-slate-200 font-mono whitespace-pre-wrap overflow-x-auto leading-relaxed">
            {minutesText}
          </pre>
        </section>
      )}
    </div>
  );
};
