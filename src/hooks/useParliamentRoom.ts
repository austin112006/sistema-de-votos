import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { ConnectionStatus, ParliamentState, SupabaseConfig } from '../types/parliament';
import { callRpc, createBroadcastTransport, getSupabaseClient, loadLocalParliamentState, snapshotToState } from '../lib/supabaseSync';

/**
 * Estado vivo de la sala.
 * En línea, la base de datos manda: cada cambio se envía, se confirma y se vuelve a leer.
 * Nada se muestra como hecho hasta que el servidor lo acepta.
 */
export function useParliamentRoom(config: SupabaseConfig) {
  const remote = config.syncMode === 'supabase';
  const { url, publishableKey, roomCode, presidencyKey } = config;
  const client = useMemo(() => (remote ? getSupabaseClient({ url, publishableKey }) : null), [remote, url, publishableKey]);

  const [state, setState] = useState<ParliamentState | null>(() => (remote ? null : loadLocalParliamentState()));
  const stateRef = useRef(state);
  const [status, setStatus] = useState<ConnectionStatus>(remote ? 'connecting' : 'local');
  const [online, setOnline] = useState<ReadonlySet<string>>(new Set());
  const [pins, setPins] = useState<Record<string, string>>({});
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  /** Hora del servidor menos hora de este dispositivo, en milisegundos. */
  const clockOffset = useRef(0);
  const transport = useRef<ReturnType<typeof createBroadcastTransport> | null>(null);
  const channel = useRef<RealtimeChannel | null>(null);
  const joined = useRef(false);
  const delegateId = useRef<string | null>(null);
  const delegateToken = useRef<string>('');
  /** El servidor invalidó el acceso de este teléfono (se abrió la curul en otro). */
  const [kicked, setKicked] = useState(false);
  const seq = useRef(0);
  const applied = useRef(0);

  const put = useCallback((next: ParliamentState | null) => {
    stateRef.current = next;
    setState(next);
  }, []);

  // ---- Modo demostración: este navegador y sus pestañas
  useEffect(() => {
    if (remote) return;
    put(loadLocalParliamentState());
    setStatus('local');
    clockOffset.current = 0;
    const t = createBroadcastTransport(put);
    transport.current = t;
    return () => {
      t.close();
      transport.current = null;
    };
  }, [remote, put]);

  // ---- Sala en línea
  const refresh = useCallback(async () => {
    if (!client || !roomCode) return;
    const n = ++seq.current;
    const sentAt = Date.now();
    const check = delegateId.current && delegateToken.current
      ? callRpc(client, 'delegate_check', { p_session_code: roomCode, p_member_id: delegateId.current, p_token: delegateToken.current })
      : null;
    const r = await callRpc(client, 'session_snapshot', { p_session_code: roomCode });
    if (check) void check.then((c) => !c.ok && c.error === 'TOKEN_INVALID' && setKicked(true));
    if (n < applied.current) return; // respuesta atrasada: ya hay una más nueva
    applied.current = n;
    if (r.ok) {
      clockOffset.current = new Date(r.now).getTime() - (sentAt + Date.now()) / 2;
      put(snapshotToState(r, pinsRef.current));
      setStatus(joined.current ? 'live' : 'polling');
    } else {
      setStatus(r.error === 'SESSION_NOT_FOUND' ? 'not_found' : 'offline');
    }
  }, [client, roomCode, put]);

  const loadPins = useCallback(async () => {
    if (!client || !presidencyKey) {
      setPins({});
      return;
    }
    const r = await callRpc(client, 'presidency_pins', { p_session_code: roomCode, p_presidency_key: presidencyKey });
    if (r.ok) setPins(r.pins);
  }, [client, roomCode, presidencyKey]);
  useEffect(() => void loadPins(), [loadPins]);

  useEffect(() => {
    if (!remote) return;
    put(null);
    setStatus('connecting');
    void refresh();
  }, [remote, refresh, put]);

  const track = useCallback(() => {
    if (channel.current && joined.current) void channel.current.track({ memberId: delegateId.current });
  }, []);

  const sessionId = remote ? state?.session.id : undefined;
  useEffect(() => {
    if (!client) return;
    let stopped = false;
    let debounce: number | undefined;
    let poll: number | undefined;
    const soon = () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => void refresh(), 80);
    };
    // Respaldo: si Realtime falla, la sala se sigue actualizando.
    const schedule = () => {
      window.clearTimeout(poll);
      poll = window.setTimeout(() => {
        if (!document.hidden) void refresh();
        if (!stopped) schedule();
      }, joined.current ? 15000 : 3000);
    };
    const wake = () => {
      if (!document.hidden) soon();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    schedule();

    let ch: RealtimeChannel | null = null;
    if (sessionId) {
      const room: RealtimeChannel = client.channel(`plenary-${sessionId}`);
      ch = room;
      // room_pulse no trae datos: cada aviso significa «vuelve a leer la sala».
      room.on('postgres_changes', { event: '*', schema: 'public', table: 'room_pulse', filter: `session_id=eq.${sessionId}` }, soon);
      room.on('presence', { event: 'sync' }, () => {
        const entries = Object.values(room.presenceState<{ memberId: string | null }>()).flat();
        setOnline(new Set(entries.map((e) => e.memberId).filter((x): x is string => !!x)));
      });
      room.subscribe((s) => {
        if (stopped) return;
        joined.current = s === 'SUBSCRIBED';
        if (joined.current) {
          track();
          soon();
        }
        schedule();
      });
      channel.current = ch;
    }
    return () => {
      stopped = true;
      window.clearTimeout(debounce);
      window.clearTimeout(poll);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      joined.current = false;
      channel.current = null;
      if (ch) void client.removeChannel(ch);
    };
  }, [client, sessionId, refresh, track]);

  /** Anuncia qué curul usa este teléfono (punto verde en el hemiciclo). */
  const setDelegate = useCallback((memberId: string | null, token = '') => {
    delegateId.current = memberId;
    delegateToken.current = token;
    setKicked(false);
    track();
  }, [track]);

  /** Ejecuta un cambio. Devuelve null si se guardó, o el código de error. */
  const mutate = useCallback(
    async (fn: string, args: Record<string, unknown>, local: (s: ParliamentState) => ParliamentState | string): Promise<string | null> => {
      if (!client) {
        const current = stateRef.current;
        if (!current) return 'OFFLINE';
        // Igual que en el servidor: una sesión terminada queda en solo lectura.
        if (current.session.endedAt && fn !== 'local_reset' && fn !== 'mesa_issue_minutes') return 'SESSION_ENDED';
        const next = local(current);
        if (typeof next === 'string') return next;
        put(next);
        transport.current?.publish(next);
        return null;
      }
      const auth = fn.startsWith('presidency_') ? { p_presidency_key: presidencyKey } : {};
      const r = await callRpc(client, fn, { p_session_code: roomCode, ...auth, ...args });
      if (r.ok && fn === 'presidency_save_members') await loadPins();
      await refresh();
      return r.ok ? null : r.error;
    },
    [client, roomCode, presidencyKey, refresh, loadPins, put]
  );

  const view = useMemo<ParliamentState | null>(() => {
    if (!state || !remote) return state;
    return { ...state, members: state.members.map((m) => ({ ...m, connected: online.has(m.id), pin: pins[m.id] })) };
  }, [state, remote, online, pins]);

  return { state: view, status, clockOffset, mutate, refresh, setDelegate, kicked, client };
}
