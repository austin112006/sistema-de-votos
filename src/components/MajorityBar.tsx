import React from 'react';
import type { TallyStats } from '../utils/parliamentLogic';

interface MajorityBarProps {
  tally: TallyStats;
}

export const MajorityBar: React.FC<MajorityBarProps> = ({ tally }) => {
  const favorWidth = Math.min(100, (tally.favorCount / tally.barTotal) * 100);
  const contraWidth = Math.min(100, (tally.contraCount / tally.barTotal) * 100);
  const thresholdPos = Math.min(99, Math.max(1, tally.thresholdPercentOnBar));

  return (
    <div className="w-full" aria-label={`Barra de mayoría: ${tally.favorCount} a favor, ${tally.contraCount} en contra, umbral ${tally.requiredVotes}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-emerald-400 tabular-nums">
            A Favor: {tally.favorCount} ({tally.favorPercentOfCast}%)
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="text-amber-400 tabular-nums">
            Abstención: {tally.abstencionCount}
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="text-slate-400 tabular-nums">
            Sin votar: {tally.unvotedPresentCount}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-slate-300 font-medium">
            {tally.ruleLabel} · Umbral: <strong className="text-white tabular-nums">{tally.requiredVotes}</strong>
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="font-semibold text-rose-400 tabular-nums">
            En Contra: {tally.contraCount} ({tally.contraPercentOfCast}%)
          </span>
        </div>
      </div>

      {/* Bar track: green from left, red from right, white threshold line */}
      <div className="relative h-6 w-full bg-[#0B1120] border border-slate-700/80 rounded-md overflow-hidden">
        {/* Green bar growing from left */}
        <div
          className="absolute left-0 top-0 bottom-0 bg-[#10B981] transition-all duration-200"
          style={{ width: `${favorWidth}%` }}
        />

        {/* Red bar growing from right */}
        <div
          className="absolute right-0 top-0 bottom-0 bg-[#DC2645] transition-all duration-200"
          style={{ width: `${contraWidth}%` }}
        />

        {/* White threshold marker */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-white z-10 shadow-[0_0_8px_rgba(255,255,255,0.9)]"
          style={{ left: `${thresholdPos}%` }}
          title={`Umbral requerido: ${tally.requiredVotes} votos`}
        />
      </div>

      <div className="relative h-5 mt-1 text-[11px] text-slate-300">
        <div
          className="absolute -translate-x-1/2 whitespace-nowrap font-medium text-white tabular-nums"
          style={{ left: `${Math.min(90, Math.max(10, thresholdPos))}%` }}
        >
          ▲ Mín. {tally.requiredVotes} votos
        </div>
      </div>
    </div>
  );
};
