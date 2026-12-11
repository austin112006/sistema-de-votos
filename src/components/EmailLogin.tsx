import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Mail } from 'lucide-react';

interface Props {
  client: SupabaseClient;
  sessionCode: string;
  /** Recibe el resultado de delegate_login_email. */
  onLoggedIn: (r: { ok: true; token: string; member: any } | { ok: false; error: string }) => Promise<string | null>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * Ingreso con correo institucional: Supabase envía un código de 6 dígitos al correo.
 * Así se comprueba que la persona controla ese correo; luego el servidor busca su curul.
 */
export function EmailLogin({ client, sessionCode, onLoggedIn }: Props) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await client.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: true } });
    setBusy(false);
    if (err) return setError('No se pudo enviar el código. Revise el correo o intente en un minuto.');
    setSent(true);
  };
  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await client.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'email' });
    if (err) {
      setBusy(false);
      return setError('El código no es válido o ya venció.');
    }
    const { data, error: rpcErr } = await client.rpc('delegate_login_email', { p_session_code: sessionCode });
    // La sesión de correo solo sirve para identificarse una vez: el teléfono sigue con su token de curul.
    void client.auth.signOut();
    setBusy(false);
    const msg = await onLoggedIn(rpcErr ? { ok: false, error: 'OFFLINE' } : data);
    if (msg) setError(msg);
  };

  return (
    <section className="rounded-xl border border-sky-500/40 bg-sky-500/5 p-4 space-y-3" aria-labelledby="email-login-h">
      <h2 id="email-login-h" className="text-sm font-semibold text-white inline-flex items-center gap-2"><Mail className="w-4 h-4 text-sky-400" /> Ingresar con correo institucional</h2>
      {!sent ? (
        <form onSubmit={send} className="space-y-2">
          <label htmlFor="login-email" className="block text-xs text-slate-300">Su correo registrado en la sala</label>
          <input id="login-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full min-h-[48px] rounded-xl border border-slate-700 bg-[#0B1120] px-3 text-white" />
          <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-xl bg-sky-600 font-semibold text-white disabled:opacity-60">{busy ? 'Enviando…' : 'Enviarme un código'}</button>
        </form>
      ) : (
        <form onSubmit={verify} className="space-y-2">
          <label htmlFor="login-code" className="block text-xs text-slate-300">Código que llegó a {email}</label>
          <input id="login-code" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} className="w-full min-h-[48px] rounded-xl border border-slate-700 bg-[#0B1120] px-3 text-center font-mono text-2xl tracking-[0.4em] text-white" />
          <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-xl bg-sky-600 font-semibold text-white disabled:opacity-60">{busy ? 'Verificando…' : 'Entrar'}</button>
          <button type="button" onClick={() => { setSent(false); setCode(''); }} className="min-h-[44px] text-sm text-slate-300 underline underline-offset-4">Usar otro correo</button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </section>
  );
}
