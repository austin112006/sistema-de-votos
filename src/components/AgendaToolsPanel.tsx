import { useState } from 'react';
import { Layers } from 'lucide-react';
import type { Motion, ParliamentState } from '../types/parliament';
import { getMajorityRuleLabel } from '../utils/parliamentLogic';
import { CARD } from './RoomSettingsPanel';

interface Props {
  state: ParliamentState;
  onCreateBlock: (title: string, motionIds: string[]) => Promise<boolean>;
}

/** Votación en bloque: varias iniciativas pendientes se votan una sola vez y reciben el mismo resultado. */
export function AgendaToolsPanel({ state, onCreateBlock }: Props) {
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const voted = new Set(state.history.map((h) => h.motionId));
  const eligible = state.motions
    .filter((m) => m.status === 'pending' && !voted.has(m.id) && !m.blockId && !m.parentId && !m.isTest && m.motionType !== 'Votación en bloque')
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const chosen = eligible.filter((m) => picked.includes(m.id));
  const kinds = new Set(chosen.map((m) => `${m.majorityRule}|${!!m.secret}`));
  const mismatch = kinds.size > 1;
  const hasAmendments = (m: Motion) => state.motions.some((x) => x.parentId === m.id && x.status !== 'declared');

  const submit = async () => {
    setBusy(true);
    const ok = await onCreateBlock(title, picked);
    setBusy(false);
    if (ok) {
      setPicked([]);
      setTitle('');
    }
  };

  return (
    <section className={CARD} aria-labelledby="block-h">
      <h2 id="block-h" className="text-base font-semibold text-white inline-flex items-center gap-2">
        <Layers className="w-4 h-4 text-amber-400" /> Votación en bloque
      </h2>
      <p className="text-sm text-slate-400">
        Marque dos o más iniciativas con la misma regla de mayoría. Se votan una sola vez y todas reciben el mismo resultado.
      </p>
      {eligible.length < 2 ? (
        <p className="text-sm text-slate-300">Se necesitan al menos dos iniciativas pendientes que no sean enmiendas.</p>
      ) : (
        <>
          <ul className="space-y-2">
            {eligible.map((m) => (
              <li key={m.id}>
                <label className="flex items-start gap-3 rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 w-4 h-4 accent-amber-500"
                    checked={picked.includes(m.id)}
                    onChange={(e) => setPicked((p) => (e.target.checked ? [...p, m.id] : p.filter((x) => x !== m.id)))}
                    aria-label={`Incluir ${m.code} en el bloque`}
                  />
                  <span className="text-sm text-slate-100">
                    <strong>{m.code}</strong> · {m.title}
                    <span className="block text-xs text-slate-400">
                      {getMajorityRuleLabel(m.majorityRule)}{m.secret ? ' · Voto secreto' : ''}{hasAmendments(m) ? ' · Tiene enmiendas: se votan antes' : ''}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div>
            <label htmlFor="block-title" className="block text-xs text-slate-400 mb-1">Nombre del bloque</label>
            <input
              id="block-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej.: Nombramientos de comisión"
              className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 text-sm text-white"
            />
          </div>
          {mismatch && <p role="alert" className="text-sm text-rose-300">Las iniciativas elegidas tienen reglas de mayoría o tipo de voto distintos.</p>}
          <button
            type="button"
            disabled={busy || chosen.length < 2 || mismatch}
            onClick={() => void submit()}
            className="min-h-[44px] px-4 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-sm font-semibold text-slate-950"
          >
            Crear bloque con {chosen.length} iniciativas
          </button>
        </>
      )}
    </section>
  );
}
