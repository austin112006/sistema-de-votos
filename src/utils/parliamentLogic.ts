import type {
  AttendanceStatus,
  HistoryEntry,
  MajorityRule,
  Member,
  MemberRole,
  Motion,
  NominalVoteSnapshot,
  ParliamentState,
  ResolutionResult,
  VoteChoice,
  VoteRecord,
} from '../types/parliament';

export interface QuorumStats {
  totalMembers: number;
  presentCount: number;
  absentCount: number;
  quorumRequired: number;
  hasQuorum: boolean;
}

export interface TallyStats {
  favorCount: number;
  contraCount: number;
  abstencionCount: number;
  castCount: number;
  presentCount: number;
  absentCount: number;
  totalMembers: number;
  unvotedPresentCount: number;
  requiredVotes: number;
  ruleLabel: string;
  computedResult: ResolutionResult;
  favorPercentOfCast: number;
  contraPercentOfCast: number;
  abstencionPercentOfCast: number;
  barTotal: number;
  thresholdPercentOnBar: number;
}

export function calculateQuorum(members: Member[], configuredQuorum?: number): QuorumStats {
  const totalMembers = members.length;
  const presentCount = members.filter((m) => m.attendance === 'present').length;
  const absentCount = totalMembers - presentCount;
  const defaultQuorum = totalMembers > 0 ? Math.floor(totalMembers / 2) + 1 : 0;
  const quorumRequired =
    configuredQuorum && configuredQuorum > 0 && configuredQuorum <= Math.max(totalMembers, 1)
      ? configuredQuorum
      : defaultQuorum;
  const hasQuorum = totalMembers > 0 && presentCount >= quorumRequired;

  return {
    totalMembers,
    presentCount,
    absentCount,
    quorumRequired,
    hasQuorum,
  };
}

export function getMajorityRuleLabel(rule: MajorityRule): string {
  switch (rule) {
    case 'simple':
      return 'Mayoría Simple';
    case 'absoluta':
      return 'Mayoría Absoluta';
    case 'calificada':
      return 'Mayoría Calificada (2/3)';
  }
}

/** Reglas de la sala (por defecto: mayoría sobre el total y 0 a 0 = empate). */
export interface TallyRules {
  majorityBase?: 'total' | 'present';
  zeroTie?: 'empate' | 'rechazado';
}

export function calculateTally(
  motion: Motion,
  members: Member[],
  votes: VoteRecord[],
  rules: TallyRules = {}
): TallyStats {
  const totalMembers = members.length;
  const presentMembers = members.filter((m) => m.attendance === 'present');
  const presentIds = new Set(presentMembers.map((m) => m.id));
  const presentCount = presentMembers.length;
  const absentCount = totalMembers - presentCount;

  const roundVotes = votes.filter(
    (v) => v.motionId === motion.id && v.round === motion.round && presentIds.has(v.memberId)
  );

  let favorCount = 0;
  let contraCount = 0;
  let abstencionCount = 0;

  for (const v of roundVotes) {
    if (v.choice === 'favor') favorCount++;
    else if (v.choice === 'contra') contraCount++;
    else if (v.choice === 'abstencion') abstencionCount++;
  }

  // En voto secreto solo se sabe quién votó: cuenta como emitido sin sentido conocido.
  const secretCount = roundVotes.filter((v) => v.choice === null).length;
  const castCount = favorCount + contraCount + abstencionCount + secretCount;
  const unvotedPresentCount = Math.max(0, presentCount - castCount);

  let requiredVotes = 1;
  let computedResult: ResolutionResult = 'RECHAZADO';
  let barTotal = Math.max(presentCount, 1);

  if (motion.majorityRule === 'simple') {
    requiredVotes = Math.max(1, contraCount + 1);
    barTotal = Math.max(presentCount, 1);
    if (favorCount > contraCount) {
      computedResult = 'APROBADO';
    } else if (favorCount === contraCount) {
      computedResult = favorCount === 0 && rules.zeroTie === 'rechazado' ? 'RECHAZADO' : 'EMPATE';
    } else {
      computedResult = 'RECHAZADO';
    }
  } else if (motion.majorityRule === 'absoluta') {
    const base = rules.majorityBase === 'present' ? presentCount : totalMembers;
    requiredVotes = Math.floor(base / 2) + 1;
    barTotal = Math.max(base, 1);
    // Sin el umbral exigido no hay empate posible: se rechaza.
    computedResult = favorCount >= requiredVotes ? 'APROBADO' : 'RECHAZADO';
  } else {
    const base = rules.majorityBase === 'present' ? presentCount : totalMembers;
    requiredVotes = Math.floor((base * 2 + 2) / 3);
    barTotal = Math.max(base, 1);
    // Sin el umbral exigido no hay empate posible: se rechaza.
    computedResult = favorCount >= requiredVotes ? 'APROBADO' : 'RECHAZADO';
  }

  const thresholdPercentOnBar = Math.min(100, Math.max(0, (requiredVotes / barTotal) * 100));

  const denom = Math.max(castCount, 1);
  return {
    favorCount,
    contraCount,
    abstencionCount,
    castCount,
    presentCount,
    absentCount,
    totalMembers,
    unvotedPresentCount,
    requiredVotes,
    ruleLabel: getMajorityRuleLabel(motion.majorityRule),
    computedResult,
    favorPercentOfCast: castCount > 0 ? Math.round((favorCount / denom) * 1000) / 10 : 0,
    contraPercentOfCast: castCount > 0 ? Math.round((contraCount / denom) * 1000) / 10 : 0,
    abstencionPercentOfCast: castCount > 0 ? Math.round((abstencionCount / denom) * 1000) / 10 : 0,
    barTotal,
    thresholdPercentOnBar,
  };
}

/** Conteo que se muestra: en vivo mientras está abierta; el oficial guardado una vez cerrada. */
export function resolveTally(motion: Motion, state: ParliamentState): TallyStats {
  const live = calculateTally(motion, state.members, state.votes, state.session);
  if (motion.status !== 'closed' && motion.status !== 'declared') return live;
  const h = state.history.find((x) => x.motionId === motion.id && x.round === motion.round);
  if (!h) return live;
  const cast = h.favorCount + h.contraCount + h.abstencionCount;
  const pct = (n: number) => (cast > 0 ? Math.round((n / cast) * 1000) / 10 : 0);
  const barTotal = Math.max(h.majorityRule === 'simple' ? h.presentCount : h.totalMembers, 1);
  return {
    ...live,
    favorCount: h.favorCount,
    contraCount: h.contraCount,
    abstencionCount: h.abstencionCount,
    castCount: cast,
    presentCount: h.presentCount,
    absentCount: h.absentCount,
    totalMembers: h.totalMembers,
    unvotedPresentCount: h.unvotedPresentCount,
    requiredVotes: h.requiredVotes,
    computedResult: h.result,
    favorPercentOfCast: pct(h.favorCount),
    contraPercentOfCast: pct(h.contraCount),
    abstencionPercentOfCast: pct(h.abstencionCount),
    barTotal,
    thresholdPercentOnBar: Math.min(100, (h.requiredVotes / barTotal) * 100),
  };
}

export function buildHistoryEntry(
  motion: Motion,
  members: Member[],
  votes: VoteRecord[],
  quorumRequired: number,
  overrideResult?: ResolutionResult,
  declaredAtIso: string | null = null,
  rules: TallyRules = {}
): HistoryEntry {
  const quorum = calculateQuorum(members, quorumRequired);
  const tally = calculateTally(motion, members, votes, rules);
  const voteByMember = new Map<string, VoteRecord>();

  for (const v of votes) {
    if (v.motionId === motion.id && v.round === motion.round) {
      voteByMember.set(v.memberId, v);
    }
  }

  const nominalVotes: NominalVoteSnapshot[] = [...members]
    .sort((a, b) => a.seatNumber - b.seatNumber)
    .map((m) => ({
      memberId: m.id,
      seatNumber: m.seatNumber,
      fullName: m.fullName,
      faction: m.faction,
      factionColor: m.factionColor,
      role: m.role,
      attendance: m.attendance,
      choice: m.attendance === 'present' ? (voteByMember.get(m.id)?.choice ?? null) : null,
      via: m.attendance === 'present' ? (voteByMember.get(m.id)?.via ?? null) : null,
    }));

  return {
    id: `hist-${motion.id}-r${motion.round}`,
    motionId: motion.id,
    code: motion.code,
    motionType: motion.motionType,
    title: motion.title,
    description: motion.description,
    majorityRule: motion.majorityRule,
    round: motion.round,
    result: overrideResult ?? motion.declaredResult ?? tally.computedResult,
    openedAt: motion.openedAt,
    closedAt: motion.closedAt ?? new Date().toISOString(),
    declaredAt: declaredAtIso,
    totalMembers: quorum.totalMembers,
    presentCount: quorum.presentCount,
    absentCount: quorum.absentCount,
    quorumRequired: quorum.quorumRequired,
    hadQuorum: quorum.hasQuorum,
    favorCount: tally.favorCount,
    contraCount: tally.contraCount,
    abstencionCount: tally.abstencionCount,
    unvotedPresentCount: tally.unvotedPresentCount,
    requiredVotes: tally.requiredVotes,
    nominalVotes,
  };
}

export function formatVoteLabel(choice: VoteChoice | null, attendance: AttendanceStatus): string {
  if (attendance === 'absent') return 'AUSENTE CON LICENCIA';
  if (choice === 'favor') return 'A FAVOR';
  if (choice === 'contra') return 'EN CONTRA';
  if (choice === 'abstencion') return 'ABSTENCIÓN';
  return 'NO VOTÓ';
}

export function generateSessionMinutesText(state: ParliamentState): string {
  const quorum = calculateQuorum(state.members, state.session.quorumRequired);
  const generatedAt = new Date().toLocaleString('es-ES', {
    dateStyle: 'full',
    timeStyle: 'medium',
  });

  const lines: string[] = [
    '====================================================================',
    `ACTA OFICIAL DE SESIÓN PLENARIA — ${state.session.chamberName.toUpperCase()}`,
    '====================================================================',
    `Sesión: ${state.session.title}`,
    `Código de Sala: ${state.session.code}`,
    `Fecha de emisión: ${generatedAt}`,
    `Miembros registrados: ${quorum.totalMembers} | Presentes: ${quorum.presentCount} | Ausentes: ${quorum.absentCount}`,
    `Quórum estructural requerido: ${quorum.quorumRequired} (${quorum.hasQuorum ? 'QUÓRUM VÁLIDO' : 'SIN QUÓRUM'})`,
    '',
    '--------------------------------------------------------------------',
    'I. NÓMINA DE INTEGRANTES Y ASISTENCIA',
    '--------------------------------------------------------------------',
  ];

  const sortedMembers = [...state.members].sort((a, b) => a.seatNumber - b.seatNumber);
  for (const m of sortedMembers) {
    const att = m.attendance === 'present' ? 'Presente' : 'Ausente con licencia';
    lines.push(
      `Curul ${String(m.seatNumber).padStart(2, '0')} | ${m.fullName} | ${m.faction} (${m.role}) — ${att}`
    );
  }

  lines.push('');
  lines.push('--------------------------------------------------------------------');
  lines.push('II. RESOLUCIONES Y VOTACIONES NOMINALES');
  lines.push('--------------------------------------------------------------------');

  if (state.history.length === 0) {
    lines.push('No se han cerrado votaciones en esta sesión.');
  } else {
    [...state.history].sort((a, b) => a.closedAt.localeCompare(b.closedAt)).forEach((h, idx) => {
      const totalCast = h.favorCount + h.contraCount + h.abstencionCount;
      const favorPct = totalCast > 0 ? ((h.favorCount / totalCast) * 100).toFixed(1) : '0.0';
      const contraPct = totalCast > 0 ? ((h.contraCount / totalCast) * 100).toFixed(1) : '0.0';
      const abstPct = totalCast > 0 ? ((h.abstencionCount / totalCast) * 100).toFixed(1) : '0.0';

      lines.push('');
      lines.push(
        `${idx + 1}. [${h.code}] ${h.title} (Ronda ${h.round} · ${h.motionType})`
      );
      lines.push(
        `   Regla: ${getMajorityRuleLabel(h.majorityRule)} (Mín. ${h.requiredVotes} votos) | Cierre: ${new Date(h.closedAt).toLocaleTimeString('es-ES')}`
      );
      lines.push(`   RESOLUCIÓN OFICIAL: ${h.result}${h.declaredAt ? '' : ' (pendiente de ratificar por la Presidencia)'}`);
      lines.push(
        `   Desglose: A Favor ${h.favorCount} (${favorPct}%) | En Contra ${h.contraCount} (${contraPct}%) | Abstención ${h.abstencionCount} (${abstPct}%) | Sin voto ${h.unvotedPresentCount} | Ausentes ${h.absentCount}`
      );
      lines.push('   Detalle nominal:');
      for (const nv of h.nominalVotes) {
        lines.push(
          `     - Curul ${String(nv.seatNumber).padStart(2, '0')} · ${nv.fullName} (${nv.faction}): ${h.secret && nv.attendance === 'present' ? (nv.voted ? 'VOTÓ (SECRETO)' : 'NO VOTÓ') : formatVoteLabel(nv.choice, nv.attendance)}${nv.via === 'mesa' ? ' *' : ''}`
        );
      }
    });
  }

  lines.push('');
  lines.push('====================================================================');
  if (state.history.some((h) => h.nominalVotes.some((v) => v.via === 'mesa'))) {
    lines.push('* Voto registrado por la Mesa a nombre del miembro.');
  }
  lines.push('Los porcentajes se calculan sobre los votos emitidos.');
  lines.push('Documento generado electrónicamente por Mesa Directiva.');
  lines.push('====================================================================');

  return lines.join('\n');
}

function escapeCsvCell(value: string | number): string {
  let str = String(value);
  // Evita que Excel ejecute como fórmula un nombre o título que empiece con = + - @
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (str.includes(';') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateSessionCsv(state: ParliamentState): string {
  const headers = [
    'Codigo_Sesion',
    'Expediente',
    'Ronda',
    'Tipo_Iniciativa',
    'Titulo',
    'Regla_Mayoria',
    'Resultado_Oficial',
    'Hora_Cierre',
    'A_Favor_Total',
    'En_Contra_Total',
    'Abstencion_Total',
    'Curul',
    'Integrante',
    'Bancada',
    'Rol',
    'Asistencia',
    'Voto_Nominal',
    'Registrado_Por',
  ];

  const rows: string[] = [headers.join(';')];

  for (const h of state.history) {
    for (const nv of h.nominalVotes) {
      rows.push(
        [
          state.session.code,
          h.code,
          h.round,
          h.motionType,
          h.title,
          getMajorityRuleLabel(h.majorityRule),
          h.result,
          new Date(h.closedAt).toLocaleString('es-ES'),
          h.favorCount,
          h.contraCount,
          h.abstencionCount,
          nv.seatNumber,
          nv.fullName,
          nv.faction,
          nv.role,
          nv.attendance === 'present' ? 'Presente' : 'Ausente',
          h.secret && nv.attendance === 'present' ? (nv.voted ? 'VOTÓ (SECRETO)' : 'NO VOTÓ') : formatVoteLabel(nv.choice, nv.attendance),
          nv.via === 'mesa' ? 'Mesa' : nv.via ? 'Curul' : '',
        ]
          .map(escapeCsvCell)
          .join(';')
      );
    }
  }

  // BOM y punto y coma: Excel en español abre el archivo con tildes y columnas correctas.
  return '\uFEFF' + rows.join('\r\n');
}

const DEFAULT_FACTION_COLORS: Record<string, string> = {
  'Alianza Cívica': '#38BDF8',
  'Frente Renovador': '#A855F7',
  'Unión Regional': '#FB923C',
  Independiente: '#94A3B8',
};

const FALLBACK_FACTION_PALETTE = ['#38BDF8', '#A855F7', '#FB923C', '#EC4899', '#2DD4BF', '#94A3B8'];

export function pickFactionColor(faction: string, existingMembers: Member[]): string {
  const match = existingMembers.find(
    (m) => m.faction.trim().toLowerCase() === faction.trim().toLowerCase()
  );
  if (match) return match.factionColor;
  for (const [key, color] of Object.entries(DEFAULT_FACTION_COLORS)) {
    if (key.toLowerCase() === faction.trim().toLowerCase()) return color;
  }
  const index = Math.abs(
    faction.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
  ) % FALLBACK_FACTION_PALETTE.length;
  return FALLBACK_FACTION_PALETTE[index];
}

export function generatePin4(): string {
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0');
}

export function parseBulkMembersText(
  rawText: string,
  sessionId: string,
  existingMembers: Member[]
): Member[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let nextSeat = existingMembers.reduce((max, m) => Math.max(max, m.seatNumber), 0) + 1;
  const usedSeats = new Set(existingMembers.map((m) => m.seatNumber));
  const created: Member[] = [];

  for (const line of lines) {
    const parts = line.split(/[|;\t]/.test(line) ? /[|;\t]/ : ',').map((p) => p.trim());
    const fullName = parts[0];
    if (!fullName) continue;

    let seatNumber = parts[1] ? parseInt(parts[1], 10) : NaN;
    if (Number.isNaN(seatNumber) || seatNumber <= 0 || usedSeats.has(seatNumber)) {
      while (usedSeats.has(nextSeat)) nextSeat++;
      seatNumber = nextSeat;
    }
    usedSeats.add(seatNumber);

    const faction = parts[2] && parts[2].length > 0 ? parts[2] : 'Independiente';
    const rawRole = (parts[3] ?? '').toLowerCase();
    let role: MemberRole = 'Diputado';
    if (rawRole.includes('pres')) role = 'Presidencia';
    else if (rawRole.includes('sec')) role = 'Secretaría';

    const rawAttendance = (parts[4] ?? '').toLowerCase();
    const attendance: AttendanceStatus = rawAttendance.includes('aus') ? 'absent' : 'present';

    const pin = parts[5] && /^\d{4}$/.test(parts[5]) ? parts[5] : generatePin4();
    const factionColor = pickFactionColor(faction, [...existingMembers, ...created]);

    created.push({
      id: crypto.randomUUID(),
      sessionId,
      fullName,
      seatNumber,
      faction,
      factionColor,
      role,
      attendance,
      connected: false,
      pin,
    });
  }

  return created;
}

/** Resultado según la regla, igual que presidency_close_voting. */
export function resultFor(rule: MajorityRule, favor: number, contra: number, base: number, zeroTie: TallyRules['zeroTie'] = 'empate'): { result: ResolutionResult; required: number } {
  const required = rule === 'simple' ? contra + 1 : rule === 'absoluta' ? Math.floor(base / 2) + 1 : Math.floor((base * 2 + 2) / 3);
  const result: ResolutionResult =
    favor >= required ? 'APROBADO' : rule === 'simple' && favor === contra ? (favor === 0 && zeroTie === 'rechazado' ? 'RECHAZADO' : 'EMPATE') : 'RECHAZADO';
  return { result, required };
}
