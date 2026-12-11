import React, { useMemo, useState } from 'react';
import type { Member, Motion, ResolutionResult, VoteChoice, VoteRecord } from '../types/parliament';
import type { TallyStats } from '../utils/parliamentLogic';

interface HemicycleSvgProps {
  members: Member[];
  activeMotion: Motion | null;
  votes: VoteRecord[];
  tally: TallyStats | null;
  remainingSeconds: number | null;
  interactiveVoting?: boolean;
  onCastSeatVote?: (memberId: string, choice: VoteChoice | null) => void;
}

interface SeatPosition {
  x: number;
  y: number;
  angle: number;
  radius: number;
}

function getRowCount(total: number): number {
  if (total <= 8) return 1;
  if (total <= 20) return 2;
  if (total <= 36) return 3;
  if (total <= 54) return 4;
  if (total <= 76) return 5;
  if (total <= 102) return 6;
  if (total <= 132) return 7;
  if (total <= 166) return 8;
  if (total <= 205) return 9;
  return 10;
}

function formatTimerDisplay(seconds: number | null): string {
  if (seconds === null) return 'LIBRE';
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const HemicycleSvg: React.FC<HemicycleSvgProps> = ({
  members,
  activeMotion,
  votes,
  tally,
  remainingSeconds,
  interactiveVoting = false,
  onCastSeatVote,
}) => {
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);

  // Group members by faction (preserving faction encounter order), then seatNumber
  const groupedMembers = useMemo(() => {
    const factionOrder: string[] = [];
    for (const m of [...members].sort((a, b) => a.seatNumber - b.seatNumber)) {
      if (!factionOrder.includes(m.faction)) {
        factionOrder.push(m.faction);
      }
    }
    return [...members].sort((a, b) => {
      const fa = factionOrder.indexOf(a.faction);
      const fb = factionOrder.indexOf(b.faction);
      if (fa !== fb) return fa - fb;
      return a.seatNumber - b.seatNumber;
    });
  }, [members]);

  const voteMap = useMemo(() => {
    const map = new Map<string, VoteChoice | null>();
    if (!activeMotion) return map;
    for (const v of votes) {
      if (v.motionId === activeMotion.id && v.round === activeMotion.round) {
        map.set(v.memberId, v.choice);
      }
    }
    return map;
  }, [votes, activeMotion]);

  const { seats, seatRadius, rowsCount } = useMemo(() => {
    const total = groupedMembers.length;
    if (total === 0) {
      return { seats: [] as Array<{ member: Member; pos: SeatPosition }>, seatRadius: 18, rowsCount: 1 };
    }

    const rows = getRowCount(total);
    const cx = 400;
    const cy = 370;
    const innerR = rows === 1 ? 215 : rows === 2 ? 195 : Math.max(135, 220 - rows * 12);
    const outerR = 325;
    const stepR = rows > 1 ? (outerR - innerR) / (rows - 1) : 0;

    // Distribute seats across rows proportionally to arc radius
    const radii = Array.from({ length: rows }, (_, i) => innerR + i * stepR);
    const radiusSum = radii.reduce((acc, r) => acc + r, 0);
    const counts = radii.map((r) => Math.max(1, Math.round((r / radiusSum) * total)));

    let diff = counts.reduce((acc, c) => acc + c, 0) - total;
    let idx = rows - 1;
    while (diff !== 0) {
      if (diff > 0 && counts[idx] > 1) {
        counts[idx]--;
        diff--;
      } else if (diff < 0) {
        counts[idx]++;
        diff++;
      }
      idx = idx === 0 ? rows - 1 : idx - 1;
    }

    const allSlots: SeatPosition[] = [];
    const startAngle = Math.PI * 0.96; // Left end (172.8 deg)
    const endAngle = Math.PI * 0.04; // Right end (7.2 deg)

    for (let rIdx = 0; rIdx < rows; rIdx++) {
      const n = counts[rIdx];
      const radius = radii[rIdx];
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0.5 : i / (n - 1);
        const angle = startAngle - t * (startAngle - endAngle);
        const x = cx + radius * Math.cos(angle);
        const y = cy - radius * Math.sin(angle);
        allSlots.push({ x, y, angle, radius });
      }
    }

    // Sort slots by angle descending (left -> right) then inner -> outer so factions form radial wedges
    allSlots.sort((a, b) => {
      const angleDiff = b.angle - a.angle;
      if (Math.abs(angleDiff) > 0.001) return angleDiff;
      return a.radius - b.radius;
    });

    const computedRadius = Math.max(
      9,
      Math.min(22, Math.floor(Math.min(240 / Math.max(total, 1) + 7, (stepR || 48) * 0.39)))
    );

    const assigned = groupedMembers.map((member, i) => ({
      member,
      pos: allSlots[i],
    }));

    return { seats: assigned, seatRadius: computedRadius, rowsCount: rows };
  }, [groupedMembers]);

  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) ?? null,
    [members, selectedMemberId]
  );

  const cycleChoice = (current: VoteChoice | undefined): VoteChoice | null => {
    if (!current) return 'favor';
    if (current === 'favor') return 'contra';
    if (current === 'contra') return 'abstencion';
    return null;
  };

  const handleSeatClick = (member: Member) => {
    setSelectedMemberId(member.id);
    if (
      interactiveVoting &&
      onCastSeatVote &&
      activeMotion?.status === 'open' &&
      member.attendance === 'present'
    ) {
      const current = voteMap.get(member.id);
      onCastSeatVote(member.id, cycleChoice(current ?? undefined));
    }
  };

  const resultLabel: ResolutionResult | null =
    activeMotion?.declaredResult ??
    (activeMotion?.status === 'closed' && tally ? tally.computedResult : null);

  return (
    <div className="w-full flex flex-col items-center">
      <div className="relative w-full max-w-[780px]">
        <svg
          viewBox="0 0 800 415"
          className="w-full h-auto select-none overflow-visible"
          role="img"
          aria-label={`Hemiciclo parlamentario con ${members.length} curules en ${rowsCount} filas`}
        >
          {/* Subtle architectural chamber arc lines */}
          <path
            d="M 55 370 A 345 345 0 0 1 745 370"
            fill="none"
            stroke="#1E293B"
            strokeWidth="1.5"
          />
          <path
            d="M 155 370 A 245 245 0 0 1 645 370"
            fill="none"
            stroke="#1E293B"
            strokeWidth="1"
            strokeDasharray="4 6"
          />
          <line x1="40" y1="372" x2="760" y2="372" stroke="#1E293B" strokeWidth="1" />

          {/* Center Podium Display (Tally / Timer / Result) */}
          <g transform="translate(400, 315)">
            {activeMotion ? (
              <>
                {resultLabel ? (
                  <>
                    <rect
                      x="-102"
                      y="-54"
                      width="204"
                      height="42"
                      rx="6"
                      fill={
                        resultLabel === 'APROBADO'
                          ? 'rgba(16, 185, 129, 0.16)'
                          : resultLabel === 'RECHAZADO'
                            ? 'rgba(220, 38, 69, 0.18)'
                            : 'rgba(251, 191, 36, 0.16)'
                      }
                      stroke={
                        resultLabel === 'APROBADO'
                          ? '#10B981'
                          : resultLabel === 'RECHAZADO'
                            ? '#DC2645'
                            : '#FBBF24'
                      }
                      strokeWidth="1.5"
                    />
                    <text
                      x="0"
                      y="-26"
                      textAnchor="middle"
                      fill={
                        resultLabel === 'APROBADO'
                          ? '#34D399'
                          : resultLabel === 'RECHAZADO'
                            ? '#FB7185'
                            : '#FBBF24'
                      }
                      className="font-condensed"
                      fontSize="24"
                      fontWeight="700"
                      letterSpacing="2"
                    >
                      {resultLabel}
                    </text>
                  </>
                ) : (
                  <>
                    <text
                      x="0"
                      y="-56"
                      textAnchor="middle"
                      fill="#94A3B8"
                      fontSize="11"
                      fontWeight="600"
                      letterSpacing="1.5"
                    >
                      {activeMotion.status === 'open' ? 'TIEMPO RESTANTE' : 'EN MESA'}
                    </text>
                    <text
                      x="0"
                      y="-20"
                      textAnchor="middle"
                      fill={
                        remainingSeconds !== null && remainingSeconds <= 5 && activeMotion.status === 'open'
                          ? '#FB7185'
                          : '#FBBF24'
                      }
                      className="font-condensed"
                      fontSize="38"
                      fontWeight="700"
                    >
                      {activeMotion.status === 'open'
                        ? formatTimerDisplay(remainingSeconds)
                        : 'LISTA'}
                    </text>
                  </>
                )}

                {tally && activeMotion.secret && activeMotion.status === 'open' && (
                  <g transform="translate(0, 18)">
                    <text x="0" y="0" textAnchor="middle" fill="#E2E8F0" className="font-condensed" fontSize="24" fontWeight="700">
                      {tally.castCount} / {tally.presentCount}
                    </text>
                    <text x="0" y="16" textAnchor="middle" fill="#94A3B8" fontSize="10" fontWeight="600">
                      VOTO SECRETO · EMITIDOS
                    </text>
                  </g>
                )}
                {tally && !(activeMotion.secret && activeMotion.status === 'open') && (
                  <g transform="translate(0, 18)">
                    <text x="-68" y="0" textAnchor="middle" fill="#10B981" className="font-condensed" fontSize="24" fontWeight="700">
                      {tally.favorCount}
                    </text>
                    <text x="-68" y="16" textAnchor="middle" fill="#94A3B8" fontSize="10" fontWeight="600">
                      A FAVOR
                    </text>

                    <text x="0" y="0" textAnchor="middle" fill="#DC2645" className="font-condensed" fontSize="24" fontWeight="700">
                      {tally.contraCount}
                    </text>
                    <text x="0" y="16" textAnchor="middle" fill="#94A3B8" fontSize="10" fontWeight="600">
                      CONTRA
                    </text>

                    <text x="68" y="0" textAnchor="middle" fill="#FBBF24" className="font-condensed" fontSize="24" fontWeight="700">
                      {tally.abstencionCount}
                    </text>
                    <text x="68" y="16" textAnchor="middle" fill="#94A3B8" fontSize="10" fontWeight="600">
                      ABST.
                    </text>
                  </g>
                )}
              </>
            ) : (
              <>
                <text
                  x="0"
                  y="-42"
                  textAnchor="middle"
                  fill="#94A3B8"
                  fontSize="11"
                  fontWeight="600"
                  letterSpacing="1.5"
                >
                  ESTADO DE SALA
                </text>
                <text
                  x="0"
                  y="-10"
                  textAnchor="middle"
                  fill="#FBBF24"
                  className="font-condensed"
                  fontSize="28"
                  fontWeight="700"
                  letterSpacing="1.5"
                >
                  MESA LIBRE
                </text>
                <text
                  x="0"
                  y="14"
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize="11"
                  fontWeight="500"
                >
                  Sin iniciativa en votación
                </text>
              </>
            )}
          </g>

          {/* Seats */}
          {seats.map(({ member, pos }) => {
            const isAbsent = member.attendance === 'absent';
            const choice = !isAbsent ? voteMap.get(member.id) : undefined;
            const isSelected = selectedMemberId === member.id;

            let fillColor = '#131C30';
            let textColor = '#E2E8F0';
            let symbol = '';

            if (isAbsent) {
              fillColor = '#0F172A';
              textColor = '#64748B';
            } else if (choice === 'favor') {
              fillColor = '#10B981';
              textColor = '#052E16';
              symbol = '✓';
            } else if (choice === 'contra') {
              fillColor = '#DC2645';
              textColor = '#FFFFFF';
              symbol = '✕';
            } else if (choice === 'abstencion') {
              fillColor = '#FBBF24';
              textColor = '#451A03';
              symbol = '—';
            }
            else if (choice === null) {
              // Voto secreto: se sabe que votó, no qué votó.
              fillColor = '#64748B';
              textColor = '#FFFFFF';
              symbol = '●';
            }

            const voteStateText = isAbsent
              ? 'Ausente con licencia'
              : choice === 'favor'
                ? 'A favor'
                : choice === 'contra'
                  ? 'En contra'
                  : choice === 'abstencion'
                    ? 'Abstención'
                    : choice === null
                      ? 'Votó (secreto)'
                      : 'Sin voto emitido';

            const badgeR = Math.max(5.5, seatRadius * 0.36);

            return (
              <g
                key={member.id}
                transform={`translate(${pos.x.toFixed(2)}, ${pos.y.toFixed(2)})`}
                onClick={() => handleSeatClick(member)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSeatClick(member);
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label={`Curul ${member.seatNumber}, ${member.fullName}, ${member.faction}, ${voteStateText}${member.connected ? ', teléfono conectado' : ''}`}
                className="cursor-pointer focus:outline-none group"
                opacity={isAbsent ? 0.45 : 1}
              >
                {isSelected && (
                  <circle
                    r={seatRadius + 4.5}
                    fill="none"
                    stroke="#FBBF24"
                    strokeWidth="2"
                  />
                )}
                <circle
                  r={seatRadius}
                  fill={fillColor}
                  stroke={member.factionColor}
                  strokeWidth={seatRadius > 14 ? 2.6 : 2}
                  strokeDasharray={isAbsent ? '3.5 2.5' : undefined}
                />
                <text
                  x="0"
                  y={seatRadius > 12 ? 4 : 3}
                  textAnchor="middle"
                  fill={textColor}
                  className="font-condensed pointer-events-none"
                  fontSize={Math.max(10, Math.round(seatRadius * 0.72))}
                  fontWeight="700"
                >
                  {member.seatNumber}
                </text>

                {/* Non-color vote symbol badge */}
                {symbol && (
                  <g
                    transform={`translate(${(seatRadius * 0.68).toFixed(1)}, ${(seatRadius * 0.68).toFixed(1)})`}
                    className="pointer-events-none"
                  >
                    <circle
                      r={badgeR}
                      fill="#0B1120"
                      stroke={fillColor}
                      strokeWidth="1.4"
                    />
                    <text
                      x="0"
                      y={badgeR * 0.38}
                      textAnchor="middle"
                      fill={fillColor}
                      fontSize={Math.max(7.5, badgeR * 1.15)}
                      fontWeight="800"
                    >
                      {symbol}
                    </text>
                  </g>
                )}

                {/* Real connected phone dot (top-right) */}
                {member.connected && !isAbsent && (
                  <circle
                    cx={(seatRadius * 0.72).toFixed(1)}
                    cy={(-seatRadius * 0.72).toFixed(1)}
                    r={Math.max(3.2, seatRadius * 0.22)}
                    fill="#10B981"
                    stroke="#0B1120"
                    strokeWidth="1.5"
                    className="pointer-events-none"
                  />
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Interactive seat inspector & legend */}
      <div className="w-full max-w-[780px] mt-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-t border-slate-800/80 pt-3 text-xs text-slate-300">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-[#10B981] inline-flex items-center justify-center text-[9px] font-bold text-slate-950">✓</span>
            A Favor
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-[#DC2645] inline-flex items-center justify-center text-[9px] font-bold text-white">✕</span>
            En Contra
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-[#FBBF24] inline-flex items-center justify-center text-[9px] font-bold text-slate-950">—</span>
            Abstención
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-400">
            <span className="w-3 h-3 rounded-full border border-dashed border-slate-500 inline-block" />
            Ausente
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-[#10B981] ring-2 ring-[#0B1120] inline-block" />
            Celular conectado
          </span>
        </div>

        {selectedMember && (
          <div className="text-xs text-slate-200 flex flex-wrap items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
              style={{ backgroundColor: selectedMember.factionColor }}
            />
            <span className="font-semibold">
              Curul {selectedMember.seatNumber} · {selectedMember.fullName}
            </span>
            <span className="text-slate-400">({selectedMember.faction})</span>
            {interactiveVoting &&
              activeMotion?.status === 'open' &&
              selectedMember.attendance === 'present' && (
                <span className="text-amber-400">· Clic en curul para alternar voto</span>
              )}
          </div>
        )}
      </div>
    </div>
  );
};
