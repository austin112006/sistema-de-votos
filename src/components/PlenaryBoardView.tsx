import React, { useMemo } from 'react';
import { Check, Minus, ShieldCheck, ShieldAlert, X } from 'lucide-react';
import type { Member, Motion, ParliamentState, VoteChoice } from '../types/parliament';
import { calculateQuorum, getMajorityRuleLabel, resolveTally } from '../utils/parliamentLogic';
import { HemicycleSvg } from './HemicycleSvg';
import { MajorityBar } from './MajorityBar';
import { PublicMessage, QuorumAlert, RecessBanner, SpeakerBanner, TestStripe, type ServerNow } from './SessionWidgets';

interface PlenaryBoardViewProps {
  state: ParliamentState;
  remainingSeconds: number | null;
  interactiveVoting?: boolean;
  onCastSeatVote?: (memberId: string, choice: VoteChoice | null) => void;
  serverNow: ServerNow;
  muted?: boolean;
}

export const PlenaryBoardView: React.FC<PlenaryBoardViewProps> = ({
  state,
  remainingSeconds,
  interactiveVoting = false,
  onCastSeatVote,
  serverNow,
  muted,
}) => {
  const activeMotion: Motion | null = useMemo(() => {
    if (!state.session.activeMotionId) return null;
    return state.motions.find((m) => m.id === state.session.activeMotionId) ?? null;
  }, [state.motions, state.session.activeMotionId]);

  const quorum = useMemo(
    () => calculateQuorum(state.members, state.session.quorumRequired),
    [state.members, state.session.quorumRequired]
  );

  const tally = useMemo(
    () => (activeMotion ? resolveTally(activeMotion, state) : null),
    [activeMotion, state]
  );

  const factionStats = useMemo(() => {
    const groups = new Map<
      string,
      {
        faction: string;
        color: string;
        total: number;
        present: number;
        favor: number;
        contra: number;
        abstencion: number;
        unvoted: number;
      }
    >();

    const voteByMember = new Map<string, VoteChoice | null>();
    if (activeMotion) {
      for (const v of state.votes) {
        if (v.motionId === activeMotion.id && v.round === activeMotion.round) {
          voteByMember.set(v.memberId, v.choice);
        }
      }
    }

    for (const m of state.members) {
      let g = groups.get(m.faction);
      if (!g) {
        g = {
          faction: m.faction,
          color: m.factionColor,
          total: 0,
          present: 0,
          favor: 0,
          contra: 0,
          abstencion: 0,
          unvoted: 0,
        };
        groups.set(m.faction, g);
      }
      g.total++;
      if (m.attendance === 'present') {
        g.present++;
        const ch = voteByMember.get(m.id);
        if (ch === 'favor') g.favor++;
        else if (ch === 'contra') g.contra++;
        else if (ch === 'abstencion') g.abstencion++;
        else g.unvoted++;
      }
    }

    return Array.from(groups.values());
  }, [state.members, state.votes, activeMotion]);

  const voteMap = useMemo(() => {
    const map = new Map<string, VoteChoice | null>();
    if (!activeMotion) return map;
    for (const v of state.votes) {
      if (v.motionId === activeMotion.id && v.round === activeMotion.round) {
        map.set(v.memberId, v.choice);
      }
    }
    return map;
  }, [state.votes, activeMotion]);

  const sortedMembers: Member[] = useMemo(
    () => [...state.members].sort((a, b) => a.seatNumber - b.seatNumber),
    [state.members]
  );

  const voting = activeMotion?.status === 'open';
  return (
    <div className="space-y-6">
      <TestStripe state={state} />
      <QuorumAlert state={state} />
      <RecessBanner session={state.session} serverNow={serverNow} big />
      <PublicMessage messages={state.messages} />
      {/* Durante una votación, la votación ocupa el lugar principal. */}
      {!voting && <SpeakerBanner state={state} serverNow={serverNow} big muted={muted} />}
      {/* Top plenary header strip */}
      <section className="bg-[#131C30] border border-slate-800 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className="text-amber-400 font-semibold">{state.session.code}</span>
              <span aria-hidden="true">·</span>
              <span>{state.session.chamberName}</span>
              {activeMotion && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-200 font-medium">{activeMotion.code}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeMotion.motionType}</span>
                  <span aria-hidden="true">·</span>
                  <span>Ronda {activeMotion.round}</span>
                  <span aria-hidden="true">·</span>
                  <span>{getMajorityRuleLabel(activeMotion.majorityRule)}</span>
                </>
              )}
            </div>

            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight text-balance">
              {activeMotion ? activeMotion.title : state.session.title}
            </h1>
            {activeMotion ? (
              activeMotion.description && (
                <p className="text-sm text-slate-300 leading-relaxed max-w-2xl">
                  {activeMotion.description}
                </p>
              )
            ) : (
              <p className="text-sm text-amber-300/90 leading-relaxed max-w-2xl">
                Mesa libre — En espera de que la Presidencia someta la siguiente iniciativa a consideración del Pleno.
              </p>
            )}
          </div>

          {/* Quorum & Session State summary */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-4 shrink-0 border-t lg:border-t-0 pt-3 lg:pt-0 border-slate-800">
            <div className="bg-[#1E293B] border border-slate-700/70 rounded-lg px-4 py-2.5 min-w-[168px]">
              <div className="flex items-center gap-1.5 text-xs text-slate-300">
                {quorum.hasQuorum ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span>{quorum.hasQuorum ? 'Quórum Válido' : 'Sin Quórum'}</span>
              </div>
              <div className="font-condensed text-2xl font-bold text-white mt-0.5">
                {quorum.presentCount}{' '}
                <span className="text-slate-400 text-lg font-medium">/ {quorum.totalMembers} presentes</span>
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                Mínimo estructural: {quorum.quorumRequired} curules
              </div>
            </div>

            {activeMotion && (
              <div className="bg-[#1E293B] border border-slate-700/70 rounded-lg px-4 py-2.5 min-w-[152px]">
                <div className="text-xs text-slate-400">Estado de Votación</div>
                <div
                  className={`font-condensed text-2xl font-bold mt-0.5 ${
                    activeMotion.status === 'open'
                      ? 'text-emerald-400'
                      : activeMotion.declaredResult === 'APROBADO'
                        ? 'text-emerald-400'
                        : activeMotion.declaredResult === 'RECHAZADO'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                  }`}
                >
                  {activeMotion.status === 'open'
                    ? 'ABIERTA'
                    : activeMotion.status === 'closed'
                      ? 'CERRADA'
                      : activeMotion.status === 'declared'
                        ? activeMotion.declaredResult ?? 'DECLARADA'
                        : 'PENDIENTE'}
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  {tally ? `${tally.castCount} de ${tally.presentCount} votos emitidos` : 'En espera'}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Main Plenary Canvas: Hemicycle + Majority Bar */}
      <section className="bg-[#131C30] border border-slate-800 rounded-xl p-5 sm:p-6 space-y-6">
        <HemicycleSvg
          members={state.members}
          activeMotion={activeMotion}
          votes={state.votes}
          tally={tally}
          remainingSeconds={remainingSeconds}
          interactiveVoting={interactiveVoting}
          onCastSeatVote={onCastSeatVote}
        />

        {tally && !(activeMotion?.secret && activeMotion.status === 'open') && (
          <div className="border-t border-slate-800 pt-5">
            <MajorityBar tally={tally} />
          </div>
        )}
      </section>

      {/* Faction summary & live roll grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Faction Breakdown */}
        <section className="lg:col-span-5 bg-[#131C30] border border-slate-800 rounded-xl p-5">
          <h2 className="text-base font-semibold text-white mb-4">Desglose por Bancada</h2>
          {factionStats.length === 0 ? (
            <p className="text-sm text-slate-400">No hay bancadas registradas.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-xs text-slate-400">
                    <th className="py-2 pr-3 font-medium">Bancada</th>
                    <th className="py-2 px-2 text-right font-medium">Pres.</th>
                    <th className="py-2 px-2 text-right font-medium text-emerald-400">Favor</th>
                    <th className="py-2 px-2 text-right font-medium text-rose-400">Contra</th>
                    <th className="py-2 pl-2 text-right font-medium text-amber-400">Abst.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {factionStats.map((g) => (
                    <tr key={g.faction} className="hover:bg-slate-800/30">
                      <td className="py-2.5 pr-3 font-medium text-slate-100">
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: g.color }}
                          />
                          <span className="truncate max-w-[150px]">{g.faction}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-slate-300">
                        {g.present}/{g.total}
                      </td>
                      <td className="py-2.5 px-2 text-right font-condensed text-lg font-bold text-emerald-400">
                        {g.favor}
                      </td>
                      <td className="py-2.5 px-2 text-right font-condensed text-lg font-bold text-rose-400">
                        {g.contra}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-condensed text-lg font-bold text-amber-400">
                        {g.abstencion}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Live Seat Grid */}
        <section className="lg:col-span-7 bg-[#131C30] border border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-base font-semibold text-white">Tablero Nominal de Curules</h2>
            <span className="text-xs text-slate-400 tabular-nums">
              {state.members.filter((m) => m.connected && m.attendance === 'present').length} teléfonos conectados
            </span>
          </div>
          {sortedMembers.length === 0 ? (
            <p className="text-sm text-slate-400">Agrega miembros desde la Consola de Presidencia.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {sortedMembers.map((m) => {
                const isAbsent = m.attendance === 'absent';
                const ch = !isAbsent ? voteMap.get(m.id) : undefined;
                return (
                  <div
                    key={m.id}
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border ${
                      isAbsent
                        ? 'bg-[#0B1120]/60 border-dashed border-slate-700/70 opacity-60'
                        : 'bg-[#1E293B]/60 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-8 h-8 rounded-full flex items-center justify-center font-condensed font-bold text-sm shrink-0 border-2 relative"
                        style={{
                          borderColor: m.factionColor,
                          backgroundColor:
                            ch === 'favor'
                              ? '#10B981'
                              : ch === 'contra'
                                ? '#DC2645'
                                : ch === 'abstencion'
                                  ? '#FBBF24'
                                  : '#0B1120',
                          color:
                            ch === 'favor' || ch === 'abstencion' ? '#0B1120' : '#F8FAFC',
                        }}
                      >
                        {m.seatNumber}
                        {m.connected && !isAbsent && (
                          <span
                            title="Teléfono conectado"
                            className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#10B981] ring-2 ring-[#131C30]"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-100 truncate">
                          {m.fullName}
                        </div>
                        <div className="text-xs text-slate-400 truncate">
                          {m.faction} · {m.role}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-xs font-semibold flex items-center gap-1">
                      {isAbsent ? (
                        <span className="text-slate-400">Ausente</span>
                      ) : ch === 'favor' ? (
                        <span className="text-emerald-400 inline-flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" /> Favor
                        </span>
                      ) : ch === 'contra' ? (
                        <span className="text-rose-400 inline-flex items-center gap-1">
                          <X className="w-3.5 h-3.5" /> Contra
                        </span>
                      ) : ch === 'abstencion' ? (
                        <span className="text-amber-400 inline-flex items-center gap-1">
                          <Minus className="w-3.5 h-3.5" /> Abst.
                        </span>
                      ) : (
                        <span className="text-slate-500">Pendiente</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
      {voting && <SpeakerBanner state={state} serverNow={serverNow} muted={muted} />}
    </div>
  );
};
