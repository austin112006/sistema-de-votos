import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CheckCircle2, LoaderCircle, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { callRpc, errorText } from '../lib/supabaseSync';
import { appUrl, openPrintWindow, printMinutes } from '../lib/printing';
import { formatClock } from './SessionWidgets';

/* eslint-disable @typescript-eslint/no-explicit-any */

const RESULT_COLOR: Record<string, string> = { APROBADO: 'text-emerald-400', RECHAZADO: 'text-rose-400', EMPATE: 'text-amber-400' };
const CHOICE: Record<string, { label: string; cls: string }> = {
  favor: { label: 'A favor', cls: 'bg-emerald-500 text-slate-950' },
  contra: { label: 'En contra', cls: 'bg-rose-600 text-white' },
  abstencion: { label: 'Abstención', cls: 'bg-amber-400 text-slate-950' },
};

/** Lee la vista pública: al aviso de Realtime y cada 4 s como respaldo. */
function usePublicView(client: SupabaseClient, code: string) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const offset = useRef(0);
  const load = useCallback(async () => {
    const sent = Date.now();
    const r = await callRpc(client, 'public_view', { p_public_code: code });
    if (r.ok) {
      offset.current = new Date(r.now).getTime() - (sent + Date.now()) / 2;
      setData(r);
      setError(null);
    } else setError(r.error);
  }, [client, code]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => !document.hidden && void load(), 4000);
    return () => window.clearInterval(t);
  }, [load]);
  const pulseId = data?.pulseId as string | undefined;
  useEffect(() => {
    if (!pulseId) return;
    let timer: number | undefined;
    const ch = client
      .channel(`public-${pulseId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_pulse', filter: `session_id=eq.${pulseId}` }, () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void load(), 120);
      })
      .subscribe();
    return () => {
      window.clearTimeout(timer);
      void client.removeChannel(ch);
    };
  }, [client, pulseId, load]);
  return { data, error, now: () => Date.now() + offset.current };
}

function useTick(ms = 500) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => set((x) => x + 1), ms);
    return () => window.clearInterval(t);
  }, [ms]);
}

export function PublicSessionView({ client, code }: { client: SupabaseClient; code: string }) {
  const { data, error, now } = usePublicView(client, code);
  useTick();
  if (error && !data) {
    return (
      <div className="py-20 text-center space-y-2">
        <p className="text-xl font-semibold">{error === 'NOT_PUBLIC' ? 'Esta sesión no es pública.' : errorText(error)}</p>
        <a href={appUrl({ mode: 'archive' })} className="text-sky-300 underline underline-offset-4">Ver archivo de sesiones</a>
      </div>
    );
  }
  if (!data) return <LoaderCircle className="w-9 h-9 mx-auto my-20 animate-spin text-slate-400" aria-label="Cargando" />;

  const s = data.session;
  const a = data.active;
  const q = data.quorum;
  const nominal = data.mode === 'nominal';
  const left = a?.status === 'open' && a.closesAt ? Math.max(0, Math.ceil((new Date(a.closesAt).getTime() - now()) / 1000)) : null;
  const recessLeft = s.recessAt && s.recessUntil ? Math.max(0, Math.ceil((new Date(s.recessUntil).getTime() - now()) / 1000)) : null;
  const speakLeft = data.speaker?.endsAt ? Math.max(0, Math.ceil((new Date(data.speaker.endsAt).getTime() - now()) / 1000)) : null;
  const lastResult = data.results?.find((h: any) => !h.isTest);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-sm text-slate-400">{s.chamberName}</div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">{s.title}</h1>
        </div>
        <div className={`rounded-xl border px-4 py-2 text-center ${q.present >= q.required ? 'border-emerald-500/50 text-emerald-200' : 'border-rose-500/60 text-rose-200'}`}>
          <div className="font-condensed text-3xl font-bold">{q.present} / {q.total}</div>
          <div className="text-xs">Presentes · quórum {q.required}</div>
        </div>
      </header>

      {s.endedAt && <p className="rounded-xl border border-slate-600 bg-slate-800/60 p-4 text-lg">Sesión terminada el {new Date(s.endedAt).toLocaleString('es-CR')}.</p>}
      {s.recessAt && (
        <div className="rounded-2xl border-2 border-sky-500/70 bg-sky-500/10 p-6 text-center">
          <div className="text-3xl font-bold text-sky-100">EN RECESO</div>
          {s.recessReason && <div className="text-lg text-sky-100">{s.recessReason}</div>}
          {recessLeft !== null && <div className="font-condensed text-6xl font-bold text-white tabular-nums">{formatClock(recessLeft)}</div>}
        </div>
      )}
      {data.messages?.[0] && (
        <p className={`rounded-xl border p-4 text-lg ${data.messages[0].urgent ? 'border-rose-500 bg-rose-500/15 text-rose-50' : 'border-amber-500/60 bg-amber-500/10 text-amber-50'}`}>{data.messages[0].body}</p>
      )}
      {data.speaker && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/60 bg-amber-500/10 p-4">
          <div>
            <div className="text-sm text-amber-200">Tiene la palabra</div>
            <div className="text-2xl font-bold text-white">{data.speaker.fullName} <span className="text-base font-normal text-slate-300">· {data.speaker.faction}</span></div>
            {data.nextSpeakers?.length > 0 && <div className="text-sm text-slate-300">Siguen: {data.nextSpeakers.join(', ')}</div>}
          </div>
          {speakLeft !== null && <div className={`font-condensed text-5xl font-bold tabular-nums ${speakLeft === 0 ? 'text-rose-400' : 'text-white'}`}>{formatClock(speakLeft)}</div>}
        </div>
      )}

      {a ? (
        <section className="rounded-2xl border border-slate-800 bg-[#131C30] p-5 space-y-4">
          {a.isTest && <p className="rounded-lg bg-fuchsia-600/20 px-3 py-2 font-semibold text-fuchsia-100">VOTACIÓN DE PRUEBA · sin efecto oficial</p>}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-amber-400">{a.code} · Ronda {a.round}{a.secret ? ' · Voto secreto' : ''}</div>
              <h2 className="text-2xl font-bold text-white">{a.title}</h2>
              {a.description && <p className="text-slate-300">{a.description}</p>}
              {a.blockItems?.length > 0 && <p className="text-sm text-slate-300">Incluye: {a.blockItems.map((x: any) => `${x.code} ${x.title}`).join('; ')}</p>}
            </div>
            <div className="text-right">
              <div className={`font-condensed text-4xl font-bold ${a.status === 'open' ? 'text-emerald-400' : 'text-slate-200'}`}>
                {a.status === 'open' ? (left !== null ? formatClock(left) : 'ABIERTA') : a.status === 'pending' ? 'EN ESPERA' : a.status === 'closed' ? 'CERRADA' : ''}
              </div>
            </div>
          </div>
          {a.status === 'open' && a.live && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <Stat n={a.live.cast} label="Votos emitidos" cls="text-white" />
              {!a.secret && <Stat n={a.live.favor} label="A favor" cls="text-emerald-400" />}
              {!a.secret && <Stat n={a.live.contra} label="En contra" cls="text-rose-400" />}
              {!a.secret && <Stat n={a.live.abstencion} label="Abstención" cls="text-amber-400" />}
            </div>
          )}
        </section>
      ) : !s.endedAt && <p className="rounded-xl border border-slate-800 bg-[#131C30] p-5 text-lg text-slate-300">Sin iniciativa en la mesa.</p>}

      {lastResult && (!a || a.status !== 'open') && (
        <section className="rounded-2xl border border-slate-800 bg-[#131C30] p-5">
          <div className="text-sm text-slate-400">Último resultado · {lastResult.code}</div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-white">{lastResult.title}</h2>
            <div className={`font-condensed text-4xl font-bold ${RESULT_COLOR[lastResult.result]}`}>{lastResult.result}{!lastResult.declaredAt && <span className="block text-sm font-sans text-slate-300">Pendiente de ratificar</span>}</div>
          </div>
          <p className="text-slate-300">A favor {lastResult.favorCount} · En contra {lastResult.contraCount} · Abstención {lastResult.abstencionCount}</p>
        </section>
      )}

      <section className="rounded-2xl border border-slate-800 bg-[#131C30] p-5">
        <h2 className="mb-3 text-lg font-semibold text-white">Curules</h2>
        <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          {data.seats.map((m: any) => (
            <li key={m.seatNumber} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${m.present ? 'border-slate-700' : 'border-slate-800 opacity-50'}`}>
              <span className="w-3 h-3 shrink-0 rounded-full" style={{ backgroundColor: m.factionColor }} />
              <span className="min-w-0 flex-1 text-sm">
                <span className="font-semibold">#{m.seatNumber}</span> {m.fullName}
                <span className="block text-xs text-slate-400">{m.present ? m.faction : 'Ausente'}</span>
              </span>
              {nominal && m.choice ? (
                <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${CHOICE[m.choice].cls}`}>{CHOICE[m.choice].label}</span>
              ) : m.voted ? <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-label="Votó" /> : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-slate-800 bg-[#131C30] p-5">
        <h2 className="mb-3 text-lg font-semibold text-white">Orden del día</h2>
        <ol className="space-y-1.5">
          {data.agenda.filter((x: any) => x.motionType !== 'Votación en bloque').map((x: any) => (
            <li key={x.id} className="flex flex-wrap justify-between gap-2 text-sm">
              <span><strong>{x.code}</strong> · {x.title}</span>
              <span className={x.result ? RESULT_COLOR[x.result] : 'text-slate-400'}>{x.result ?? (x.status === 'open' ? 'En votación' : 'Pendiente')}</span>
            </li>
          ))}
        </ol>
      </section>

      {data.minutes?.length > 0 && (
        <section className="rounded-2xl border border-slate-800 bg-[#131C30] p-5">
          <h2 className="mb-2 text-lg font-semibold text-white">Actas</h2>
          {data.minutes.map((m: any) => (
            <a key={m.code} className="block text-sky-300 underline underline-offset-4" href={appUrl({ mode: 'verify', acta: m.code })}>{m.number}</a>
          ))}
        </section>
      )}
      <a href={appUrl({ mode: 'archive' })} className="inline-block text-sm text-sky-300 underline underline-offset-4">Archivo de sesiones</a>
    </div>
  );
}

const Stat = ({ n, label, cls }: { n: number | null; label: string; cls: string }) => (
  <div className="rounded-xl border border-slate-800 bg-[#0B1120] p-3">
    <div className={`font-condensed text-4xl font-bold ${cls}`}>{n ?? '—'}</div>
    <div className="text-xs text-slate-400">{label}</div>
  </div>
);

/** Verificación pública de un acta con su código (el QR del PDF lleva aquí). */
export function VerifyMinutesView({ client, initialCode }: { client: SupabaseClient; initialCode: string }) {
  const [code, setCode] = useState(initialCode);
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const check = useCallback(async (c: string) => {
    if (!c.trim()) return;
    setBusy(true);
    setRes(await callRpc(client, 'verify_minutes', { p_code: c }));
    setBusy(false);
  }, [client]);
  useEffect(() => void (initialCode && check(initialCode)), [initialCode, check]);
  const print = async () => {
    const w = openPrintWindow('Acta');
    if (w && res?.ok) await printMinutes(w, res.content, res.hash);
  };
  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <h1 className="text-2xl font-bold text-white">Verificar un acta</h1>
      <form onSubmit={(e) => { e.preventDefault(); void check(code); }} className="flex gap-2">
        <label htmlFor="acta-code" className="sr-only">Código del acta</label>
        <input id="acta-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código impreso en el acta" className="flex-1 min-h-[48px] rounded-lg border border-slate-700 bg-[#0B1120] px-3 font-mono uppercase" />
        <button type="submit" disabled={busy} className="min-h-[48px] px-4 rounded-lg bg-amber-600 font-semibold text-slate-950">Verificar</button>
      </form>
      {res && !res.ok && <p role="alert" className="text-rose-300">{errorText(res.error)}</p>}
      {res?.ok && (
        <section className={`rounded-2xl border p-5 space-y-3 ${res.valid ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-rose-500 bg-rose-500/15'}`}>
          <p className="inline-flex items-center gap-2 text-lg font-bold">
            {res.valid ? <ShieldCheck className="w-6 h-6 text-emerald-400" /> : <ShieldAlert className="w-6 h-6 text-rose-400" />}
            {res.valid ? 'Acta auténtica: coincide con el original guardado.' : 'ATENCIÓN: el contenido guardado no coincide con su huella.'}
          </p>
          <p><strong>{res.content.number}</strong> · {res.content.session.title} · {res.content.session.chamberName}</p>
          <p className="text-sm text-slate-300">Sesión del {new Date(res.content.session.startedAt).toLocaleString('es-CR')} · emitida {new Date(res.content.issuedAt).toLocaleString('es-CR')}</p>
          <ul className="text-sm space-y-1">
            {res.content.votings.map((h: any) => (
              <li key={h.id}><strong>{h.code}</strong> {h.title}: <span className={RESULT_COLOR[h.result]}>{h.result}</span> ({h.favorCount}–{h.contraCount}–{h.abstencionCount})</li>
            ))}
          </ul>
          <p className="font-mono text-xs break-all text-slate-400">SHA-256: {res.hash}</p>
          <p className="text-sm text-slate-300">Compare la huella con la impresa en su copia: deben ser idénticas.</p>
          <button type="button" onClick={() => void print()} className="min-h-[44px] px-4 rounded-lg bg-[#1E293B] border border-slate-700 font-semibold">Ver o imprimir el acta original</button>
        </section>
      )}
    </div>
  );
}

/** Archivo público: sesiones terminadas con página pública activa. */
export function PublicArchiveView({ client, search = 'public_archive', extra = {} }: { client: SupabaseClient; search?: string; extra?: Record<string, unknown> }) {
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [res, setRes] = useState<any>(null);
  const [offset, setOffset] = useState(0);
  const extraKey = JSON.stringify(extra);
  const run = useCallback(async (off: number) => {
    setOffset(off);
    setRes(await callRpc(client, search, { ...JSON.parse(extraKey), p_query: query, p_from: from || null, p_to: to || null, p_offset: off }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, search, extraKey, query, from, to]);
  useEffect(() => void run(0), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-4">
      <form onSubmit={(e) => { e.preventDefault(); void run(0); }} className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto_auto] gap-2 items-end">
        <div>
          <label htmlFor="arch-q" className="block text-xs text-slate-400 mb-1">Buscar (título, expediente, tema)</label>
          <input id="arch-q" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full min-h-[44px] rounded-lg border border-slate-700 bg-[#0B1120] px-3" />
        </div>
        <div><label htmlFor="arch-from" className="block text-xs text-slate-400 mb-1">Desde</label><input id="arch-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-700 bg-[#0B1120] px-2" /></div>
        <div><label htmlFor="arch-to" className="block text-xs text-slate-400 mb-1">Hasta</label><input id="arch-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-700 bg-[#0B1120] px-2" /></div>
        <button type="submit" className="min-h-[44px] px-4 rounded-lg bg-amber-600 font-semibold text-slate-950 inline-flex items-center gap-2"><Search className="w-4 h-4" /> Buscar</button>
      </form>
      {!res ? <LoaderCircle className="w-7 h-7 animate-spin text-slate-400" aria-label="Buscando" /> : !res.ok ? <p role="alert" className="text-rose-300">{errorText(res.error)}</p> : (
        <>
          <p className="text-sm text-slate-400">{res.total} sesiones terminadas</p>
          <ul className="space-y-3">
            {res.sessions.map((x: any, i: number) => (
              <li key={`${x.publicCode ?? x.code}-${i}`} className="rounded-xl border border-slate-800 bg-[#131C30] p-4 space-y-1">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong className="text-white">{x.title}</strong>
                  <span className="text-sm text-slate-400">{new Date(x.startedAt).toLocaleDateString('es-CR')} · {x.members} miembros{x.code ? ` · ${x.code}` : ''}</span>
                </div>
                <ul className="text-sm text-slate-300">
                  {x.motions.map((m: any) => <li key={m.code}>{m.code} · {m.title}: <span className={RESULT_COLOR[m.result]}>{m.result}</span></li>)}
                </ul>
                {x.publicCode && <a href={appUrl({ mode: 'public', p: x.publicCode })} className="text-sm text-sky-300 underline underline-offset-4">Ver detalle</a>}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            {offset > 0 && <button type="button" onClick={() => void run(Math.max(0, offset - 20))} className="min-h-[44px] px-4 rounded-lg bg-[#1E293B] border border-slate-700">Anteriores</button>}
            {offset + 20 < res.total && <button type="button" onClick={() => void run(offset + 20)} className="min-h-[44px] px-4 rounded-lg bg-[#1E293B] border border-slate-700">Siguientes</button>}
          </div>
        </>
      )}
    </div>
  );
}
