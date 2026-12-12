import React, { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Building2, FileSpreadsheet, KeyRound, LogOut, Plus, Trash2 } from 'lucide-react';
import { downloadSessionsExcel } from '../lib/exports';
import type { MemberRole, Motion } from '../types/parliament';
import { callRpc, errorText, motionRow } from '../lib/supabaseSync';
import { PublicArchiveView } from './PublicView';
import { CARD } from './RoomSettingsPanel';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface OrgMember {
  id: string; fullName: string; seatNumber: number; faction: string; factionColor: string; role: MemberRole; email: string | null; active: boolean;
}
export interface OrgTemplate { id: string; name: string; items: any[]; updatedAt: string }
type OrgAuth = { code: string; key: string };

const ORG_KEY = 'camara_org_v1';
const loadAuth = (): OrgAuth | null => {
  try { return JSON.parse(sessionStorage.getItem(ORG_KEY) ?? 'null'); } catch { return null; }
};
const saveAuth = (a: OrgAuth | null) => {
  try { if (a) sessionStorage.setItem(ORG_KEY, JSON.stringify(a)); else sessionStorage.removeItem(ORG_KEY); } catch { /* sin almacenamiento */ }
};
const INPUT = 'w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 text-sm text-white';
const BTN = 'min-h-[44px] px-4 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50';
const COLORS = ['#38BDF8', '#F97316', '#A855F7', '#22C55E', '#EAB308', '#EC4899', '#94A3B8'];

interface Props {
  client: SupabaseClient;
  /** Sala en línea abierta con clave de Presidencia en esta pestaña. */
  roomReady: boolean;
  roomCode: string;
  agenda: Motion[];
  onApplyRoster: (members: OrgMember[], org: OrgAuth) => Promise<string | null>;
  onApplyTemplate: (items: any[]) => Promise<string | null>;
  onLinkRoom: (org: OrgAuth) => Promise<string | null>;
}

export function OrgView(props: Props) {
  const [auth, setAuth] = useState<OrgAuth | null>(loadAuth);
  const [org, setOrg] = useState<{ name: string; code: string; members: OrgMember[]; templates: OrgTemplate[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'padron' | 'salas' | 'plantillas' | 'archivo' | 'estadisticas'>('padron');

  const reload = useCallback(async (a: OrgAuth) => {
    const r = await callRpc(props.client, 'org_get', { p_org_code: a.code, p_org_key: a.key });
    if (!r.ok) {
      setError(errorText(r.error === 'UNAUTHORIZED' ? 'ORG_UNAUTHORIZED' : r.error));
      return false;
    }
    setOrg({ name: r.name, code: r.code, members: r.members, templates: r.templates });
    setError(null);
    return true;
  }, [props.client]);
  useEffect(() => void (auth && reload(auth)), [auth, reload]);

  if (!auth || !org) return <OrgLogin client={props.client} error={error} onReady={async (a) => { if (await reload(a)) { saveAuth(a); setAuth(a); } }} />;

  const logout = () => { saveAuth(null); setAuth(null); setOrg(null); };
  const tabs = [['padron', 'Padrón'], ['salas', 'Salas'], ['plantillas', 'Plantillas'], ['archivo', 'Archivo'], ['estadisticas', 'Estadísticas y Excel']] as const;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm text-slate-400 inline-flex items-center gap-2"><Building2 className="w-4 h-4" /> Institución {org.code}</div>
          <h1 className="text-2xl font-bold text-white">{org.name}</h1>
        </div>
        <button type="button" onClick={logout} className={`${BTN} bg-[#1E293B] border border-slate-700`}><LogOut className="w-4 h-4" /> Salir</button>
      </div>
      <div role="tablist" className="flex flex-wrap gap-2">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} type="button" onClick={() => setTab(id)} className={`${BTN} ${tab === id ? 'bg-amber-600 text-slate-950' : 'bg-[#1E293B] border border-slate-700'}`}>{label}</button>
        ))}
      </div>
      {!props.roomReady && (tab === 'padron' || tab === 'plantillas') && (
        <p className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2.5 text-sm text-sky-100">
          Para cargar el padrón o una plantilla en una sala, abra primero la sala en línea con la clave de Presidencia en esta pestaña.
        </p>
      )}
      {tab === 'padron' && <Roster {...props} auth={auth} members={org.members} onSaved={() => reload(auth)} />}
      {tab === 'salas' && <Rooms client={props.client} auth={auth} />}
      {tab === 'plantillas' && <Templates {...props} auth={auth} templates={org.templates} onSaved={() => reload(auth)} />}
      {tab === 'archivo' && <PublicArchiveView client={props.client} search="org_archive" extra={{ p_org_code: auth.code, p_org_key: auth.key }} />}
      {tab === 'estadisticas' && <Stats client={props.client} auth={auth} />}
    </div>
  );
}

function OrgLogin({ client, error, onReady }: { client: SupabaseClient; error: string | null; onReady: (a: OrgAuth) => Promise<void> }) {
  const [mode, setMode] = useState<'login' | 'create'>('login');
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [master, setMaster] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    if (mode === 'create') {
      const r = await callRpc(client, 'create_org', { p_org_code: code, p_org_key: key, p_name: name, p_master_key: master });
      if (!r.ok) {
        setBusy(false);
        return setMsg(r.error === 'KEY_TOO_SHORT' ? 'La clave debe tener al menos 10 caracteres.' : r.error === 'INVALID_CODE' ? 'El código debe tener de 4 a 24 letras, números o guiones.' : r.error === 'DUPLICATE_CODE' ? 'Ese código de institución ya existe.' : errorText(r.error));
      }
    }
    await onReady({ code: code.trim().toUpperCase(), key: key.trim() });
    setBusy(false);
  };
  return (
    <section className={`${CARD} max-w-md mx-auto`}>
      <h1 className="text-xl font-bold text-white inline-flex items-center gap-2"><Building2 className="w-5 h-5 text-amber-400" /> Institución</h1>
      <p className="text-sm text-slate-400">Padrón permanente, plantillas del orden del día, archivo y estadísticas de todas sus sesiones.</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => setMode('login')} className={`${BTN} flex-1 ${mode === 'login' ? 'bg-amber-600 text-slate-950' : 'bg-[#1E293B] border border-slate-700'}`}>Entrar</button>
        <button type="button" onClick={() => setMode('create')} className={`${BTN} flex-1 ${mode === 'create' ? 'bg-amber-600 text-slate-950' : 'bg-[#1E293B] border border-slate-700'}`}>Crear institución</button>
      </div>
      <form onSubmit={submit} className="space-y-3">
        {mode === 'create' && (
          <div><label htmlFor="org-name" className="block text-xs text-slate-400 mb-1">Nombre</label><input id="org-name" required value={name} onChange={(e) => setName(e.target.value)} className={INPUT} placeholder="Asamblea de Estudiantes" /></div>
        )}
        <div><label htmlFor="org-code" className="block text-xs text-slate-400 mb-1">Código de institución</label><input id="org-code" required value={code} onChange={(e) => setCode(e.target.value)} className={`${INPUT} uppercase`} placeholder="AEMED-UCR" /></div>
        <div><label htmlFor="org-key" className="block text-xs text-slate-400 mb-1">Clave de institución</label><input id="org-key" type="password" required value={key} onChange={(e) => setKey(e.target.value)} className={INPUT} placeholder={mode === 'create' ? 'Mínimo 10 caracteres' : ''} /></div>
        {mode === 'create' && (
          <div>
            <label htmlFor="org-master" className="block text-xs text-slate-400 mb-1">Clave maestra del administrador</label>
            <input id="org-master" type="password" required value={master} onChange={(e) => setMaster(e.target.value)} className={INPUT} />
            <p className="mt-1 text-xs text-slate-400">La define quien administra el proyecto de Supabase. Evita que cualquiera cree instituciones y salas.</p>
          </div>
        )}
        {mode === 'create' && <p className="text-xs text-amber-200">Guarde la clave de institución: no se puede recuperar.</p>}
        {(msg || error) && <p role="alert" className="text-sm text-rose-300">{msg ?? error}</p>}
        <button type="submit" disabled={busy} className={`${BTN} w-full bg-amber-600 text-slate-950`}>{busy ? 'Un momento…' : mode === 'create' ? 'Crear y entrar' : 'Entrar'}</button>
      </form>
    </section>
  );
}

function Roster({ client, auth, members, onSaved, roomReady, onApplyRoster, onLinkRoom }: Props & { auth: OrgAuth; members: OrgMember[]; onSaved: () => Promise<boolean> }) {
  const [rows, setRows] = useState<OrgMember[]>(members);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState('');
  useEffect(() => setRows(members), [members]);
  const set = (id: string, patch: Partial<OrgMember>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const nextSeat = () => rows.reduce((a, x) => Math.max(a, x.seatNumber), 0) + 1;
  const add = () => setRows((r) => [...r, { id: crypto.randomUUID(), fullName: '', seatNumber: nextSeat(), faction: 'Independiente', factionColor: '#94A3B8', role: 'Diputado', email: null, active: true }]);
  const importBulk = () => {
    let seat = nextSeat();
    const factions = new Map(rows.map((x) => [x.faction, x.factionColor]));
    const added = bulk.split('\n').map((l) => l.split(/[,;\t]/).map((x) => x.trim())).filter((p) => p[0]).map((p) => {
      const faction = p[2] || 'Independiente';
      if (!factions.has(faction)) factions.set(faction, COLORS[factions.size % COLORS.length]);
      const n = parseInt(p[1], 10);
      return {
        id: crypto.randomUUID(), fullName: p[0], seatNumber: Number.isFinite(n) && n > 0 ? n : seat++, faction, factionColor: factions.get(faction)!,
        role: (['Presidencia', 'Secretaría', 'Diputado'].includes(p[3]) ? p[3] : 'Diputado') as MemberRole, email: p[4] || null, active: true,
      };
    });
    setRows((r) => [...r, ...added]);
    setBulk('');
  };
  const save = async () => {
    setBusy(true);
    const bad = rows.find((x) => !x.fullName.trim());
    if (bad) {
      setBusy(false);
      return setMsg('Hay filas sin nombre.');
    }
    const r = await callRpc(client, 'org_save_members', { p_org_code: auth.code, p_org_key: auth.key, p_rows: rows, p_replace: true });
    setBusy(false);
    setMsg(r.ok ? 'Padrón guardado.' : errorText(r.error));
    if (r.ok) await onSaved();
  };
  const apply = async () => {
    setBusy(true);
    const err = await onApplyRoster(members.filter((m) => m.active), auth);
    setBusy(false);
    setMsg(err ?? 'Padrón cargado en la sala, con PIN nuevos. La sala quedó vinculada a la institución.');
  };
  const dirty = JSON.stringify(rows) !== JSON.stringify(members);
  return (
    <section className={CARD}>
      <h2 className="text-base font-semibold text-white">Padrón permanente ({rows.filter((x) => x.active).length} activos)</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="text-left text-slate-400"><tr><th className="py-1 font-medium">Curul</th><th className="font-medium">Nombre</th><th className="font-medium">Bancada</th><th className="font-medium">Color</th><th className="font-medium">Rol</th><th className="font-medium">Correo</th><th className="font-medium">Activo</th><th /></tr></thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id}>
                <td className="pr-1 py-1"><input aria-label="Curul" type="number" min={1} value={m.seatNumber} onChange={(e) => set(m.id, { seatNumber: Number(e.target.value) })} className={`${INPUT} w-20`} /></td>
                <td className="pr-1"><input aria-label="Nombre" value={m.fullName} onChange={(e) => set(m.id, { fullName: e.target.value })} className={INPUT} /></td>
                <td className="pr-1"><input aria-label="Bancada" value={m.faction} onChange={(e) => set(m.id, { faction: e.target.value })} className={INPUT} /></td>
                <td className="pr-1"><input aria-label="Color" type="color" value={m.factionColor} onChange={(e) => set(m.id, { factionColor: e.target.value })} className="h-11 w-12 rounded border border-slate-700 bg-transparent" /></td>
                <td className="pr-1">
                  <select aria-label="Rol" value={m.role} onChange={(e) => set(m.id, { role: e.target.value as MemberRole })} className={INPUT}>
                    <option>Diputado</option><option>Presidencia</option><option>Secretaría</option>
                  </select>
                </td>
                <td className="pr-1"><input aria-label="Correo" type="email" value={m.email ?? ''} onChange={(e) => set(m.id, { email: e.target.value || null })} className={INPUT} /></td>
                <td className="pr-1 text-center"><input aria-label="Activo" type="checkbox" checked={m.active} onChange={(e) => set(m.id, { active: e.target.checked })} className="w-5 h-5 accent-amber-500" /></td>
                <td><button type="button" aria-label={`Quitar ${m.fullName}`} onClick={() => setRows((r) => r.filter((x) => x.id !== m.id))} className="min-h-[44px] min-w-[44px] text-rose-400"><Trash2 className="w-4 h-4 mx-auto" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={add} className={`${BTN} bg-[#1E293B] border border-slate-700`}><Plus className="w-4 h-4" /> Agregar fila</button>
        <button type="button" disabled={busy || !dirty} onClick={() => void save()} className={`${BTN} bg-amber-600 text-slate-950`}>Guardar padrón</button>
      </div>
      <details className="rounded-lg border border-slate-700 p-3">
        <summary className="cursor-pointer text-sm font-semibold">Pegar una lista</summary>
        <p className="mt-2 text-xs text-slate-400">Una persona por línea: Nombre, Curul, Bancada, Rol, Correo (curul, rol y correo son opcionales).</p>
        <textarea aria-label="Lista para pegar" value={bulk} onChange={(e) => setBulk(e.target.value)} rows={4} className="mt-2 w-full rounded-lg border border-slate-700 bg-[#0B1120] p-2 text-sm" />
        <button type="button" disabled={!bulk.trim()} onClick={importBulk} className={`${BTN} mt-2 bg-[#1E293B] border border-slate-700`}>Agregar a la tabla</button>
      </details>
      <div className="border-t border-slate-800 pt-3 space-y-2">
        <p className="text-sm text-slate-300">Cargar en la sala {props_room(roomReady)} reemplaza sus miembros por los activos de este padrón, con PIN nuevos, y vincula la sala a la institución.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !roomReady || dirty || members.every((m) => !m.active)} onClick={() => void apply()} className={`${BTN} bg-sky-600 text-white`}>Cargar padrón en la sala</button>
          <button type="button" disabled={busy || !roomReady} onClick={async () => setMsg((await onLinkRoom(auth)) ?? 'Sala vinculada: aparecerá en el archivo y las estadísticas.')} className={`${BTN} bg-[#1E293B] border border-slate-700`}>Solo vincular la sala</button>
        </div>
        {dirty && <p className="text-xs text-amber-200">Guarde el padrón antes de cargarlo.</p>}
      </div>
      {msg && <p role="status" className="text-sm text-slate-100">{msg}</p>}
    </section>
  );
}
const props_room = (ready: boolean) => (ready ? 'abierta' : '(abra una sala en línea primero)');

/** Filas de plantilla: como presidency_save_motions, sin id ni proyecto padre. */
export function templateItems(agenda: Motion[]) {
  return [...agenda]
    .filter((m) => !m.isTest && m.motionType !== 'Votación en bloque')
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((m) => {
      const { id: _id, parentId: _p, sortOrder: _s, ...rest } = motionRow(m);
      return { ...rest, motionType: rest.motionType === 'Enmienda' ? 'Moción de Fondo' : rest.motionType };
    });
}

function Templates({ client, auth, templates, onSaved, roomReady, agenda, onApplyTemplate }: Props & { auth: OrgAuth; templates: OrgTemplate[]; onSaved: () => Promise<boolean> }) {
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const items = templateItems(agenda);
  const saveCurrent = async () => {
    setBusy(true);
    const r = await callRpc(client, 'org_save_template', { p_org_code: auth.code, p_org_key: auth.key, p_template_id: null, p_name: name, p_items: items });
    setBusy(false);
    setMsg(r.ok ? 'Plantilla guardada.' : errorText(r.error));
    if (r.ok) { setName(''); await onSaved(); }
  };
  const remove = async (id: string) => {
    const r = await callRpc(client, 'org_delete_template', { p_org_code: auth.code, p_org_key: auth.key, p_template_id: id });
    setPendingDelete(null);
    if (!r.ok) setMsg(errorText(r.error));
    await onSaved();
  };
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <section className={CARD}>
        <h2 className="text-base font-semibold text-white">Plantillas del orden del día</h2>
        {templates.length === 0 ? <p className="text-sm text-slate-400">Aún no hay plantillas.</p> : (
          <ul className="space-y-2">
            {templates.map((t) => (
              <li key={t.id} className="rounded-lg border border-slate-700 bg-[#0B1120] p-3 space-y-2">
                <div className="flex justify-between gap-2"><strong>{t.name}</strong><span className="text-xs text-slate-400">{t.items.length} puntos</span></div>
                <p className="text-xs text-slate-400">{t.items.map((x: any) => x.code).join(' · ')}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy || !roomReady} onClick={async () => { setBusy(true); const e = await onApplyTemplate(t.items); setBusy(false); setMsg(e ?? `«${t.name}» se agregó al orden del día de la sala.`); }} className={`${BTN} bg-sky-600 text-white`}>Agregar a la sala</button>
                  <button type="button" onClick={() => (pendingDelete === t.id ? void remove(t.id) : setPendingDelete(t.id))} className={`${BTN} bg-[#1E293B] border border-slate-700 text-rose-300`}>{pendingDelete === t.id ? '¿Eliminar?' : 'Eliminar'}</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className={CARD}>
        <h2 className="text-base font-semibold text-white">Guardar el orden del día actual</h2>
        <p className="text-sm text-slate-400">{items.length ? `${items.length} puntos: ${items.map((x) => x.code).join(', ')}` : 'La sala abierta no tiene puntos en el orden del día.'}</p>
        <label htmlFor="tpl-name" className="block text-xs text-slate-400">Nombre de la plantilla</label>
        <input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} className={INPUT} placeholder="Sesión ordinaria" />
        <button type="button" disabled={busy || !name.trim() || !items.length} onClick={() => void saveCurrent()} className={`${BTN} bg-amber-600 text-slate-950`}>Guardar como plantilla</button>
      </section>
      {msg && <p role="status" className="lg:col-span-2 text-sm text-slate-100">{msg}</p>}
    </div>
  );
}

const KEY_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newKey = () => Array.from(crypto.getRandomValues(new Uint32Array(12)), (x) => KEY_CHARS[x % KEY_CHARS.length]).join('');

/** Salas de la institución: si se pierde la clave de Presidencia, aquí se genera otra. */
function Rooms({ client, auth }: { client: SupabaseClient; auth: OrgAuth }) {
  const [rooms, setRooms] = useState<any[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ code: string; key: string } | null>(null);
  const load = useCallback(async () => {
    const r = await callRpc(client, 'org_rooms', { p_org_code: auth.code, p_org_key: auth.key });
    if (r.ok) setRooms(r.rooms);
    else setErr(errorText(r.error));
  }, [client, auth]);
  useEffect(() => void load(), [load]);
  const reset = async (code: string) => {
    const key = newKey();
    const r = await callRpc(client, 'org_reset_room_key', { p_org_code: auth.code, p_org_key: auth.key, p_session_code: code, p_new_key: key });
    setConfirm(null);
    if (!r.ok) return setErr(errorText(r.error));
    setIssued({ code, key });
  };
  return (
    <section className={CARD}>
      <h2 className="text-base font-semibold text-white">Salas de la institución</h2>
      <p className="text-sm text-slate-400">Las salas creadas con esta institución. Si se pierde la clave de Presidencia, genere una nueva: la anterior deja de servir.</p>
      {issued && (
        <div role="status" className="rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 space-y-1">
          <p className="text-sm text-amber-100">Nueva clave de Presidencia de la sala <strong>{issued.code}</strong>. Entréguela en persona; no se vuelve a mostrar.</p>
          <p className="font-mono text-2xl tracking-widest text-white" data-testid="new-room-key">{issued.key}</p>
        </div>
      )}
      {err && <p role="alert" className="text-sm text-rose-300">{err}</p>}
      {!rooms ? <p className="text-sm text-slate-400">Cargando…</p> : rooms.length === 0 ? <p className="text-sm text-slate-300">Todavía no hay salas creadas con esta institución.</p> : (
        <ul className="divide-y divide-slate-800">
          {rooms.map((x) => (
            <li key={x.code} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="text-sm">
                <strong className="font-mono">{x.code}</strong> · {x.title}
                <span className="block text-xs text-slate-400">
                  {new Date(x.startedAt).toLocaleDateString('es-CR')} · {x.members} miembros · {x.endedAt ? 'Terminada' : 'Abierta'}
                </span>
              </span>
              {confirm === x.code ? (
                <span className="flex gap-2">
                  <button type="button" onClick={() => void reset(x.code)} className={`${BTN} bg-amber-600 text-slate-950`}>Sí, generar</button>
                  <button type="button" onClick={() => setConfirm(null)} className={`${BTN} bg-[#1E293B] border border-slate-700`}>No</button>
                </span>
              ) : (
                <button type="button" onClick={() => setConfirm(x.code)} aria-label={`Nueva clave de Presidencia para ${x.code}`} className={`${BTN} bg-[#1E293B] border border-slate-700`}>
                  <KeyRound className="w-4 h-4" /> Nueva clave
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stats({ client, auth }: { client: SupabaseClient; auth: OrgAuth }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [res, setRes] = useState<any>(null);
  const run = useCallback(async () => {
    setRes(await callRpc(client, 'org_stats', { p_org_code: auth.code, p_org_key: auth.key, p_from: from || null, p_to: to || null }));
  }, [client, auth, from, to]);
  useEffect(() => void run(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '—');
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const excel = async () => {
    setExporting(true);
    const r = await callRpc(client, 'org_export', { p_org_code: auth.code, p_org_key: auth.key, p_from: from || null, p_to: to || null });
    setExporting(false);
    if (!r.ok) return setExportMsg(errorText(r.error));
    if (!r.sessions.length) return setExportMsg('No hay salas en ese período.');
    downloadSessionsExcel(r.sessions, `${auth.code} ${from || 'inicio'} a ${to || 'hoy'}`);
    setExportMsg(`Excel con ${r.sessions.length} sesiones: hojas de sesiones, asistencia, votaciones y votos nominales.`);
  };
  return (
    <div className="space-y-4">
      <form onSubmit={(e) => { e.preventDefault(); void run(); }} className="flex flex-wrap items-end gap-2">
        <div><label htmlFor="st-from" className="block text-xs text-slate-400 mb-1">Desde</label><input id="st-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-700 bg-[#0B1120] px-2" /></div>
        <div><label htmlFor="st-to" className="block text-xs text-slate-400 mb-1">Hasta</label><input id="st-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-700 bg-[#0B1120] px-2" /></div>
        <button type="submit" className={`${BTN} bg-amber-600 text-slate-950`}>Calcular</button>
        <button type="button" disabled={exporting} onClick={() => void excel()} className={`${BTN} bg-emerald-700 hover:bg-emerald-600 text-white`}>
          <FileSpreadsheet className="w-4 h-4" /> {exporting ? 'Preparando…' : 'Descargar Excel del período'}
        </button>
      </form>
      {exportMsg && <p role="status" className="text-sm text-slate-200">{exportMsg}</p>}
      {!res ? <p className="text-slate-400">Calculando…</p> : !res.ok ? <p role="alert" className="text-rose-300">{errorText(res.error)}</p> : (
        <>
          <p className="text-sm text-slate-300">{res.sessions} sesiones terminadas y vinculadas a la institución. Las votaciones secretas cuentan como participación pero no por bancada.</p>
          <section className={CARD}>
            <h2 className="text-base font-semibold text-white">Asistencia y participación</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-slate-400"><tr><th className="py-1 font-medium">Miembro</th><th className="font-medium">Bancada</th><th className="font-medium">Asistencia</th><th className="font-medium">Votó en</th></tr></thead>
                <tbody className="divide-y divide-slate-800">
                  {res.members.map((m: any) => (
                    <tr key={m.fullName}><td className="py-1.5">{m.fullName}</td><td>{m.faction}</td><td>{m.attended}/{m.sessions} ({pct(m.attended, m.sessions)})</td><td>{m.votesCast}/{m.votings} ({pct(m.votesCast, m.votings)})</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className={CARD}>
            <h2 className="text-base font-semibold text-white">Bancadas</h2>
            <table className="w-full text-sm">
              <thead className="text-left text-slate-400"><tr><th className="py-1 font-medium">Bancada</th><th className="font-medium">A favor</th><th className="font-medium">En contra</th><th className="font-medium">Abst.</th><th className="font-medium">Cohesión</th></tr></thead>
              <tbody className="divide-y divide-slate-800">
                {res.factions.map((f: any) => (
                  <tr key={f.faction}><td className="py-1.5">{f.faction}</td><td>{f.favor}</td><td>{f.contra}</td><td>{f.abstencion}</td><td>{f.cohesion ?? '—'} %</td></tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-slate-400">Cohesión: en promedio, qué parte de la bancada votó igual que la mayoría de su bancada.</p>
          </section>
        </>
      )}
    </div>
  );
}
