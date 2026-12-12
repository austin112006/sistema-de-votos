import type { Member, Motion, ParliamentState, SessionInfo, VoteRecord } from '../types/parliament';
import { buildHistoryEntry } from '../utils/parliamentLogic';

export function createSampleParliamentState(): ParliamentState {
  const now = Date.now();
  const openedAtIso = new Date(now - 25_000).toISOString();
  // Active open vote has a 180-second timer so users can observe live countdown and also vote/close manually
  const closesAtIso = new Date(now + 180_000).toISOString();
  const prevClosedIso = new Date(now - 1_200_000).toISOString();
  const prevDeclaredIso = new Date(now - 1_140_000).toISOString();

  const sessionId = '11111111-1111-4111-8111-111111111111';

  const session: SessionInfo = {
    id: sessionId,
    code: 'SES-2026-A1',
    title: 'Sesión Plenaria Ordinaria N.º 14 — Período Legislativo 2026',
    chamberName: 'Asamblea Legislativa Nacional',
    quorumRequired: 0,
    activeMotionId: '22222222-2222-4222-8222-222222222202',
    updatedAt: new Date(now).toISOString(),
    ...SESSION_DEFAULTS,
    startedAt: new Date(now - 3_600_000).toISOString(),
  };

  const members: Member[] = [
    // Alianza Cívica (4)
    {
      id: '33333333-3333-4333-8333-333333333301',
      sessionId,
      fullName: 'Dra. Elena Mendoza Ríos',
      seatNumber: 1,
      faction: 'Alianza Cívica',
      factionColor: '#38BDF8',
      role: 'Presidencia',
      attendance: 'present',
      connected: true,
      pin: '4102',
    },
    {
      id: '33333333-3333-4333-8333-333333333302',
      sessionId,
      fullName: 'Lic. Rodrigo Castellanos Vega',
      seatNumber: 2,
      faction: 'Alianza Cívica',
      factionColor: '#38BDF8',
      role: 'Secretaría',
      attendance: 'present',
      connected: true,
      pin: '5208',
    },
    {
      id: '33333333-3333-4333-8333-333333333303',
      sessionId,
      fullName: 'Dip. Camila Paredes Salgado',
      seatNumber: 3,
      faction: 'Alianza Cívica',
      factionColor: '#38BDF8',
      role: 'Diputado',
      attendance: 'present',
      connected: true,
      pin: '6319',
    },
    {
      id: '33333333-3333-4333-8333-333333333304',
      sessionId,
      fullName: 'Dip. Javier Morales Núñez',
      seatNumber: 4,
      faction: 'Alianza Cívica',
      factionColor: '#38BDF8',
      role: 'Diputado',
      attendance: 'present',
      connected: false,
      pin: '7420',
    },
    // Frente Renovador (4)
    {
      id: '33333333-3333-4333-8333-333333333305',
      sessionId,
      fullName: 'Dip. Sofía Herrera Quirós',
      seatNumber: 5,
      faction: 'Frente Renovador',
      factionColor: '#A855F7',
      role: 'Diputado',
      attendance: 'present',
      connected: true,
      pin: '8531',
    },
    {
      id: '33333333-3333-4333-8333-333333333306',
      sessionId,
      fullName: 'Dip. Andrés Villalobos Cruz',
      seatNumber: 6,
      faction: 'Frente Renovador',
      factionColor: '#A855F7',
      role: 'Diputado',
      attendance: 'present',
      connected: true,
      pin: '9642',
    },
    {
      id: '33333333-3333-4333-8333-333333333307',
      sessionId,
      fullName: 'Dip. Valeria Domínguez León',
      seatNumber: 7,
      faction: 'Frente Renovador',
      factionColor: '#A855F7',
      role: 'Diputado',
      attendance: 'present',
      connected: false,
      pin: '1753',
    },
    {
      id: '33333333-3333-4333-8333-333333333308',
      sessionId,
      fullName: 'Dip. Mateo Córdoba Espinoza',
      seatNumber: 8,
      faction: 'Frente Renovador',
      factionColor: '#A855F7',
      role: 'Diputado',
      attendance: 'present',
      connected: true,
      pin: '2864',
    },
    // Unión Regional (4, 1 absent)
    {
      id: '33333333-3333-4333-8333-333333333309',
      sessionId,
      fullName: 'Dip. Ricardo Fuentes Navarro',
      seatNumber: 9,
      faction: 'Unión Regional',
      factionColor: '#FB923C',
      role: 'Diputado',
      attendance: 'present',
      connected: true,
      pin: '3975',
    },
    {
      id: '33333333-3333-4333-8333-333333333310',
      sessionId,
      fullName: 'Dip. Beatriz Solís Zamora',
      seatNumber: 10,
      faction: 'Unión Regional',
      factionColor: '#FB923C',
      role: 'Diputado',
      attendance: 'present',
      connected: true,
      pin: '4086',
    },
    {
      id: '33333333-3333-4333-8333-333333333311',
      sessionId,
      fullName: 'Dip. Héctor Aguilar Benítez',
      seatNumber: 11,
      faction: 'Unión Regional',
      factionColor: '#FB923C',
      role: 'Diputado',
      attendance: 'present',
      connected: false,
      pin: '5197',
    },
    {
      id: '33333333-3333-4333-8333-333333333312',
      sessionId,
      fullName: 'Dip. Lucía Méndez Orozco',
      seatNumber: 12,
      faction: 'Unión Regional',
      factionColor: '#FB923C',
      role: 'Diputado',
      attendance: 'absent',
      connected: false,
      pin: '6208',
    },
    // Independiente (2)
    {
      id: '33333333-3333-4333-8333-333333333313',
      sessionId,
      fullName: 'Dip. Gabriel Ibarra Ponce',
      seatNumber: 13,
      faction: 'Independiente',
      factionColor: '#94A3B8',
      role: 'Diputado',
      attendance: 'present',
      connected: true,
      pin: '7319',
    },
    {
      id: '33333333-3333-4333-8333-333333333314',
      sessionId,
      fullName: 'Dip. Natalia Cárdenas Silva',
      seatNumber: 14,
      faction: 'Independiente',
      factionColor: '#94A3B8',
      role: 'Diputado',
      attendance: 'present',
      connected: false,
      pin: '8420',
    },
  ];

  const motions: Motion[] = [
    {
      id: '22222222-2222-4222-8222-222222222201',
      sessionId,
      code: 'EXP-2026-011',
      motionType: 'Acuerdo Institucional',
      title: 'Aprobación del Acta de la Sesión Plenaria N.º 13 y Orden del Día',
      description:
        'Validación formal del acta taquigráfica de la sesión anterior y aprobación de la agenda legislativa del día.',
      majorityRule: 'simple',
      sortOrder: 1,
      round: 1,
      status: 'declared',
      timerSeconds: 90,
      openedAt: new Date(now - 1_320_000).toISOString(),
      closesAt: prevClosedIso,
      closedAt: prevClosedIso,
      declaredResult: 'APROBADO',
      declaredAt: prevDeclaredIso,
    },
    {
      id: '22222222-2222-4222-8222-222222222202',
      sessionId,
      code: 'EXP-2026-012',
      motionType: 'Proyecto de Ley',
      title: 'Ley de Modernización Digital y Transparencia Presupuestaria Pública',
      description:
        'Establece la publicación abierta en tiempo real de contratos estatales, ejecución presupuestaria municipal y trazabilidad electrónica.',
      majorityRule: 'absoluta',
      sortOrder: 2,
      round: 1,
      status: 'open',
      timerSeconds: 180,
      openedAt: openedAtIso,
      closesAt: closesAtIso,
      closedAt: null,
      declaredResult: null,
      declaredAt: null,
    },
    {
      id: '22222222-2222-4222-8222-222222222203',
      sessionId,
      code: 'EXP-2026-013',
      motionType: 'Moción de Fondo',
      title: 'Enmienda al Artículo 14 sobre Auditorías Municipales Trimestrales',
      description:
        'Incorpora la obligatoriedad de informes trimestrales auditados para gobiernos locales con presupuestos superiores a diez millones.',
      majorityRule: 'simple',
      sortOrder: 3,
      round: 1,
      status: 'pending',
      timerSeconds: 120,
      openedAt: null,
      closesAt: null,
      closedAt: null,
      declaredResult: null,
      declaredAt: null,
    },
    {
      id: '22222222-2222-4222-8222-222222222204',
      sessionId,
      code: 'EXP-2026-014',
      motionType: 'Proyecto de Ley',
      title: 'Reforma Constitucional del Fondo Nacional de Infraestructura Hídrica',
      description:
        'Asigna presupuesto protegido y régimen de mayoría calificada para concesiones estratégicas de agua potable y saneamiento.',
      majorityRule: 'calificada',
      sortOrder: 4,
      round: 1,
      status: 'pending',
      timerSeconds: 120,
      openedAt: null,
      closesAt: null,
      closedAt: null,
      declaredResult: null,
      declaredAt: null,
    },
    {
      id: '22222222-2222-4222-8222-222222222205',
      sessionId,
      code: 'EXP-2026-015',
      motionType: 'Moción de Orden',
      title: 'Habilitación de Sesión Extraordinaria para Dictamen Fiscal',
      description:
        'Autoriza sesión extraordinaria el próximo jueves a las 10:00 h para conocer el dictamen de la Comisión de Hacienda.',
      majorityRule: 'simple',
      sortOrder: 5,
      round: 1,
      status: 'pending',
      timerSeconds: 60,
      openedAt: null,
      closesAt: null,
      closedAt: null,
      declaredResult: null,
      declaredAt: null,
    },
  ];

  // Votes for Motion 1 (closed & declared in history: 10 favor, 2 contra, 1 abstencion, seat 12 absent)
  const motion1Votes: VoteRecord[] = [
    { id: 'v-m1-01', sessionId, motionId: motions[0].id, memberId: members[0].id, round: 1, choice: 'favor', castAt: prevClosedIso },
    { id: 'v-m1-02', sessionId, motionId: motions[0].id, memberId: members[1].id, round: 1, choice: 'favor', castAt: prevClosedIso },
    { id: 'v-m1-03', sessionId, motionId: motions[0].id, memberId: members[2].id, round: 1, choice: 'favor', castAt: prevClosedIso },
    { id: 'v-m1-04', sessionId, motionId: motions[0].id, memberId: members[3].id, round: 1, choice: 'favor', castAt: prevClosedIso },
    { id: 'v-m1-05', sessionId, motionId: motions[0].id, memberId: members[4].id, round: 1, choice: 'favor', castAt: prevClosedIso },
    { id: 'v-m1-06', sessionId, motionId: motions[0].id, memberId: members[5].id, round: 1, choice: 'favor', castAt: prevClosedIso },
    { id: 'v-m1-07', sessionId, motionId: motions[0].id, memberId: members[6].id, round: 1, choice: 'favor', castAt: prevClosedIso },
    { id: 'v-m1-08', sessionId, motionId: motions[0].id, memberId: members[7].id, round: 1, choice: 'abstencion', castAt: prevClosedIso },
    { id: 'v-m1-09', sessionId, motionId: motions[0].id, memberId: members[8].id, round: 1, choice: 'contra', castAt: prevClosedIso },
    { id: 'v-m1-10', sessionId, motionId: motions[0].id, memberId: members[9].id, round: 1, choice: 'contra', castAt: prevClosedIso },
    { id: 'v-m1-11', sessionId, motionId: motions[0].id, memberId: members[10].id, round: 1, choice: 'favor', castAt: prevClosedIso },
    { id: 'v-m1-13', sessionId, motionId: motions[0].id, memberId: members[12].id, round: 1, choice: 'favor', castAt: prevClosedIso },
    { id: 'v-m1-14', sessionId, motionId: motions[0].id, memberId: members[13].id, round: 1, choice: 'favor', castAt: prevClosedIso },
  ];

  // Votes for Motion 2 (currently OPEN with exactly 9 votes cast: seats 1,2,3,5,6,8,9,10,13)
  // Leaving seats 4, 7, 11, 14 present-unvoted and seat 12 absent!
  const motion2Votes: VoteRecord[] = [
    { id: 'v-m2-01', sessionId, motionId: motions[1].id, memberId: members[0].id, round: 1, choice: 'favor', castAt: openedAtIso },
    { id: 'v-m2-02', sessionId, motionId: motions[1].id, memberId: members[1].id, round: 1, choice: 'favor', castAt: openedAtIso },
    { id: 'v-m2-03', sessionId, motionId: motions[1].id, memberId: members[2].id, round: 1, choice: 'favor', castAt: openedAtIso },
    { id: 'v-m2-05', sessionId, motionId: motions[1].id, memberId: members[4].id, round: 1, choice: 'favor', castAt: openedAtIso },
    { id: 'v-m2-06', sessionId, motionId: motions[1].id, memberId: members[5].id, round: 1, choice: 'favor', castAt: openedAtIso },
    { id: 'v-m2-08', sessionId, motionId: motions[1].id, memberId: members[7].id, round: 1, choice: 'abstencion', castAt: openedAtIso },
    { id: 'v-m2-09', sessionId, motionId: motions[1].id, memberId: members[8].id, round: 1, choice: 'contra', castAt: openedAtIso },
    { id: 'v-m2-10', sessionId, motionId: motions[1].id, memberId: members[9].id, round: 1, choice: 'contra', castAt: openedAtIso },
    { id: 'v-m2-13', sessionId, motionId: motions[1].id, memberId: members[12].id, round: 1, choice: 'favor', castAt: openedAtIso },
  ];

  const allVotes = [...motion1Votes, ...motion2Votes];
  const history = [
    buildHistoryEntry(
      motions[0],
      members,
      allVotes,
      session.quorumRequired,
      'APROBADO',
      prevDeclaredIso
    ),
  ];

  return normalizeState({
    session,
    members,
    motions,
    votes: allVotes,
    history,
    speeches: [],
    messages: [],
    minutes: [],
  });
}

export function createEmptyParliamentState(code = 'SES-2026-A1'): ParliamentState {
  const sessionId = crypto.randomUUID();
  return {
    session: {
      id: sessionId,
      code,
      title: 'Nueva Sesión Plenaria',
      chamberName: 'Asamblea Legislativa',
      quorumRequired: 0,
      activeMotionId: null,
      updatedAt: new Date().toISOString(),
      ...SESSION_DEFAULTS,
    },
    members: [],
    motions: [],
    votes: [],
    history: [],
    speeches: [],
    messages: [],
    minutes: [],
  };
}

const SESSION_DEFAULTS = {
  autoAttendance: true,
  accessMode: 'pin' as const,
  startedAt: new Date().toISOString(),
  endedAt: null,
  recessAt: null,
  recessUntil: null,
  recessReason: '',
  singleDevice: true,
  publicMode: 'totals' as const,
  majorityBase: 'total' as const,
  zeroTie: 'empate' as const,
  publicCode: null,
  orgId: null,
};

/** Completa los campos nuevos en datos guardados por versiones anteriores. */
export function normalizeState(s: ParliamentState): ParliamentState {
  return {
    ...s,
    session: { ...SESSION_DEFAULTS, ...s.session },
    speeches: s.speeches ?? [],
    messages: s.messages ?? [],
    minutes: s.minutes ?? [],
    attendanceLog: s.attendanceLog ?? [],
  };
}
