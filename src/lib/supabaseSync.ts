import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { HistoryEntry, Member, Motion, ParliamentState, RoomMessage, SpeechRequest, SupabaseConfig, VoteRecord } from '../types/parliament';
import { createSampleParliamentState, normalizeState } from '../data/sampleSession';
import { generatePin4 } from '../utils/parliamentLogic';

export const DEFAULT_SUPABASE_URL = 'https://bcnpgufsxyhdkizfsues.supabase.co';
export const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_sdSiXgrkartQNJEuWXHpBw_QHJ8_vlN';
// La clave de Presidencia NO va aquí: todo lo de este archivo lo puede leer cualquier visitante.

const CONFIG_STORAGE_KEY = 'camara_plenaria_supabase_config_v2';
const KEY_STORAGE_KEY = 'camara_plenaria_presidency_key_v2';
const ROLE_STORAGE_KEY = 'camara_plenaria_mesa_role_v1';
const STATE_STORAGE_KEY = 'camara_plenaria_state_v2';
const BROADCAST_CHANNEL_NAME = 'camara_plenaria_broadcast_v2';

export const ERROR_TEXT: Record<string, string> = {
  UNAUTHORIZED: 'La clave de Presidencia no es válida para esta sala.',
  SESSION_NOT_FOUND: 'No existe una sala con ese código.',
  MEMBER_NOT_FOUND: 'Esa curul no existe en la sala.',
  PIN_INVALID: 'PIN incorrecto para esta curul.',
  PIN_LOCKED: 'Demasiados intentos fallidos. Espere un minuto.',
  TOKEN_INVALID: 'Su acceso ya no es válido. Ingrese de nuevo su PIN.',
  MEMBER_ABSENT: 'Esta curul figura como ausente con licencia.',
  VOTING_CLOSED: 'La votación ya está cerrada.',
  VOTING_OPEN: 'Hay una votación abierta. Ciérrela primero.',
  MOTION_NOT_FOUND: 'La iniciativa ya no existe.',
  MOTION_LOCKED: 'Una iniciativa ya votada no se puede modificar ni eliminar.',
  NO_QUORUM: 'No hay quórum para abrir la votación.',
  NOTHING_TO_DECLARE: 'No hay un resultado pendiente de declarar.',
  NOT_A_TIE: 'Solo un empate puede ir a segunda ronda.',
  DUPLICATE_SEAT: 'Ya hay otro miembro con ese número de curul.',
  DUPLICATE_CODE: 'Ese código de sala ya existe.',
  INVALID_DATA: 'Hay datos incompletos o no válidos.',
  KEY_TOO_SHORT: 'La clave de Presidencia debe tener al menos 10 caracteres.',
  OFFLINE: 'Sin conexión con el servidor. El cambio NO se guardó. Intente de nuevo.',
  OLD_SQL: 'Falta ejecutar la versión 4 del script SQL en Supabase.',
  SESSION_ENDED: 'La sesión terminó y está en solo lectura.',
  AMENDMENTS_PENDING: 'Primero hay que votar y declarar las enmiendas de este proyecto.',
  INVALID_AMENDMENT: 'Una enmienda debe pertenecer a un proyecto pendiente de esta sala.',
  HAS_AMENDMENTS: 'Este proyecto tiene enmiendas: elimínelas primero.',
  HISTORY_LOCKED: 'Hay votaciones registradas. Para empezar de cero, cree otra sala.',
  SECRET_NO_PROXY: 'En voto secreto la Mesa no puede votar por los miembros.',
  SECRET_ALREADY_CAST: 'Ya emitió su voto secreto y no se puede cambiar.',
  SECRET_VOTE_CAST: 'Ya votó en secreto: no puede salir hasta que cierre la votación.',
  ALREADY_IN_QUEUE: 'Ya está en la cola de la palabra.',
  REQUEST_NOT_FOUND: 'Esa solicitud de palabra ya no está en la cola.',
  ATTENDANCE_BY_MESA: 'La asistencia la registra la Mesa. Avise a la Secretaría.',
  PENDING_RESULTS: 'Hay una votación sin cerrar o sin ratificar.',
  SESSION_NOT_ENDED: 'Primero hay que terminar la sesión.',
  MINUTES_NOT_FOUND: 'No existe un acta con ese código.',
  EMAIL_REQUIRED: 'Esta sala exige ingresar con correo institucional.',
  EMAIL_DISABLED: 'Esta sala no admite ingreso con correo.',
  EMAIL_NOT_SIGNED_IN: 'Primero confirme su correo con el código.',
  EMAIL_NOT_LISTED: 'Ese correo no está registrado en esta sala.',
  DUPLICATE_EMAIL: 'Ese correo ya está asignado a otro miembro.',
  RECESS: 'La sesión está en receso.',
  NO_RECESS: 'La sesión no está en receso.',
  IN_BLOCK: 'Esta iniciativa forma parte de una votación en bloque.',
  INVALID_BLOCK: 'Elija dos o más iniciativas pendientes, sin enmiendas.',
  BLOCK_RULES_DIFFER: 'Las iniciativas del bloque deben tener la misma regla de mayoría y el mismo tipo de voto.',
  TEST_VOTE: 'Una votación de prueba no se ratifica.',
  INVALID_MESSAGE: 'El mensaje debe tener entre 1 y 280 caracteres.',
  NOT_PUBLIC: 'Esta sesión no es pública.',
  TEMPLATE_NOT_FOUND: 'La plantilla ya no existe.',
  INVALID_CODE: 'El código no es válido.',
  OWN_VOTE: 'Ese miembro ya votó desde su celular. La Mesa no puede cambiar ni borrar su voto.',
  MESA_UNAUTHORIZED: 'Código de sala o clave incorrectos.',
  ORG_UNAUTHORIZED: 'Código o clave de institución incorrectos.',
  MASTER_KEY_NOT_SET: 'Falta configurar la clave maestra en Supabase (vea el README).',
  MASTER_KEY_INVALID: 'La clave maestra no es correcta.',
  NOT_SECRETARY: 'Esta acción es solo para la Presidencia.',
  EMAIL_SEND_FAILED: 'No se pudo enviar el código al correo. Intente de nuevo en un minuto.',
  EMAIL_CODE_INVALID: 'El código del correo no es válido o ya venció.',
};
export const errorText = (code: string) => ERROR_TEXT[code] ?? `Error del servidor: ${code}`;

export type RpcResult = { ok: true; [k: string]: any } | { ok: false; error: string };

export function loadSupabaseConfig(): SupabaseConfig {
  const base: SupabaseConfig = {
    url: DEFAULT_SUPABASE_URL, publishableKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY, syncMode: 'local', roomCode: '', presidencyKey: '',
  };
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_STORAGE_KEY) ?? '{}') as Partial<SupabaseConfig>;
    const cfg: SupabaseConfig = {
      ...base, ...saved, presidencyKey: sessionStorage.getItem(KEY_STORAGE_KEY) ?? '',
      mesaRole: sessionStorage.getItem(ROLE_STORAGE_KEY) === 'secretaria' ? 'secretaria' : 'presidencia',
    };
    return cfg.roomCode ? cfg : { ...cfg, syncMode: 'local' };
  } catch {
    return base;
  }
}

export function saveSupabaseConfig(cfg: SupabaseConfig): void {
  try {
    const { presidencyKey, mesaRole, ...rest } = cfg;
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(rest));
    sessionStorage.setItem(ROLE_STORAGE_KEY, presidencyKey && mesaRole === 'secretaria' ? 'secretaria' : 'presidencia');
    // Solo en esta pestaña: al cerrarla hay que volver a escribirla.
    if (presidencyKey) sessionStorage.setItem(KEY_STORAGE_KEY, presidencyKey);
    else sessionStorage.removeItem(KEY_STORAGE_KEY);
  } catch {
    // Almacenamiento no disponible
  }
}

export function loadLocalParliamentState(): ParliamentState {
  try {
    const parsed = JSON.parse(localStorage.getItem(STATE_STORAGE_KEY) ?? 'null') as ParliamentState | null;
    if (parsed?.session && Array.isArray(parsed.members) && Array.isArray(parsed.motions)) return normalizeState(parsed);
  } catch {
    // Se usa el ejemplo
  }
  const sample = createSampleParliamentState();
  saveLocalParliamentState(sample);
  return sample;
}

export function saveLocalParliamentState(state: ParliamentState): void {
  try {
    localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Almacenamiento no disponible
  }
}

export function createBroadcastTransport(onRemoteState: (state: ParliamentState) => void) {
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(BROADCAST_CHANNEL_NAME) : null;
  if (channel) channel.onmessage = (e: MessageEvent<ParliamentState>) => onRemoteState(e.data);
  return {
    publish: (state: ParliamentState) => {
      saveLocalParliamentState(state);
      channel?.postMessage(state);
    },
    close: () => channel?.close(),
  };
}

let cached: { id: string; client: SupabaseClient } | null = null;
/** Un solo cliente por proyecto: evita conexiones duplicadas. */
export function getSupabaseClient(config: Pick<SupabaseConfig, 'url' | 'publishableKey'>): SupabaseClient {
  const id = `${config.url}|${config.publishableKey}`;
  if (cached?.id !== id) {
    cached = { id, client: createClient(config.url, config.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } }) };
  }
  return cached.client;
}

/** Toda llamada al servidor pasa por aquí: ningún error queda sin informar. */
export async function callRpc(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<RpcResult> {
  try {
    const { data, error } = await client.rpc(fn, args);
    if (!error) return (data as RpcResult) ?? { ok: false, error: 'OFFLINE' };
    // Errores que lanza la base de datos, no la función.
    const known = /SESSION_ENDED|IMMUTABLE_RECORD/.exec(error.message ?? '');
    if (known) return { ok: false, error: known[0] };
    if (error.code === 'PGRST202' || error.code === '42883') return { ok: false, error: 'OLD_SQL' };
    return { ok: false, error: /fetch|network|load failed/i.test(error.message) ? 'OFFLINE' : error.message };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function probeSupabaseSchema(config: SupabaseConfig): Promise<{ ready: boolean; message: string }> {
  const r = await callRpc(getSupabaseClient(config), 'session_snapshot', { p_session_code: '----' });
  if (r.ok || r.error === 'SESSION_NOT_FOUND') return { ready: true, message: 'Conexión correcta y script SQL versión 4 instalado.' };
  return { ready: false, message: r.error === 'OFFLINE' ? 'No se pudo conectar. Revise la URL, la clave pública y su internet.' : errorText(r.error) };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function snapshotToState(r: any, pins: Record<string, string>): ParliamentState {
  const s = r.session;
  const members: Member[] = r.members.map((m: any) => ({
    id: m.id, sessionId: m.session_id, fullName: m.full_name, seatNumber: m.seat_number, faction: m.faction, factionColor: m.faction_color,
    role: m.role, attendance: m.attendance, connected: false, pin: pins[m.id],
  }));
  const motions: Motion[] = r.motions.map((m: any) => ({
    id: m.id, sessionId: m.session_id, code: m.code, motionType: m.motion_type, title: m.title, description: m.description, majorityRule: m.majority_rule,
    sortOrder: m.sort_order, round: m.round, status: m.status, timerSeconds: m.timer_seconds, openedAt: m.opened_at, closesAt: m.closes_at,
    closedAt: m.closed_at, declaredResult: m.declared_result, declaredAt: m.declared_at,
    secret: !!m.secret, parentId: m.parent_id ?? null, documentUrl: m.document_url ?? null, hasText: !!m.has_text, blockId: m.block_id ?? null, isTest: !!m.is_test,
  }));
  const speeches: SpeechRequest[] = (r.speeches ?? []).map((x: any) => ({
    id: x.id, memberId: x.member_id, motionId: x.motion_id, status: x.status, position: x.position, requestedAt: x.requested_at, startedAt: x.started_at, endsAt: x.ends_at,
  }));
  const messages: RoomMessage[] = (r.messages ?? []).map((g: any) => ({ id: g.id, body: g.body, urgent: g.urgent, isPublic: g.is_public, sentAt: g.sent_at }));
  const history: HistoryEntry[] = r.motions
    .flatMap((m: any) => m.history as HistoryEntry[])
    .sort((a: HistoryEntry, b: HistoryEntry) => new Date(b.closedAt).getTime() - new Date(a.closedAt).getTime());
  const votes: VoteRecord[] = r.votes.map((v: any) => ({
    id: v.id, sessionId: v.session_id, motionId: v.motion_id, memberId: v.member_id, round: v.round, choice: v.choice, castAt: v.cast_at, via: v.via,
  }));
  return {
    session: {
      id: s.id, code: s.code, title: s.title, chamberName: s.chamber_name, quorumRequired: s.quorum_required, activeMotionId: s.active_motion_id, updatedAt: s.updated_at,
      autoAttendance: s.auto_attendance ?? true, accessMode: s.access_mode ?? 'pin', startedAt: s.started_at, endedAt: s.ended_at ?? null, recessAt: s.recess_at ?? null,
      recessUntil: s.recess_until ?? null, recessReason: s.recess_reason ?? '', singleDevice: s.single_device ?? true, publicMode: s.public_mode ?? 'totals',
      majorityBase: s.majority_base === 'present' ? 'present' : 'total', zeroTie: s.zero_tie === 'rechazado' ? 'rechazado' : 'empate',
      publicCode: s.public_code ?? null, orgId: s.org_id ?? null,
    },
    members, motions, votes, history, speeches, messages, minutes: r.minutes ?? [],
  };
}

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const randomChars = (n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => CODE_CHARS[x % CODE_CHARS.length]).join('');

export const memberRow = (m: Member) => ({
  id: m.id, fullName: m.fullName, seatNumber: m.seatNumber, faction: m.faction, factionColor: m.factionColor, role: m.role, attendance: m.attendance, pin: m.pin ?? null,
});
export const motionRow = (m: Motion) => ({
  id: m.id, code: m.code, motionType: m.motionType, title: m.title, description: m.description, majorityRule: m.majorityRule, sortOrder: m.sortOrder, timerSeconds: m.timerSeconds,
  secret: !!m.secret, parentId: m.parentId ?? null, documentUrl: m.documentUrl ?? null,
  // Sin la clave, el servidor conserva el texto que ya tenía (en línea no se descarga con la sala).
  ...(m.fullText !== undefined ? { fullText: m.fullText } : {}),
});

/** Crea una sala con clave propia y copia miembros y orden del día (sin historial). */
export async function createOnlineRoom(config: SupabaseConfig, source: ParliamentState, org: { code: string; key: string }): Promise<{ ok: true; config: SupabaseConfig } | { ok: false; error: string }> {
  const client = getSupabaseClient(config);
  const presidencyKey = randomChars(12);
  let code = '';
  let r: RpcResult = { ok: false, error: 'DUPLICATE_CODE' };
  for (let i = 0; i < 4 && !r.ok && r.error === 'DUPLICATE_CODE'; i++) {
    code = `SES-${new Date().getFullYear()}-${randomChars(4)}`;
    r = await callRpc(client, 'org_create_session', {
      p_org_code: org.code, p_org_key: org.key, p_session_code: code, p_presidency_key: presidencyKey, p_title: source.session.title, p_chamber_name: source.session.chamberName, p_quorum: 0,
    });
  }
  const auth = { p_session_code: code, p_presidency_key: presidencyKey };
  // Identificadores nuevos: los del ejemplo son iguales en todos los navegadores.
  if (r.ok && source.members.length) {
    // Con asistencia automática, cada miembro queda presente al entrar con su PIN.
    r = await callRpc(client, 'presidency_save_members', { ...auth, p_replace: false, p_rows: source.members.map((m) => ({ ...memberRow(m), id: crypto.randomUUID(), attendance: 'absent', pin: generatePin4() })) });
  }
  if (r.ok && source.motions.length) {
    // Los bloques y las pruebas no se copian; las enmiendas conservan su proyecto.
    const copy = source.motions.filter((m) => !m.isTest && m.motionType !== 'Votación en bloque');
    const ids = new Map(copy.map((m) => [m.id, crypto.randomUUID()]));
    const rows = copy.map((m) => ({ ...motionRow(m), id: ids.get(m.id)!, parentId: m.parentId ? ids.get(m.parentId) ?? null : null }))
      .map((x) => (x.motionType === 'Enmienda' && !x.parentId ? { ...x, motionType: 'Moción de Fondo' as const } : x));
    if (rows.length) r = await callRpc(client, 'presidency_save_motions', { ...auth, p_replace: false, p_rows: rows });
  }
  return r.ok ? { ok: true, config: { ...config, syncMode: 'supabase', roomCode: code, presidencyKey } } : { ok: false, error: errorText(r.error) };
}
