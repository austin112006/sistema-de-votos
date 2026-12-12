import { UserCheck, UserX } from 'lucide-react';
import type { ParliamentState } from '../types/parliament';
import { AuditCard, BackupCard, EndSessionCard, type MesaCall } from './MesaToolsPanel';
import type { AttendanceEvent } from '../types/parliament';
import { CARD } from './RoomSettingsPanel';

interface Props {
  state: ParliamentState;
  mesa: MesaCall;
  onToggleAttendance: (memberId: string) => Promise<boolean>;
  loadAttendanceLog: () => Promise<AttendanceEvent[] | null>;
}

/** Secretaría: asistencia, auditoría y acta. No abre ni cierra votaciones. */
export function SecretaryConsole({ state, mesa, onToggleAttendance, loadAttendanceLog }: Props) {
  const ended = !!state.session.endedAt;
  const sorted = [...state.members].sort((a, b) => a.seatNumber - b.seatNumber);
  const present = sorted.filter((m) => m.attendance === 'present').length;
  return (
    <div className="space-y-6">
      <header>
        <div className="text-sm text-amber-400 font-semibold">Consola de Secretaría · Sala {state.session.code}</div>
        <h1 className="text-xl font-bold text-white">{state.session.title}</h1>
      </header>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className={CARD} aria-labelledby="sec-att">
          <h2 id="sec-att" className="text-base font-semibold text-white">Asistencia ({present} de {sorted.length} presentes)</h2>
          <ul className="divide-y divide-slate-800">
            {sorted.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-sm">
                  <strong>#{m.seatNumber}</strong> {m.fullName}
                  <span className="block text-xs text-slate-400">{m.faction}</span>
                </span>
                <button
                  type="button"
                  disabled={ended}
                  onClick={() => void onToggleAttendance(m.id)}
                  aria-label={`${m.attendance === 'present' ? 'Marcar ausente' : 'Marcar presente'} a ${m.fullName}`}
                  className={`min-h-[44px] px-3 rounded-lg text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50 ${
                    m.attendance === 'present' ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/50' : 'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}
                >
                  {m.attendance === 'present' ? <UserCheck className="w-4 h-4" /> : <UserX className="w-4 h-4" />}
                  {m.attendance === 'present' ? 'Presente' : 'Ausente'}
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div className="space-y-6">
          <EndSessionCard state={state} online canEnd={false} mesa={mesa} onEndSession={async () => false} />
          <BackupCard state={state} online mesa={mesa} loadAttendanceLog={loadAttendanceLog} />
          <AuditCard online mesa={mesa} rev={state.session.updatedAt + state.members.map((m) => m.attendance[0]).join('')} />
        </div>
      </div>
    </div>
  );
}
