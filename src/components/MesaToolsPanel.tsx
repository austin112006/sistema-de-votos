import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Copy, Download, FileSpreadsheet, FileText, Globe, KeyRound, Mail, Printer, ShieldAlert, ShieldCheck, Square } from 'lucide-react';
import type { AttendanceEvent } from '../types/parliament';
import { downloadBackup, downloadSessionsExcel, stateToExportSession } from '../lib/exports';
import type { ParliamentState, PublicMode } from '../types/parliament';
import { errorText, type RpcResult } from '../lib/supabaseSync';
import { appUrl, demoMinutesContent, openPrintWindow, printCards, printMinutes } from '../lib/printing';
import { CARD } from './RoomSettingsPanel';

/** Llamada con la clave de la Mesa ya incluida. */
export type MesaCall = (fn: string, args?: Record<string, unknown>) => Promise<RpcResult>;

const BTN = 'min-h-[44px] px-4 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50';
const SELECT = 'w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 text-sm text-white';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const randomKey = (n = 12) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => CODE_CHARS[x % CODE_CHARS.length]).join('');

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard?.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 2000); })}
      className={`${BTN} bg-[#1E293B] border border-slate-700 text-slate-100`}
    >
      {done ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />} {done ? 'Copiado' : label}
    </button>
  );
}

// ---------------------------------------------------------------- Página pública
export function PublicPageCard({ state, online, onUpdateSession }: { state: ParliamentState; online: boolean; onUpdateSession: (p: Partial<ParliamentState['session']>) => Promise<boolean> }) {
  const code = state.session.publicCode;
  const url = online && code ? appUrl({ mode: 'public', p: code }) : '';
  const [qr, setQr] = useState('');
  useEffect(() => {
    if (!url) return setQr('');
    void QRCode.toDataURL(url, { margin: 1, width: 220 }).then(setQr).catch(() => setQr(''));
  }, [url]);
  return (
    <section className={CARD} aria-labelledby="pub-h">
      <h2 id="pub-h" className="text-base font-semibold text-white inline-flex items-center gap-2"><Globe className="w-4 h-4 text-sky-400" /> Página pública y pantalla de sala</h2>
      <p className="text-sm text-slate-400">Para proyectar en la sala o compartir con el público. Nunca muestra claves ni PIN.</p>
      <div>
        <label htmlFor="public-mode" className="block text-xs text-slate-400 mb-1">Qué se muestra</label>
        <select id="public-mode" className={SELECT} value={state.session.publicMode} disabled={!online} onChange={(e) => void onUpdateSession({ publicMode: e.target.value as PublicMode })}>
          <option value="off">Nada (página desactivada)</option>
          <option value="totals">Solo totales (sin nombres por voto)</option>
          <option value="nominal">Voto nominal (quién votó qué, salvo voto secreto)</option>
        </select>
      </div>
      {!online ? (
        <p className="text-sm text-amber-200">Disponible al crear la sala en línea.</p>
      ) : state.session.publicMode === 'off' ? (
        <p className="text-sm text-slate-300">La página pública está desactivada.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-4">
          {qr && <img src={qr} alt="QR de la página pública" className="w-28 h-28 rounded bg-white p-1" />}
          <div className="space-y-2 min-w-0">
            <p className="text-xs text-slate-300 break-all">{url}</p>
            <div className="flex flex-wrap gap-2">
              <CopyButton text={url} label="Copiar enlace" />
              <a href={url} target="_blank" rel="noopener noreferrer" className={`${BTN} bg-sky-600 text-white`}>Abrir pantalla</a>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- Secretaría
export function SecretaryKeyCard({ online, mesa }: { online: boolean; mesa: MesaCall }) {
  const [shown, setShown] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (key: string | null) => {
    setBusy(true);
    const r = await mesa('presidency_set_secretary_key', { p_secretary_key: key });
    setBusy(false);
    if (!r.ok) return setMsg(errorText(r.error));
    setShown(key);
    setMsg(key ? null : 'Clave de Secretaría revocada.');
  };
  return (
    <section className={CARD} aria-labelledby="sec-h">
      <h2 id="sec-h" className="text-base font-semibold text-white inline-flex items-center gap-2"><KeyRound className="w-4 h-4 text-amber-400" /> Clave de Secretaría</h2>
      <p className="text-sm text-slate-400">
        La Secretaría entra por «Presidencia» con su propia clave. Puede registrar asistencia, revisar la auditoría y emitir el acta, pero no abrir ni cerrar votaciones.
      </p>
      {!online ? (
        <p className="text-sm text-amber-200">Disponible al crear la sala en línea.</p>
      ) : (
        <>
          {shown && (
            <div className="rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 space-y-2">
              <p className="text-sm text-amber-100">Entréguela en persona. No se vuelve a mostrar.</p>
              <p className="font-mono text-2xl tracking-widest text-white" data-testid="secretary-key">{shown}</p>
              <CopyButton text={shown} label="Copiar clave" />
            </div>
          )}
          {msg && <p role="status" className="text-sm text-slate-200">{msg}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void run(randomKey())} className={`${BTN} bg-amber-600 text-slate-950`}>Crear clave nueva</button>
            <button type="button" disabled={busy} onClick={() => void run(null)} className={`${BTN} bg-[#1E293B] border border-slate-700`}>Revocar</button>
          </div>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- Acceso de miembros: correo y tarjetas
export function MemberAccessCard({ state, online, mesa, onUpdateSession }: { state: ParliamentState; online: boolean; mesa: MesaCall; onUpdateSession: (p: Partial<ParliamentState['session']>) => Promise<boolean> }) {
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sorted = [...state.members].sort((a, b) => a.seatNumber - b.seatNumber);
  const memberKey = sorted.map((m) => m.id).join();
  useEffect(() => {
    if (!online) return;
    void mesa('presidency_emails').then((r) => {
      if (r.ok) setEmails(r.emails ?? {});
      setLoaded(true);
    });
  }, [online, mesa, memberKey]);

  const save = async () => {
    setBusy(true);
    const r = await mesa('presidency_set_emails', { p_rows: sorted.map((m) => ({ id: m.id, email: emails[m.id] ?? '' })) });
    setBusy(false);
    setMsg(r.ok ? 'Correos guardados.' : errorText(r.error));
  };
  const cards = async () => {
    const w = openPrintWindow('Tarjetas');
    if (!w) return setMsg('El navegador bloqueó la ventana. Permita ventanas emergentes para este sitio.');
    await printCards(w, state.session.code, state.session.title, sorted);
  };

  return (
    <section className={CARD} aria-labelledby="acc-h">
      <h2 id="acc-h" className="text-base font-semibold text-white inline-flex items-center gap-2"><Mail className="w-4 h-4 text-sky-400" /> Ingreso de los miembros</h2>
      <div>
        <label htmlFor="access-mode" className="block text-xs text-slate-400 mb-1">Forma de ingreso</label>
        <select id="access-mode" className={SELECT} disabled={!online} value={state.session.accessMode} onChange={(e) => void onUpdateSession({ accessMode: e.target.value as 'pin' | 'email' | 'both' })}>
          <option value="pin">Curul y PIN</option>
          <option value="email">Solo correo institucional</option>
          <option value="both">PIN o correo institucional</option>
        </select>
        <p className="mt-1 text-xs text-slate-400">Con correo, el miembro recibe un código en su correo y entra sin PIN.</p>
      </div>
      {online && state.session.accessMode !== 'pin' && (
        <div className="space-y-2">
          {!loaded ? <p className="text-sm text-slate-400">Cargando correos…</p> : sorted.map((m) => (
            <div key={m.id} className="grid grid-cols-[3rem_1fr] items-center gap-2">
              <span className="text-sm font-semibold text-slate-300">#{m.seatNumber}</span>
              <input
                type="email"
                aria-label={`Correo de ${m.fullName}`}
                placeholder={`Correo de ${m.fullName}`}
                value={emails[m.id] ?? ''}
                onChange={(e) => setEmails((x) => ({ ...x, [m.id]: e.target.value }))}
                className="min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 text-sm text-white"
              />
            </div>
          ))}
          <button type="button" disabled={busy || !loaded} onClick={() => void save()} className={`${BTN} bg-amber-600 text-slate-950`}>Guardar correos</button>
        </div>
      )}
      <div className="border-t border-slate-800 pt-3 space-y-2">
        <p className="text-sm text-slate-300">Tarjetas imprimibles: 8 por hoja, con QR (sala y curul) y el PIN escrito. El QR no contiene el PIN.</p>
        <button type="button" disabled={!online || sorted.length === 0} onClick={() => void cards()} className={`${BTN} bg-[#1E293B] border border-slate-700`}>
          <Printer className="w-4 h-4" /> Imprimir tarjetas
        </button>
        {!online && <p className="text-xs text-amber-200">Disponible al crear la sala en línea.</p>}
      </div>
      {msg && <p role="status" className="text-sm text-slate-200">{msg}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- Auditoría
type AuditRow = { id: number; at: string; actor: string; action: string; detail: Record<string, unknown> };
const ACTION_TEXT: Record<string, string> = {
  votacion_abierta: 'Abrió votación', votacion_cerrada: 'Cerró votación', votacion_anulada: 'Anuló votación', resultado_declarado: 'Ratificó resultado',
  segunda_ronda: 'Segunda ronda', entrada: 'Entrada', salida: 'Salida', iniciativa_creada: 'Creó iniciativa', iniciativa_editada: 'Editó iniciativa',
  iniciativa_eliminada: 'Eliminó iniciativa', miembro_agregado: 'Agregó miembro', miembro_editado: 'Editó miembro', miembro_eliminado: 'Eliminó miembro',
  receso_iniciado: 'Inició receso', receso_modificado: 'Cambió receso', receso_terminado: 'Terminó receso', sesion_configurada: 'Cambió la configuración',
  sesion_terminada: 'Terminó la sesión', acta_emitida: 'Emitió acta', secretaria_autorizada: 'Autorizó Secretaría', secretaria_revocada: 'Revocó Secretaría',
  voto_puesto_por_mesa: 'Voto registrado por la Mesa', voto_retirado_por_mesa: 'Voto retirado por la Mesa', telefono_desconectado: 'Desconectó teléfono',
  telefono_reemplazado: 'Curul abierta en otro teléfono', mensaje_enviado: 'Envió mensaje', quorum_alcanzado: 'Se alcanzó el quórum', quorum_perdido: 'Se perdió el quórum',
};

export function AuditCard({ online, mesa, rev }: { online: boolean; mesa: MesaCall; rev: string }) {
  const [data, setData] = useState<{ intact: boolean; entries: AuditRow[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!online) return;
    void mesa('mesa_audit').then((r) => (r.ok ? (setData({ intact: r.intact, entries: r.entries }), setErr(null)) : setErr(errorText(r.error))));
  }, [online, mesa, rev]);
  return (
    <section className={CARD} aria-labelledby="aud-h">
      <h2 id="aud-h" className="text-base font-semibold text-white inline-flex items-center gap-2"><FileText className="w-4 h-4 text-sky-400" /> Auditoría</h2>
      <p className="text-sm text-slate-400">Registro encadenado de cada cambio. Si alguien lo altera, la cadena deja de cuadrar.</p>
      {!online ? <p className="text-sm text-amber-200">Disponible al crear la sala en línea.</p> : err ? <p role="alert" className="text-sm text-rose-300">{err}</p> : !data ? <p className="text-sm text-slate-400">Cargando…</p> : (
        <>
          <p className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${data.intact ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/20 text-rose-100'}`}>
            {data.intact ? <ShieldCheck className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
            {data.intact ? 'Registro íntegro' : 'ATENCIÓN: el registro fue alterado'}
          </p>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-slate-400"><tr><th className="py-1 pr-2 font-medium">Hora</th><th className="py-1 px-2 font-medium">Quién</th><th className="py-1 pl-2 font-medium">Qué</th></tr></thead>
              <tbody className="divide-y divide-slate-800">
                {data.entries.slice(0, 200).map((e) => (
                  <tr key={e.id}>
                    <td className="py-1.5 pr-2 tabular-nums text-slate-400 whitespace-nowrap">{new Date(e.at).toLocaleTimeString('es-CR')}</td>
                    <td className="py-1.5 px-2 text-slate-300">{e.actor}</td>
                    <td className="py-1.5 pl-2 text-slate-100">
                      {ACTION_TEXT[e.action] ?? e.action.replace(/_/g, ' ')}
                      {Object.keys(e.detail ?? {}).length > 0 && (
                        <span className="block text-xs text-slate-400">{Object.entries(e.detail).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- Fin de sesión y acta
export function EndSessionCard({
  state, online, canEnd, mesa, onEndSession,
}: { state: ParliamentState; online: boolean; canEnd: boolean; mesa: MesaCall; onEndSession: () => Promise<boolean> }) {
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ended = !!state.session.endedAt;

  const issue = async () => {
    const w = openPrintWindow('Acta');
    if (!w) return setMsg('El navegador bloqueó la ventana. Permita ventanas emergentes para este sitio.');
    if (!online) return printMinutes(w, demoMinutesContent(state), null, true);
    setBusy(true);
    const r = await mesa('mesa_issue_minutes');
    setBusy(false);
    if (!r.ok) {
      w.close();
      return setMsg(errorText(r.error));
    }
    await printMinutes(w, r.content, r.hash);
  };
  const reprint = async (code: string) => {
    const w = openPrintWindow('Acta');
    if (!w) return setMsg('El navegador bloqueó la ventana. Permita ventanas emergentes para este sitio.');
    const r = await mesa('verify_minutes', { p_code: code });
    if (!r.ok) {
      w.close();
      return setMsg(errorText(r.error));
    }
    await printMinutes(w, r.content, r.hash);
  };

  return (
    <section className={CARD} aria-labelledby="end-h">
      <h2 id="end-h" className="text-base font-semibold text-white inline-flex items-center gap-2"><Square className="w-4 h-4 text-rose-400" /> Cierre de sesión y acta</h2>
      {!ended ? (
        <>
          <p className="text-sm text-slate-400">Al terminar, la sala queda en solo lectura y se puede emitir el acta oficial con código de verificación.</p>
          {!canEnd ? (
            <p className="text-sm text-slate-300">Solo la Presidencia puede terminar la sesión.</p>
          ) : confirm ? (
            <div className="rounded-lg border border-rose-700/70 bg-rose-950/60 p-3 space-y-2">
              <p className="text-sm text-rose-100">¿Terminar la sesión? Ya no se podrá votar, cambiar asistencia ni editar nada.</p>
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={async () => { setBusy(true); const ok = await onEndSession(); setBusy(false); if (ok) setConfirm(false); }} className={`${BTN} bg-rose-600 text-white`}>Sí, terminar sesión</button>
                <button type="button" onClick={() => setConfirm(false)} className={`${BTN} bg-slate-800`}>Volver</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirm(true)} className={`${BTN} bg-rose-700 text-white`}>Terminar sesión</button>
          )}
        </>
      ) : (
        <>
          <p className="text-sm text-emerald-200">Sesión terminada el {new Date(state.session.endedAt!).toLocaleString('es-CR')}.</p>
          <button type="button" disabled={busy} onClick={() => void issue()} className={`${BTN} bg-amber-600 text-slate-950`}>
            <Printer className="w-4 h-4" /> {busy ? 'Emitiendo…' : online ? 'Emitir acta oficial (PDF)' : 'Ver acta de demostración'}
          </button>
          {state.minutes.length > 0 && (
            <ul className="space-y-2">
              {state.minutes.map((a) => (
                <li key={a.code} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2">
                  <span className="text-sm text-slate-100">{a.number} · código <strong className="font-mono">{a.code}</strong></span>
                  <span className="flex gap-2">
                    <button type="button" onClick={() => void reprint(a.code)} className={`${BTN} bg-[#1E293B] border border-slate-700`}>Imprimir</button>
                    <a href={appUrl({ mode: 'verify', acta: a.code })} target="_blank" rel="noopener noreferrer" className={`${BTN} bg-[#1E293B] border border-slate-700`}>Verificar</a>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {msg && <p role="alert" className="text-sm text-rose-200">{msg}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- Respaldo y Excel
export function BackupCard({ state, online, mesa, loadAttendanceLog }: { state: ParliamentState; online: boolean; mesa: MesaCall; loadAttendanceLog: () => Promise<AttendanceEvent[] | null> }) {
  const [busy, setBusy] = useState<'xlsx' | 'json' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const excel = async () => {
    setBusy('xlsx');
    const log = online ? await loadAttendanceLog() : null;
    downloadSessionsExcel([stateToExportSession(state, log)], `${state.session.code} ${state.session.title}`);
    setBusy(null);
  };
  const json = async () => {
    setBusy('json');
    const [log, audit] = online ? await Promise.all([loadAttendanceLog(), mesa('mesa_audit')]) : [null, null];
    downloadBackup(state, {
      entradasYSalidas: log ?? state.attendanceLog ?? [],
      auditoria: audit && audit.ok ? { integra: audit.intact, registros: audit.entries } : null,
    });
    setBusy(null);
    setMsg('Respaldo descargado. Guárdelo junto con el acta en un lugar seguro (por ejemplo, Google Drive).');
  };
  return (
    <section className={CARD} aria-labelledby="bak-h">
      <h2 id="bak-h" className="text-base font-semibold text-white inline-flex items-center gap-2"><Download className="w-4 h-4 text-sky-400" /> Respaldo y Excel</h2>
      <p className="text-sm text-slate-400">El plan gratis de Supabase no guarda copias de seguridad. Descargue un respaldo al terminar cada sesión.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!!busy} onClick={() => void excel()} className={`${BTN} bg-emerald-700 hover:bg-emerald-600 text-white`}>
          <FileSpreadsheet className="w-4 h-4" /> {busy === 'xlsx' ? 'Preparando…' : 'Excel de esta sesión'}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void json()} className={`${BTN} bg-[#1E293B] border border-slate-700`}>
          <Download className="w-4 h-4" /> {busy === 'json' ? 'Preparando…' : 'Respaldo completo (JSON)'}
        </button>
      </div>
      <p className="text-xs text-slate-400">El Excel trae asistencia, votaciones y votos nominales. El respaldo trae todo, incluida la auditoría, pero no los PIN.</p>
      {msg && <p role="status" className="text-sm text-emerald-200">{msg}</p>}
    </section>
  );
}
