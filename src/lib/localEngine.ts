import type { AttendanceEvent, Member, Motion, ParliamentState, RoomMessage, SpeechRequest, VoteChoice, VoteRecord } from '../types/parliament';
import { buildHistoryEntry, calculateQuorum, resultFor } from '../utils/parliamentLogic';

/** Modo demostración: las mismas reglas que supabase.sql. Devuelve el nuevo estado o un código de error. */
type Step = ParliamentState | string;
const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const isVoting = (s: ParliamentState) => s.motions.some((m) => m.status === 'open');
const patchMotion = (s: ParliamentState, id: string, patch: Partial<Motion>): Motion[] =>
  s.motions.map((m) => (m.id === id ? { ...m, ...patch } : m));
const isLocked = (s: ParliamentState, m: Motion) =>
  m.status !== 'pending' || s.history.some((h) => h.motionId === m.id);

const logAttendance = (s: ParliamentState, m: Member, event: AttendanceEvent['event'], actor: string): AttendanceEvent[] => [
  ...(s.attendanceLog ?? []),
  { memberId: m.id, fullName: m.fullName, seatNumber: m.seatNumber, faction: m.faction, event, actor, at: iso() },
];

/** Cambia la asistencia y deja registro. Quien sale pierde su lugar en la cola de la palabra. */
function withAttendance(s: ParliamentState, id: string, attendance: Member['attendance'], actor: string): ParliamentState {
  const m = s.members.find((x) => x.id === id);
  if (!m || m.attendance === attendance) return s;
  return {
    ...s,
    members: s.members.map((x) => (x.id === id ? { ...x, attendance } : x)),
    attendanceLog: logAttendance(s, m, attendance === 'present' ? 'entrada' : 'salida', actor),
    speeches: attendance === 'absent' ? s.speeches.filter((x) => x.memberId !== id) : s.speeches,
  };
}

function queue(s: ParliamentState, memberId: string): ParliamentState | string {
  const m = s.members.find((x) => x.id === memberId);
  if (!m) return 'MEMBER_NOT_FOUND';
  if (m.attendance !== 'present') return 'MEMBER_ABSENT';
  if (s.speeches.some((x) => x.memberId === memberId)) return 'ALREADY_IN_QUEUE';
  const req: SpeechRequest = {
    id: crypto.randomUUID(), memberId, motionId: s.session.activeMotionId, status: 'waiting',
    position: s.speeches.reduce((a, x) => Math.max(a, x.position), 0) + 1, requestedAt: iso(), startedAt: null, endsAt: null,
  };
  return { ...s, speeches: [...s.speeches, req] };
}

export const localEngine = {
  /** Entrada con PIN: con asistencia automática queda presente. */
  enter(s: ParliamentState, memberId: string): ParliamentState {
    const m = s.members.find((x) => x.id === memberId);
    return m && s.session.autoAttendance ? withAttendance(s, memberId, 'present', `Curul ${m.seatNumber}`) : s;
  },
  presence(s: ParliamentState, memberId: string, present: boolean): Step {
    const m = s.members.find((x) => x.id === memberId);
    if (!m) return 'TOKEN_INVALID';
    if (present && !s.session.autoAttendance) return 'ATTENDANCE_BY_MESA';
    return withAttendance(s, memberId, present ? 'present' : 'absent', `Curul ${m.seatNumber}`);
  },
  floor(s: ParliamentState, action: string, a: { requestId?: string; memberId?: string; seconds?: number | null }): Step {
    const t = iso();
    const waiting = s.speeches.filter((x) => x.status === 'waiting').sort((x, y) => x.position - y.position);
    switch (action) {
      case 'request':
      case 'add':
        return queue(s, a.memberId ?? '');
      case 'withdraw':
        return { ...s, speeches: s.speeches.filter((x) => x.memberId !== a.memberId) };
      case 'give': {
        if (s.session.recessAt) return 'RECESS';
        if (!waiting.some((x) => x.id === a.requestId)) return 'REQUEST_NOT_FOUND';
        const endsAt = a.seconds ? new Date(Date.now() + a.seconds * 1000).toISOString() : null;
        return {
          ...s,
          speeches: s.speeches.filter((x) => x.status !== 'speaking').map((x) => (x.id === a.requestId ? { ...x, status: 'speaking', startedAt: t, endsAt } : x)),
        };
      }
      case 'extend':
        return {
          ...s,
          speeches: s.speeches.map((x) =>
            x.status === 'speaking' && x.endsAt
              ? { ...x, endsAt: new Date(Math.max(Date.now(), new Date(x.endsAt).getTime()) + (a.seconds ?? 0) * 1000).toISOString() }
              : x
          ),
        };
      case 'end':
        return { ...s, speeches: s.speeches.filter((x) => x.status !== 'speaking') };
      case 'remove':
        return { ...s, speeches: s.speeches.filter((x) => !(x.id === a.requestId && x.status === 'waiting')) };
      case 'clear':
        return { ...s, speeches: s.speeches.filter((x) => x.status === 'speaking') };
      case 'up': {
        const i = waiting.findIndex((x) => x.id === a.requestId);
        if (i <= 0) return s;
        const [p, q] = [waiting[i - 1], waiting[i]];
        return { ...s, speeches: s.speeches.map((x) => (x.id === p.id ? { ...x, position: q.position } : x.id === q.id ? { ...x, position: p.position } : x)) };
      }
      default:
        return 'INVALID_DATA';
    }
  },
  recess(s: ParliamentState, action: string, seconds: number | null, reason: string): Step {
    const t = Date.now();
    if (action === 'start') {
      if (isVoting(s)) return 'VOTING_OPEN';
      if (s.session.recessAt) return 'RECESS';
      return {
        ...s,
        speeches: s.speeches.filter((x) => x.status !== 'speaking'),
        session: { ...s.session, recessAt: iso(), recessUntil: seconds ? iso(seconds * 1000) : null, recessReason: reason.trim().slice(0, 140) },
      };
    }
    if (!s.session.recessAt) return 'NO_RECESS';
    if (action === 'extend') {
      if (!seconds || seconds <= 0) return 'INVALID_DATA';
      const base = Math.max(t, s.session.recessUntil ? new Date(s.session.recessUntil).getTime() : t);
      return { ...s, session: { ...s.session, recessUntil: new Date(base + seconds * 1000).toISOString() } };
    }
    if (action === 'end') return { ...s, session: { ...s.session, recessAt: null, recessUntil: null, recessReason: '' } };
    return 'INVALID_DATA';
  },
  message(s: ParliamentState, body: string, urgent: boolean, isPublic: boolean): Step {
    const text = body.trim();
    if (!text || text.length > 280) return 'INVALID_MESSAGE';
    const msg: RoomMessage = { id: crypto.randomUUID(), body: text, urgent, isPublic, sentAt: iso() };
    return { ...s, messages: [msg, ...s.messages].slice(0, 10) };
  },
  hideMessage(s: ParliamentState, id: string): Step {
    return { ...s, messages: s.messages.filter((m) => m.id !== id) };
  },
  startTest(s: ParliamentState, seconds: number | null): Step {
    if (isVoting(s)) return 'VOTING_OPEN';
    if (s.session.recessAt) return 'RECESS';
    const current = s.motions.find((m) => m.id === s.session.activeMotionId);
    const base: ParliamentState = {
      ...s,
      motions: s.motions.filter((m) => !m.isTest),
      history: s.history.filter((h) => !h.isTest),
      session: { ...s.session, testReturnId: current && !current.isTest ? current.id : s.session.testReturnId ?? null },
    };
    const test: Motion = {
      id: crypto.randomUUID(), sessionId: s.session.id, code: 'PRUEBA', motionType: 'Moción de Orden', title: 'Votación de prueba',
      description: 'Sirve para comprobar los teléfonos. No tiene efecto y no queda en el acta.', majorityRule: 'simple', sortOrder: 0, round: 1,
      status: 'pending', timerSeconds: null, openedAt: null, closesAt: null, closedAt: null, declaredResult: null, declaredAt: null, isTest: true,
    };
    return localEngine.openVoting({ ...base, motions: [...base.motions, test] }, test.id, seconds);
  },
  endTest(s: ParliamentState): Step {
    if (!s.motions.some((m) => m.isTest)) return 'MOTION_NOT_FOUND';
    const back = s.motions.find((m) => m.id === s.session.testReturnId && !m.isTest);
    const ids = new Set(s.motions.filter((m) => m.isTest).map((m) => m.id));
    return {
      ...s,
      motions: s.motions.filter((m) => !m.isTest),
      history: s.history.filter((h) => !h.isTest),
      votes: s.votes.filter((v) => !ids.has(v.motionId)),
      session: { ...s.session, activeMotionId: back?.id ?? null, testReturnId: null },
    };
  },
  updateSession(s: ParliamentState, patch: Partial<ParliamentState['session']>): Step {
    if ('activeMotionId' in patch && isVoting(s)) return 'VOTING_OPEN';
    return { ...s, session: { ...s.session, ...patch, updatedAt: iso() } };
  },
  saveMembers(s: ParliamentState, rows: Member[], replace: boolean): Step {
    if (isVoting(s)) return 'VOTING_OPEN';
    const map = new Map((replace ? [] : s.members).map((m) => [m.id, m]));
    for (const r of rows) map.set(r.id, { ...r, connected: map.get(r.id)?.connected ?? false });
    const members = [...map.values()];
    if (new Set(members.map((m) => m.seatNumber)).size < members.length) return 'DUPLICATE_SEAT';
    return { ...s, members };
  },
  deleteMember(s: ParliamentState, id: string): Step {
    if (isVoting(s)) return 'VOTING_OPEN';
    return { ...s, members: s.members.filter((m) => m.id !== id), votes: s.votes.filter((v) => v.memberId !== id) };
  },
  setAttendance(s: ParliamentState, id: string, attendance: Member['attendance']): Step {
    return withAttendance(s, id, attendance, 'Presidencia');
  },
  saveMotions(s: ParliamentState, rows: Motion[], replace: boolean): Step {
    if (replace) {
      if (isVoting(s)) return 'VOTING_OPEN';
      return { ...s, motions: rows, votes: [], history: [], session: { ...s.session, activeMotionId: null } };
    }
    const motions = [...s.motions];
    for (const r of rows) {
      const i = motions.findIndex((m) => m.id === r.id);
      if (i < 0) motions.push(r);
      else motions[i] = isLocked(s, motions[i]) ? { ...motions[i], sortOrder: r.sortOrder } : r;
    }
    return { ...s, motions };
  },
  deleteMotion(s: ParliamentState, id: string): Step {
    const m = s.motions.find((x) => x.id === id);
    if (s.motions.some((x) => x.parentId === id)) return 'HAS_AMENDMENTS';
    if (m?.blockId) return 'IN_BLOCK';
    if (!m || isLocked(s, m)) return 'MOTION_LOCKED';
    if (m.motionType === 'Votación en bloque') {
      const activeMotionId = s.session.activeMotionId === id ? null : s.session.activeMotionId;
      return { ...s, motions: s.motions.filter((x) => x.id !== id).map((x) => (x.blockId === id ? { ...x, blockId: null } : x)), session: { ...s.session, activeMotionId } };
    }
    const activeMotionId = s.session.activeMotionId === id ? null : s.session.activeMotionId;
    return { ...s, motions: s.motions.filter((x) => x.id !== id), session: { ...s.session, activeMotionId } };
  },
  openVoting(s: ParliamentState, id: string, seconds: number | null): Step {
    const m = s.motions.find((x) => x.id === id);
    if (isVoting(s)) return 'VOTING_OPEN';
    if (!m) return 'MOTION_NOT_FOUND';
    if (m.status !== 'pending') return 'MOTION_LOCKED';
    if (s.session.recessAt) return 'RECESS';
    if (m.blockId) return 'IN_BLOCK';
    const inside = new Set([m.id, ...s.motions.filter((x) => x.blockId === m.id).map((x) => x.id)]);
    if (s.motions.some((x) => x.parentId && inside.has(x.parentId) && x.status !== 'declared')) return 'AMENDMENTS_PENDING';
    if (!m.isTest && !calculateQuorum(s.members, s.session.quorumRequired).hasQuorum) return 'NO_QUORUM';
    return {
      ...s,
      session: { ...s.session, activeMotionId: id },
      votes: s.votes.filter((v) => !(v.motionId === id && v.round === m.round)),
      secretTally: m.secret ? { ...s.secretTally, [`${id}-r${m.round}`]: { favor: 0, contra: 0, abstencion: 0 } } : s.secretTally,
      motions: patchMotion(s, id, {
        status: 'open', timerSeconds: seconds, openedAt: iso(), closesAt: seconds ? iso(seconds * 1000) : null,
        closedAt: null, declaredResult: null, declaredAt: null,
      }),
    };
  },
  closeVoting(s: ParliamentState, id: string): Step {
    const m = s.motions.find((x) => x.id === id);
    if (m?.status !== 'open') return 'VOTING_CLOSED';
    const closed: Motion = { ...m, status: 'closed', closedAt: iso() };
    let entry = {
      ...buildHistoryEntry(closed, s.members, s.votes, s.session.quorumRequired, undefined, null, s.session), majorityBase: s.session.majorityBase, isTest: !!m.isTest, secret: !!m.secret, parentId: m.parentId ?? null,
      blockItems: m.motionType === 'Votación en bloque'
        ? s.motions.filter((x) => x.blockId === m.id).sort((a, b) => a.sortOrder - b.sortOrder).map((x) => ({ code: x.code, title: x.title }))
        : null,
    };
    if (m.secret) {
      const t = s.secretTally?.[`${m.id}-r${m.round}`] ?? { favor: 0, contra: 0, abstencion: 0 };
      const { result, required } = resultFor(m.majorityRule, t.favor, t.contra, s.session.majorityBase === 'present' ? entry.presentCount : entry.totalMembers, s.session.zeroTie);
      const voted = new Set(s.votes.filter((v) => v.motionId === m.id && v.round === m.round).map((v) => v.memberId));
      entry = {
        ...entry, favorCount: t.favor, contraCount: t.contra, abstencionCount: t.abstencion, result, requiredVotes: required,
        unvotedPresentCount: entry.presentCount - t.favor - t.contra - t.abstencion,
        nominalVotes: entry.nominalVotes.map((n) => ({ ...n, choice: null, via: null, voted: n.attendance === 'present' && voted.has(n.memberId) })),
      };
    }
    return { ...s, motions: patchMotion(s, id, closed), history: [entry, ...s.history.filter((h) => h.id !== entry.id)] };
  },
  declare(s: ParliamentState, id: string, action: 'ratificar' | 'segunda_ronda'): Step {
    const m = s.motions.find((x) => x.id === id);
    const h = m && s.history.find((x) => x.motionId === id && x.round === m.round);
    if (!m || m.status !== 'closed' || !h) return 'NOTHING_TO_DECLARE';
    if (m.isTest) return 'TEST_VOTE';
    const t = iso();
    if (action === 'segunda_ronda') {
      if (h.result !== 'EMPATE') return 'NOT_A_TIE';
      return {
        ...s,
        motions: patchMotion(s, id, { status: 'pending', round: m.round + 1, openedAt: null, closesAt: null, closedAt: null }),
        history: s.history.map((x) => (x === h ? { ...h, declaredAt: t } : x)),
      };
    }
    const result = h.result === 'APROBADO' ? ('APROBADO' as const) : ('RECHAZADO' as const);
    // En bloque, cada iniciativa recibe el mismo resultado.
    const items = s.motions.filter((x) => x.blockId === id);
    const itemHistory = items.map((q) => ({
      ...h, result, declaredAt: t, blockItems: null, id: `hist-${q.id}-r${m.round}`, motionId: q.id, code: q.code, motionType: q.motionType, title: q.title,
      description: q.description, blockId: m.id, blockCode: m.code,
    }));
    const ids = new Set(items.map((q) => q.id));
    return {
      ...s,
      motions: s.motions.map((x) =>
        x.id === id ? { ...x, status: 'declared', declaredResult: result, declaredAt: t }
          : ids.has(x.id) ? { ...x, status: 'declared', declaredResult: result, declaredAt: t, openedAt: m.openedAt, closedAt: m.closedAt, round: m.round } : x
      ),
      history: [...itemHistory, ...s.history.map((x) => (x === h ? { ...h, result, declaredAt: t } : x))],
    };
  },
  createBlock(s: ParliamentState, title: string, motionIds: string[]): Step {
    const list = s.motions.filter((m) => motionIds.includes(m.id) && !isLocked(s, m) && !m.blockId && !m.parentId && !m.isTest && m.motionType !== 'Votación en bloque');
    if (list.length < 2 || list.length !== new Set(motionIds).size) return 'INVALID_BLOCK';
    if (new Set(list.map((m) => `${m.majorityRule}|${!!m.secret}`)).size > 1) return 'BLOCK_RULES_DIFFER';
    const first = [...list].sort((a, b) => a.sortOrder - b.sortOrder)[0];
    const n = s.motions.filter((m) => m.motionType === 'Votación en bloque').length + 1;
    const block: Motion = {
      id: crypto.randomUUID(), sessionId: s.session.id, code: `BLOQUE-${n}`, motionType: 'Votación en bloque', title: title.trim() || 'Votación en bloque',
      description: '', majorityRule: first.majorityRule, secret: !!first.secret, sortOrder: first.sortOrder, round: 1, status: 'pending', timerSeconds: first.timerSeconds,
      openedAt: null, closesAt: null, closedAt: null, declaredResult: null, declaredAt: null,
    };
    const ids = new Set(list.map((m) => m.id));
    return { ...s, motions: [...s.motions.map((m) => (ids.has(m.id) ? { ...m, blockId: block.id } : m)), block] };
  },
  endSession(s: ParliamentState): Step {
    if (s.motions.some((m) => !m.isTest && (m.status === 'open' || m.status === 'closed'))) return 'PENDING_RESULTS';
    return {
      ...s,
      motions: s.motions.filter((m) => !m.isTest),
      speeches: [],
      session: { ...s.session, endedAt: iso(), activeMotionId: null, recessAt: null, recessUntil: null },
    };
  },
  cancelVoting(s: ParliamentState, id: string): Step {
    const m = s.motions.find((x) => x.id === id);
    if (m?.status !== 'open') return 'VOTING_CLOSED';
    return {
      ...s,
      motions: patchMotion(s, id, { status: 'pending', openedAt: null, closesAt: null }),
      votes: s.votes.filter((v) => !(v.motionId === id && v.round === m.round)),
      secretTally: m.secret ? { ...s.secretTally, [`${id}-r${m.round}`]: { favor: 0, contra: 0, abstencion: 0 } } : s.secretTally,
    };
  },
  castVotes(s: ParliamentState, id: string, memberIds: string[], choice: VoteChoice | null, via: 'curul' | 'mesa'): Step {
    const m = s.motions.find((x) => x.id === id);
    if (m?.status !== 'open' || (m.closesAt && Date.now() > new Date(m.closesAt).getTime())) return 'VOTING_CLOSED';
    const ids = s.members.filter((x) => x.attendance === 'present' && memberIds.includes(x.id)).map((x) => x.id);
    if (!ids.length) return 'MEMBER_ABSENT';
    if (m.secret) {
      if (via === 'mesa') return 'SECRET_NO_PROXY';
      if (!choice) return 'INVALID_DATA';
      const memberId = ids[0];
      if (s.votes.some((v) => v.motionId === id && v.round === m.round && v.memberId === memberId)) return 'SECRET_ALREADY_CAST';
      const key = `${id}-r${m.round}`;
      const t = s.secretTally?.[key] ?? { favor: 0, contra: 0, abstencion: 0 };
      return {
        ...s,
        secretTally: { ...s.secretTally, [key]: { ...t, [choice]: t[choice] + 1 } },
        votes: [...s.votes, { id: `v-${id}-r${m.round}-${memberId}`, sessionId: s.session.id, motionId: id, memberId, round: m.round, choice: null, castAt: iso(), via }],
      };
    }
    // Igual que en el servidor: la Mesa no toca el voto que un miembro emitió desde su celular.
    const own = new Set(
      via === 'mesa' ? s.votes.filter((v) => v.motionId === id && v.round === m.round && v.via === 'curul').map((v) => v.memberId) : []
    );
    const target = ids.filter((x) => !own.has(x));
    const votes: VoteRecord[] = s.votes.filter((v) => !(v.motionId === id && v.round === m.round && target.includes(v.memberId)));
    if (choice) {
      for (const memberId of target) {
        votes.push({ id: `v-${id}-r${m.round}-${memberId}`, sessionId: s.session.id, motionId: id, memberId, round: m.round, choice, castAt: iso(), via });
      }
    }
    return { ...s, votes };
  },
};
