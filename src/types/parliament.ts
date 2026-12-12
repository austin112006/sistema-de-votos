export type VoteChoice = 'favor' | 'contra' | 'abstencion';

export type MajorityRule = 'simple' | 'absoluta' | 'calificada';

export type MotionType =
  | 'Proyecto de Ley'
  | 'Moción de Fondo'
  | 'Moción de Orden'
  | 'Acuerdo Institucional'
  | 'Enmienda'
  | 'Votación en bloque';

export type MotionStatus = 'pending' | 'open' | 'closed' | 'declared';

export type ResolutionResult = 'APROBADO' | 'RECHAZADO' | 'EMPATE';

export type MemberRole = 'Presidencia' | 'Secretaría' | 'Diputado';

export type AttendanceStatus = 'present' | 'absent';

export type SyncMode = 'local' | 'supabase';

export type AppViewMode = 'board' | 'presidency' | 'mobile' | 'history' | 'org';

export interface SessionInfo {
  id: string;
  code: string;
  title: string;
  chamberName: string;
  /** 0 = automático: la mitad más uno de los miembros. */
  quorumRequired: number;
  activeMotionId: string | null;
  updatedAt: string;
  /** Al entrar con el PIN, el miembro queda presente. */
  autoAttendance: boolean;
  accessMode: 'pin' | 'email' | 'both';
  startedAt: string;
  /** No nulo: sesión terminada, en solo lectura. */
  endedAt: string | null;
  /** No nulo: en receso. */
  recessAt: string | null;
  /** Nulo: receso sin hora de regreso. */
  recessUntil: string | null;
  recessReason: string;
  /** Un solo teléfono por curul. */
  singleDevice: boolean;
  publicMode: PublicMode;
  /** Mayoría absoluta y calificada: sobre el total de miembros o sobre los presentes. */
  majorityBase: 'total' | 'present';
  /** Mayoría simple con 0 votos a favor y 0 en contra. */
  zeroTie: 'empate' | 'rechazado';
  publicCode: string | null;
  orgId: string | null;
  /** Solo en modo demostración: iniciativa a la que se vuelve al terminar la prueba. */
  testReturnId?: string | null;
}

export type PublicMode = 'off' | 'totals' | 'nominal';

export interface Member {
  id: string;
  sessionId: string;
  fullName: string;
  seatNumber: number;
  faction: string;
  factionColor: string;
  role: MemberRole;
  attendance: AttendanceStatus;
  connected: boolean;
  /** Only available in Presidency / Local mode; never returned to unauthenticated anon clients */
  pin?: string;
}

export interface Motion {
  id: string;
  sessionId: string;
  code: string;
  motionType: MotionType;
  title: string;
  description: string;
  majorityRule: MajorityRule;
  sortOrder: number;
  round: number;
  status: MotionStatus;
  timerSeconds: number | null;
  openedAt: string | null;
  closesAt: string | null;
  closedAt: string | null;
  declaredResult: ResolutionResult | null;
  declaredAt: string | null;
  secret?: boolean;
  parentId?: string | null;
  documentUrl?: string | null;
  hasText?: boolean;
  /** Iniciativa incluida en una votación en bloque. */
  blockId?: string | null;
  /** Votación de prueba: sin efecto oficial. */
  isTest?: boolean;
  /** Solo en modo demostración: en línea se pide con motion_text. */
  fullText?: string;
}

export interface VoteRecord {
  id: string;
  sessionId: string;
  motionId: string;
  memberId: string;
  round: number;
  /** null en voto secreto: solo se sabe que votó. */
  choice: VoteChoice | null;
  castAt: string;
  /** 'mesa' cuando lo registró la Presidencia a nombre del miembro. */
  via?: 'curul' | 'mesa';
}

export interface NominalVoteSnapshot {
  memberId: string;
  seatNumber: number;
  fullName: string;
  faction: string;
  factionColor: string;
  role: MemberRole;
  attendance: AttendanceStatus;
  choice: VoteChoice | null;
  via?: 'curul' | 'mesa' | null;
  /** En voto secreto indica si votó, sin decir qué. */
  voted?: boolean;
}

export interface HistoryEntry {
  id: string;
  /** Sobre qué se contó la mayoría absoluta o calificada. */
  majorityBase?: 'total' | 'present';
  motionId: string;
  code: string;
  motionType: MotionType;
  title: string;
  description: string;
  majorityRule: MajorityRule;
  round: number;
  result: ResolutionResult;
  closedAt: string;
  /** null: cómputo cerrado, pendiente de ratificar. */
  declaredAt: string | null;
  openedAt?: string | null;
  totalMembers: number;
  presentCount: number;
  absentCount: number;
  quorumRequired: number;
  hadQuorum: boolean;
  favorCount: number;
  contraCount: number;
  abstencionCount: number;
  unvotedPresentCount: number;
  requiredVotes: number;
  nominalVotes: NominalVoteSnapshot[];
  secret?: boolean;
  isTest?: boolean;
  parentId?: string | null;
  blockItems?: Array<{ code: string; title: string }> | null;
  blockId?: string;
  blockCode?: string;
}

export interface SpeechRequest {
  id: string;
  memberId: string;
  motionId: string | null;
  status: 'waiting' | 'speaking';
  position: number;
  requestedAt: string;
  startedAt: string | null;
  /** Nulo: turno sin límite de tiempo. */
  endsAt: string | null;
}

export interface RoomMessage {
  id: string;
  body: string;
  urgent: boolean;
  isPublic: boolean;
  sentAt: string;
}

export interface MinutesRef {
  number: string;
  code: string;
  issuedAt: string;
}

export interface AttendanceEvent {
  memberId: string;
  fullName: string;
  seatNumber: number;
  faction: string;
  event: 'entrada' | 'salida';
  actor: string;
  at: string;
}

export interface ParliamentState {
  session: SessionInfo;
  members: Member[];
  motions: Motion[];
  votes: VoteRecord[];
  history: HistoryEntry[];
  speeches: SpeechRequest[];
  messages: RoomMessage[];
  minutes: MinutesRef[];
  /** Solo en modo demostración: en línea se pide con mesa_attendance_log. */
  attendanceLog?: AttendanceEvent[];
  /** Solo en modo demostración: conteo de votos secretos por «idIniciativa-rRonda». */
  secretTally?: Record<string, { favor: number; contra: number; abstencion: number }>;
  /** Solo en modo demostración: registro de cambios. */
  auditLog?: AuditEntry[];
}

export interface AuditEntry {
  id: number;
  at: string;
  actor: string;
  action: string;
  detail: Record<string, unknown>;
}

export interface SupabaseConfig {
  url: string;
  publishableKey: string;
  syncMode: SyncMode;
  /** Sala en línea a la que está conectado este dispositivo. */
  roomCode: string;
  /** Vacía en celulares y tableros: solo la conoce la computadora de Presidencia. */
  presidencyKey: string;
  /** Con qué clave se abrió la Mesa en esta pestaña. */
  mesaRole?: 'presidencia' | 'secretaria';
}

export interface DelegateSessionAuth {
  sessionCode: string;
  memberId: string;
  seatNumber: number;
  /** Lo entrega el servidor al validar el PIN. El PIN no se guarda en el teléfono. */
  token: string;
  fullName: string;
  faction: string;
  factionColor: string;
  role: MemberRole;
}

export type ConnectionStatus = 'local' | 'connecting' | 'live' | 'polling' | 'offline' | 'not_found';
