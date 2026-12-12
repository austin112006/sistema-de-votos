import React, { useCallback, useEffect, useState } from 'react';
import { ClipboardList, Pencil, RefreshCw, Smartphone, UserCheck } from 'lucide-react';
import type { AttendanceEvent, ParliamentState } from '../types/parliament';

interface RoomSettingsPanelProps {
  state: ParliamentState;
  online: boolean;
  onUpdateSession: (patch: Partial<ParliamentState['session']>) => Promise<boolean>;
  onReleaseDevice: (memberId: string) => Promise<boolean>;
  loadAttendanceLog: () => Promise<AttendanceEvent[] | null>;
}

export const CARD = 'bg-[#131C30] border border-slate-800 rounded-xl p-5 space-y-4';

export const Toggle: React.FC<{ id: string; label: string; help: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }> = (t) => (
  <div className="flex items-start justify-between gap-4">
    <div>
      <label htmlFor={t.id} className="text-sm font-semibold text-white">{t.label}</label>
      <p className="text-sm text-slate-400">{t.help}</p>
    </div>
    <button
      id={t.id}
      type="button"
      role="switch"
      aria-checked={t.checked}
      disabled={t.disabled}
      onClick={() => t.onChange(!t.checked)}
      className={`relative shrink-0 w-14 h-8 rounded-full transition-colors disabled:opacity-40 ${t.checked ? 'bg-emerald-500' : 'bg-slate-600'}`}
    >
      <span className={`absolute top-1 w-6 h-6 rounded-full bg-white transition-all ${t.checked ? 'left-7' : 'left-1'}`} />
    </button>
  </div>
);

export const RoomSettingsPanel: React.FC<RoomSettingsPanelProps> = ({ state, online, onUpdateSession, onReleaseDevice, loadAttendanceLog }) => {
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<AttendanceEvent[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [released, setReleased] = useState<string | null>(null);
  const ended = !!state.session.endedAt;

  const reload = useCallback(async () => {
    setLoading(true);
    setLog(await loadAttendanceLog());
    setLoading(false);
  }, [loadAttendanceLog]);
  // Se vuelve a pedir cuando cambia la asistencia.
  const presentKey = state.members.map((m) => m.attendance[0]).join('');
  useEffect(() => void reload(), [reload, presentKey]);

  const set = async (patch: Partial<ParliamentState['session']>) => {
    setBusy(true);
    await onUpdateSession(patch);
    setBusy(false);
  };

  const sorted = [...state.members].sort((a, b) => a.seatNumber - b.seatNumber);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
      <div className="space-y-6">
        <SessionInfoCard state={state} onUpdateSession={onUpdateSession} />
        <section className={CARD}>
          <h2 className="text-base font-semibold text-white inline-flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-emerald-400" /> Asistencia y teléfonos
          </h2>
          <Toggle
            id="auto-attendance"
            label="Asistencia automática"
            help="Al entrar con su PIN, el miembro queda presente. Desde su teléfono puede registrar su salida y volver a entrar."
            checked={state.session.autoAttendance}
            disabled={busy || ended}
            onChange={(v) => void set({ autoAttendance: v })}
          />
          <Toggle
            id="single-device"
            label="Un teléfono por curul"
            help="Si alguien entra a la misma curul desde otro teléfono, el anterior se desconecta y queda en la auditoría."
            checked={state.session.singleDevice}
            disabled={busy || ended || !online}
            onChange={(v) => void set({ singleDevice: v })}
          />
          {!online && <p className="text-xs text-slate-400">El control de teléfonos solo funciona en una sala en línea.</p>}
        </section>

        {online && (
          <section className={CARD}>
            <h2 className="text-base font-semibold text-white inline-flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-sky-300" /> Desconectar un teléfono
            </h2>
            <p className="text-sm text-slate-400">Úselo si un miembro perdió su teléfono o entró desde uno ajeno. Deberá volver a ingresar con su PIN.</p>
            {released && <p role="status" className="text-sm text-emerald-300">Teléfono desconectado: {released}.</p>}
            <ul className="divide-y divide-slate-800">
              {sorted.map((m) => (
                <li key={m.id} className="flex items-center gap-3 py-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${m.connected ? 'bg-emerald-400' : 'bg-slate-600'}`} aria-hidden="true" />
                  <span className="flex-1 min-w-0 text-sm text-slate-100 truncate">
                    {m.seatNumber} · {m.fullName}
                    <span className="sr-only">{m.connected ? ' (conectado)' : ' (sin conexión)'}</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy || ended}
                    onClick={async () => {
                      setBusy(true);
                      if (await onReleaseDevice(m.id)) setReleased(m.fullName);
                      setBusy(false);
                    }}
                    aria-label={`Desconectar teléfono de ${m.fullName}`}
                    className="min-h-[44px] px-3 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 disabled:opacity-40"
                  >
                    Desconectar teléfono
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <section className={CARD}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white inline-flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-amber-400" /> Entradas y salidas
          </h2>
          <button type="button" onClick={() => void reload()} aria-label="Actualizar registro" className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg bg-[#1E293B] border border-slate-700 text-slate-200">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        {log === null ? (
          <p className="text-sm text-slate-400">{loading ? 'Cargando…' : 'No se pudo cargar el registro.'}</p>
        ) : log.length === 0 ? (
          <p className="text-sm text-slate-400">Aún no hay entradas ni salidas registradas.</p>
        ) : (
          <div className="overflow-x-auto max-h-[32rem] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-400 text-left">
                <tr>
                  <th className="py-2 pr-3 font-medium">Hora</th>
                  <th className="py-2 pr-3 font-medium">Miembro</th>
                  <th className="py-2 pr-3 font-medium">Evento</th>
                  <th className="py-2 font-medium">Registró</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {[...log].reverse().map((e, i) => (
                  <tr key={`${e.at}-${i}`}>
                    <td className="py-2 pr-3 tabular-nums text-slate-300 whitespace-nowrap">{new Date(e.at).toLocaleTimeString('es-CR')}</td>
                    <td className="py-2 pr-3 text-slate-100">{e.seatNumber} · {e.fullName}</td>
                    <td className={`py-2 pr-3 font-semibold ${e.event === 'entrada' ? 'text-emerald-300' : 'text-rose-300'}`}>{e.event === 'entrada' ? 'Entrada' : 'Salida'}</td>
                    <td className="py-2 text-slate-400 whitespace-nowrap">{e.actor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

/** Nombre de la sesión y de la cámara: se ven en el tablero, los celulares, la página pública y el acta. */
function SessionInfoCard({ state, onUpdateSession }: { state: ParliamentState; onUpdateSession: (p: Partial<ParliamentState['session']>) => Promise<boolean> }) {
  const [title, setTitle] = useState(state.session.title);
  const [chamber, setChamber] = useState(state.session.chamberName);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const ended = !!state.session.endedAt;
  useEffect(() => {
    setTitle(state.session.title);
    setChamber(state.session.chamberName);
  }, [state.session.title, state.session.chamberName]);
  const dirty = title.trim() !== state.session.title || chamber.trim() !== state.session.chamberName;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !chamber.trim()) return;
    setBusy(true);
    const ok = await onUpdateSession({ title: title.trim(), chamberName: chamber.trim() });
    setBusy(false);
    if (ok) {
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
    }
  };
  const input = 'w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 text-sm text-white disabled:opacity-60';
  return (
    <section className={CARD} aria-labelledby="session-info-h">
      <h2 id="session-info-h" className="text-base font-semibold text-white inline-flex items-center gap-2">
        <Pencil className="w-4 h-4 text-amber-400" /> Datos de la sesión
      </h2>
      <form onSubmit={save} className="space-y-3">
        <div>
          <label htmlFor="session-title" className="block text-xs text-slate-400 mb-1">Nombre de la sesión</label>
          <input id="session-title" required maxLength={160} disabled={ended} value={title} onChange={(e) => setTitle(e.target.value)} className={input} placeholder="Sesión Ordinaria N.º 1" />
        </div>
        <div>
          <label htmlFor="session-chamber" className="block text-xs text-slate-400 mb-1">Nombre de la cámara u organización</label>
          <input id="session-chamber" required maxLength={160} disabled={ended} value={chamber} onChange={(e) => setChamber(e.target.value)} className={input} placeholder="Asamblea de Estudiantes" />
        </div>
        <p className="text-xs text-slate-400">Se ve en el tablero, los celulares, la página pública y el acta. El código de la sala no cambia.</p>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={busy || ended || !dirty || !title.trim() || !chamber.trim()} className="min-h-[44px] px-4 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-sm font-semibold text-slate-950">
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
          {saved && <span role="status" className="text-sm text-emerald-300">Guardado.</span>}
          {ended && <span className="text-xs text-slate-400">La sesión terminó: ya no se puede cambiar.</span>}
        </div>
      </form>
      <RulesEditor state={state} onUpdateSession={onUpdateSession} />
    </section>
  );
}

/** Reglas de votación de la sala, según el reglamento de cada organización. */
function RulesEditor({ state, onUpdateSession }: { state: ParliamentState; onUpdateSession: (p: Partial<ParliamentState['session']>) => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const voting = state.motions.some((m) => m.status === 'open');
  const locked = busy || voting || !!state.session.endedAt;
  const set = async (patch: Partial<ParliamentState['session']>) => {
    setBusy(true);
    await onUpdateSession(patch);
    setBusy(false);
  };
  const select = 'w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 text-sm text-white disabled:opacity-60';
  return (
    <div className="border-t border-slate-800 pt-4 space-y-3">
      <h3 className="text-sm font-semibold text-white">Reglas de votación</h3>
      <div>
        <label htmlFor="majority-base" className="block text-xs text-slate-400 mb-1">La mayoría absoluta y la calificada (2/3) se cuentan sobre</label>
        <select id="majority-base" disabled={locked} value={state.session.majorityBase} onChange={(e) => void set({ majorityBase: e.target.value as 'total' | 'present' })} className={select}>
          <option value="total">El total de miembros de la sala</option>
          <option value="present">Los miembros presentes al cerrar la votación</option>
        </select>
      </div>
      <div>
        <label htmlFor="zero-tie" className="block text-xs text-slate-400 mb-1">En mayoría simple, si nadie vota a favor ni en contra (0 a 0)</label>
        <select id="zero-tie" disabled={locked} value={state.session.zeroTie} onChange={(e) => void set({ zeroTie: e.target.value as 'empate' | 'rechazado' })} className={select}>
          <option value="empate">Es empate (se puede repetir la votación)</option>
          <option value="rechazado">Se rechaza</option>
        </select>
      </div>
      <p className="text-xs text-slate-400">{voting ? 'Con una votación abierta no se pueden cambiar las reglas.' : 'Revíselas con su reglamento antes de la primera votación. Cada cambio queda en la auditoría.'}</p>
    </div>
  );
}
