import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Hand,
  LogIn,
  Mic,
  UserX,
  Check,
  CheckCircle2,
  Lock,
  LogOut,
  Minus,
  Smartphone,
  X,
} from 'lucide-react';
import type {
  ConnectionStatus,
  DelegateSessionAuth,
  Motion,
  ParliamentState,
  VoteChoice,
} from '../types/parliament';
import { getMajorityRuleLabel, resolveTally } from '../utils/parliamentLogic';
import { triggerHaptic } from '../utils/audioHaptics';
import { MessageNotice, RecessBanner, TestStripe, formatClock, useCountdown, useElapsed, type ServerNow } from './SessionWidgets';

interface MobileDelegateViewProps {
  state: ParliamentState;
  initialSessionCode?: string;
  remainingSeconds: number | null;
  connection: ConnectionStatus;
  auth: DelegateSessionAuth | null;
  onAuthenticate: (
    sessionCode: string,
    seatNumber: number,
    pin: string
  ) => Promise<{ ok: boolean; error?: string; auth?: DelegateSessionAuth }>;
  onCastDelegateVote: (
    auth: DelegateSessionAuth,
    motionId: string,
    choice: VoteChoice
  ) => Promise<{ ok: boolean; error?: string }>;
  onLogout: (auth: DelegateSessionAuth) => void;
  serverNow: ServerNow;
  /** Devuelven null si se guardó, o el mensaje de error. */
  onFloor: (action: 'request' | 'withdraw') => Promise<string | null>;
  onPresence: (present: boolean) => Promise<string | null>;
  /** Aviso cuando la curul se abrió en otro teléfono. */
  kickedNotice?: string | null;
  /** Texto completo de la iniciativa (en línea se pide al servidor). */
  onLoadMotionText?: (id: string) => Promise<{ text: string; documentUrl: string | null } | null>;
  /** Ingreso con correo institucional (si la sala lo permite). */
  emailLogin?: React.ReactNode;
  /** Curul sugerida por el enlace de la tarjeta. */
  initialSeat?: string;
}

function formatTimer(seconds: number | null): string {
  if (seconds === null) return 'LIBRE';
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const MobileDelegateView: React.FC<MobileDelegateViewProps> = ({
  state,
  initialSessionCode,
  remainingSeconds,
  connection,
  auth,
  onAuthenticate,
  onCastDelegateVote,
  onLogout,
  serverNow,
  onFloor,
  onPresence,
  kickedNotice,
  onLoadMotionText,
  emailLogin,
  initialSeat,
}) => {
  const [sideBusy, setSideBusy] = useState(false);
  const [sideError, setSideError] = useState<string | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const side = async (fn: () => Promise<string | null>) => {
    if (sideBusy) return;
    setSideBusy(true);
    setSideError(null);
    const err = await fn();
    setSideBusy(false);
    if (err) setSideError(err);
  };
  const mySpeech = auth ? state.speeches.find((x) => x.memberId === auth.memberId) ?? null : null;
  const queuePlace = mySpeech?.status === 'waiting'
    ? state.speeches.filter((x) => x.status === 'waiting').sort((a, b) => a.position - b.position).findIndex((x) => x.id === mySpeech.id) + 1
    : 0;
  const speakLeft = useCountdown(mySpeech?.status === 'speaking' ? mySpeech.endsAt : null, serverNow);
  const speakElapsed = useElapsed(mySpeech?.status === 'speaking' && !mySpeech.endsAt ? mySpeech.startedAt : null, serverNow);
  const [sessionCodeInput, setSessionCodeInput] = useState(
    initialSessionCode || state.session.code
  );
  const [seatInput, setSeatInput] = useState<string>(
    initialSeat || (state.members[0] ? String(state.members[0].seatNumber) : '1')
  );
  const [pinInput, setPinInput] = useState('');

  // La sala en línea puede terminar de cargar después de abrir la pantalla.
  const firstSeat = state.members[0]?.seatNumber;
  useEffect(() => {
    if (firstSeat !== undefined && !initialSeat) setSeatInput(String(firstSeat));
  }, [state.session.id, firstSeat, initialSeat]);
  const [authError, setAuthError] = useState<string | null>(null);
  const [submittingAuth, setSubmittingAuth] = useState(false);

  const [voteFeedback, setVoteFeedback] = useState<string | null>(null);
  const [voteError, setVoteError] = useState<string | null>(null);
  const [submittingVote, setSubmittingVote] = useState(false);
  /** Voto secreto: se confirma antes de enviarlo porque no se puede cambiar. */
  const [pendingSecret, setPendingSecret] = useState<VoteChoice | null>(null);
  const [fullText, setFullText] = useState<{ id: string; text: string; documentUrl: string | null } | 'loading' | null>(null);

  const sortedMembers = useMemo(
    () => [...state.members].sort((a, b) => a.seatNumber - b.seatNumber),
    [state.members]
  );

  // La lista de nombres solo corresponde si el código escrito es el de la sala cargada.
  const codeIsLoaded = sessionCodeInput.trim().toUpperCase() === state.session.code;

  const activeMotion: Motion | null = useMemo(() => {
    if (!state.session.activeMotionId) return null;
    return state.motions.find((m) => m.id === state.session.activeMotionId) ?? null;
  }, [state.motions, state.session.activeMotionId]);

  const currentMember = useMemo(
    () => (auth ? state.members.find((m) => m.id === auth.memberId) ?? null : null),
    [auth, state.members]
  );

  const myCurrentVote = useMemo(() => {
    if (!auth || !activeMotion) return null;
    const found = state.votes.find(
      (v) =>
        v.motionId === activeMotion.id &&
        v.round === activeMotion.round &&
        v.memberId === auth.memberId
    );
    return found?.choice ?? null;
  }, [auth, activeMotion, state.votes]);
  const votedSecret = !!(auth && activeMotion?.secret && state.votes.some(
    (v) => v.motionId === activeMotion.id && v.round === activeMotion.round && v.memberId === auth.memberId
  ));

  const tally = useMemo(
    () => (activeMotion ? resolveTally(activeMotion, state) : null),
    [activeMotion, state]
  );

  // Vibrate mobile device when voting opens
  useEffect(() => {
    setVoteFeedback(null);
    setVoteError(null);
    setPendingSecret(null);
  }, [activeMotion?.id, activeMotion?.round, activeMotion?.status]);
  useEffect(() => setFullText(null), [activeMotion?.id]);

  const showFullText = async () => {
    if (!activeMotion) return;
    if (activeMotion.fullText !== undefined || !onLoadMotionText) {
      setFullText({ id: activeMotion.id, text: activeMotion.fullText ?? '', documentUrl: activeMotion.documentUrl ?? null });
      return;
    }
    setFullText('loading');
    const r = await onLoadMotionText(activeMotion.id);
    setFullText(r ? { id: activeMotion.id, ...r } : null);
    if (!r) setVoteError('No se pudo cargar el texto. Revise su conexión.');
  };
  const blockItems = activeMotion ? state.motions.filter((m) => m.blockId === activeMotion.id).sort((a, b) => a.sortOrder - b.sortOrder) : [];
  const parentMotion = activeMotion?.parentId ? state.motions.find((m) => m.id === activeMotion.parentId) : null;

  const prevStatusRef = useRef<string | null>(null);
  useEffect(() => {
    const currentStatus = activeMotion?.status ?? null;
    if (auth && prevStatusRef.current !== 'open' && currentStatus === 'open') {
      triggerHaptic([60, 40, 60]);
    }
    prevStatusRef.current = currentStatus;
  }, [activeMotion?.status, auth]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const seatNum = parseInt(seatInput, 10);
    if (!sessionCodeInput.trim()) {
      setAuthError('Ingresa el código de sesión.');
      return;
    }
    if (Number.isNaN(seatNum) || seatNum <= 0) {
      setAuthError('Selecciona o ingresa un número de curul válido.');
      return;
    }
    if (!/^\d{4}$/.test(pinInput.trim())) {
      setAuthError('El PIN debe tener exactamente 4 dígitos.');
      return;
    }

    setSubmittingAuth(true);
    try {
      const res = await onAuthenticate(sessionCodeInput.trim(), seatNum, pinInput.trim());
      if (!res.ok) {
        setAuthError(
          res.error || 'PIN incorrecto o curul no válida. Verifica con la Mesa Directiva.'
        );
      } else {
        setPinInput('');
        triggerHaptic(35);
      }
    } finally {
      setSubmittingAuth(false);
    }
  };

  const handleVote = async (choice: VoteChoice, confirmed = false) => {
    if (!auth || !activeMotion) return;
    if (activeMotion.secret && !confirmed) {
      setPendingSecret(choice);
      return;
    }
    setPendingSecret(null);
    setVoteError(null);
    setVoteFeedback(null);
    setSubmittingVote(true);
    try {
      const res = await onCastDelegateVote(auth, activeMotion.id, choice);
      if (res.ok) {
        triggerHaptic(35);
        const label =
          choice === 'favor'
            ? 'A FAVOR'
            : choice === 'contra'
              ? 'EN CONTRA'
              : 'ABSTENCIÓN';
        setVoteFeedback(activeMotion.secret ? 'Su voto secreto quedó registrado.' : `Voto registrado: ${label}`);
      } else {
        setVoteError(res.error || 'No se pudo registrar el voto.');
      }
    } finally {
      setSubmittingVote(false);
    }
  };

  if (!auth) {
    return (
      <div className="w-full max-w-md mx-auto py-2 sm:py-6">
        <div className="bg-[#131C30] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-400">
              <Smartphone className="w-4 h-4" />
              <span>Acceso de Curul en Tiempo Real</span>
            </div>
            <h1 className="text-xl font-bold text-white">Autenticación Parlamentaria</h1>
            {kickedNotice && (
              <p role="alert" className="mt-2 rounded-xl border border-amber-500/60 bg-amber-500/10 p-3 text-sm text-amber-100">{kickedNotice}</p>
            )}
            <p className="text-xs text-slate-400 leading-relaxed">
              Ingresa el código de sala y tu PIN de 4 dígitos asignado por la Mesa Directiva para votar desde tu teléfono.
            </p>
          </div>

          {emailLogin}
          {state.session.accessMode !== 'email' && (
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label htmlFor="mob-session" className="block text-xs text-slate-300 font-medium mb-1.5">
                Código de Sesión
              </label>
              <input
                id="mob-session"
                type="text"
                required
                value={sessionCodeInput}
                onChange={(e) => setSessionCodeInput(e.target.value.toUpperCase())}
                placeholder="SES-2026-A1"
                className="w-full min-h-[48px] bg-[#0B1120] border border-slate-700 rounded-xl px-3.5 py-2.5 font-condensed text-lg font-bold tracking-wider text-amber-400 focus-visible:outline-2 focus-visible:outline-amber-400"
              />
            </div>

            <div>
              <label htmlFor="mob-seat" className="block text-xs text-slate-300 font-medium mb-1.5">
                {codeIsLoaded ? 'Seleccionar Curul / Diputado' : 'Número de Curul'}
              </label>
              {sortedMembers.length > 0 && codeIsLoaded ? (
                <select
                  id="mob-seat"
                  value={seatInput}
                  onChange={(e) => setSeatInput(e.target.value)}
                  className="w-full min-h-[48px] bg-[#0B1120] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                >
                  {sortedMembers.map((m) => (
                    <option key={m.id} value={String(m.seatNumber)}>
                      Curul #{m.seatNumber} — {m.fullName} ({m.faction})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="mob-seat"
                  type="number"
                  min={1}
                  required
                  value={seatInput}
                  onChange={(e) => setSeatInput(e.target.value)}
                  className="w-full min-h-[48px] bg-[#0B1120] border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-amber-400"
                />
              )}
            </div>

            <div>
              <label htmlFor="mob-pin" className="block text-xs text-slate-300 font-medium mb-1.5">
                PIN Privado de 4 Dígitos
              </label>
              <input
                id="mob-pin"
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={4}
                required
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                className="w-full min-h-[52px] bg-[#0B1120] border border-slate-700 rounded-xl px-4 py-2.5 font-condensed text-2xl font-bold tracking-[0.5em] text-center text-white focus-visible:outline-2 focus-visible:outline-amber-400"
              />
            </div>

            {authError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 bg-rose-950/70 border border-rose-700/70 rounded-xl p-3 text-xs text-rose-200"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submittingAuth}
              className="w-full min-h-[52px] px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-sm font-bold text-slate-950 transition-colors focus-visible:outline-2 focus-visible:outline-amber-300"
            >
              {submittingAuth ? 'Verificando PIN…' : 'Ingresar a Curul'}
            </button>
          </form>
          )}
        </div>
      </div>
    );
  }

  const isAbsent = currentMember?.attendance === 'absent';
  const isOpen = activeMotion?.status === 'open' && !isAbsent;
  const timeUp = isOpen && remainingSeconds === 0;
  const officialResult =
    activeMotion?.declaredResult ??
    (activeMotion?.status === 'closed' && tally ? tally.computedResult : null);

  return (
    <div className="w-full max-w-md mx-auto space-y-4 pb-6">
      {/* Delegate Identity Card */}
      <section className="bg-[#131C30] border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-11 h-11 rounded-full flex items-center justify-center font-condensed text-xl font-bold shrink-0 border-2 bg-[#0B1120] text-white"
            style={{ borderColor: currentMember?.factionColor ?? auth.factionColor }}
          >
            {auth.seatNumber}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-white truncate">
              {currentMember?.fullName ?? auth.fullName}
            </div>
            <div className="text-xs text-slate-400 truncate">
              {currentMember?.faction ?? auth.faction} · {currentMember?.role ?? auth.role}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onLogout(auth)}
          aria-label="Cerrar sesión de curul"
          className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 shrink-0"
        >
          <LogOut className="w-4 h-4" />
          <span className="hidden sm:inline">Salir</span>
        </button>
      </section>

      {connection === 'offline' && (
        <div role="alert" className="bg-rose-950/70 border border-rose-700/70 rounded-2xl p-4 text-sm text-rose-200">
          Sin conexión. Lo que ve puede estar desactualizado y no podrá votar hasta que vuelva internet.
        </div>
      )}

      {isAbsent && (
        <div
          role="status"
          className="bg-amber-500/10 border border-amber-500/40 rounded-2xl p-4 text-sm text-amber-200"
        >
          Tu curul figura como <strong>ausente</strong>.{' '}
          {state.session.autoAttendance
            ? 'Usa «Volver a entrar», más abajo, para registrar tu asistencia.'
            : 'Solicita a la Secretaría registrar tu asistencia para poder votar.'}
        </div>
      )}

      <TestStripe state={state} />
      <MessageNotice messages={state.messages} />
      <RecessBanner session={state.session} serverNow={serverNow} />

      {/* Active Motion Card */}
      <section className="bg-[#131C30] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
        {activeMotion ? (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-amber-400 font-semibold">
                {activeMotion.code} · Ronda {activeMotion.round}
              </span>
              <span
                className={`font-condensed text-lg font-bold ${
                  activeMotion.status === 'open'
                    ? remainingSeconds !== null && remainingSeconds <= 5
                      ? 'text-rose-400'
                      : 'text-emerald-400'
                    : 'text-slate-300'
                }`}
              >
                {activeMotion.status === 'open'
                  ? `⏱ ${formatTimer(remainingSeconds)}`
                  : activeMotion.status === 'pending'
                    ? 'EN ESPERA'
                    : 'CERRADA'}
              </span>
            </div>

            <div className="text-xs text-slate-400">
              {activeMotion.motionType} · {getMajorityRuleLabel(activeMotion.majorityRule)}
            </div>

            <h2 className="text-lg font-bold text-white leading-snug text-balance">
              {activeMotion.title}
            </h2>

            {activeMotion.description && (
              <p className="text-xs text-slate-300 leading-relaxed">{activeMotion.description}</p>
            )}
            {activeMotion.secret && (
              <p className="rounded-lg border border-violet-500/50 bg-violet-500/10 px-3 py-2 text-xs text-violet-100">
                <strong>Voto secreto.</strong> Nadie verá qué votó. Una vez enviado no se puede cambiar.
              </p>
            )}
            {parentMotion && <p className="text-xs text-slate-300">Enmienda a <strong>{parentMotion.code}</strong> · {parentMotion.title}</p>}
            {blockItems.length > 0 && (
              <div className="text-xs text-slate-300">
                <div className="font-semibold text-slate-200">Este bloque incluye:</div>
                <ul className="list-disc pl-5">
                  {blockItems.map((m) => <li key={m.id}>{m.code} · {m.title}</li>)}
                </ul>
              </div>
            )}
            {(activeMotion.hasText || activeMotion.fullText || activeMotion.documentUrl) && (
              fullText && fullText !== 'loading' && fullText.id === activeMotion.id ? (
                <div className="space-y-2">
                  {fullText.text && (
                    <div className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-700 bg-[#0B1120] p-3 text-sm leading-relaxed text-slate-100">{fullText.text}</div>
                  )}
                  {fullText.documentUrl && (
                    <a href={fullText.documentUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-sky-300 underline underline-offset-4">Abrir documento</a>
                  )}
                  <button type="button" onClick={() => setFullText(null)} className="block min-h-[44px] text-sm text-slate-300 underline underline-offset-4">Ocultar texto</button>
                </div>
              ) : (
                <button type="button" disabled={fullText === 'loading'} onClick={() => void showFullText()} className="min-h-[44px] w-full rounded-lg border border-slate-600 bg-[#1E293B] px-3 text-sm font-semibold text-slate-100">
                  {fullText === 'loading' ? 'Cargando…' : 'Leer texto completo'}
                </button>
              )
            )}
          </>
        ) : (
          <div className="space-y-1.5 py-2 text-center">
            <div className="text-xs font-semibold text-amber-400">MESA LIBRE</div>
            <p className="text-sm font-medium text-white">
              Sin iniciativa en votación
            </p>
            <p className="text-xs text-slate-400">
              Permanece conectado. Cuando la Presidencia abra una votación, los botones aparecerán aquí automáticamente.
            </p>
          </div>
        )}
      </section>

      {/* Voting Thumb Zone */}
      {activeMotion && isOpen && (
        <section className="bg-[#131C30] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Emitir Voto Electrónico</h3>
            {(myCurrentVote || votedSecret) && (
              <span className="text-xs font-semibold text-emerald-400 inline-flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4" />
                <span>Voto registrado</span>
              </span>
            )}
          </div>

          {votedSecret ? (
            <p role="status" className="rounded-xl border border-emerald-500/50 bg-emerald-500/10 p-4 text-center text-sm font-semibold text-emerald-100">
              Ya emitió su voto secreto. No se puede cambiar.
            </p>
          ) : pendingSecret ? (
            <div className="space-y-3 rounded-xl border border-violet-500/60 bg-violet-500/10 p-4">
              <p className="text-sm text-violet-50">
                Va a votar <strong>{pendingSecret === 'favor' ? 'A FAVOR' : pendingSecret === 'contra' ? 'EN CONTRA' : 'ABSTENCIÓN'}</strong> en secreto. No podrá cambiarlo.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={submittingVote || timeUp} onClick={() => void handleVote(pendingSecret, true)} className="min-h-[52px] rounded-lg bg-violet-500 font-bold text-white">Confirmar voto</button>
                <button type="button" onClick={() => setPendingSecret(null)} className="min-h-[52px] rounded-lg bg-slate-800 font-semibold">Elegir otra vez</button>
              </div>
            </div>
          ) : (
          <div className="space-y-3">
            <button
              type="button"
              disabled={submittingVote || timeUp}
              onClick={() => handleVote('favor')}
              aria-pressed={myCurrentVote === 'favor'}
              className={`w-full min-h-[68px] px-5 py-4 rounded-xl border-2 flex items-center justify-between text-left transition-colors focus-visible:outline-2 focus-visible:outline-white ${
                myCurrentVote === 'favor'
                  ? 'bg-[#10B981] border-emerald-300 text-slate-950 font-bold'
                  : 'bg-[#10B981]/15 hover:bg-[#10B981]/25 border-[#10B981]/60 text-emerald-300 font-semibold'
              }`}
            >
              <span className="text-lg tracking-wide">A FAVOR</span>
              <span className="w-9 h-9 rounded-full bg-black/20 flex items-center justify-center">
                <Check className="w-6 h-6" />
              </span>
            </button>

            <button
              type="button"
              disabled={submittingVote || timeUp}
              onClick={() => handleVote('contra')}
              aria-pressed={myCurrentVote === 'contra'}
              className={`w-full min-h-[68px] px-5 py-4 rounded-xl border-2 flex items-center justify-between text-left transition-colors focus-visible:outline-2 focus-visible:outline-white ${
                myCurrentVote === 'contra'
                  ? 'bg-[#DC2645] border-rose-300 text-white font-bold'
                  : 'bg-[#DC2645]/15 hover:bg-[#DC2645]/25 border-[#DC2645]/60 text-rose-300 font-semibold'
              }`}
            >
              <span className="text-lg tracking-wide">EN CONTRA</span>
              <span className="w-9 h-9 rounded-full bg-black/20 flex items-center justify-center">
                <X className="w-6 h-6" />
              </span>
            </button>

            <button
              type="button"
              disabled={submittingVote || timeUp}
              onClick={() => handleVote('abstencion')}
              aria-pressed={myCurrentVote === 'abstencion'}
              className={`w-full min-h-[68px] px-5 py-4 rounded-xl border-2 flex items-center justify-between text-left transition-colors focus-visible:outline-2 focus-visible:outline-white ${
                myCurrentVote === 'abstencion'
                  ? 'bg-[#FBBF24] border-amber-200 text-slate-950 font-bold'
                  : 'bg-[#FBBF24]/15 hover:bg-[#FBBF24]/25 border-[#FBBF24]/60 text-amber-300 font-semibold'
              }`}
            >
              <span className="text-lg tracking-wide">ABSTENCIÓN</span>
              <span className="w-9 h-9 rounded-full bg-black/20 flex items-center justify-center">
                <Minus className="w-6 h-6" />
              </span>
            </button>
          </div>
          )}

          {activeMotion.secret && tally && (
            <p className="text-center text-sm text-slate-300">{tally.castCount} de {tally.presentCount} miembros han votado.</p>
          )}
          {timeUp && (
            <p role="status" className="text-sm font-semibold text-amber-200">Tiempo agotado. Esperando el cierre de la Presidencia.</p>
          )}

          {voteFeedback && !voteError && myCurrentVote && (
            <div
              role="status"
              className="text-xs text-emerald-300 bg-emerald-950/60 border border-emerald-700/60 rounded-xl px-3.5 py-2.5"
            >
              {voteFeedback}. Puedes cambiar tu voto mientras la votación siga abierta.
            </div>
          )}

          {voteError && (
            <div
              role="alert"
              className="text-xs text-rose-200 bg-rose-950/70 border border-rose-700/70 rounded-xl px-3.5 py-2.5"
            >
              {voteError}
            </div>
          )}
        </section>
      )}

      {/* Locked / Official Result Screen when closed or declared */}
      {activeMotion && activeMotion.status !== 'open' && (
        <section className="bg-[#131C30] border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Lock className="w-4 h-4 text-amber-400" />
            <span>
              {activeMotion.status === 'pending'
                ? 'Votación aún no abierta por Presidencia'
                : 'Votación cerrada · Botones bloqueados'}
            </span>
          </div>

          {officialResult && (
            <div
              className={`rounded-xl border p-4 text-center ${
                officialResult === 'APROBADO'
                  ? 'bg-emerald-500/10 border-emerald-500/50'
                  : officialResult === 'RECHAZADO'
                    ? 'bg-rose-500/10 border-rose-500/50'
                    : 'bg-amber-500/10 border-amber-500/50'
              }`}
            >
              <div className="text-xs text-slate-300">
                {activeMotion.status === 'declared' ? 'Resolución oficial' : 'Cómputo cerrado, pendiente de ratificar'}
              </div>
              <div
                className={`font-condensed text-4xl font-bold tracking-wider mt-1 ${
                  officialResult === 'APROBADO'
                    ? 'text-emerald-400'
                    : officialResult === 'RECHAZADO'
                      ? 'text-rose-400'
                      : 'text-amber-400'
                }`}
              >
                {officialResult}
              </div>
            </div>
          )}

          {tally && activeMotion.status !== 'pending' && (
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="bg-[#0B1120] border border-slate-800 rounded-xl p-3">
                <div className="font-condensed text-2xl font-bold text-emerald-400">
                  {tally.favorCount}
                </div>
                <div className="text-[11px] text-slate-400">A Favor</div>
              </div>
              <div className="bg-[#0B1120] border border-slate-800 rounded-xl p-3">
                <div className="font-condensed text-2xl font-bold text-rose-400">
                  {tally.contraCount}
                </div>
                <div className="text-[11px] text-slate-400">En Contra</div>
              </div>
              <div className="bg-[#0B1120] border border-slate-800 rounded-xl p-3">
                <div className="font-condensed text-2xl font-bold text-amber-400">
                  {tally.abstencionCount}
                </div>
                <div className="text-[11px] text-slate-400">Abstención</div>
              </div>
            </div>
          )}

          {myCurrentVote && (
            <div className="text-xs text-center text-slate-300">
              Tu voto registrado en esta ronda:{' '}
              <strong className="text-white uppercase">
                {myCurrentVote === 'favor' ? 'A favor' : myCurrentVote === 'contra' ? 'En contra' : 'Abstención'}
              </strong>
            </div>
          )}
        </section>
      )}

      {/* Uso de la palabra */}
      {!state.session.endedAt && (
        <section className="bg-[#131C30] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3" aria-labelledby="mob-floor">
          <h3 id="mob-floor" className="text-sm font-semibold text-white inline-flex items-center gap-2">
            <Mic className="w-4 h-4 text-amber-400" /> Uso de la palabra
          </h3>
          {mySpeech?.status === 'speaking' ? (
            <div className="rounded-xl border border-amber-500/60 bg-amber-500/10 p-3 text-center">
              <div className="text-sm font-semibold text-amber-200">Usted tiene la palabra</div>
              <div className={`font-condensed text-5xl font-bold tabular-nums ${speakLeft === 0 ? 'text-rose-400' : 'text-white'}`}>
                {mySpeech.endsAt ? formatClock(speakLeft) : formatClock(speakElapsed)}
              </div>
              {speakLeft === 0 && <div className="text-sm text-rose-300">Su tiempo terminó.</div>}
            </div>
          ) : mySpeech ? (
            <p className="text-base text-white">
              Está en la cola. Su lugar: <strong className="font-condensed text-2xl text-amber-300">{queuePlace}</strong>
            </p>
          ) : (
            <p className="text-sm text-slate-400">
              {state.speeches.some((x) => x.status === 'speaking') ? 'Otro miembro tiene la palabra.' : 'Nadie tiene la palabra en este momento.'}
            </p>
          )}
          <button
            type="button"
            disabled={sideBusy || (!mySpeech && isAbsent)}
            onClick={() => void side(() => onFloor(mySpeech ? 'withdraw' : 'request'))}
            className={`w-full min-h-[52px] rounded-xl text-base font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40 ${
              mySpeech ? 'bg-[#1E293B] border border-slate-600 text-slate-100' : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
            }`}
          >
            <Hand className="w-5 h-5" />
            {mySpeech?.status === 'speaking' ? 'Terminar mi intervención' : mySpeech ? 'Retirar solicitud' : 'Pedir la palabra'}
          </button>
        </section>
      )}

      {/* Asistencia */}
      {!state.session.endedAt && (
        <section className="bg-[#131C30] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3" aria-labelledby="mob-attendance">
          <h3 id="mob-attendance" className="text-sm font-semibold text-white">Asistencia</h3>
          {isAbsent ? (
            state.session.autoAttendance ? (
              <button type="button" disabled={sideBusy} onClick={() => void side(() => onPresence(true))} className="w-full min-h-[52px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-base font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40">
                <LogIn className="w-5 h-5" /> Volver a entrar
              </button>
            ) : (
              <p className="text-sm text-slate-300">La Secretaría registra la asistencia en esta sesión.</p>
            )
          ) : confirmExit ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-200">Quedará ausente y no podrá votar hasta volver a entrar. ¿Registrar su salida?</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={sideBusy} onClick={() => { setConfirmExit(false); void side(() => onPresence(false)); }} className="min-h-[48px] rounded-xl bg-rose-600 text-white text-sm font-bold">Sí, salir</button>
                <button type="button" onClick={() => setConfirmExit(false)} className="min-h-[48px] rounded-xl bg-[#1E293B] border border-slate-600 text-slate-100 text-sm">Cancelar</button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={sideBusy} onClick={() => setConfirmExit(true)} className="w-full min-h-[48px] rounded-xl bg-[#1E293B] border border-slate-600 text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-40">
              <UserX className="w-4 h-4" /> Registrar mi salida
            </button>
          )}
          <p className="text-xs text-slate-500">Perder internet o bloquear el teléfono no cuenta como salida.</p>
        </section>
      )}

      {sideError && (
        <div role="alert" className="text-sm text-rose-200 bg-rose-950/70 border border-rose-700/70 rounded-xl px-3.5 py-2.5">{sideError}</div>
      )}
    </div>
  );
};
