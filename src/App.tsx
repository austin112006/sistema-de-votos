import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Building2, Cloud, Gavel, KeyRound, LayoutGrid, LoaderCircle, Lock, Menu, Smartphone, Volume2, VolumeX, X } from 'lucide-react';
import type { AppViewMode, AttendanceEvent, DelegateSessionAuth, Member, Motion, ParliamentState, SupabaseConfig, VoteChoice } from './types/parliament';
import { generatePin4, parseBulkMembersText } from './utils/parliamentLogic';
import { createSampleParliamentState } from './data/sampleSession';
import { callRpc, createOnlineRoom, errorText, getSupabaseClient, loadSupabaseConfig, memberRow, motionRow, saveSupabaseConfig } from './lib/supabaseSync';
import { localEngine } from './lib/localEngine';
import { useParliamentRoom } from './hooks/useParliamentRoom';
import { playCloseVotingSound, playCountdownTickSound, playOpenVotingSound } from './utils/audioHaptics';
import { PlenaryBoardView } from './components/PlenaryBoardView';
import { PresidencyConsoleView, type MotionInput, type MemberInput } from './components/PresidencyConsoleView';
import { MobileDelegateView } from './components/MobileDelegateView';
import { HistoryMinutesView } from './components/HistoryMinutesView';
import { SupabaseConfigModal } from './components/SupabaseConfigModal';
import { SessionControlPanel, type FloorAction } from './components/SessionControlPanel';
import { RoomSettingsPanel } from './components/RoomSettingsPanel';
import { AgendaToolsPanel } from './components/AgendaToolsPanel';
import { AuditCard, BackupCard, EndSessionCard, MemberAccessCard, PublicPageCard, SecretaryKeyCard, type MesaCall } from './components/MesaToolsPanel';
import { SecretaryConsole } from './components/SecretaryConsole';
import { Landing } from './components/Landing';
import { EmailLogin } from './components/EmailLogin';
import { OrgView, type OrgMember } from './components/OrgView';
import { PublicArchiveView, PublicSessionView, VerifyMinutesView } from './components/PublicView';

const DELEGATE_STORAGE_KEY = 'camara_delegate_auth_v2';

// En línea el acceso se conserva al cerrar el navegador del celular.
// En demostración cada pestaña puede ser una curul distinta.
const delegateStorage = (remote: boolean) => (remote ? localStorage : sessionStorage);
function loadDelegate(remote: boolean): DelegateSessionAuth | null {
  try {
    const a = JSON.parse(delegateStorage(remote).getItem(DELEGATE_STORAGE_KEY) ?? 'null') as DelegateSessionAuth | null;
    return a?.memberId && a.sessionCode ? a : null;
  } catch {
    return null;
  }
}
function saveDelegate(remote: boolean, auth: DelegateSessionAuth | null): void {
  try {
    if (auth) delegateStorage(remote).setItem(DELEGATE_STORAGE_KEY, JSON.stringify(auth));
    else delegateStorage(remote).removeItem(DELEGATE_STORAGE_KEY);
  } catch {
    // Almacenamiento no disponible
  }
}

function readRoute(): { view: AppViewMode; room: string; isMobile: boolean; seat: string } {
  const p = new URLSearchParams(window.location.search);
  const mode = p.get('mode');
  const view: AppViewMode = mode === 'mobile' || mode === 'history' || mode === 'presidency' || mode === 'org' ? mode : 'board';
  return {
    view, room: p.get('sync') === 'supabase' ? (p.get('session') ?? '').trim().toUpperCase() : '', isMobile: mode === 'mobile',
    seat: /^\d{1,3}$/.test(p.get('seat') ?? '') ? p.get('seat')! : '',
  };
}

/** Páginas abiertas a cualquiera: pantalla pública, verificación de actas y archivo. */
function PublicShell({ mode, params }: { mode: string; params: URLSearchParams }) {
  const client = useMemo(() => getSupabaseClient(loadSupabaseConfig()), []);
  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100">
      <header className="border-b border-slate-800 px-4 sm:px-6 h-14 flex items-center">
        <a href={window.location.pathname} className="text-lg font-bold text-white">Cámara Plenaria</a>
      </header>
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {mode === 'public' && <PublicSessionView client={client} code={(params.get('p') ?? '').trim().toUpperCase()} />}
        {mode === 'verify' && <VerifyMinutesView client={client} initialCode={(params.get('acta') ?? '').trim().toUpperCase()} />}
        {mode === 'archive' && (
          <div className="space-y-4">
            <h1 className="text-2xl font-bold text-white">Archivo de sesiones</h1>
            <PublicArchiveView client={client} />
          </div>
        )}
      </main>
    </div>
  );
}

export function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const mode = params.get('mode') ?? '';
  if (mode === 'public' || mode === 'verify' || mode === 'archive') return <PublicShell mode={mode} params={params} />;
  return <RoomApp />;
}

function RoomApp() {
  const route = useMemo(readRoute, []);
  const [config, setConfig] = useState<SupabaseConfig>(() => {
    const saved = loadSupabaseConfig();
    if (!route.room || saved.roomCode === route.room) return saved;
    return { ...saved, syncMode: 'supabase', roomCode: route.room, presidencyKey: '' };
  });
  const applyConfig = useCallback((next: SupabaseConfig) => {
    setConfig(next);
    saveSupabaseConfig(next);
  }, []);
  const remote = config.syncMode === 'supabase';
  const { state, status, clockOffset, mutate, refresh, setDelegate, kicked, client } = useParliamentRoom(config);
  const serverNow = useCallback(() => Date.now() + clockOffset.current, [clockOffset]);
  const [kickedNotice, setKickedNotice] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<AppViewMode>(route.view);
  const [muted, setMuted] = useState(false);
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [newRoom, setNewRoom] = useState(false);
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null);
  const [presidencyKeyInput, setPresidencyKeyInput] = useState('');
  const [roomCodeInput, setRoomCodeInput] = useState('');
  /** Sin sala, la portada reemplaza al ejemplo; el ejemplo se ve solo si se pide. */
  const [demo, setDemo] = useState(() => {
    try {
      return sessionStorage.getItem('camara_demo_v1') === '1';
    } catch {
      return false;
    }
  });
  const setDemoMode = (on: boolean) => {
    setDemo(on);
    try {
      if (on) sessionStorage.setItem('camara_demo_v1', '1');
      else sessionStorage.removeItem('camara_demo_v1');
    } catch {
      /* sin almacenamiento */
    }
  };
  const [presidencyAuthError, setPresidencyAuthError] = useState<string | null>(null);
  const [verifyingPresidency, setVerifyingPresidency] = useState(false);
  const [savedAuth, setSavedAuth] = useState<DelegateSessionAuth | null>(() => loadDelegate(config.syncMode === 'supabase'));

  const showError = useCallback((code: string) => {
    const id = Date.now();
    setNotice({ id, text: errorText(code) });
    window.setTimeout(() => setNotice((n) => (n?.id === id ? null : n)), 6000);
  }, []);

  /** Ejecuta un cambio y avisa si falla. true = quedó guardado. */
  const act = useCallback(
    async (fn: string, args: Record<string, unknown>, local: (s: ParliamentState) => ParliamentState | string) => {
      const err = await mutate(fn, args, local);
      if (err) showError(err);
      return !err;
    },
    [mutate, showError]
  );

  // En demostración no hay nada que proteger: los datos son ficticios y solo están en este navegador.
  // La consola de la Mesa siempre pide clave (Presidencia o Secretaría) de una sala en línea.
  const presidencyUnlocked = remote && !!config.presidencyKey;
  const canAccessPresidency = !route.isMobile;

  // ---- Curul de este dispositivo
  const delegateAuth =
    savedAuth && state && savedAuth.sessionCode === state.session.code && state.members.some((m) => m.id === savedAuth.memberId) ? savedAuth : null;
  const storeAuth = useCallback((auth: DelegateSessionAuth | null, isRemote: boolean) => {
    setSavedAuth(auth);
    saveDelegate(isRemote, auth);
  }, []);
  useEffect(() => setDelegate(delegateAuth?.memberId ?? null, delegateAuth?.token ?? ''), [delegateAuth?.memberId, delegateAuth?.token, setDelegate]);
  // Con «un teléfono por curul», abrir la curul en otro teléfono cierra esta.
  useEffect(() => {
    if (!kicked || !savedAuth) return;
    storeAuth(null, remote);
    setKickedNotice('Su curul se abrió en otro teléfono, o la Presidencia lo desconectó. Si no fue usted, avise a la Presidencia.');
  }, [kicked, savedAuth, storeAuth, remote]);

  const activeMotion = useMemo(
    () => state?.motions.find((m) => m.id === state.session.activeMotionId) ?? null,
    [state]
  );

  // ---- Sonido al abrir y cerrar, en todos los dispositivos
  const lastStatus = useRef<string | null>(null);
  const loaded = !!state;
  useEffect(() => {
    if (!loaded) return;
    const now = activeMotion ? `${activeMotion.id}-${activeMotion.round}-${activeMotion.status}` : '';
    if (lastStatus.current !== null && lastStatus.current !== now) {
      if (activeMotion?.status === 'open') playOpenVotingSound(muted);
      if (activeMotion?.status === 'closed') playCloseVotingSound(muted);
    }
    lastStatus.current = now;
  }, [loaded, activeMotion?.id, activeMotion?.round, activeMotion?.status, muted]);

  const closeVoting = useCallback(
    (motionId: string) => act('presidency_close_voting', { p_motion_id: motionId }, (s) => localEngine.closeVoting(s, motionId)),
    [act]
  );

  // ---- Cronómetro con la hora del servidor. Solo la Presidencia cierra al llegar a cero.
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const lastBeep = useRef<number | null>(null);
  const closing = useRef<string | null>(null);
  // Solo la Presidencia cierra al acabarse el tiempo (la Secretaría no puede cerrar votaciones).
  const mayClose = !remote || (!!config.presidencyKey && config.mesaRole !== 'secretaria' && canAccessPresidency);
  const openId = activeMotion?.status === 'open' ? activeMotion.id : null;
  const closesAt = openId ? activeMotion!.closesAt : null;
  useEffect(() => {
    if (!openId || !closesAt) {
      setRemainingSeconds(null);
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((new Date(closesAt).getTime() - (Date.now() + clockOffset.current)) / 1000));
      setRemainingSeconds(left);
      if (left > 0 && left <= 5 && lastBeep.current !== left) {
        lastBeep.current = left;
        playCountdownTickSound(muted, left <= 2);
      }
      const token = `${openId}|${closesAt}`;
      if (left === 0 && mayClose && closing.current !== token) {
        closing.current = token;
        void mutate('presidency_close_voting', { p_motion_id: openId }, (s) => localEngine.closeVoting(s, openId)).then((err) => {
          // Otra pantalla de Presidencia pudo cerrarla antes. Si fue la red, se reintenta.
          if (err && err !== 'VOTING_CLOSED') {
            showError(err);
            window.setTimeout(() => (closing.current = null), 3000);
          }
        });
      }
    };
    tick();
    const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [openId, closesAt, mayClose, mutate, muted, clockOffset, showError]);

  // ---- Acciones de Presidencia
  const updateSession = (patch: Partial<ParliamentState['session']>) =>
    act('presidency_update_session', { p_patch: patch }, (s) => localEngine.updateSession(s, patch));

  const openVoting = (id: string, seconds: number | null) =>
    act('presidency_open_voting', { p_motion_id: id, p_seconds: seconds }, (s) => localEngine.openVoting(s, id, seconds));

  const declare = (id: string, action: 'ratificar' | 'segunda_ronda') =>
    act('presidency_declare', { p_motion_id: id, p_action: action }, (s) => localEngine.declare(s, id, action));

  const cancelVoting = (id: string) =>
    act('presidency_cancel_voting', { p_motion_id: id }, (s) => localEngine.cancelVoting(s, id));

  const castMesaVotes = (memberIds: string[], choice: VoteChoice | null) => {
    if (!openId) return Promise.resolve(false);
    // El voto emitido desde el celular es del miembro: la Mesa no lo cambia ni lo borra.
    const own = new Set(
      (state?.votes ?? []).filter((v) => v.motionId === openId && v.round === activeMotion?.round && v.via === 'curul').map((v) => v.memberId)
    );
    if (memberIds.length && memberIds.every((x) => own.has(x))) {
      showError('OWN_VOTE');
      return Promise.resolve(false);
    }
    return act('presidency_cast_votes', { p_motion_id: openId, p_member_ids: memberIds, p_choice: choice }, (s) =>
      localEngine.castVotes(s, openId, memberIds, choice, 'mesa')
    );
  };

  const saveMotions = (rows: Motion[], replace = false) =>
    act('presidency_save_motions', { p_rows: rows.map(motionRow), p_replace: replace }, (s) => localEngine.saveMotions(s, rows, replace));

  const upsertMotion = (input: MotionInput) => {
    const prev = state!.motions.find((m) => m.id === input.id);
    const base: Motion = prev ?? {
      ...input, id: crypto.randomUUID(), sessionId: state!.session.id, sortOrder: state!.motions.reduce((x, m) => Math.max(x, m.sortOrder), 0) + 1,
      round: 1, status: 'pending', openedAt: null, closesAt: null, closedAt: null, declaredResult: null, declaredAt: null,
    };
    return saveMotions([{ ...base, ...input, id: base.id }]);
  };

  const moveMotion = (id: string, direction: 'up' | 'down') => {
    const list = [...state!.motions].sort((a, b) => a.sortOrder - b.sortOrder);
    const i = list.findIndex((m) => m.id === id);
    const j = direction === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    void saveMotions(list.map((m, k) => ({ ...m, sortOrder: k + 1 })));
  };

  const deleteMotion = (id: string) => act('presidency_delete_motion', { p_motion_id: id }, (s) => localEngine.deleteMotion(s, id));

  const saveMembers = (rows: Member[], replace = false) =>
    act('presidency_save_members', { p_rows: rows.map(memberRow), p_replace: replace }, (s) => localEngine.saveMembers(s, rows, replace));

  const upsertMember = (input: MemberInput) =>
    saveMembers([{ ...input, id: input.id ?? crypto.randomUUID(), sessionId: state!.session.id, connected: false }]);

  const deleteMember = (id: string) => act('presidency_delete_member', { p_member_id: id }, (s) => localEngine.deleteMember(s, id));

  const toggleAttendance = (id: string) => {
    const next = state!.members.find((m) => m.id === id)?.attendance === 'present' ? 'absent' : 'present';
    return act('presidency_set_attendance', { p_member_id: id, p_attendance: next }, (s) => localEngine.setAttendance(s, id, next));
  };

  const bulkImport = async (raw: string) => {
    const rows = parseBulkMembersText(raw, state!.session.id, state!.members);
    return rows.length && (await saveMembers(rows)) ? rows.length : 0;
  };

  /** En demostración, cargar otra sesión vuelve a abrir una sesión terminada. */
  const resetLocal = () =>
    remote ? Promise.resolve(null) : mutate('local_reset', {}, (s) => ({ ...s, minutes: [], session: { ...s.session, endedAt: null, startedAt: new Date().toISOString() } }));
  const loadSample = async () => {
    await resetLocal();
    const sample = createSampleParliamentState();
    // En línea se cargan con identificadores propios y todo pendiente de votar.
    const members = sample.members.map((m) => ({ ...m, id: crypto.randomUUID(), connected: false }));
    const motions = sample.motions.map((m) => ({
      ...m, id: crypto.randomUUID(), round: 1, status: 'pending' as const, openedAt: null, closesAt: null, closedAt: null, declaredResult: null, declaredAt: null,
    }));
    return (await saveMotions(motions, true)) && saveMembers(members, true);
  };

  const clearSession = async () => {
    await resetLocal();
    return (await saveMotions([], true)) && saveMembers([], true);
  };

  // ---- Orden del día: bloques y texto completo
  const createBlock = (title: string, ids: string[]) =>
    act('presidency_create_block', { p_title: title, p_motion_ids: ids }, (s) => localEngine.createBlock(s, title, ids));
  const loadMotionText = useCallback(async (id: string) => {
    if (!client) {
      const m = state?.motions.find((x) => x.id === id);
      return m ? { text: m.fullText ?? '', documentUrl: m.documentUrl ?? null } : null;
    }
    const r = await callRpc(client, 'motion_text', { p_motion_id: id });
    return r.ok ? { text: (r.text as string) ?? '', documentUrl: (r.documentUrl as string | null) ?? null } : null;
  }, [client, state?.motions]);

  // ---- Mesa (Presidencia o Secretaría): llamadas directas con la clave
  const mesa = useCallback<MesaCall>(async (fn, args = {}) => {
    if (!client) return { ok: false, error: 'OFFLINE' };
    if (fn === 'verify_minutes') return callRpc(client, fn, args);
    const keyArg = fn.startsWith('presidency_') ? { p_presidency_key: config.presidencyKey } : { p_key: config.presidencyKey };
    const r = await callRpc(client, fn, { p_session_code: config.roomCode, ...keyArg, ...args });
    if (r.ok && fn !== 'mesa_audit' && fn !== 'presidency_emails') void refresh();
    return r;
  }, [client, config.roomCode, config.presidencyKey, refresh]);
  const endSession = () => act('presidency_end_session', {}, (s) => localEngine.endSession(s));
  const isSecretary = remote && config.mesaRole === 'secretaria';

  // ---- Institución
  const linkRoom = async (org: { code: string; key: string }) => {
    const r = await mesa('presidency_link_org', { p_org_code: org.code, p_org_key: org.key });
    return r.ok ? null : errorText(r.error === 'UNAUTHORIZED' ? 'ORG_UNAUTHORIZED' : r.error);
  };
  const applyRoster = async (list: OrgMember[], org: { code: string; key: string }) => {
    if (!state) return errorText('OFFLINE');
    const rows: Member[] = list.map((m) => ({
      id: crypto.randomUUID(), sessionId: state.session.id, fullName: m.fullName, seatNumber: m.seatNumber, faction: m.faction, factionColor: m.factionColor,
      role: m.role, attendance: 'absent', connected: false, pin: generatePin4(),
    }));
    const err = await mutate('presidency_save_members', { p_rows: rows.map(memberRow), p_replace: true }, (s) => localEngine.saveMembers(s, rows, true));
    if (err) return errorText(err);
    const withMail = rows.filter((_, i) => list[i].email);
    if (withMail.length) {
      const r = await mesa('presidency_set_emails', { p_rows: rows.map((m, i) => ({ id: m.id, email: list[i].email ?? '' })) });
      if (!r.ok) return errorText(r.error);
    }
    return linkRoom(org);
  };
  const applyTemplate = async (items: Array<Record<string, unknown>>) => {
    if (!state) return errorText('OFFLINE');
    const start = state.motions.reduce((x, m) => Math.max(x, m.sortOrder), 0) + 1;
    const rows: Motion[] = items.map((x, i) => ({
      code: String(x.code ?? ''), motionType: (x.motionType as Motion['motionType']) ?? 'Moción de Fondo', title: String(x.title ?? ''), description: String(x.description ?? ''),
      majorityRule: (x.majorityRule as Motion['majorityRule']) ?? 'simple', timerSeconds: (x.timerSeconds as number | null) ?? null, secret: !!x.secret, parentId: null,
      documentUrl: (x.documentUrl as string | null) ?? null, fullText: (x.fullText as string | undefined) ?? '',
      id: crypto.randomUUID(), sessionId: state.session.id, sortOrder: start + i, round: 1, status: 'pending', openedAt: null, closesAt: null, closedAt: null,
      declaredResult: null, declaredAt: null,
    }));
    const err = await mutate('presidency_save_motions', { p_rows: rows.map(motionRow), p_replace: false }, (s) => localEngine.saveMotions(s, rows, false));
    return err ? errorText(err) : null;
  };

  // ---- Correo institucional
  const emailLoggedIn = async (r: { ok: true; token: string; member: any } | { ok: false; error: string }) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!r.ok) return errorText(r.error);
    storeAuth({
      sessionCode: config.roomCode, memberId: r.member.id, seatNumber: r.member.seatNumber, token: r.token, fullName: r.member.fullName,
      faction: r.member.faction, factionColor: r.member.factionColor, role: r.member.role,
    }, true);
    setKickedNotice(null);
    void refresh();
    return null;
  };

  // ---- Celular
  const authenticateDelegate = async (code: string, seatNumber: number, pin: string): Promise<{ ok: boolean; error?: string }> => {
    const wanted = code.trim().toUpperCase();
    if (!remote && wanted === state?.session.code) {
      const m = state.members.find((x) => x.seatNumber === seatNumber);
      if (!m) return { ok: false, error: errorText('MEMBER_NOT_FOUND') };
      if (m.pin !== pin) return { ok: false, error: errorText('PIN_INVALID') };
      await mutate('local_enter', {}, (s) => localEngine.enter(s, m.id));
      storeAuth({ sessionCode: wanted, memberId: m.id, seatNumber, token: '', fullName: m.fullName, faction: m.faction, factionColor: m.factionColor, role: m.role }, false);
      setKickedNotice(null);
      return { ok: true };
    }
    const r = await callRpc(getSupabaseClient(config), 'authenticate_delegate', { p_session_code: wanted, p_seat_number: seatNumber, p_pin: pin });
    if (!r.ok) return { ok: false, error: errorText(r.error) };
    storeAuth({ sessionCode: wanted, memberId: r.member.id, seatNumber, token: r.token, fullName: r.member.fullName, faction: r.member.faction, factionColor: r.member.factionColor, role: r.member.role }, true);
    if (!remote || config.roomCode !== wanted) applyConfig({ ...config, syncMode: 'supabase', roomCode: wanted, presidencyKey: '' });
    setKickedNotice(null);
    // La asistencia automática pudo cambiar la sala: se vuelve a leer.
    void refresh();
    return { ok: true };
  };

  /** Acciones del celular. Devuelven null o el mensaje de error. */
  const delegateCall = async (fn: string, args: Record<string, unknown>, local: (s: ParliamentState) => ParliamentState | string) => {
    if (!delegateAuth) return errorText('TOKEN_INVALID');
    const err = await mutate(fn, { p_member_id: delegateAuth.memberId, p_token: delegateAuth.token, ...args }, local);
    if (err === 'TOKEN_INVALID') storeAuth(null, remote);
    return err ? errorText(err) : null;
  };
  const delegateFloor = (action: 'request' | 'withdraw') =>
    delegateCall('delegate_floor', { p_action: action }, (s) => localEngine.floor(s, action, { memberId: delegateAuth?.memberId }));
  const delegatePresence = (present: boolean) =>
    delegateCall('delegate_presence', { p_present: present }, (s) => localEngine.presence(s, delegateAuth?.memberId ?? '', present));

  // ---- Sala: palabra, receso, mensajes, prueba, teléfonos
  const floor = (action: FloorAction, a: { requestId?: string; memberId?: string; seconds?: number | null } = {}) =>
    act('presidency_floor', { p_action: action, p_request_id: a.requestId ?? null, p_member_id: a.memberId ?? null, p_seconds: a.seconds ?? null }, (s) =>
      localEngine.floor(s, action, a)
    );
  const recess = (action: 'start' | 'extend' | 'end', seconds: number | null = null, reason = '') =>
    act('presidency_recess', { p_action: action, p_seconds: seconds, p_reason: reason }, (s) => localEngine.recess(s, action, seconds, reason));
  const sendMessage = (body: string, urgent: boolean, isPublic: boolean) =>
    act('presidency_message', { p_body: body, p_urgent: urgent, p_public: isPublic }, (s) => localEngine.message(s, body, urgent, isPublic));
  const hideMessage = (id: string) => act('presidency_hide_message', { p_message_id: id }, (s) => localEngine.hideMessage(s, id));
  const startTest = (seconds: number | null) => act('presidency_start_test', { p_seconds: seconds }, (s) => localEngine.startTest(s, seconds));
  const endTest = () => act('presidency_end_test', {}, (s) => localEngine.endTest(s));
  const releaseDevice = (id: string) => act('presidency_release_device', { p_member_id: id }, (s) => s);
  const loadAttendanceLog = useCallback(async (): Promise<AttendanceEvent[] | null> => {
    if (!client) return state?.attendanceLog ?? [];
    const r = await callRpc(client, 'mesa_attendance_log', { p_session_code: config.roomCode, p_key: config.presidencyKey });
    return r.ok ? (r.log as AttendanceEvent[]) : null;
  }, [client, config.roomCode, config.presidencyKey, state?.attendanceLog]);

  const castDelegateVote = async (auth: DelegateSessionAuth, motionId: string, choice: VoteChoice): Promise<{ ok: boolean; error?: string }> => {
    const err = await mutate('cast_delegate_vote', { p_member_id: auth.memberId, p_token: auth.token, p_motion_id: motionId, p_choice: choice }, (s) =>
      localEngine.castVotes(s, motionId, [auth.memberId], choice, 'curul')
    );
    if (err === 'TOKEN_INVALID') storeAuth(null, remote);
    if (!err) return { ok: true };
    return { ok: false, error: err === 'OFFLINE' ? 'Sin conexión. Su voto NO se registró. Intente de nuevo.' : errorText(err) };
  };

  // ---- Acceso de Presidencia y conexión
  const handleUnlockPresidency = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = presidencyKeyInput.trim();
    setPresidencyAuthError(null);
    setVerifyingPresidency(true);
    const client0 = getSupabaseClient(config);
    const r = await callRpc(client0, 'presidency_verify', { p_session_code: config.roomCode, p_presidency_key: key });
    // Si no es la clave de Presidencia, puede ser la de Secretaría.
    const sec = !r.ok && r.error === 'UNAUTHORIZED' ? await callRpc(client0, 'mesa_verify', { p_session_code: config.roomCode, p_key: key }) : null;
    setVerifyingPresidency(false);
    if (!r.ok && !sec?.ok) {
      setPresidencyAuthError(errorText(r.error === 'UNAUTHORIZED' ? 'MESA_UNAUTHORIZED' : r.error));
      return;
    }
    setPresidencyKeyInput('');
    applyConfig({ ...config, presidencyKey: key, mesaRole: r.ok ? 'presidencia' : 'secretaria' });
  };

  /** Ingreso de la Mesa Directiva cuando todavía no hay sala abierta en esta pestaña. */
  const handleMesaLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const roomCode = roomCodeInput.trim().toUpperCase();
    const key = presidencyKeyInput.trim();
    setPresidencyAuthError(null);
    setVerifyingPresidency(true);
    const client0 = getSupabaseClient(config);
    const r = await callRpc(client0, 'presidency_verify', { p_session_code: roomCode, p_presidency_key: key });
    const sec = !r.ok && r.error === 'UNAUTHORIZED' ? await callRpc(client0, 'mesa_verify', { p_session_code: roomCode, p_key: key }) : null;
    setVerifyingPresidency(false);
    if (!r.ok && !sec?.ok) {
      setPresidencyAuthError(errorText(r.error === 'UNAUTHORIZED' ? 'MESA_UNAUTHORIZED' : r.error));
      return;
    }
    setPresidencyKeyInput('');
    setRoomCodeInput('');
    applyConfig({ ...config, syncMode: 'supabase', roomCode, presidencyKey: key, mesaRole: r.ok ? 'presidencia' : 'secretaria' });
  };
  /** Cierra la sesión de la Mesa en esta pestaña sin salir de la sala. */
  const lockMesa = () => applyConfig({ ...config, presidencyKey: '', mesaRole: 'presidencia' });

  const createRoom = async (draft: SupabaseConfig, org: { code: string; key: string }) => {
    if (!state) return 'Espere a que cargue la sesión.';
    const r = await createOnlineRoom(draft, state, org);
    if (!r.ok) return r.error;
    try {
      sessionStorage.setItem('camara_org_v1', JSON.stringify(org));
    } catch {
      /* sin almacenamiento */
    }
    applyConfig({ ...r.config, mesaRole: 'presidencia' });
    setNewRoom(true);
    return null;
  };
  const resumeRoom = async (draft: SupabaseConfig) => {
    const r = await callRpc(getSupabaseClient(draft), 'presidency_verify', { p_session_code: draft.roomCode, p_presidency_key: draft.presidencyKey });
    if (!r.ok) return errorText(r.error);
    applyConfig({ ...draft, syncMode: 'supabase', mesaRole: 'presidencia' });
    return null;
  };
  const leaveRoom = () => {
    applyConfig({ ...config, syncMode: 'local', roomCode: '', presidencyKey: '', mesaRole: 'presidencia' });
    setConfigModalOpen(false);
    setNewRoom(false);
  };

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col overflow-x-hidden pb-8">
      {/* Top 3-Zone Institutional Header */}
      <header className="sticky top-0 z-30 bg-[#0B1120]/95 backdrop-blur-md border-b border-slate-800/90">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-4 md:gap-8">
          {/* Zone 1: menú del celular + nombre */}
          <div className="flex items-center gap-2 min-w-0">
          <MobileMenu
            viewMode={viewMode}
            canAccessPresidency={canAccessPresidency}
            onSelect={setViewMode}
          />
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setViewMode('board');
            }}
            className="text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Cámara Plenaria
          </a>
          </div>

          {/* Zone 2: 4 clean navigation links on desktop */}
          <nav
            aria-label="Vistas del sistema"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300"
          >
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`min-h-[44px] px-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'board'
                  ? 'border-amber-500 text-amber-400 font-semibold'
                  : 'border-transparent hover:text-white'
              }`}
            >
              Tablero Plenario
            </button>
            {canAccessPresidency && (
              <button
                type="button"
                onClick={() => setViewMode('presidency')}
                className={`min-h-[44px] px-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'presidency'
                    ? 'border-amber-500 text-amber-400 font-semibold'
                    : 'border-transparent hover:text-white'
                }`}
              >
                Presidencia
              </button>
            )}
            <button
              type="button"
              onClick={() => setViewMode('mobile')}
              className={`min-h-[44px] px-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'mobile'
                  ? 'border-amber-500 text-amber-400 font-semibold'
                  : 'border-transparent hover:text-white'
              }`}
            >
              Vista Celular
            </button>
            <button
              type="button"
              onClick={() => setViewMode('history')}
              className={`min-h-[44px] px-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'history'
                  ? 'border-amber-500 text-amber-400 font-semibold'
                  : 'border-transparent hover:text-white'
              }`}
            >
              Bitácora y Actas
            </button>
            {canAccessPresidency && (
              <button
                type="button"
                onClick={() => setViewMode('org')}
                className={`min-h-[44px] px-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  viewMode === 'org' ? 'border-amber-500 text-amber-400 font-semibold' : 'border-transparent hover:text-white'
                }`}
              >
                <Building2 className="w-4 h-4" /> Institución
              </button>
            )}
          </nav>

          {/* Zone 3: Primary action + compact mute */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Activar sonido parlamentario' : 'Silenciar sonido parlamentario'}
              title={muted ? 'Sonido silenciado' : 'Sonido activo'}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#131C30] hover:bg-[#1E293B] border border-slate-800 text-slate-300"
            >
              {muted ? <VolumeX className="w-4 h-4 text-slate-500" /> : <Volume2 className="w-4 h-4 text-amber-400" />}
            </button>

            {canAccessPresidency && presidencyUnlocked && viewMode === 'presidency' && (
              <button
                type="button"
                onClick={() => setConfigModalOpen(true)}
                className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-amber-400"
              >
                <Cloud
                  className={`w-4 h-4 ${
                    status === 'live'
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}
                />
                <span>{remote ? (status === 'live' ? 'En vivo' : 'Conectando') : 'Crear sala en línea'}</span>
              </button>
            )}
            {canAccessPresidency && presidencyUnlocked && (viewMode === 'presidency' || viewMode === 'org') && (
              <button
                type="button"
                onClick={lockMesa}
                className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Lock className="w-4 h-4" />
                <span>Cerrar sesión</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="top" className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6">
        {remote && state && (status === 'offline' || status === 'not_found') && viewMode !== 'mobile' && (
          <p role="alert" className="mb-4 rounded-lg border border-rose-600/60 bg-rose-950/70 px-4 py-2.5 text-sm text-rose-100">
            Sin conexión con la sala. Lo que ve puede estar desactualizado.
          </p>
        )}

        {!state && (
          <div className="py-20 text-center space-y-4">
            {status === 'connecting' ? (
              <LoaderCircle className="w-9 h-9 mx-auto animate-spin text-slate-400" aria-label="Conectando" />
            ) : (
              <>
                <p className="text-lg font-semibold">
                  {status === 'not_found' ? `No existe la sala ${config.roomCode}.` : 'No se pudo conectar con la sala.'}
                </p>
                <p className="text-sm text-slate-300">{status === 'not_found' ? 'Revise el código con la Presidencia.' : 'Revise su conexión a internet.'}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={() => void refresh()} className="min-h-[44px] px-4 rounded-lg bg-amber-600 hover:bg-amber-500 text-sm font-semibold text-slate-950">Reintentar</button>
                  <button type="button" onClick={leaveRoom} className="min-h-[44px] px-4 rounded-lg bg-[#1E293B] border border-slate-700 text-sm font-medium">Salir de esta sala</button>
                </div>
              </>
            )}
          </div>
        )}

        {!remote && !demo && (viewMode === 'board' || viewMode === 'history') && (
          <Landing onMesa={() => setViewMode('presidency')} onDemo={() => setDemoMode(true)} />
        )}
        {!remote && demo && (viewMode === 'board' || viewMode === 'history') && (
          <p className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700 bg-[#131C30] px-4 py-2 text-sm text-slate-300">
            <span>Ejemplo con datos inventados.</span>
            <button type="button" onClick={() => setDemoMode(false)} className="min-h-[44px] font-semibold text-amber-300 underline underline-offset-4">Volver al inicio</button>
          </p>
        )}
        {state && viewMode === 'board' && (remote || demo) && (
          <PlenaryBoardView
            state={state}
            remainingSeconds={remainingSeconds}
            interactiveVoting={false}
            serverNow={serverNow}
            muted={muted}
          />
        )}

        {state && canAccessPresidency && viewMode === 'presidency' && !remote && (
          <div className="w-full max-w-md mx-auto py-4 sm:py-10">
            <section className="bg-[#131C30] border border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-400">
                  <Lock className="w-4 h-4" />
                  <span>Acceso Restringido · Mesa Directiva</span>
                </div>
                <h1 className="text-xl font-bold text-white">Ingreso de la Mesa Directiva</h1>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Presidencia entra con la clave de Presidencia; Secretaría, con la clave de Secretaría que le entregó la Presidencia.
                </p>
              </div>
              <form onSubmit={handleMesaLogin} className="space-y-4">
                <div>
                  <label htmlFor="mesa-room-input" className="block text-xs text-slate-300 font-medium mb-1.5">Código de sala</label>
                  <input
                    id="mesa-room-input"
                    required
                    autoComplete="off"
                    value={roomCodeInput}
                    onChange={(e) => setRoomCodeInput(e.target.value)}
                    placeholder="SES-2026-XXXX"
                    className="w-full min-h-[48px] bg-[#0B1120] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white uppercase focus-visible:outline-2 focus-visible:outline-amber-400"
                  />
                </div>
                <div>
                  <label htmlFor="mesa-key-input" className="block text-xs text-slate-300 font-medium mb-1.5">Clave</label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="mesa-key-input"
                      type="password"
                      required
                      value={presidencyKeyInput}
                      onChange={(e) => setPresidencyKeyInput(e.target.value)}
                      placeholder="Clave de Presidencia o de Secretaría"
                      className="w-full min-h-[48px] bg-[#0B1120] border border-slate-700 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                    />
                  </div>
                </div>
                {presidencyAuthError && (
                  <div role="alert" className="bg-rose-950/70 border border-rose-700/70 rounded-xl p-3 text-xs text-rose-200">{presidencyAuthError}</div>
                )}
                <button
                  type="submit"
                  disabled={verifyingPresidency}
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-sm font-bold text-slate-950"
                >
                  {verifyingPresidency ? 'Verificando…' : 'Iniciar sesión'}
                </button>
              </form>
              <div className="border-t border-slate-800 pt-4 space-y-2">
                <p className="text-xs text-slate-400">¿Es la primera vez? Cree una sala: recibirá su código y la clave de Presidencia.</p>
                <button
                  type="button"
                  onClick={() => setConfigModalOpen(true)}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-sm font-semibold text-slate-100 inline-flex items-center justify-center gap-2"
                >
                  <Cloud className="w-4 h-4 text-amber-400" /> Crear sala nueva
                </button>
              </div>
            </section>
          </div>
        )}

        {state && canAccessPresidency && viewMode === 'presidency' && remote && !presidencyUnlocked && (
          <div className="w-full max-w-md mx-auto py-4 sm:py-10">
            <section className="bg-[#131C30] border border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-400">
                  <Lock className="w-4 h-4" />
                  <span>Acceso Restringido · Mesa Directiva</span>
                </div>
                <h1 className="text-xl font-bold text-white">Consola de Presidencia</h1>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Escriba la clave que se mostró al crear la sala {config.roomCode}.
                </p>
              </div>

              <form onSubmit={handleUnlockPresidency} className="space-y-4">
                <div>
                  <label htmlFor="presidency-key-input" className="block text-xs text-slate-300 font-medium mb-1.5">
                    Clave de Presidencia
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="presidency-key-input"
                      type="password"
                      required
                      value={presidencyKeyInput}
                      onChange={(e) => setPresidencyKeyInput(e.target.value)}
                      placeholder="Ingresa la clave de Mesa"
                      className="w-full min-h-[48px] bg-[#0B1120] border border-slate-700 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                    />
                  </div>
                </div>

                {presidencyAuthError && (
                  <div
                    role="alert"
                    className="bg-rose-950/70 border border-rose-700/70 rounded-xl p-3 text-xs text-rose-200"
                  >
                    {presidencyAuthError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={verifyingPresidency}
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-sm font-bold text-slate-950 transition-colors focus-visible:outline-2 focus-visible:outline-amber-300"
                >
                  {verifyingPresidency ? 'Verificando clave…' : 'Desbloquear Presidencia'}
                </button>
              </form>
              <button type="button" onClick={leaveRoom} className="min-h-[44px] w-full text-sm text-slate-300 underline underline-offset-4">
                Salir de esta sala
              </button>
            </section>
          </div>
        )}

        {state && canAccessPresidency && viewMode === 'presidency' && presidencyUnlocked && isSecretary && (
          <SecretaryConsole state={state} mesa={mesa} onToggleAttendance={toggleAttendance} loadAttendanceLog={loadAttendanceLog} />
        )}

        {state && canAccessPresidency && viewMode === 'org' && (
          <OrgView
            client={getSupabaseClient(config)}
            roomReady={remote && !!config.presidencyKey && !isSecretary}
            roomCode={config.roomCode}
            agenda={state.motions}
            onApplyRoster={applyRoster}
            onApplyTemplate={applyTemplate}
            onLinkRoom={linkRoom}
          />
        )}

        {state && canAccessPresidency && viewMode === 'presidency' && presidencyUnlocked && !isSecretary && (
          <PresidencyConsoleView
            state={state}
            syncMode={config.syncMode}
            remainingSeconds={remainingSeconds}
            onUpdateSession={(patch) => void updateSession(patch)}
            onSelectMotion={(id) => void updateSession({ activeMotionId: id })}
            onOpenVoting={openVoting}
            onCloseVoting={closeVoting}
            onCancelVoting={cancelVoting}
            onDeclareResult={(id) => declare(id, 'ratificar')}
            onStartSecondRound={(id) => declare(id, 'segunda_ronda')}
            onCastVotes={castMesaVotes}
            onUpsertMotion={upsertMotion}
            onMoveMotion={moveMotion}
            onDeleteMotion={deleteMotion}
            onUpsertMember={upsertMember}
            onDeleteMember={deleteMember}
            onToggleAttendance={toggleAttendance}
            onBulkImportMembers={bulkImport}
            onLoadSampleSession={loadSample}
            onClearSession={clearSession}
            onOpenMobileView={() => setViewMode('mobile')}
            onLoadMotionText={loadMotionText}
            banner={state.session.endedAt ? (
              <p role="status" className="rounded-lg border border-slate-600 bg-slate-800/70 px-4 py-3 text-sm text-slate-100">
                <strong>Sesión terminada.</strong> La sala está en solo lectura. El acta se emite en «Asistencia y teléfonos».
              </p>
            ) : null}
            agendaPanel={<AgendaToolsPanel state={state} onCreateBlock={createBlock} />}
            livePanel={
              <SessionControlPanel
                state={state}
                serverNow={serverNow}
                onFloor={floor}
                onRecess={recess}
                onMessage={sendMessage}
                onHideMessage={hideMessage}
                onStartTest={startTest}
                onCloseVoting={closeVoting}
                onEndTest={endTest}
              />
            }
            roomPanel={
              <div className="space-y-6">
                <EndSessionCard state={state} online={remote} canEnd mesa={mesa} onEndSession={endSession} />
                <RoomSettingsPanel
                  state={state}
                  online={remote}
                  onUpdateSession={(patch) => updateSession(patch)}
                  onReleaseDevice={releaseDevice}
                  loadAttendanceLog={loadAttendanceLog}
                />
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                  <MemberAccessCard state={state} online={remote} mesa={mesa} onUpdateSession={(patch) => updateSession(patch)} />
                  <PublicPageCard state={state} online={remote} onUpdateSession={(patch) => updateSession(patch)} />
                  <SecretaryKeyCard online={remote} mesa={mesa} />
                  <AuditCard online={remote} mesa={mesa} rev={state.session.updatedAt} />
                  <BackupCard state={state} online={remote} mesa={mesa} loadAttendanceLog={loadAttendanceLog} />
                </div>
              </div>
            }
          />
        )}

        {state && viewMode === 'mobile' && (
          <MobileDelegateView
            state={state}
            initialSessionCode={route.room || state.session.code}
            remainingSeconds={remainingSeconds}
            connection={status}
            auth={delegateAuth}
            onAuthenticate={authenticateDelegate}
            onCastDelegateVote={castDelegateVote}
            onLogout={() => storeAuth(null, remote)}
            serverNow={serverNow}
            onFloor={delegateFloor}
            onPresence={delegatePresence}
            kickedNotice={kickedNotice}
            onLoadMotionText={loadMotionText}
            initialSeat={route.seat}
            emailLogin={
              remote && client && state.session.accessMode !== 'pin' ? (
                <EmailLogin client={client} sessionCode={config.roomCode} onLoggedIn={emailLoggedIn} />
              ) : null
            }
          />
        )}

        {state && viewMode === 'history' && (remote || demo) && <HistoryMinutesView state={{ ...state, history: state.history.filter((h) => !h.isTest) }} />}
      </main>


      {/* Supabase & SQL Modal (solo Presidencia) */}
      {canAccessPresidency && (presidencyUnlocked || !remote) && viewMode === 'presidency' && (
        <SupabaseConfigModal
          key={config.roomCode || 'local'}
          isOpen={configModalOpen}
          config={config}
          isNewRoom={newRoom}
          onClose={() => setConfigModalOpen(false)}
          onCreateRoom={createRoom}
          onResumeRoom={resumeRoom}
          onLeaveRoom={leaveRoom}
        />
      )}

      {notice && (
        <div key={notice.id} role="alert" className="fixed z-[60] left-1/2 -translate-x-1/2 bottom-6 w-max max-w-[92vw] rounded-lg bg-rose-100 text-rose-950 px-4 py-3 text-sm font-semibold shadow-xl">
          {notice.text}
        </div>
      )}
    </div>
  );
}

export default App;

/** Menú desplegable del celular, en la esquina superior izquierda. */
function MobileMenu({ viewMode, canAccessPresidency, onSelect }: { viewMode: AppViewMode; canAccessPresidency: boolean; onSelect: (v: AppViewMode) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const items: Array<{ id: AppViewMode; label: string; icon: React.ReactNode; show: boolean }> = [
    { id: 'board', label: 'Tablero', icon: <LayoutGrid className="w-5 h-5" />, show: true },
    { id: 'presidency', label: 'Mesa (Presidencia)', icon: <Gavel className="w-5 h-5" />, show: canAccessPresidency },
    { id: 'mobile', label: 'Mi curul', icon: <Smartphone className="w-5 h-5" />, show: true },
    { id: 'history', label: 'Bitácora y actas', icon: <BookOpen className="w-5 h-5" />, show: true },
    { id: 'org', label: 'Institución', icon: <Building2 className="w-5 h-5" />, show: canAccessPresidency },
  ];
  return (
    <div ref={ref} className="relative md:hidden">
      <button
        type="button"
        aria-label={open ? 'Cerrar menú' : 'Abrir menú'}
        aria-expanded={open}
        aria-controls="mobile-menu"
        onClick={() => setOpen((o) => !o)}
        className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-lg text-slate-200 hover:bg-[#131C30]"
      >
        {open ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
      </button>
      {open && (
        <ul id="mobile-menu" className="absolute left-0 top-full mt-2 w-64 rounded-xl border border-slate-700 bg-[#131C30] p-1.5 shadow-2xl shadow-black/60 z-50">
          {items.filter((x) => x.show).map((x) => (
            <li key={x.id}>
              <button
                type="button"
                aria-current={viewMode === x.id ? 'page' : undefined}
                onClick={() => {
                  onSelect(x.id);
                  setOpen(false);
                }}
                className={`w-full min-h-[48px] px-3 rounded-lg flex items-center gap-3 text-left text-base ${
                  viewMode === x.id ? 'bg-amber-500/15 text-amber-300 font-semibold' : 'text-slate-100 hover:bg-[#1E293B]'
                }`}
              >
                {x.icon}
                {x.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
