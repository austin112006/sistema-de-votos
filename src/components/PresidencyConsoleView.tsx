import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  DatabaseZap,
  Edit3,
  Eye,
  EyeOff,
  Gavel,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import type {
  AttendanceStatus,
  MajorityRule,
  Member,
  MemberRole,
  Motion,
  MotionType,
  ParliamentState,
  VoteChoice,
} from '../types/parliament';
import {
  calculateQuorum,
  generatePin4,
  getMajorityRuleLabel,
  pickFactionColor,
  resolveTally,
} from '../utils/parliamentLogic';
import { HemicycleSvg } from './HemicycleSvg';
import { MajorityBar } from './MajorityBar';
import { QrCodeCard } from './QrCodeCard';

export type MotionInput = Pick<Motion, 'code' | 'motionType' | 'title' | 'description' | 'majorityRule' | 'timerSeconds'> & {
  id?: string; secret?: boolean; parentId?: string | null; documentUrl?: string | null; fullText?: string;
};
export type MemberInput = Omit<Member, 'id' | 'sessionId' | 'connected'> & { id?: string };

interface PresidencyConsoleViewProps {
  state: ParliamentState;
  syncMode: 'local' | 'supabase';
  remainingSeconds: number | null;
  onUpdateSession: (patch: Partial<ParliamentState['session']>) => void;
  onSelectMotion: (motionId: string | null) => void;
  onOpenVoting: (motionId: string, timerSeconds: number | null) => Promise<boolean>;
  onCloseVoting: (motionId: string) => Promise<boolean>;
  onCancelVoting: (motionId: string) => Promise<boolean>;
  onDeclareResult: (motionId: string) => Promise<boolean>;
  onStartSecondRound: (motionId: string) => Promise<boolean>;
  onCastVotes: (memberIds: string[], choice: VoteChoice | null) => Promise<boolean>;
  onUpsertMotion: (motion: MotionInput) => Promise<boolean>;
  onMoveMotion: (motionId: string, direction: 'up' | 'down') => void;
  onDeleteMotion: (motionId: string) => Promise<boolean>;
  onUpsertMember: (member: MemberInput) => Promise<boolean>;
  onDeleteMember: (memberId: string) => Promise<boolean>;
  onToggleAttendance: (memberId: string) => Promise<boolean>;
  onBulkImportMembers: (rawText: string) => Promise<number>;
  onLoadSampleSession: () => Promise<boolean>;
  onClearSession: () => Promise<boolean>;
  onOpenMobileView: () => void;
  /** Palabra, receso, prueba y mensajes: columna derecha de la mesa en vivo. */
  livePanel?: React.ReactNode;
  /** Herramientas extra del Orden del Día (votación en bloque, plantillas). */
  agendaPanel?: React.ReactNode;
  /** Texto completo de una iniciativa (en línea se pide aparte). */
  onLoadMotionText?: (id: string) => Promise<{ text: string; documentUrl: string | null } | null>;
  /** Aviso arriba de la consola (sesión terminada, etc.). */
  banner?: React.ReactNode;
  /** Pestaña Sala: asistencia automática, teléfonos y registro de entradas. */
  roomPanel?: React.ReactNode;
}

const TIMER_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: 'Libre (sin límite)', value: null },
  { label: '30 segundos', value: 30 },
  { label: '60 segundos', value: 60 },
  { label: '90 segundos', value: 90 },
  { label: '2 minutos', value: 120 },
  { label: '5 minutos', value: 300 },
];

export const PresidencyConsoleView: React.FC<PresidencyConsoleViewProps> = ({
  state,
  syncMode,
  remainingSeconds,
  onUpdateSession,
  onSelectMotion,
  onOpenVoting,
  onCloseVoting,
  onCancelVoting,
  onDeclareResult,
  onStartSecondRound,
  onCastVotes,
  onUpsertMotion,
  onMoveMotion,
  onDeleteMotion,
  onUpsertMember,
  onDeleteMember,
  onToggleAttendance,
  onBulkImportMembers,
  onLoadSampleSession,
  onClearSession,
  onOpenMobileView,
  livePanel,
  agendaPanel,
  onLoadMotionText,
  banner,
  roomPanel,
}) => {
  const [selectedTimer, setSelectedTimer] = useState<number | null>(120);
  const [showPins, setShowPins] = useState(false);
  const [activeTab, setActiveTab] = useState<'control' | 'agenda' | 'members' | 'sala'>('control');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Motion editor state
  const [editingMotionId, setEditingMotionId] = useState<string | null>(null);
  const [motionCode, setMotionCode] = useState('');
  const [motionType, setMotionType] = useState<MotionType>('Proyecto de Ley');
  const [motionTitle, setMotionTitle] = useState('');
  const [motionDesc, setMotionDesc] = useState('');
  const [motionRule, setMotionRule] = useState<MajorityRule>('simple');
  const [motionDefaultTimer, setMotionDefaultTimer] = useState<number | null>(120);
  const [motionSecret, setMotionSecret] = useState(false);
  const [motionParent, setMotionParent] = useState('');
  const [motionDoc, setMotionDoc] = useState('');
  /** undefined = no se ha cargado: al guardar se conserva el texto que ya tenía. */
  const [motionText, setMotionText] = useState<string | undefined>('');

  // Member editor state
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [memberName, setMemberName] = useState('');
  const [memberSeat, setMemberSeat] = useState('');
  const [memberFaction, setMemberFaction] = useState('Alianza Cívica');
  const [memberColor, setMemberColor] = useState('#38BDF8');
  const [memberRole, setMemberRole] = useState<MemberRole>('Diputado');
  const [memberAttendance, setMemberAttendance] = useState<AttendanceStatus>('present');
  const [memberPin, setMemberPin] = useState(generatePin4);

  // Bulk import state
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkText, setBulkText] = useState('');

  // Confirm reset modal inline
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmSample, setConfirmSample] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Evita dobles toques mientras el servidor confirma. */
  const once = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const votingOpen = state.motions.some((m) => m.status === 'open');
  const isVoted = (id: string) =>
    state.motions.find((m) => m.id === id)?.status !== 'pending' || state.history.some((h) => h.motionId === id);

  const activeMotion = useMemo(() => {
    if (!state.session.activeMotionId) return null;
    return state.motions.find((item) => item.id === state.session.activeMotionId) ?? null;
  }, [state.motions, state.session.activeMotionId]);

  const quorum = useMemo(
    () => calculateQuorum(state.members, state.session.quorumRequired),
    [state.members, state.session.quorumRequired]
  );

  const tally = useMemo(
    () => (activeMotion ? resolveTally(activeMotion, state) : null),
    [activeMotion, state]
  );

  const q = state.session.quorumRequired;
  const quorumMode = q === 0 ? 'auto' : q === Math.ceil((state.members.length * 2) / 3) ? 'dos' : 'fijo';

  const factions = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of state.members) {
      if (!map.has(m.faction)) map.set(m.faction, m.factionColor);
    }
    return Array.from(map.entries()).map(([name, color]) => ({ name, color }));
  }, [state.members]);

  const sortedMotions = useMemo(
    () => state.motions.filter((m) => !m.isTest).sort((a, b) => a.sortOrder - b.sortOrder),
    [state.motions]
  );

  const sortedMembers = useMemo(
    () => [...state.members].sort((a, b) => a.seatNumber - b.seatNumber),
    [state.members]
  );

  const factionIds = (name: string) =>
    state.members.filter((m) => m.faction === name && m.attendance === 'present').map((m) => m.id);

  const flash = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 3500);
  };

  const resetMotionForm = () => {
    setEditingMotionId(null);
    setMotionCode(`EXP-${new Date().getFullYear()}-`);
    setMotionType('Proyecto de Ley');
    setMotionTitle('');
    setMotionDesc('');
    setMotionRule('simple');
    setMotionDefaultTimer(120);
    setMotionSecret(false);
    setMotionParent('');
    setMotionDoc('');
    setMotionText('');
  };

  const handleEditMotion = (m: Motion) => {
    setEditingMotionId(m.id);
    setMotionCode(m.code);
    setMotionType(m.motionType);
    setMotionTitle(m.title);
    setMotionDesc(m.description);
    setMotionRule(m.majorityRule);
    setMotionDefaultTimer(m.timerSeconds);
    setMotionSecret(!!m.secret);
    setMotionParent(m.parentId ?? '');
    setMotionDoc(m.documentUrl ?? '');
    setMotionText(m.fullText ?? (m.hasText && onLoadMotionText ? undefined : ''));
    if (m.fullText === undefined && m.hasText && onLoadMotionText) {
      void onLoadMotionText(m.id).then((r) => setMotionText((t) => (t === undefined ? r?.text ?? '' : t)));
    }
    setActiveTab('agenda');
  };

  const handleSaveMotion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!motionTitle.trim() || !motionCode.trim()) return;
    if (motionType === 'Enmienda' && !motionParent) {
      flash('Elija el proyecto al que pertenece la enmienda.');
      return;
    }
    const saved = await onUpsertMotion({
      id: editingMotionId ?? undefined,
      code: motionCode.trim().toUpperCase(),
      motionType,
      title: motionTitle.trim(),
      description: motionDesc.trim(),
      majorityRule: motionRule,
      timerSeconds: motionDefaultTimer,
      secret: motionSecret,
      parentId: motionType === 'Enmienda' ? motionParent : null,
      documentUrl: motionDoc.trim() || null,
      ...(motionText !== undefined ? { fullText: motionText } : {}),
    });
    if (!saved) return;
    flash(editingMotionId ? 'Iniciativa actualizada.' : 'Iniciativa agregada al Orden del Día.');
    resetMotionForm();
  };

  const resetMemberForm = () => {
    setEditingMemberId(null);
    setMemberName('');
    const nextSeat = state.members.reduce((max, m) => Math.max(max, m.seatNumber), 0) + 1;
    setMemberSeat(String(nextSeat));
    setMemberFaction('Alianza Cívica');
    setMemberColor(pickFactionColor('Alianza Cívica', state.members));
    setMemberRole('Diputado');
    setMemberAttendance('present');
    setMemberPin(generatePin4());
  };

  const handleEditMember = (m: Member) => {
    setEditingMemberId(m.id);
    setMemberName(m.fullName);
    setMemberSeat(String(m.seatNumber));
    setMemberFaction(m.faction);
    setMemberColor(m.factionColor);
    setMemberRole(m.role);
    setMemberAttendance(m.attendance);
    setMemberPin(m.pin || generatePin4());
    setActiveTab('members');
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const seatNum = parseInt(memberSeat, 10);
    if (!memberName.trim() || Number.isNaN(seatNum) || seatNum <= 0) return;
    if (!/^\d{4}$/.test(memberPin)) {
      flash('El PIN debe tener exactamente 4 dígitos numéricos.');
      return;
    }
    const saved = await onUpsertMember({
      id: editingMemberId ?? undefined,
      fullName: memberName.trim(),
      seatNumber: seatNum,
      faction: memberFaction.trim() || 'Independiente',
      factionColor: memberColor,
      role: memberRole,
      attendance: memberAttendance,
      pin: memberPin,
    });
    if (!saved) return;
    flash(editingMemberId ? 'Perfil de curul actualizado.' : 'Miembro agregado a la sesión.');
    resetMemberForm();
  };

  const handleBulkImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const count = await onBulkImportMembers(bulkText);
    if (count > 0) {
      flash(`Se importaron ${count} miembros correctamente.`);
      setBulkText('');
      setShowBulkImport(false);
    } else {
      flash('No se importó ningún miembro. Revise la lista.');
    }
  };

  return (
    <div className="space-y-6">
      {banner}
      {/* Top Presidency Toolbar & Sub-navigation */}
      <div className="bg-[#131C30] border border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('control')}
            className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-amber-400 ${
              activeTab === 'control'
                ? 'bg-amber-600 text-slate-950 font-semibold'
                : 'bg-[#1E293B] text-slate-200 hover:bg-slate-700'
            }`}
          >
            Mesa y Votación en Vivo
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('agenda')}
            className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-amber-400 ${
              activeTab === 'agenda'
                ? 'bg-amber-600 text-slate-950 font-semibold'
                : 'bg-[#1E293B] text-slate-200 hover:bg-slate-700'
            }`}
          >
            Orden del Día ({sortedMotions.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('members')}
            className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-amber-400 ${
              activeTab === 'members'
                ? 'bg-amber-600 text-slate-950 font-semibold'
                : 'bg-[#1E293B] text-slate-200 hover:bg-slate-700'
            }`}
          >
            Curules y Quórum ({state.members.length})
          </button>
          {roomPanel && (
            <button
              type="button"
              onClick={() => setActiveTab('sala')}
              className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-amber-400 ${
                activeTab === 'sala' ? 'bg-amber-600 text-slate-950 font-semibold' : 'bg-[#1E293B] text-slate-200 hover:bg-slate-700'
              }`}
            >
              Asistencia y teléfonos
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={votingOpen || busy}
            onClick={() => setConfirmSample(true)}
            className="disabled:opacity-40 min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 inline-flex items-center gap-2 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <DatabaseZap className="w-4 h-4 text-amber-400" />
            <span>Cargar Sesión de Ejemplo</span>
          </button>

          {confirmSample && (
            <div className="flex flex-wrap items-center gap-2 bg-amber-950/60 border border-amber-700/70 rounded-lg px-2.5 py-1">
              <span className="text-xs text-amber-100">Reemplaza miembros, orden del día e historial.</span>
              <button type="button" onClick={() => void once(async () => { setConfirmSample(false); if (await onLoadSampleSession()) flash('Ejemplo cargado: 14 curules y 5 iniciativas.'); })} className="min-h-[44px] px-3 rounded bg-amber-600 text-xs font-semibold text-slate-950">Cargar</button>
              <button type="button" onClick={() => setConfirmSample(false)} className="min-h-[44px] px-3 rounded bg-slate-800 text-xs text-slate-200">Cancelar</button>
            </div>
          )}

          {!confirmClear ? (
            <button
              type="button"
              disabled={votingOpen || busy}
              onClick={() => setConfirmClear(true)}
              className="disabled:opacity-40 min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-rose-950/60 border border-slate-700 hover:border-rose-700 text-xs font-medium text-slate-300 hover:text-rose-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-amber-400"
            >
              <Trash2 className="w-4 h-4" />
              <span>Sesión en Blanco</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 bg-rose-950/60 border border-rose-700/70 rounded-lg px-2.5 py-1">
              <span className="text-xs text-rose-200">¿Borrar todo?</span>
              <button
                type="button"
                onClick={() => {
                  setConfirmClear(false);
                  void once(async () => {
                    if (await onClearSession()) flash('Sesión vaciada para iniciar desde cero.');
                  });
                }}
                className="min-h-[36px] px-2.5 rounded bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white"
              >
                Confirmar
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-[36px] px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="bg-amber-500/10 border border-amber-500/40 text-amber-200 px-4 py-3 rounded-lg text-sm font-medium"
        >
          {statusMessage}
        </div>
      )}

      {/* TAB 1: LIVE CONTROL & HEMICYCLE */}
      {activeTab === 'control' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left column: Active motion controls + Faction quick vote + QR */}
          <div className="xl:col-span-5 space-y-6">
            {/* Quorum & Session Info Card */}
            <section className="bg-[#131C30] border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-white">Control de Quórum y Sala</h2>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                    quorum.hasQuorum ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {quorum.hasQuorum ? (
                    <ShieldCheck className="w-4 h-4" />
                  ) : (
                    <ShieldAlert className="w-4 h-4" />
                  )}
                  {quorum.hasQuorum ? 'Quórum estructural válido' : 'Sin quórum suficiente'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="bg-[#1E293B] border border-slate-700/60 rounded-lg p-3">
                  <div className="text-xs text-slate-400">Presentes en Sala</div>
                  <div className="font-condensed text-3xl font-bold text-white mt-0.5">
                    {quorum.presentCount}{' '}
                    <span className="text-base text-slate-400 font-normal">/ {quorum.totalMembers}</span>
                  </div>
                </div>
                <div className="bg-[#1E293B] border border-slate-700/60 rounded-lg p-3">
                  <label htmlFor="quorum-input" className="block text-xs text-slate-400">
                    Quórum Requerido
                  </label>
                  <div className="font-condensed text-3xl font-bold text-amber-400 mt-0.5">{quorum.quorumRequired}</div>
                  <select
                    id="quorum-input"
                    value={quorumMode}
                    onChange={(e) =>
                      onUpdateSession({
                        quorumRequired: e.target.value === 'auto' ? 0 : e.target.value === 'dos' ? Math.ceil((quorum.totalMembers * 2) / 3) : quorum.quorumRequired,
                      })
                    }
                    className="mt-1 w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded px-2 text-sm text-slate-100"
                  >
                    <option value="auto">Mitad más uno</option>
                    <option value="dos">Dos tercios ({Math.ceil((quorum.totalMembers * 2) / 3)})</option>
                    {quorumMode === 'fijo' && <option value="fijo">Fijo ({quorum.quorumRequired})</option>}
                  </select>
                </div>
              </div>
            </section>

            {/* Voting Lifecycle Card */}
            <section className="bg-[#131C30] border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-white">Dirección de Votación</h2>
                {activeMotion && (
                  <span className="text-xs text-amber-400 font-semibold">
                    {activeMotion.code} · Ronda {activeMotion.round}
                  </span>
                )}
              </div>

              {sortedMotions.length === 0 ? (
                <div className="text-sm text-slate-400 py-4">
                  No hay iniciativas en el Orden del Día. Agrega una en la pestaña{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('agenda')}
                    className="text-amber-400 underline font-medium"
                  >
                    Orden del Día
                  </button>
                  .
                </div>
              ) : (
                <>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label htmlFor="select-active-motion" className="block text-xs text-slate-400">
                        Iniciativa en Mesa
                      </label>
                    </div>
                    <select
                      id="select-active-motion"
                      disabled={votingOpen}
                      value={activeMotion?.id ?? ''}
                      onChange={(e) => onSelectMotion(e.target.value ? e.target.value : null)}
                      className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-amber-400"
                    >
                      <option value="">— Mesa en blanco (sin iniciativa activa) —</option>
                      {sortedMotions.map((m) => (
                        <option key={m.id} value={m.id}>
                          [{m.code}] {m.title} ({m.status === 'open' ? 'ABIERTA' : m.status === 'closed' ? 'CERRADA' : m.status === 'declared' ? m.declaredResult : 'PENDIENTE'})
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeMotion && (
                    <button
                      type="button"
                      disabled={votingOpen}
                      onClick={() => {
                        onSelectMotion(null);
                        flash('Mesa en blanco: no hay iniciativa en el tablero ni en los celulares.');
                      }}
                      title={votingOpen ? 'Cierre o anule la votación primero' : undefined}
                      className="w-full min-h-[44px] px-4 rounded-lg border border-amber-500/60 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-semibold text-amber-200"
                    >
                      {votingOpen ? 'Mesa en blanco (cierre la votación primero)' : 'Mesa en blanco'}
                    </button>
                  )}

                  {!activeMotion && (
                    <div className="bg-[#0B1120] border border-slate-800 rounded-lg p-3.5 text-xs text-slate-300">
                      <strong className="text-amber-400">Mesa en blanco:</strong> no hay ninguna iniciativa proyectada en el Tablero Plenario ni en los celulares de curules. Selecciona una del listado cuando desees someterla a discusión.
                    </div>
                  )}

                  {activeMotion && (
                    <div className="bg-[#1E293B]/60 border border-slate-800 rounded-lg p-3.5 space-y-2">
                      <div className="text-xs text-slate-400">
                        {activeMotion.motionType} · {getMajorityRuleLabel(activeMotion.majorityRule)} ·{' '}
                        {tally ? `Mínimo requerido: ${tally.requiredVotes} votos` : ''}
                      </div>
                      <div className="text-sm font-semibold text-white">{activeMotion.title}</div>
                    </div>
                  )}

                  {/* Controls based on motion status */}
                  {activeMotion?.status === 'pending' && (
                      <div className="space-y-3 pt-1">
                        <div>
                          <label htmlFor="timer-select" className="block text-xs text-slate-400 mb-1.5">
                            Temporizador de Votación
                          </label>
                          <select
                            id="timer-select"
                            value={selectedTimer === null ? 'none' : String(selectedTimer)}
                            onChange={(e) =>
                              setSelectedTimer(e.target.value === 'none' ? null : Number(e.target.value))
                            }
                            className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-amber-400"
                          >
                            {TIMER_OPTIONS.map((opt) => (
                              <option key={opt.label} value={opt.value === null ? 'none' : String(opt.value)}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex flex-wrap gap-2.5">
                          <button
                            type="button"
                            disabled={!quorum.hasQuorum || busy}
                            onClick={() => void once(() => onOpenVoting(activeMotion.id, selectedTimer))}
                            className="flex-1 min-h-[48px] px-4 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-700 disabled:text-slate-400 text-sm font-semibold text-emerald-950 inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400"
                          >
                            <Play className="w-4 h-4" />
                            <span>Abrir Votación{activeMotion.round > 1 ? ` · Ronda ${activeMotion.round}` : ''}</span>
                          </button>
                        </div>

                        {!quorum.hasQuorum && (
                          <p className="text-xs text-rose-400">
                            Se requiere alcanzar el quórum estructural ({quorum.quorumRequired} presentes) para abrir votación.
                          </p>
                        )}
                      </div>
                    )}

                  {activeMotion?.status === 'declared' && (
                      <div className="text-xs text-slate-300 bg-[#0B1120] border border-slate-800 rounded-lg px-3.5 py-2.5">
                        Resolución final declarada:{' '}
                        <strong
                          className={
                            activeMotion.declaredResult === 'APROBADO'
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }
                        >
                          {activeMotion.declaredResult}
                        </strong>
                        . Selecciona otra iniciativa pendiente en el Orden del Día.
                      </div>
                    )}

                  {activeMotion?.status === 'open' && (
                    <div className="space-y-4 pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void once(() => onCloseVoting(activeMotion.id))}
                        className="w-full min-h-[48px] px-4 py-2.5 rounded-lg bg-[#DC2645] hover:bg-rose-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400"
                      >
                        <Square className="w-4 h-4" />
                        <span>{busy ? 'Cerrando…' : 'Cerrar Votación Ahora'}</span>
                      </button>
                      {confirmCancel ? (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-700/70 bg-rose-950/60 px-3 py-2 text-xs text-rose-100">
                          <span className="flex-1 basis-40">Se borran los votos de esta ronda y la iniciativa queda pendiente.</span>
                          <button type="button" onClick={() => void once(async () => { setConfirmCancel(false); await onCancelVoting(activeMotion.id); })} className="min-h-[44px] px-3 rounded bg-rose-600 font-semibold text-white">Anular</button>
                          <button type="button" onClick={() => setConfirmCancel(false)} className="min-h-[44px] px-3 rounded bg-slate-800">Volver</button>
                        </div>
                      ) : (
                        <button type="button" onClick={() => setConfirmCancel(true)} className="min-h-[44px] text-xs text-slate-300 underline underline-offset-4">Anular esta votación</button>
                      )}

                      {/* Quick Faction Simulation Controls */}
                      {activeMotion.secret ? (
                        <p className="border-t border-slate-800 pt-3 text-xs text-slate-300">
                          <strong>Voto secreto:</strong> cada miembro vota desde su celular. La Mesa solo ve cuántos han votado.
                        </p>
                      ) : (
                      <div className="border-t border-slate-800 pt-3 space-y-2.5">
                        <div className="text-xs text-slate-400 font-medium">
                          Voto rápido por bancada. Quedará marcado en el acta como registrado por la Mesa.
                        </div>
                        <div className="space-y-2">
                          {factions.map((f) => (
                            <div
                              key={f.name}
                              className="flex flex-wrap items-center justify-between gap-2 bg-[#0B1120] border border-slate-800 rounded-lg px-3 py-2"
                            >
                              <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-200">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: f.color }}
                                />
                                <span>{f.name}</span>
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void once(() => onCastVotes(factionIds(f.name), 'favor'))}
                                  aria-label={`Votar a favor por toda la bancada ${f.name}`}
                                  className="min-h-[44px] px-3 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-500/40 text-[11px] font-semibold text-emerald-300"
                                >
                                  Favor
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void once(() => onCastVotes(factionIds(f.name), 'contra'))}
                                  aria-label={`Votar en contra por toda la bancada ${f.name}`}
                                  className="min-h-[44px] px-3 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 text-[11px] font-semibold text-rose-300"
                                >
                                  Contra
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void once(() => onCastVotes(factionIds(f.name), 'abstencion'))}
                                  aria-label={`Abstener toda la bancada ${f.name}`}
                                  className="min-h-[44px] px-3 py-1 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/40 text-[11px] font-semibold text-amber-300"
                                >
                                  Abst.
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                      )}
                    </div>
                  )}

                  {activeMotion?.status === 'closed' && tally && (
                    <div className="space-y-3 border-t border-slate-800 pt-3">
                      <div className="bg-[#0B1120] border border-slate-700 rounded-lg p-3.5">
                        <div className="text-xs text-slate-400">Resultado calculado por reglamento</div>
                        <div
                          className={`font-condensed text-3xl font-bold mt-0.5 ${
                            tally.computedResult === 'APROBADO'
                              ? 'text-emerald-400'
                              : tally.computedResult === 'RECHAZADO'
                                ? 'text-rose-400'
                                : 'text-amber-400'
                          }`}
                        >
                          {tally.computedResult}
                        </div>
                        <div className="text-xs text-slate-300 mt-1 tabular-nums">
                          A favor: {tally.favorCount} · En contra: {tally.contraCount} · Abstención:{' '}
                          {tally.abstencionCount} (Mín. requerido: {tally.requiredVotes})
                        </div>
                      </div>

                      {activeMotion.isTest ? (
                        <p className="text-sm text-fuchsia-200">Votación de prueba: no se ratifica. Termínela en el panel «Probar teléfonos».</p>
                      ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void once(() => onDeclareResult(activeMotion.id))}
                          className="min-h-[46px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-slate-950 inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          <Gavel className="w-4 h-4" />
                          <span>
                            Ratificar {tally.computedResult === 'APROBADO' ? 'APROBADO' : 'RECHAZADO'}
                          </span>
                        </button>

                        {tally.computedResult === 'EMPATE' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void once(() => onStartSecondRound(activeMotion.id))}
                            className="min-h-[46px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-2 transition-colors"
                          >
                            <RotateCcw className="w-4 h-4 text-amber-400" />
                            <span>Enviar a Ronda {activeMotion.round + 1}</span>
                          </button>
                        )}
                      </div>
                      )}

                    </div>
                  )}
                </>
              )}
            </section>

            {/* Scannable QR Code Card */}
            <QrCodeCard
              sessionCode={state.session.code}
              syncMode={syncMode}
              onOpenMobilePreview={onOpenMobileView}
            />
          </div>

          {/* Right column: Live Interactive Hemicycle & Majority Bar */}
          <div className="xl:col-span-7 space-y-6">
            <section className="bg-[#131C30] border border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-white">Monitor Plenario en Tiempo Real</h2>
                  <p className="text-xs text-slate-400">
                    {activeMotion?.status === 'open'
                      ? 'Haz clic sobre cualquier curul presente para emitir o cambiar su voto.'
                      : 'Vista en vivo de las curules y teléfonos conectados.'}
                  </p>
                </div>
                <span className="text-xs text-slate-300 tabular-nums">
                  {state.members.filter((m) => m.connected && m.attendance === 'present').length} celulares en línea
                </span>
              </div>

              <HemicycleSvg
                members={state.members}
                activeMotion={activeMotion}
                votes={state.votes}
                tally={tally}
                remainingSeconds={remainingSeconds}
                interactiveVoting={!activeMotion?.secret}
                onCastSeatVote={(id, choice) => void onCastVotes([id], choice)}
              />

              {tally && !(activeMotion?.secret && activeMotion.status === 'open') && (
                <div className="border-t border-slate-800 pt-4">
                  <MajorityBar tally={tally} />
                </div>
              )}
            </section>
            {livePanel}
          </div>
        </div>
      )}

      {activeTab === 'sala' && roomPanel}

      {/* TAB 2: AGENDA / ORDEN DEL DÍA */}
      {activeTab === 'agenda' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-5 bg-[#131C30] border border-slate-800 rounded-xl p-5">
            <h2 className="text-base font-semibold text-white mb-4">
              {editingMotionId ? 'Editar Iniciativa' : 'Nueva Iniciativa en Orden del Día'}
            </h2>
            <form onSubmit={handleSaveMotion} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="m-code" className="block text-xs text-slate-400 mb-1">
                    Código / Expediente
                  </label>
                  <input
                    id="m-code"
                    type="text"
                    required
                    placeholder="EXP-2026-016"
                    value={motionCode}
                    onChange={(e) => setMotionCode(e.target.value)}
                    className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                  />
                </div>
                <div>
                  <label htmlFor="m-type" className="block text-xs text-slate-400 mb-1">
                    Tipo de Iniciativa
                  </label>
                  <select
                    id="m-type"
                    value={motionType}
                    onChange={(e) => setMotionType(e.target.value as MotionType)}
                    className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    <option value="Proyecto de Ley">Proyecto de Ley</option>
                    <option value="Moción de Fondo">Moción de Fondo</option>
                    <option value="Moción de Orden">Moción de Orden</option>
                    <option value="Acuerdo Institucional">Acuerdo Institucional</option>
                    <option value="Enmienda">Enmienda</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="m-title" className="block text-xs text-slate-400 mb-1">
                  Título
                </label>
                <input
                  id="m-title"
                  type="text"
                  required
                  placeholder="Título oficial del proyecto o moción"
                  value={motionTitle}
                  onChange={(e) => setMotionTitle(e.target.value)}
                  className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                />
              </div>

              <div>
                <label htmlFor="m-desc" className="block text-xs text-slate-400 mb-1">
                  Descripción breve
                </label>
                <textarea
                  id="m-desc"
                  rows={3}
                  placeholder="Resumen ejecutivo del texto sometido a votación"
                  value={motionDesc}
                  onChange={(e) => setMotionDesc(e.target.value)}
                  className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="m-rule" className="block text-xs text-slate-400 mb-1">
                    Regla de Aprobación
                  </label>
                  <select
                    id="m-rule"
                    value={motionRule}
                    onChange={(e) => setMotionRule(e.target.value as MajorityRule)}
                    className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    <option value="simple">Mayoría Simple</option>
                    <option value="absoluta">Mayoría Absoluta</option>
                    <option value="calificada">Mayoría Calificada (2/3)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="m-timer" className="block text-xs text-slate-400 mb-1">
                    Duración Sugerida
                  </label>
                  <select
                    id="m-timer"
                    value={motionDefaultTimer === null ? 'none' : String(motionDefaultTimer)}
                    onChange={(e) =>
                      setMotionDefaultTimer(e.target.value === 'none' ? null : Number(e.target.value))
                    }
                    className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    {TIMER_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.value === null ? 'none' : String(opt.value)}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {motionType === 'Enmienda' && (
                <div>
                  <label htmlFor="m-parent" className="block text-xs text-slate-400 mb-1">Enmienda al proyecto</label>
                  <select id="m-parent" value={motionParent} onChange={(e) => setMotionParent(e.target.value)} className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white">
                    <option value="">Elija el proyecto…</option>
                    {sortedMotions
                      .filter((p) => p.id !== editingMotionId && !p.parentId && !p.blockId && p.motionType !== 'Votación en bloque' && p.status === 'pending' && !isVoted(p.id))
                      .map((p) => <option key={p.id} value={p.id}>{p.code} · {p.title}</option>)}
                  </select>
                  <p className="mt-1 text-xs text-slate-400">Las enmiendas se votan antes que su proyecto.</p>
                </div>
              )}

              <label className="flex items-start gap-3 rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2.5 cursor-pointer">
                <input type="checkbox" checked={motionSecret} onChange={(e) => setMotionSecret(e.target.checked)} className="mt-1 w-4 h-4 accent-amber-500" />
                <span className="text-sm text-slate-200">
                  Voto secreto
                  <span className="block text-xs text-slate-400">Solo se sabe quién votó, no qué votó. El voto no se puede cambiar y la Mesa no puede votar por nadie.</span>
                </span>
              </label>

              <div>
                <label htmlFor="m-text" className="block text-xs text-slate-400 mb-1">Texto completo (opcional)</label>
                <textarea
                  id="m-text"
                  rows={5}
                  disabled={motionText === undefined}
                  placeholder={motionText === undefined ? 'Cargando texto…' : 'Articulado o texto que leerán los miembros en su celular'}
                  value={motionText ?? ''}
                  onChange={(e) => setMotionText(e.target.value)}
                  className="w-full bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label htmlFor="m-doc" className="block text-xs text-slate-400 mb-1">Enlace al documento (opcional)</label>
                <input id="m-doc" type="url" placeholder="https://…" value={motionDoc} onChange={(e) => setMotionDoc(e.target.value)} className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white" />
              </div>

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-sm font-semibold text-slate-950 inline-flex items-center justify-center gap-2"
                >
                  <Plus className="w-4 h-4" />
                  <span>{editingMotionId ? 'Guardar Cambios' : 'Agregar al Orden del Día'}</span>
                </button>
                {editingMotionId && (
                  <button
                    type="button"
                    onClick={resetMotionForm}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="lg:col-span-7 bg-[#131C30] border border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-white">Cola del Orden del Día</h2>
            {sortedMotions.length === 0 ? (
              <p className="text-sm text-slate-400">No hay proyectos ni mociones en el Orden del Día.</p>
            ) : (
              <div className="space-y-3">
                {sortedMotions.map((m, index) => {
                  const isActive = activeMotion?.id === m.id;
                  return (
                    <div
                      key={m.id}
                      className={`border rounded-xl p-4 transition-colors ${
                        isActive
                          ? 'bg-[#1E293B] border-amber-500/60'
                          : 'bg-[#0B1120]/70 border-slate-800'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                            <span className="font-semibold text-amber-400">{m.code}</span>
                            <span aria-hidden="true">·</span>
                            <span>{m.motionType}</span>
                            <span aria-hidden="true">·</span>
                            <span>{getMajorityRuleLabel(m.majorityRule)}</span>
                            <span aria-hidden="true">·</span>
                            <span>Ronda {m.round}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                m.status === 'open'
                                  ? 'text-emerald-400 font-semibold'
                                  : m.declaredResult === 'APROBADO'
                                    ? 'text-emerald-400 font-semibold'
                                    : m.declaredResult === 'RECHAZADO'
                                      ? 'text-rose-400 font-semibold'
                                      : 'text-slate-300'
                              }
                            >
                              {m.status === 'open'
                                ? 'ABIERTA'
                                : m.status === 'closed'
                                  ? 'CERRADA'
                                  : m.status === 'declared'
                                    ? m.declaredResult
                                    : 'PENDIENTE'}
                            </span>
                          </div>
                          <h3 className="text-sm font-semibold text-white">{m.title}</h3>
                          {m.description && (
                            <p className="text-xs text-slate-400 line-clamp-2">{m.description}</p>
                          )}
                          <MotionBadges motion={m} motions={state.motions} />
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={votingOpen || !!m.blockId}
                            title={m.blockId ? 'Se vota dentro de su bloque' : undefined}
                            onClick={() => {
                              onSelectMotion(m.id);
                              setActiveTab('control');
                            }}
                            className="min-h-[44px] px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-amber-600 hover:text-slate-950 border border-slate-700 text-xs font-medium text-slate-200 transition-colors"
                          >
                            {isActive ? 'En Mesa' : 'Llevar a Mesa'}
                          </button>
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => onMoveMotion(m.id, 'up')}
                            aria-label={`Subir ${m.code}`}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#1E293B] hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={index === sortedMotions.length - 1}
                            onClick={() => onMoveMotion(m.id, 'down')}
                            aria-label={`Bajar ${m.code}`}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#1E293B] hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={isVoted(m.id)}
                            onClick={() => handleEditMotion(m)}
                            aria-label={`Editar ${m.code}`}
                            className="disabled:opacity-40 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-slate-200"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={isVoted(m.id)}
                            title={isVoted(m.id) ? 'Ya votada: se conserva en el acta' : undefined}
                            onClick={() => (pendingDelete === m.id ? (setPendingDelete(null), void onDeleteMotion(m.id)) : setPendingDelete(m.id))}
                            aria-label={pendingDelete === m.id ? `Confirmar eliminación de ${m.code}` : `Eliminar ${m.code}`}
                            className="disabled:opacity-40 px-2 text-xs font-semibold min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#1E293B] hover:bg-rose-950 border border-slate-700 text-rose-400"
                          >
                            {pendingDelete === m.id ? '¿Eliminar?' : <Trash2 className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          {agendaPanel && <div className="lg:col-span-12">{agendaPanel}</div>}
        </div>
      )}

      {/* TAB 3: MEMBERS, ATTENDANCE, PINS & BULK IMPORT */}
      {activeTab === 'members' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-4 bg-[#131C30] border border-slate-800 rounded-xl p-5 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">
                {editingMemberId ? 'Editar Curul' : 'Registrar Miembro'}
              </h2>
              <button
                type="button"
                onClick={() => setShowBulkImport((v) => !v)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-amber-400 inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Importar Lista</span>
              </button>
            </div>

            {showBulkImport && (
              <form onSubmit={handleBulkImportSubmit} className="bg-[#0B1120] border border-slate-700 rounded-lg p-3.5 space-y-3">
                <label htmlFor="bulk-members" className="block text-xs text-slate-300 font-medium">
                  Pegar líneas (Nombre, Curul, Bancada, Rol)
                </label>
                <textarea
                  id="bulk-members"
                  rows={4}
                  placeholder={`Dip. Ana Torres, 15, Alianza Cívica, Diputado\nDip. Luis Vega, 16, Frente Renovador, Diputado`}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  className="w-full bg-[#131C30] border border-slate-700 rounded-lg p-2.5 text-xs text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-slate-950"
                  >
                    Importar Ahora
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBulkImport(false)}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-300"
                  >
                    Cerrar
                  </button>
                </div>
              </form>
            )}

            <form onSubmit={handleSaveMember} className="space-y-3.5">
              <div>
                <label htmlFor="mem-name" className="block text-xs text-slate-400 mb-1">
                  Nombre Completo
                </label>
                <input
                  id="mem-name"
                  type="text"
                  required
                  placeholder="Ej. Dip. Carmen Salazar"
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                  className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mem-seat" className="block text-xs text-slate-400 mb-1">
                    N.º Curul
                  </label>
                  <input
                    id="mem-seat"
                    type="number"
                    min={1}
                    required
                    value={memberSeat}
                    onChange={(e) => setMemberSeat(e.target.value)}
                    className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white tabular-nums focus-visible:outline-2 focus-visible:outline-amber-400"
                  />
                </div>
                <div>
                  <label htmlFor="mem-pin" className="block text-xs text-slate-400 mb-1">
                    PIN Móvil (4 dígitos)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="mem-pin"
                      type="text"
                      maxLength={4}
                      pattern="\d{4}"
                      required
                      value={memberPin}
                      onChange={(e) => setMemberPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 font-condensed text-lg font-bold text-amber-400 tracking-widest focus-visible:outline-2 focus-visible:outline-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => setMemberPin(generatePin4())}
                      aria-label="Generar nuevo PIN"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-slate-200"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label htmlFor="mem-faction" className="block text-xs text-slate-400 mb-1">
                    Bancada / Fracción
                  </label>
                  <input
                    id="mem-faction"
                    type="text"
                    required
                    value={memberFaction}
                    onChange={(e) => {
                      setMemberFaction(e.target.value);
                      setMemberColor(pickFactionColor(e.target.value, state.members));
                    }}
                    className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                  />
                </div>
                <div>
                  <label htmlFor="mem-color" className="block text-xs text-slate-400 mb-1">
                    Color
                  </label>
                  <input
                    id="mem-color"
                    type="color"
                    value={memberColor}
                    onChange={(e) => setMemberColor(e.target.value)}
                    className="w-full h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg p-1 cursor-pointer"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mem-role" className="block text-xs text-slate-400 mb-1">
                    Rol
                  </label>
                  <select
                    id="mem-role"
                    value={memberRole}
                    onChange={(e) => setMemberRole(e.target.value as MemberRole)}
                    className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    <option value="Diputado">Diputado</option>
                    <option value="Presidencia">Presidencia</option>
                    <option value="Secretaría">Secretaría</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="mem-att" className="block text-xs text-slate-400 mb-1">
                    Asistencia
                  </label>
                  <select
                    id="mem-att"
                    value={memberAttendance}
                    onChange={(e) => setMemberAttendance(e.target.value as AttendanceStatus)}
                    className="w-full min-h-[44px] bg-[#0B1120] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    <option value="present">Presente</option>
                    <option value="absent">Ausente con licencia</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-sm font-semibold text-slate-950 inline-flex items-center justify-center gap-2"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{editingMemberId ? 'Guardar Curul' : 'Agregar Curul'}</span>
                </button>
                {editingMemberId && (
                  <button
                    type="button"
                    onClick={resetMemberForm}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="lg:col-span-8 bg-[#131C30] border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">Padrón de Curules y PINs Privados</h2>
                <p className="text-xs text-slate-400">
                  Los PIN solo son visibles para la Mesa Directiva y nunca se exponen a clientes públicos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPins((v) => !v)}
                className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-2"
              >
                {showPins ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                <span>{showPins ? 'Ocultar PINs' : 'Mostrar PINs'}</span>
              </button>
            </div>

            {sortedMembers.length === 0 ? (
              <p className="text-sm text-slate-400">No hay integrantes registrados en la sesión.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-xs text-slate-400">
                      <th className="py-2.5 pr-3 font-medium">Curul</th>
                      <th className="py-2.5 px-2 font-medium">Integrante</th>
                      <th className="py-2.5 px-2 font-medium">Bancada</th>
                      <th className="py-2.5 px-2 font-medium">Asistencia</th>
                      <th className="py-2.5 px-2 font-medium">PIN</th>
                      <th className="py-2.5 pl-2 text-right font-medium">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {sortedMembers.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-800/30">
                        <td className="py-2.5 pr-3 font-condensed text-lg font-bold text-white">
                          #{m.seatNumber}
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="font-medium text-slate-100 flex items-center gap-2">
                            <span>{m.fullName}</span>
                            {m.connected && m.attendance === 'present' && (
                              <span
                                title="Celular conectado"
                                className="w-2 h-2 rounded-full bg-emerald-400 inline-block"
                              />
                            )}
                          </div>
                          <div className="text-xs text-slate-400">{m.role}</div>
                        </td>
                        <td className="py-2.5 px-2">
                          <span className="inline-flex items-center gap-2 text-xs text-slate-200">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: m.factionColor }}
                            />
                            <span>{m.faction}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-2">
                          <button
                            type="button"
                            onClick={() => void onToggleAttendance(m.id)}
                            className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-medium border transition-colors ${
                              m.attendance === 'present'
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                                : 'bg-slate-800 border-slate-600 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {m.attendance === 'present' ? 'Presente' : 'Ausente'}
                          </button>
                        </td>
                        <td className="py-2.5 px-2 font-condensed text-base font-bold tracking-widest text-amber-400">
                          {showPins ? m.pin || '----' : '••••'}
                        </td>
                        <td className="py-2.5 pl-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={votingOpen}
                              onClick={() => handleEditMember(m)}
                              aria-label={`Editar curul ${m.seatNumber}`}
                              className="disabled:opacity-40 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-slate-200"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={votingOpen}
                              onClick={() => (pendingDelete === m.id ? (setPendingDelete(null), void onDeleteMember(m.id)) : setPendingDelete(m.id))}
                              aria-label={pendingDelete === m.id ? `Confirmar eliminación de curul ${m.seatNumber}` : `Eliminar curul ${m.seatNumber}`}
                              className="disabled:opacity-40 px-2 text-xs font-semibold min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-[#1E293B] hover:bg-rose-950 border border-slate-700 text-rose-400"
                            >
                              {pendingDelete === m.id ? '¿Eliminar?' : <Trash2 className="w-4 h-4" />}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

/** Marcas de una iniciativa: secreta, enmienda, bloque, texto. */
export function MotionBadges({ motion: m, motions }: { motion: Motion; motions: Motion[] }) {
  const parent = m.parentId ? motions.find((x) => x.id === m.parentId) : null;
  const block = m.blockId ? motions.find((x) => x.id === m.blockId) : null;
  const items = m.motionType === 'Votación en bloque' ? motions.filter((x) => x.blockId === m.id) : [];
  const tags: string[] = [];
  if (m.secret) tags.push('Voto secreto');
  if (parent) tags.push(`Enmienda a ${parent.code}`);
  if (block) tags.push(`En ${block.code}`);
  if (items.length) tags.push(`Incluye: ${items.map((x) => x.code).join(', ')}`);
  if (m.hasText || m.fullText) tags.push('Texto completo');
  if (m.documentUrl) tags.push('Documento');
  if (!tags.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {tags.map((t) => (
        <span key={t} className="rounded-full border border-slate-600 bg-slate-800/70 px-2 py-0.5 text-[11px] text-slate-200">{t}</span>
      ))}
    </div>
  );
}
