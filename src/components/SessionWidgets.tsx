import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Coffee, FlaskConical, Megaphone, Mic, TriangleAlert, X } from 'lucide-react';
import type { ParliamentState, RoomMessage, SessionInfo } from '../types/parliament';
import { calculateQuorum } from '../utils/parliamentLogic';
import { playCountdownTickSound, triggerHaptic } from '../utils/audioHaptics';

/** Hora del servidor en milisegundos (corrige el reloj del dispositivo). */
export type ServerNow = () => number;

/** Segundos que faltan para `target`. null si no hay hora límite. */
export function useCountdown(target: string | null, serverNow: ServerNow): number | null {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!target) {
      setLeft(null);
      return;
    }
    const tick = () => setLeft(Math.max(0, Math.ceil((new Date(target).getTime() - serverNow()) / 1000)));
    tick();
    const i = window.setInterval(tick, 250);
    return () => window.clearInterval(i);
  }, [target, serverNow]);
  return left;
}

/** Segundos transcurridos desde `start`. */
export function useElapsed(start: string | null, serverNow: ServerNow): number | null {
  const [elapsed, setElapsed] = useState<number | null>(null);
  useEffect(() => {
    if (!start) {
      setElapsed(null);
      return;
    }
    const tick = () => setElapsed(Math.max(0, Math.floor((serverNow() - new Date(start).getTime()) / 1000)));
    tick();
    const i = window.setInterval(tick, 500);
    return () => window.clearInterval(i);
  }, [start, serverNow]);
  return elapsed;
}

export function formatClock(total: number | null): string {
  if (total === null) return '--:--';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/* ---------------------------------------------------------------- Receso */

export const RecessBanner: React.FC<{ session: SessionInfo; serverNow: ServerNow; big?: boolean }> = ({ session, serverNow, big }) => {
  const left = useCountdown(session.recessUntil, serverNow);
  if (!session.recessAt) return null;
  const over = session.recessUntil !== null && left === 0;
  return (
    <section
      role="status"
      className={`rounded-2xl border border-sky-500/50 bg-sky-950/60 text-center ${big ? 'p-6 sm:p-8' : 'p-4'}`}
    >
      <div className={`inline-flex items-center gap-2 font-semibold text-sky-200 ${big ? 'text-lg' : 'text-sm'}`}>
        <Coffee className={big ? 'w-6 h-6' : 'w-4 h-4'} />
        <span>Receso</span>
      </div>
      {session.recessReason && <p className={`text-sky-100 mt-1 ${big ? 'text-xl' : 'text-sm'}`}>{session.recessReason}</p>}
      <div className={`font-condensed font-bold tabular-nums text-white mt-2 ${big ? 'text-7xl sm:text-8xl' : 'text-5xl'}`}>
        {session.recessUntil ? formatClock(left) : 'Sin hora'}
      </div>
      <p className={`mt-1 ${over ? 'text-amber-200 font-semibold' : 'text-sky-200'} ${big ? 'text-base' : 'text-xs'}`}>
        {over
          ? 'La sesión está por reanudarse'
          : session.recessUntil
            ? `Regreso a las ${new Date(session.recessUntil).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit' })}`
            : 'La Presidencia anunciará el regreso'}
      </p>
    </section>
  );
};

/* ---------------------------------------------------- Votación de prueba */

export const TestStripe: React.FC<{ state: ParliamentState }> = ({ state }) => {
  const active = state.motions.find((m) => m.id === state.session.activeMotionId);
  if (!active?.isTest) return null;
  return (
    <div role="status" className="rounded-xl border-2 border-dashed border-fuchsia-400/70 bg-fuchsia-950/50 px-4 py-2.5 text-center text-sm font-semibold text-fuchsia-100 inline-flex w-full items-center justify-center gap-2">
      <FlaskConical className="w-4 h-4 shrink-0" />
      <span>PRUEBA: sin efecto oficial. No queda en el acta.</span>
    </div>
  );
};

/* ---------------------------------------------------------------- Quórum */

export const QuorumAlert: React.FC<{ state: ParliamentState }> = ({ state }) => {
  const q = calculateQuorum(state.members, state.session.quorumRequired);
  if (!state.members.length || q.hasQuorum || state.session.endedAt) return null;
  return (
    <div role="alert" className="rounded-xl border border-rose-600/70 bg-rose-950/70 px-4 py-3 text-sm text-rose-100 flex items-center gap-2.5">
      <TriangleAlert className="w-5 h-5 shrink-0 text-rose-300" />
      <span>
        <strong>Sin quórum:</strong> {q.presentCount} de {q.totalMembers} presentes. Se necesitan {q.quorumRequired}.
      </span>
    </div>
  );
};

/* --------------------------------------------------------- Uso de palabra */

export const SpeakerBanner: React.FC<{ state: ParliamentState; serverNow: ServerNow; big?: boolean; muted?: boolean }> = ({
  state,
  serverNow,
  big,
  muted = true,
}) => {
  const speaking = state.speeches.find((x) => x.status === 'speaking') ?? null;
  const left = useCountdown(speaking?.endsAt ?? null, serverNow);
  const elapsed = useElapsed(speaking && !speaking.endsAt ? speaking.startedAt : null, serverNow);
  const beeped = useRef<string | null>(null);
  useEffect(() => {
    if (speaking && left === 0 && beeped.current !== speaking.id + speaking.endsAt) {
      beeped.current = speaking.id + speaking.endsAt;
      playCountdownTickSound(muted, true);
    }
  }, [left, speaking, muted]);

  const next = useMemo(
    () =>
      state.speeches
        .filter((x) => x.status === 'waiting')
        .sort((a, b) => a.position - b.position)
        .slice(0, 3)
        .map((x) => state.members.find((m) => m.id === x.memberId))
        .filter((m): m is NonNullable<typeof m> => !!m),
    [state.speeches, state.members]
  );
  if (!speaking && !next.length) return null;
  const member = speaking ? state.members.find((m) => m.id === speaking.memberId) : null;
  const over = left === 0;

  return (
    <section className="bg-[#131C30] border border-slate-800 rounded-xl p-4 sm:p-5">
      {member ? (
        <div className="flex flex-wrap items-center gap-4">
          <div
            className={`${big ? 'w-16 h-16 text-3xl' : 'w-12 h-12 text-xl'} rounded-full border-4 bg-[#0B1120] flex items-center justify-center font-condensed font-bold text-white shrink-0`}
            style={{ borderColor: member.factionColor }}
          >
            {member.seatNumber}
          </div>
          <div className="flex-1 min-w-[12rem]">
            <div className="text-xs font-semibold text-amber-400 inline-flex items-center gap-1.5">
              <Mic className="w-3.5 h-3.5" /> En el uso de la palabra
            </div>
            <div className={`${big ? 'text-2xl' : 'text-lg'} font-bold text-white leading-tight`}>{member.fullName}</div>
            <div className="text-sm text-slate-300">{member.faction}</div>
          </div>
          <div className="text-right">
            <div
              className={`font-condensed font-bold tabular-nums ${big ? 'text-6xl' : 'text-4xl'} ${over ? 'text-rose-400 animate-pulse' : 'text-white'}`}
              role="timer"
            >
              {speaking?.endsAt ? formatClock(left) : formatClock(elapsed)}
            </div>
            <div className={`text-xs ${over ? 'text-rose-300 font-semibold' : 'text-slate-400'}`}>
              {speaking?.endsAt ? (over ? 'Tiempo cumplido' : 'Tiempo restante') : 'Tiempo transcurrido'}
            </div>
          </div>
        </div>
      ) : (
        <div className="text-sm text-slate-300 inline-flex items-center gap-1.5">
          <Mic className="w-4 h-4 text-amber-400" /> Nadie tiene la palabra en este momento.
        </div>
      )}
      {next.length > 0 && (
        <div className="mt-3 pt-3 border-t border-slate-800 text-sm text-slate-300">
          <span className="text-slate-400">Siguen: </span>
          {next.map((m, i) => (
            <span key={m.id}>
              {i > 0 && ', '}
              <span className="text-slate-100">{m.fullName}</span>
            </span>
          ))}
        </div>
      )}
    </section>
  );
};

/* -------------------------------------------------------------- Mensajes */

const READ_KEY = 'camara_messages_read_v1';
function loadRead(): string[] {
  try {
    return JSON.parse(localStorage.getItem(READ_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

/** Aviso en el celular. No tapa los botones de voto: ocupa su propio lugar arriba. */
export const MessageNotice: React.FC<{ messages: RoomMessage[] }> = ({ messages }) => {
  const [read, setRead] = useState<string[]>(loadRead);
  const pending = useMemo(() => messages.filter((m) => !read.includes(m.id)), [messages, read]);
  const current = pending[0] ?? null;
  const vibrated = useRef<string | null>(null);
  useEffect(() => {
    if (current && vibrated.current !== current.id) {
      vibrated.current = current.id;
      triggerHaptic(current.urgent ? [200, 100, 200, 100, 200] : 60);
    }
  }, [current]);
  if (!current) return null;
  const dismiss = () => {
    const next = [...read, current.id].slice(-50);
    setRead(next);
    try {
      localStorage.setItem(READ_KEY, JSON.stringify(next));
    } catch {
      // Almacenamiento no disponible
    }
  };
  return (
    <section
      role={current.urgent ? 'alert' : 'status'}
      className={`rounded-2xl border p-4 ${current.urgent ? 'border-amber-400 bg-amber-500/15' : 'border-sky-600/60 bg-sky-950/50'}`}
    >
      <div className="flex items-start gap-3">
        <Megaphone className={`w-5 h-5 shrink-0 mt-0.5 ${current.urgent ? 'text-amber-300' : 'text-sky-300'}`} />
        <div className="flex-1 min-w-0">
          <div className={`text-xs font-semibold ${current.urgent ? 'text-amber-200' : 'text-sky-200'}`}>
            {current.urgent ? 'Mensaje urgente de la Presidencia' : 'Mensaje de la Presidencia'} ·{' '}
            {new Date(current.sentAt).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit' })}
          </div>
          <p className="text-base text-white mt-1 break-words whitespace-pre-line">{current.body}</p>
        </div>
        {!current.urgent && (
          <button type="button" onClick={dismiss} aria-label="Cerrar mensaje" className="min-w-[44px] min-h-[44px] -m-2 flex items-center justify-center text-slate-300">
            <X className="w-5 h-5" />
          </button>
        )}
      </div>
      {current.urgent && (
        <button type="button" onClick={dismiss} className="mt-3 w-full min-h-[44px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold">
          Entendido
        </button>
      )}
    </section>
  );
};

/** Último mensaje público, para el tablero y la página pública. */
export const PublicMessage: React.FC<{ messages: RoomMessage[] }> = ({ messages }) => {
  const latest = messages.filter((m) => m.isPublic)[0];
  if (!latest) return null;
  return (
    <div className={`rounded-xl border px-4 py-3 flex items-start gap-3 ${latest.urgent ? 'border-amber-400 bg-amber-500/10' : 'border-slate-700 bg-[#131C30]'}`}>
      <Megaphone className={`w-5 h-5 shrink-0 mt-0.5 ${latest.urgent ? 'text-amber-300' : 'text-sky-300'}`} />
      <p className="text-base text-white break-words whitespace-pre-line">{latest.body}</p>
    </div>
  );
};
