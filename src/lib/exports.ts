import type { AttendanceEvent, HistoryEntry, ParliamentState } from '../types/parliament';
import { buildXlsx, downloadBlob, type Sheet } from './xlsx';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Forma común de una sesión para exportar (sala actual o todas las de la institución). */
export interface ExportSession {
  code: string;
  title: string;
  chamberName: string;
  startedAt: string | null;
  endedAt: string | null;
  members: Array<{ seatNumber: number; fullName: string; faction: string; role: string; attendance: string; firstEntry: string | null; lastExit: string | null }>;
  votings: any[];
}

const d = (iso: string | null | undefined) => (iso ? new Date(iso) : null);
const RULE: Record<string, string> = { simple: 'Simple', absoluta: 'Absoluta', calificada: 'Calificada (2/3)' };
const CHOICE: Record<string, string> = { favor: 'A favor', contra: 'En contra', abstencion: 'Abstención' };

export function sessionsToSheets(list: ExportSession[]): Sheet[] {
  const sesiones: Sheet = {
    name: 'Sesiones',
    widths: [16, 40, 28, 17, 17, 10, 12, 12],
    rows: [['Código', 'Sesión', 'Cámara', 'Inicio', 'Cierre', 'Miembros', 'Presentes al cierre', 'Votaciones']],
  };
  const asistencia: Sheet = {
    name: 'Asistencia',
    widths: [16, 34, 17, 7, 30, 20, 14, 12, 17, 17],
    rows: [['Código de sala', 'Sesión', 'Fecha', 'Curul', 'Nombre', 'Bancada', 'Rol', 'Al cierre', 'Primera entrada', 'Última salida']],
  };
  const votaciones: Sheet = {
    name: 'Votaciones',
    widths: [16, 34, 17, 16, 40, 18, 16, 7, 9, 9, 9, 11, 10, 9, 9, 14, 12, 40],
    rows: [['Código de sala', 'Sesión', 'Cierre', 'Iniciativa', 'Título', 'Tipo', 'Mayoría', 'Ronda', 'Secreta', 'A favor', 'En contra', 'Abstención', 'Presentes', 'Total', 'Mínimo', 'Resultado', 'Ratificada', 'Incluye (bloque)']],
  };
  const nominal: Sheet = {
    name: 'Votos nominales',
    widths: [16, 16, 7, 7, 30, 20, 16, 16],
    rows: [['Código de sala', 'Iniciativa', 'Ronda', 'Curul', 'Nombre', 'Bancada', 'Voto', 'Registrado por']],
  };

  for (const s of list) {
    const present = s.members.filter((m) => m.attendance === 'present').length;
    sesiones.rows.push([s.code, s.title, s.chamberName, d(s.startedAt), d(s.endedAt), s.members.length, present, s.votings.length]);
    for (const m of s.members) {
      asistencia.rows.push([
        s.code, s.title, d(s.startedAt), m.seatNumber, m.fullName, m.faction, m.role, m.attendance === 'present' ? 'Presente' : 'Ausente', d(m.firstEntry), d(m.lastExit),
      ]);
    }
    for (const h of s.votings) {
      votaciones.rows.push([
        s.code, s.title, d(h.closedAt), h.code, h.title, h.motionType, `${RULE[h.majorityRule] ?? h.majorityRule}${h.majorityBase === 'present' ? ' (sobre presentes)' : ''}`,
        h.round, !!h.secret, h.favorCount, h.contraCount, h.abstencionCount, h.presentCount, h.totalMembers, h.requiredVotes, h.result, !!h.declaredAt,
        (h.blockItems ?? []).map((x: any) => x.code).join(', '),
      ]);
      for (const n of h.nominalVotes ?? []) {
        const voto =
          n.attendance !== 'present' ? 'Ausente' : h.secret ? (n.voted ? 'Votó (secreto)' : 'No votó') : CHOICE[n.choice] ?? 'No votó';
        nominal.rows.push([s.code, h.code, h.round, n.seatNumber, n.fullName, n.faction, voto, n.via === 'mesa' ? 'Mesa' : n.choice ? 'Celular' : '']);
      }
    }
  }
  return [sesiones, asistencia, votaciones, nominal];
}

/** La sala abierta, con la bitácora de entradas y salidas si se tiene. */
export function stateToExportSession(state: ParliamentState, log: AttendanceEvent[] | null): ExportSession {
  const events = log ?? state.attendanceLog ?? [];
  return {
    code: state.session.code,
    title: state.session.title,
    chamberName: state.session.chamberName,
    startedAt: state.session.startedAt ?? null,
    endedAt: state.session.endedAt ?? null,
    members: [...state.members].sort((a, b) => a.seatNumber - b.seatNumber).map((m) => {
      const ev = events.filter((e) => e.memberId === m.id);
      return {
        seatNumber: m.seatNumber, fullName: m.fullName, faction: m.faction, role: m.role, attendance: m.attendance,
        firstEntry: ev.filter((e) => e.event === 'entrada').map((e) => e.at).sort()[0] ?? null,
        lastExit: ev.filter((e) => e.event === 'salida').map((e) => e.at).sort().pop() ?? null,
      };
    }),
    votings: [...state.history]
      .filter((h: HistoryEntry) => !h.isTest && !h.blockId)
      .sort((a, b) => (a.closedAt ?? '').localeCompare(b.closedAt ?? '')),
  };
}

const stamp = () => new Date().toISOString().slice(0, 10);
const safe = (s: string) => s.replace(/[^A-Za-z0-9 _.-]+/g, '').trim().replace(/\s+/g, ' ') || 'sesion';

export function downloadSessionsExcel(list: ExportSession[], baseName: string) {
  downloadBlob(buildXlsx(sessionsToSheets(list)), `${safe(baseName)} ${stamp()}.xlsx`);
}

/** Respaldo completo de la sala en JSON (sin PIN). Se puede guardar junto con el acta. */
export function downloadBackup(state: ParliamentState, extra: Record<string, unknown>) {
  const data = {
    app: 'Cámara Plenaria',
    formato: 1,
    exportadoEn: new Date().toISOString(),
    sesion: state.session,
    miembros: state.members.map(({ pin: _pin, ...m }) => m),
    iniciativas: state.motions,
    votaciones: state.history,
    votosDeLaVotacionActual: state.votes,
    actas: state.minutes,
    ...extra,
  };
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `Respaldo ${safe(state.session.code)} ${stamp()}.json`);
}
