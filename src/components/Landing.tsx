import React, { useState } from 'react';
import { Archive, Eye, Gavel, Smartphone } from 'lucide-react';
import { appUrl } from '../lib/printing';

interface Props {
  onMesa: () => void;
  onDemo: () => void;
}

const CODE_RE = /^[A-Z0-9-]{4,24}$/;
const INPUT = 'w-full min-h-[48px] bg-[#0B1120] border border-slate-700 rounded-xl px-3.5 text-base text-white uppercase focus-visible:outline-2 focus-visible:outline-amber-400';
const CARD = 'bg-[#131C30] border border-slate-800 rounded-2xl p-5 space-y-3';

/** Portada: quien entra sin sala elige qué hacer. No muestra datos inventados. */
export function Landing({ onMesa, onDemo }: Props) {
  const [room, setRoom] = useState('');
  const [pub, setPub] = useState('');
  const [error, setError] = useState<string | null>(null);

  const go = (e: React.FormEvent, code: string, params: (c: string) => Record<string, string>) => {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    if (!CODE_RE.test(c)) return setError('Revise el código: solo letras, números y guiones.');
    window.location.href = appUrl(params(c));
  };

  return (
    <div className="max-w-4xl mx-auto py-4 sm:py-10 space-y-6">
      <header className="text-center space-y-2">
        <h1 className="text-3xl sm:text-4xl font-bold text-white">Cámara Plenaria</h1>
        <p className="text-slate-300">Sistema de votación parlamentaria en tiempo real.</p>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <section className={CARD} aria-labelledby="l-member">
          <h2 id="l-member" className="text-lg font-semibold text-white inline-flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-emerald-400" /> Soy miembro
          </h2>
          <p className="text-sm text-slate-400">Escriba el código de la sala o escanee el QR que muestra la Mesa.</p>
          <form onSubmit={(e) => go(e, room, (c) => ({ mode: 'mobile', session: c, sync: 'supabase' }))} className="space-y-2">
            <label htmlFor="l-room" className="sr-only">Código de sala</label>
            <input id="l-room" value={room} onChange={(e) => setRoom(e.target.value)} placeholder="SES-2026-XXXX" autoComplete="off" className={INPUT} />
            <button type="submit" className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-500 font-semibold text-white">Entrar a mi curul</button>
          </form>
        </section>

        <section className={CARD} aria-labelledby="l-mesa">
          <h2 id="l-mesa" className="text-lg font-semibold text-white inline-flex items-center gap-2">
            <Gavel className="w-5 h-5 text-amber-400" /> Mesa Directiva
          </h2>
          <p className="text-sm text-slate-400">Presidencia y Secretaría: conduzcan la sesión con su clave.</p>
          <button type="button" onClick={onMesa} className="w-full min-h-[48px] rounded-xl bg-amber-600 hover:bg-amber-500 font-semibold text-slate-950">
            Ingresar a la Mesa
          </button>
        </section>

        <section className={CARD} aria-labelledby="l-pub">
          <h2 id="l-pub" className="text-lg font-semibold text-white inline-flex items-center gap-2">
            <Eye className="w-5 h-5 text-sky-400" /> Ver sesión pública
          </h2>
          <p className="text-sm text-slate-400">Para el público y la pantalla de la sala.</p>
          <form onSubmit={(e) => go(e, pub, (c) => ({ mode: 'public', p: c }))} className="space-y-2">
            <label htmlFor="l-pub-code" className="sr-only">Código público</label>
            <input id="l-pub-code" value={pub} onChange={(e) => setPub(e.target.value)} placeholder="Código público" autoComplete="off" className={INPUT} />
            <button type="submit" className="w-full min-h-[48px] rounded-xl bg-sky-600 hover:bg-sky-500 font-semibold text-white">Ver sesión</button>
          </form>
        </section>
      </div>

      {error && <p role="alert" className="text-center text-sm text-rose-300">{error}</p>}

      <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
        <a href={appUrl({ mode: 'archive' })} className="inline-flex min-h-[44px] items-center gap-1.5 text-sky-300 underline underline-offset-4">
          <Archive className="w-4 h-4" /> Archivo de sesiones
        </a>
        <a href={appUrl({ mode: 'verify' })} className="inline-flex min-h-[44px] items-center text-sky-300 underline underline-offset-4">Verificar un acta</a>
        <button type="button" onClick={onDemo} className="min-h-[44px] text-slate-300 underline underline-offset-4">Ver un ejemplo</button>
      </div>
    </div>
  );
}
