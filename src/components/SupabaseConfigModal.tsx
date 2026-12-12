import React, { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, LogOut, Plus, RefreshCw, X } from 'lucide-react';
import type { SupabaseConfig } from '../types/parliament';
import { SUPABASE_SCHEMA_SQL } from '../lib/supabaseSql';
import { probeSupabaseSchema } from '../lib/supabaseSync';

interface SupabaseConfigModalProps {
  isOpen: boolean;
  config: SupabaseConfig;
  isNewRoom: boolean;
  onClose: () => void;
  /** Devuelven null si todo salió bien, o el mensaje de error. */
  onCreateRoom: (draft: SupabaseConfig) => Promise<string | null>;
  onResumeRoom: (draft: SupabaseConfig) => Promise<string | null>;
  onLeaveRoom: () => void;
}

const INPUT = 'w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-base text-white focus-visible:outline-2 focus-visible:outline-amber-400';
const BTN = 'min-h-[44px] px-4 py-2 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50';
const DARK = `${BTN} bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-slate-100`;
const GOLD = `${BTN} bg-amber-600 hover:bg-amber-500 text-slate-950`;

const CopyButton: React.FC<{ text: string; label: string; className: string }> = ({ text, label, className }) => {
  const [result, setResult] = useState<'ok' | 'fail' | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('ok');
    } catch {
      setResult('fail');
    }
    window.setTimeout(() => setResult(null), 2500);
  };
  return (
    <button type="button" onClick={() => void copy()} className={className}>
      {result === 'ok' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
      <span>{result === 'ok' ? 'Copiado' : result === 'fail' ? 'No se pudo copiar' : label}</span>
    </button>
  );
};

export const SupabaseConfigModal: React.FC<SupabaseConfigModalProps> = ({ isOpen, config, isNewRoom, onClose, onCreateRoom, onResumeRoom, onLeaveRoom }) => {
  const [url, setUrl] = useState(config.url);
  const [publishableKey, setPublishableKey] = useState(config.publishableKey);
  const [roomCode, setRoomCode] = useState('');
  const [roomKey, setRoomKey] = useState('');
  const [showKey, setShowKey] = useState(isNewRoom);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const connected = config.syncMode === 'supabase';
  const draft: SupabaseConfig = { ...config, url: url.trim().replace(/\/+$/, ''), publishableKey: publishableKey.trim() };
  const secretKey = /^sb_secret_|service_role/.test(draft.publishableKey);

  const run = (fn: () => Promise<{ ok: boolean; text: string } | null>) => async () => {
    if (secretKey) {
      setMessage({ ok: false, text: 'Esa es la clave secreta. Use la Publishable Key o Anon Key: la secreta nunca debe estar en un navegador.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    const m = await fn();
    setBusy(false);
    setMessage(m);
  };
  const test = run(async () => {
    const r = await probeSupabaseSchema(draft);
    return { ok: r.ready, text: r.message };
  });
  const create = run(async () => {
    const err = await onCreateRoom(draft);
    return err ? { ok: false, text: err } : null;
  });
  const resume = run(async () => {
    const err = await onResumeRoom({ ...draft, roomCode: roomCode.trim().toUpperCase(), presidencyKey: roomKey.trim() });
    return err ? { ok: false, text: err } : null;
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="supabase-modal-title">
      <div className="bg-[#131C30] border border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <h2 id="supabase-modal-title" className="text-lg font-bold text-white">
            {connected ? `Sala ${config.roomCode}` : 'Sala en línea'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#1E293B] hover:bg-slate-700 text-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-6">
          {connected ? (
            <section className="space-y-4">
              {isNewRoom && <p className="text-emerald-300 font-semibold">Sala creada. Ya puede mostrar el código QR a los miembros.</p>}
              <div className="rounded-xl bg-[#0B1120] border border-amber-600/60 p-4 space-y-3">
                <p className="text-sm text-slate-300">Clave de Presidencia</p>
                <p className="font-condensed text-3xl font-bold tracking-wider text-amber-400 select-all">{showKey ? config.presidencyKey : '••••••••••••'}</p>
                <p className="text-sm text-slate-300">
                  Guárdela ahora. Se pide al cerrar esta pestaña o usar otra computadora, y no se puede recuperar desde la aplicación.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setShowKey((v) => !v)} className={DARK}>
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    <span>{showKey ? 'Ocultar' : 'Mostrar'}</span>
                  </button>
                  <CopyButton text={`Sala: ${config.roomCode}\nClave de Presidencia: ${config.presidencyKey}`} label="Copiar sala y clave" className={GOLD} />
                </div>
              </div>
              <button type="button" onClick={onLeaveRoom} className={DARK}>
                <LogOut className="w-4 h-4" />
                <span>Desconectar esta computadora</span>
              </button>
            </section>
          ) : (
            <>
              <section className="space-y-3">
                <h3 className="text-base font-semibold text-white">Crear una sala nueva</h3>
                <p className="text-sm text-slate-300">Copia los miembros y el orden del día actuales como punto de partida, con PIN nuevos y sin el historial. La clave de Presidencia se genera sola.</p>
                <button type="button" onClick={() => void create()} disabled={busy} className={GOLD}>
                  <Plus className="w-4 h-4" />
                  <span>{busy ? 'Espere…' : 'Crear sala en línea'}</span>
                </button>
              </section>

              <form
                className="space-y-3 border-t border-slate-800 pt-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void resume();
                }}
              >
                <h3 className="text-base font-semibold text-white">Retomar una sala</h3>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="room-code" className="block text-sm text-slate-300 mb-1">Código de sala</label>
                    <input id="room-code" required autoCapitalize="characters" value={roomCode} onChange={(e) => setRoomCode(e.target.value)} className={INPUT} />
                  </div>
                  <div>
                    <label htmlFor="room-key" className="block text-sm text-slate-300 mb-1">Clave de Presidencia</label>
                    <input id="room-key" required autoComplete="off" value={roomKey} onChange={(e) => setRoomKey(e.target.value)} className={INPUT} />
                  </div>
                </div>
                <button type="submit" disabled={busy} className={DARK}>Retomar sala</button>
              </form>

              <details className="border-t border-slate-800 pt-4">
                <summary className="min-h-[44px] flex items-center cursor-pointer text-sm font-semibold text-slate-200 underline underline-offset-4">Proyecto de Supabase</summary>
                <div className="space-y-3 pt-2">
                  <div>
                    <label htmlFor="sb-url" className="block text-sm text-slate-300 mb-1">URL del proyecto</label>
                    <input id="sb-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} className={INPUT} />
                  </div>
                  <div>
                    <label htmlFor="sb-key" className="block text-sm text-slate-300 mb-1">Publishable Key o Anon Key</label>
                    <input id="sb-key" value={publishableKey} onChange={(e) => setPublishableKey(e.target.value)} className={INPUT} />
                  </div>
                  <button type="button" onClick={() => void test()} disabled={busy} className={DARK}>
                    <RefreshCw className="w-4 h-4" />
                    <span>Probar conexión</span>
                  </button>
                </div>
              </details>
            </>
          )}

          {message && (
            <p role="alert" className={`text-sm font-semibold ${message.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{message.text}</p>
          )}

          <section className="border-t border-slate-800 pt-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-white">Script SQL, versión 4.1</h3>
              <CopyButton text={SUPABASE_SCHEMA_SQL} label="Copiar SQL" className={DARK} />
            </div>
            <p className="text-sm text-slate-300">Ejecútelo una vez en el SQL Editor de Supabase. Actualiza la versión anterior sin borrar miembros ni votos.</p>
          </section>
        </div>
      </div>
    </div>
  );
};
