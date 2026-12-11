import React, { useMemo, useState } from 'react';
import { ChevronUp, Coffee, EyeOff, FlaskConical, Megaphone, Mic, Plus, Send, Square, Trash2, UserCheck } from 'lucide-react';
import type { ParliamentState } from '../types/parliament';
import { formatClock, useCountdown, useElapsed, type ServerNow } from './SessionWidgets';

export type FloorAction = 'add' | 'give' | 'extend' | 'end' | 'remove' | 'up' | 'clear';

interface SessionControlPanelProps {
  state: ParliamentState;
  serverNow: ServerNow;
  onFloor: (action: FloorAction, args?: { requestId?: string; memberId?: string; seconds?: number | null }) => Promise<boolean>;
  onRecess: (action: 'start' | 'extend' | 'end', seconds?: number | null, reason?: string) => Promise<boolean>;
  onMessage: (body: string, urgent: boolean, isPublic: boolean) => Promise<boolean>;
  onHideMessage: (id: string) => Promise<boolean>;
  onStartTest: (seconds: number | null) => Promise<boolean>;
  onCloseVoting: (motionId: string) => Promise<boolean>;
  onEndTest: () => Promise<boolean>;
}

const CARD = 'bg-[#131C30] border border-slate-800 rounded-xl p-5 space-y-4';
const BTN = 'min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed transition-colors';
const DARK = `${BTN} bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-slate-100`;
const GOLD = `${BTN} bg-amber-600 hover:bg-amber-500 text-slate-950`;
const INPUT = 'w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 text-base text-slate-100';

const TURN_OPTIONS: Array<[string, number | null]> = [['1 minuto', 60], ['2 minutos', 120], ['3 minutos', 180], ['5 minutos', 300], ['Libre', null]];
const RECESS_OPTIONS: Array<[string, number | null]> = [['5 minutos', 300], ['10 minutos', 600], ['15 minutos', 900], ['30 minutos', 1800], ['1 hora', 3600], ['Sin límite', null]];
const QUICK_MESSAGES = ['Vuelvan a sus curules, por favor.', 'La votación está por abrirse.', 'Revisen que su asistencia esté registrada.'];

export const SessionControlPanel: React.FC<SessionControlPanelProps> = (p) => {
  const { state, serverNow } = p;
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const voting = state.motions.some((m) => m.status === 'open');
  const ended = !!state.session.endedAt;

  // ----- Receso
  const [recessSecs, setRecessSecs] = useState<number | null>(900);
  const [reason, setReason] = useState('');
  const recessLeft = useCountdown(state.session.recessUntil, serverNow);

  // ----- Palabra
  const [turn, setTurn] = useState<number | null>(180);
  const [addId, setAddId] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const speaking = state.speeches.find((x) => x.status === 'speaking') ?? null;
  const speakLeft = useCountdown(speaking?.endsAt ?? null, serverNow);
  const speakElapsed = useElapsed(speaking && !speaking.endsAt ? speaking.startedAt : null, serverNow);
  const waiting = useMemo(() => state.speeches.filter((x) => x.status === 'waiting').sort((a, b) => a.position - b.position), [state.speeches]);
  const memberOf = (id: string) => state.members.find((m) => m.id === id);
  const queued = new Set(state.speeches.map((x) => x.memberId));
  const candidates = state.members.filter((m) => m.attendance === 'present' && !queued.has(m.id)).sort((a, b) => a.seatNumber - b.seatNumber);

  // ----- Prueba
  const test = state.motions.find((m) => m.isTest) ?? null;
  const notVoted = test?.status === 'open'
    ? state.members.filter((m) => m.attendance === 'present' && !state.votes.some((v) => v.motionId === test.id && v.memberId === m.id)).sort((a, b) => a.seatNumber - b.seatNumber)
    : [];

  // ----- Mensajes
  const [body, setBody] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [isPublic, setIsPublic] = useState(false);

  if (ended) return null;

  return (
    <div className="space-y-6">
      {/* USO DE LA PALABRA */}
      <section className={CARD} aria-labelledby="floor-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="floor-title" className="text-base font-semibold text-white inline-flex items-center gap-2">
            <Mic className="w-4 h-4 text-amber-400" /> Uso de la palabra
          </h2>
          <label className="text-xs text-slate-300 inline-flex items-center gap-2">
            Tiempo por turno
            <select value={turn ?? ''} onChange={(e) => setTurn(e.target.value ? Number(e.target.value) : null)} className="min-h-[36px] bg-[#0B1120] border border-slate-700 rounded px-2 text-sm text-slate-100">
              {TURN_OPTIONS.map(([l, v]) => <option key={l} value={v ?? ''}>{l}</option>)}
            </select>
          </label>
        </div>

        {speaking ? (
          <div className="rounded-lg bg-[#0B1120] border border-amber-600/50 p-3 flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[10rem]">
              <div className="text-xs text-amber-300">Tiene la palabra</div>
              <div className="font-semibold text-white">{memberOf(speaking.memberId)?.fullName ?? 'Miembro'}</div>
            </div>
            <div className={`font-condensed text-3xl font-bold tabular-nums ${speakLeft === 0 ? 'text-rose-400' : 'text-white'}`}>
              {speaking.endsAt ? formatClock(speakLeft) : formatClock(speakElapsed)}
            </div>
            <div className="flex gap-2 w-full sm:w-auto">
              {speaking.endsAt && (
                <button type="button" disabled={busy} onClick={() => void run(() => p.onFloor('extend', { seconds: 30 }))} className={DARK}>+30 s</button>
              )}
              <button type="button" disabled={busy} onClick={() => void run(() => p.onFloor('end'))} className={DARK}>
                <Square className="w-4 h-4" /> Terminar turno
              </button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-400">Nadie tiene la palabra.</p>
        )}

        {waiting.length > 0 ? (
          <ol className="space-y-2">
            {waiting.map((w, i) => {
              const m = memberOf(w.memberId);
              return (
                <li key={w.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-[#1E293B] px-3 py-2">
                  <span className="w-6 text-sm font-bold text-slate-400 tabular-nums">{i + 1}.</span>
                  <span className="flex-1 min-w-[8rem] text-sm text-white">
                    {m?.fullName ?? 'Miembro'} <span className="text-slate-400">· curul {m?.seatNumber}</span>
                  </span>
                  <button type="button" disabled={busy || !!state.session.recessAt} onClick={() => void run(() => p.onFloor('give', { requestId: w.id, seconds: turn }))} className={GOLD}>
                    Dar la palabra
                  </button>
                  <button type="button" disabled={busy || i === 0} onClick={() => void run(() => p.onFloor('up', { requestId: w.id }))} aria-label={`Subir a ${m?.fullName ?? 'miembro'} en la cola`} className={DARK}>
                    <ChevronUp className="w-4 h-4" />
                  </button>
                  <button type="button" disabled={busy} onClick={() => void run(() => p.onFloor('remove', { requestId: w.id }))} aria-label={`Quitar a ${m?.fullName ?? 'miembro'} de la cola`} className={DARK}>
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-sm text-slate-400">No hay solicitudes en la cola.</p>
        )}

        <div className="flex flex-wrap gap-2">
          <select aria-label="Miembro para agregar a la cola" value={addId} onChange={(e) => setAddId(e.target.value)} className={`${INPUT} flex-1 min-w-[12rem]`}>
            <option value="">Agregar a un miembro presente…</option>
            {candidates.map((m) => <option key={m.id} value={m.id}>{m.seatNumber} · {m.fullName}</option>)}
          </select>
          <button type="button" disabled={busy || !addId} onClick={() => void run(async () => { if (await p.onFloor('add', { memberId: addId })) setAddId(''); })} className={DARK}>
            <Plus className="w-4 h-4" /> Agregar
          </button>
          {waiting.length > 0 && (confirmClear ? (
            <span className="inline-flex gap-2">
              <button type="button" onClick={() => { setConfirmClear(false); void run(() => p.onFloor('clear')); }} className={`${BTN} bg-rose-600 text-white`}>Vaciar cola</button>
              <button type="button" onClick={() => setConfirmClear(false)} className={DARK}>Cancelar</button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmClear(true)} className={DARK}>Vaciar cola</button>
          ))}
        </div>
      </section>

      {/* RECESO */}
      <section className={CARD} aria-labelledby="recess-title">
        <h2 id="recess-title" className="text-base font-semibold text-white inline-flex items-center gap-2">
          <Coffee className="w-4 h-4 text-sky-300" /> Receso
        </h2>
        {state.session.recessAt ? (
          <div className="space-y-3">
            <div className="rounded-lg bg-sky-950/60 border border-sky-600/50 p-3">
              <div className="text-sm text-sky-200">En receso{state.session.recessReason ? `: ${state.session.recessReason}` : ''}</div>
              <div className="font-condensed text-4xl font-bold text-white tabular-nums">
                {state.session.recessUntil ? formatClock(recessLeft) : 'Sin hora de regreso'}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void run(() => p.onRecess('extend', 300))} className={DARK}>+5 min</button>
              <button type="button" disabled={busy} onClick={() => void run(() => p.onRecess('extend', 900))} className={DARK}>+15 min</button>
              <button type="button" disabled={busy} onClick={() => void run(() => p.onRecess('end'))} className={GOLD}>Reanudar sesión</button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block text-sm text-slate-300">
                Duración
                <select value={recessSecs ?? ''} onChange={(e) => setRecessSecs(e.target.value ? Number(e.target.value) : null)} className={`${INPUT} mt-1`}>
                  {RECESS_OPTIONS.map(([l, v]) => <option key={l} value={v ?? ''}>{l}</option>)}
                </select>
              </label>
              <label className="block text-sm text-slate-300">
                Motivo (opcional)
                <input value={reason} maxLength={140} onChange={(e) => setReason(e.target.value)} placeholder="Almuerzo, consultas…" className={`${INPUT} mt-1`} />
              </label>
            </div>
            <button
              type="button"
              disabled={busy || voting}
              onClick={() => void run(async () => { if (await p.onRecess('start', recessSecs, reason)) setReason(''); })}
              className={GOLD}
            >
              <Coffee className="w-4 h-4" /> Iniciar receso
            </button>
            {voting && <p className="text-xs text-slate-400">Cierre la votación abierta para declarar un receso.</p>}
          </div>
        )}
      </section>

      {/* PRUEBA */}
      <section className={CARD} aria-labelledby="test-title">
        <h2 id="test-title" className="text-base font-semibold text-white inline-flex items-center gap-2">
          <FlaskConical className="w-4 h-4 text-fuchsia-300" /> Probar teléfonos
        </h2>
        {test ? (
          <div className="space-y-3">
            <p className="text-sm text-fuchsia-100">
              {test.status === 'open' ? 'Prueba en curso. Los miembros pueden votar cualquier opción.' : 'Prueba cerrada.'}
            </p>
            {test.status === 'open' && (
              notVoted.length ? (
                <div className="text-sm text-slate-300">
                  <span className="text-slate-400">Aún no votan ({notVoted.length}): </span>
                  {notVoted.map((m) => `${m.seatNumber} ${m.fullName}`).join(', ')}
                </div>
              ) : (
                <p className="text-sm font-semibold text-emerald-300 inline-flex items-center gap-1.5"><UserCheck className="w-4 h-4" /> Todos los presentes votaron.</p>
              )
            )}
            <div className="flex flex-wrap gap-2">
              {test.status === 'open' && (
                <button type="button" disabled={busy} onClick={() => void run(() => p.onCloseVoting(test.id))} className={DARK}>Cerrar prueba</button>
              )}
              <button type="button" disabled={busy} onClick={() => void run(() => p.onEndTest())} className={GOLD}>Terminar prueba</button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-slate-300">Abre una votación sin efecto oficial para comprobar que todos los teléfonos funcionan. No exige quórum ni queda en el acta.</p>
            <button type="button" disabled={busy || voting || !!state.session.recessAt} onClick={() => void run(() => p.onStartTest(null))} className={DARK}>
              <FlaskConical className="w-4 h-4" /> Iniciar votación de prueba
            </button>
          </div>
        )}
      </section>

      {/* MENSAJES */}
      <section className={CARD} aria-labelledby="msg-title">
        <h2 id="msg-title" className="text-base font-semibold text-white inline-flex items-center gap-2">
          <Megaphone className="w-4 h-4 text-amber-400" /> Mensaje a los celulares
        </h2>
        <div className="flex flex-wrap gap-2">
          {QUICK_MESSAGES.map((q) => (
            <button key={q} type="button" onClick={() => setBody(q)} className="min-h-[36px] px-3 rounded-full bg-[#1E293B] border border-slate-700 text-xs text-slate-200 hover:bg-slate-700">
              {q}
            </button>
          ))}
        </div>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              if (await p.onMessage(body, urgent, isPublic)) {
                setBody('');
                setUrgent(false);
              }
            });
          }}
        >
          <div>
            <div className="flex justify-between text-sm text-slate-300">
              <label htmlFor="msg-body">Texto del mensaje</label>
              <span className="tabular-nums text-slate-500" aria-hidden="true">{body.length}/280</span>
            </div>
            <textarea id="msg-body" value={body} maxLength={280} rows={2} onChange={(e) => setBody(e.target.value)} className="mt-1 w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-base text-slate-100" />
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-sm text-slate-200 min-h-[44px]">
              <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} className="w-5 h-5 accent-amber-500" /> Urgente
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-slate-200 min-h-[44px]">
              <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="w-5 h-5 accent-amber-500" /> Mostrar también al público
            </label>
            <button type="submit" disabled={busy || !body.trim()} className={`${GOLD} ml-auto`}>
              <Send className="w-4 h-4" /> Enviar
            </button>
          </div>
        </form>
        {state.messages.length > 0 && (
          <ul className="space-y-2 border-t border-slate-800 pt-3">
            {state.messages.slice(0, 5).map((m) => (
              <li key={m.id} className="flex items-start gap-2 text-sm">
                <span className="text-xs text-slate-500 tabular-nums pt-0.5">{new Date(m.sentAt).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit' })}</span>
                <span className="flex-1 min-w-0 text-slate-200 break-words">
                  {m.body}
                  {(m.urgent || m.isPublic) && <span className="text-xs text-slate-400"> · {[m.urgent && 'urgente', m.isPublic && 'público'].filter(Boolean).join(', ')}</span>}
                </span>
                <button type="button" disabled={busy} onClick={() => void run(() => p.onHideMessage(m.id))} aria-label="Ocultar mensaje" className="min-w-[44px] min-h-[44px] -my-2 flex items-center justify-center text-slate-400 hover:text-white">
                  <EyeOff className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
