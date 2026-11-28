import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { synthAudio } from '../audio/synthAudio';
import { INITIAL_SHIELD, MATCH_DURATION_SEC, MAX_SHIELD } from '../game/constants';
import { formatClock } from '../game/rules';
import type {
  GameMode,
  MatchStats,
  MatchStatus,
  MatchWinner,
  RematchMode,
} from '../game/types';
import type {
  EmpTriggeredPayload,
  MatchEndPayload,
  MatchStartPayload,
  SpawnAttackPayload,
  VrStateUpdatePayload,
  VrTelemetryPayload,
} from '../network/protocol';
import type { DefenderHand, DodgeDirection } from '../vr/input/defenderInput';
import { type DefenderHudSnapshot, type RenderPerfStats, VrGameEngine } from '../vr/vrEngine';
import { AudioModeButton } from './AudioModeButton';
import { HelpModal } from './HelpModal';
import { MatchEndModal } from './MatchEndModal';
import { isDebugQueryEnabled, PerfDebugOverlay } from './PerfDebugOverlay';

interface VrViewProps {
  mode: GameMode;
  roomCode: string;
  peerConnected: boolean;
  localReady: boolean;
  status: MatchStatus;
  matchStartSignal: MatchStartPayload | null;
  incomingAttack: SpawnAttackPayload | null;
  matchResult: MatchEndPayload | null;
  localRematchMode: RematchMode | null;
  remoteRematchMode: RematchMode | null;
  onToggleReady: () => void;
  onMatchPlaying?: () => void;
  onTelemetry: (payload: VrTelemetryPayload) => void;
  onStateUpdate: (payload: VrStateUpdatePayload) => void;
  onEmpTriggered: (payload: EmpTriggeredPayload) => void;
  onLocalMatchEnd: (payload: MatchEndPayload) => void;
  onRequestRematch: (mode: RematchMode) => void;
  onExit: () => void;
}

const DEFAULT_HUD_SNAPSHOT: DefenderHudSnapshot = {
  status: 'waiting',
  phase: 1,
  timeRemainingSec: MATCH_DURATION_SEC,
  calibrationCountdown: 3,
  shield: INITIAL_SHIELD,
  maxShield: MAX_SHIELD,
  combo: 0,
  accuracy: 100,
  bannerText: '',
  bannerColor: '#22d3ee',
  activeHand: 'left',
  damageFlashToken: 0,
};

function detectTouchViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(pointer: coarse)').matches;
}

export function VrView({
  mode,
  roomCode,
  peerConnected,
  localReady,
  status,
  matchStartSignal,
  incomingAttack,
  matchResult,
  localRematchMode,
  remoteRematchMode,
  onToggleReady,
  onMatchPlaying,
  onTelemetry,
  onStateUpdate,
  onEmpTriggered,
  onLocalMatchEnd,
  onRequestRematch,
  onExit,
}: VrViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<VrGameEngine | null>(null);
  const dodgePointersRef = useRef<Record<DodgeDirection, Set<number>>>({
    left: new Set<number>(),
    right: new Set<number>(),
    duck: new Set<number>(),
  });

  const debugEnabled = useMemo(() => isDebugQueryEnabled(), []);

  const [vrSupported, setVrSupported] = useState<boolean | null>(null);
  const [xrActive, setXrActive] = useState(false);
  const [flatModeChosen, setFlatModeChosen] = useState(false);
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(() => detectTouchViewport());
  const [copied, setCopied] = useState(false);
  const [showControlsHelp, setShowControlsHelp] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hudSnapshot, setHudSnapshot] = useState<DefenderHudSnapshot>(DEFAULT_HUD_SNAPSHOT);
  const [perfStats, setPerfStats] = useState<RenderPerfStats | null>(null);
  const [damageFlashActive, setDamageFlashActive] = useState(false);
  const [activeDodges, setActiveDodges] = useState<Record<DodgeDirection, boolean>>({
    left: false,
    right: false,
    duck: false,
  });

  const callbacksRef = useRef({
    onTelemetry,
    onStateUpdate,
    onEmpTriggered,
    onLocalMatchEnd,
    onToggleReady,
    onMatchPlaying,
  });
  callbacksRef.current = {
    onTelemetry,
    onStateUpdate,
    onEmpTriggered,
    onLocalMatchEnd,
    onToggleReady,
    onMatchPlaying,
  };

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(pointer: coarse)');
    const sync = () => setIsTouchDevice(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const engine = new VrGameEngine(container, {
      onTelemetry: (payload) => callbacksRef.current.onTelemetry(payload),
      onStateUpdate: (payload) => callbacksRef.current.onStateUpdate(payload),
      onEmpTriggered: (payload) => callbacksRef.current.onEmpTriggered(payload),
      onMatchEnd: (payload) => callbacksRef.current.onLocalMatchEnd(payload),
      onVrTriggerReady: () => callbacksRef.current.onToggleReady(),
      onCalibrationComplete: () => callbacksRef.current.onMatchPlaying?.(),
      onXrSessionChange: (active) => setXrActive(active),
      onHudSnapshot: (snapshot) => setHudSnapshot(snapshot),
      onPerfStats: (stats) => setPerfStats(stats),
      debugEnabled,
    });

    engineRef.current = engine;
    void engine.checkVrSupport().then((supported) => {
      setVrSupported(supported);
      if (!supported) {
        setFlatModeChosen(true);
      }
    });

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [debugEnabled]);

  useEffect(() => {
    if (hudSnapshot.damageFlashToken <= 0) {
      return;
    }
    setDamageFlashActive(true);
    const timer = window.setTimeout(() => setDamageFlashActive(false), 320);
    return () => window.clearTimeout(timer);
  }, [hudSnapshot.damageFlashToken]);

  useEffect(() => {
    engineRef.current?.setTouchMode(isTouchDevice);
  }, [isTouchDevice]);

  useEffect(() => {
    engineRef.current?.setRoomContext(roomCode, mode, peerConnected, localReady);
  }, [roomCode, mode, peerConnected, localReady]);

  useEffect(() => {
    if (status === 'waiting') {
      engineRef.current?.resetToWaiting();
    }
  }, [status]);

  useEffect(() => {
    if (matchStartSignal) {
      engineRef.current?.startMatch(matchStartSignal.calibrationSec);
    }
  }, [matchStartSignal]);

  useEffect(() => {
    if (incomingAttack) {
      engineRef.current?.enqueueAttack(incomingAttack);
    }
  }, [incomingAttack]);

  useEffect(() => {
    if (matchResult) {
      engineRef.current?.forceEndFromRemote(matchResult);
    }
  }, [matchResult]);

  useEffect(() => {
    if (xrActive || status === 'ended') {
      setHelpOpen(false);
    }
  }, [xrActive, status]);

  useEffect(() => {
    const blocked = !xrActive && helpOpen;
    engineRef.current?.setFlatInputBlocked(blocked);
    engineRef.current?.setPracticePaused(mode === 'practice' && blocked);
  }, [helpOpen, xrActive, mode]);

  const handleEnterVr = async () => {
    synthAudio.unlock();
    setHelpOpen(false);
    await engineRef.current?.enterVr();
  };

  const handleCopyInvite = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomCode);
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleSelectHand = useCallback((hand: DefenderHand) => {
    synthAudio.unlock();
    engineRef.current?.setFlatActiveHand(hand);
  }, []);

  const updateDodgePointer = useCallback(
    (direction: DodgeDirection, pointerId: number, active: boolean) => {
      const set = dodgePointersRef.current[direction];
      if (active) {
        set.add(pointerId);
      } else {
        set.delete(pointerId);
      }
      const nextActive = set.size > 0;
      engineRef.current?.setFlatTouchDodge(direction, nextActive);
      setActiveDodges((prev) =>
        prev[direction] === nextActive ? prev : { ...prev, [direction]: nextActive },
      );
    },
    [],
  );

  const handleChooseFlatScreen = () => {
    synthAudio.unlock();
    setFlatModeChosen(true);
    if (mode === 'practice' && status === 'waiting') {
      onToggleReady();
    }
  };

  const fallbackStats: MatchStats = matchResult?.stats ?? {
    survivedSec: 0,
    accuracy: 100,
    maxCombo: 0,
    empCount: 0,
    hits: 0,
    totalTargets: 0,
    remainingShield: 0,
  };
  const fallbackWinner: MatchWinner = matchResult?.winner ?? 'vr';

  const activeHand = hudSnapshot.activeHand;
  const touchEdgeAura =
    !xrActive && isTouchDevice
      ? activeHand === 'left'
        ? 'shadow-[inset_0_0_26px_rgba(34,211,238,0.32)]'
        : 'shadow-[inset_0_0_26px_rgba(232,121,249,0.32)]'
      : '';

  return (
    <div
      className={`relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#05030e] text-slate-100 select-none touch-none ${touchEdgeAura}`}
    >
      {/* Brief crimson HUD border flash on Defender damage (flat-screen only) */}
      {!xrActive && damageFlashActive && (
        <div
          key={hudSnapshot.damageFlashToken}
          aria-hidden="true"
          className="damage-edge-flash pointer-events-none fixed inset-0 z-30 border-4 border-rose-500/85 shadow-[inset_0_0_52px_rgba(244,63,94,0.68)]"
        />
      )}

      {/* 1. Flat-screen compact translucent top HUD (completely hidden during WebXR) */}
      {!xrActive && (
        <header className="pointer-events-none fixed inset-x-0 top-0 z-20 px-2.5 pt-2 sm:px-4 sm:pt-3">
          <div className="pointer-events-auto mx-auto max-w-4xl space-y-1.5 rounded-xl border border-cyan-400/30 bg-slate-950/75 px-3 py-2 shadow-[0_0_24px_rgba(34,211,238,0.12)] backdrop-blur-md">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-lg sm:text-xl font-black text-white">
                  {formatClock(hudSnapshot.timeRemainingSec)}
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase ${
                    hudSnapshot.phase === 3
                      ? 'bg-rose-500/25 text-rose-300'
                      : hudSnapshot.phase === 2
                        ? 'bg-fuchsia-500/25 text-fuchsia-300'
                        : 'bg-cyan-500/25 text-cyan-300'
                  }`}
                >
                  FASE {hudSnapshot.phase}
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-black uppercase ${
                    hudSnapshot.combo >= 6
                      ? 'bg-amber-400/25 text-amber-300'
                      : 'bg-slate-800/90 text-fuchsia-300'
                  }`}
                >
                  Combo x{hudSnapshot.combo}
                </span>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2">
                {mode === 'multiplayer' ? (
                  <div className="flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-slate-900/85 px-2 py-1">
                    <span className="hidden sm:inline text-[10px] font-bold uppercase text-slate-400">
                      Sala
                    </span>
                    <span className="font-mono text-xs sm:text-sm font-black tracking-widest text-cyan-300">
                      {roomCode}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyInvite}
                      className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
                    >
                      {copied ? '✓' : 'Copiar'}
                    </button>
                  </div>
                ) : (
                  <span className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2 py-1 text-[10px] font-extrabold uppercase text-amber-200">
                    Práctica
                  </span>
                )}

                {vrSupported && (
                  <button
                    type="button"
                    onClick={() => void handleEnterVr()}
                    className="rounded-lg border border-fuchsia-400/60 bg-fuchsia-600/80 px-2.5 py-1 text-[11px] font-extrabold uppercase text-white cursor-pointer"
                  >
                    VR
                  </button>
                )}

                <AudioModeButton compact />

                <button
                  type="button"
                  onClick={() => {
                    synthAudio.unlock();
                    setHelpOpen(true);
                  }}
                  aria-label="Abrir ayuda"
                  title="Cómo jugar"
                  className="rounded-lg border border-cyan-400/50 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-black text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                >
                  ?
                </button>

                <button
                  type="button"
                  onClick={onExit}
                  className="rounded-lg border border-rose-500/45 bg-rose-500/15 px-2.5 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                >
                  Salir
                </button>
              </div>
            </div>

            {/* 8 Shield blocks */}
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Escudo
              </span>
              <div className="grid flex-1 grid-cols-8 gap-1">
                {Array.from({ length: MAX_SHIELD }).map((_, idx) => {
                  const active = idx < hudSnapshot.shield;
                  return (
                    <div
                      key={idx}
                      className={`h-2 rounded-sm transition-colors ${
                        active
                          ? hudSnapshot.shield <= 2
                            ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.85)]'
                            : 'bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.65)]'
                          : 'bg-slate-800/90'
                      }`}
                    />
                  );
                })}
              </div>
              <span className="font-mono text-[11px] font-extrabold text-cyan-300">
                {hudSnapshot.shield}/{MAX_SHIELD}
              </span>
            </div>
          </div>
        </header>
      )}

      {/* Minimal VR mirror screen exit button when WebXR session is presenting */}
      {xrActive && (
        <div className="fixed right-4 top-4 z-30">
          <button
            type="button"
            onClick={() => void handleEnterVr()}
            className="rounded-xl border border-fuchsia-400/60 bg-fuchsia-600/85 px-4 py-2 text-xs font-extrabold uppercase tracking-wider text-white shadow-lg cursor-pointer"
          >
            Salir de VR
          </button>
        </div>
      )}

      {/* 2. Playable 3D Tunnel Viewport (flex-1 reserves bottom space for mobile touch controls) */}
      <div className="relative min-h-0 flex-1 w-full overflow-hidden">
        <div ref={containerRef} className="h-full w-full touch-none" />

        {/* Live event banner during flat-screen gameplay */}
        {!xrActive && (status === 'playing' || hudSnapshot.status === 'playing') && hudSnapshot.bannerText && (
          <div className="pointer-events-none absolute inset-x-0 top-20 flex justify-center px-4">
            <div
              className="rounded-full border border-slate-700/80 bg-slate-950/80 px-4 py-1 text-xs sm:text-sm font-black tracking-wider uppercase backdrop-blur"
              style={{ color: hudSnapshot.bannerColor }}
            >
              {hudSnapshot.bannerText}
            </div>
          </div>
        )}

        {/* Waiting / Entry Mode Overlay (only outside WebXR) */}
        {!xrActive && status === 'waiting' && hudSnapshot.status === 'waiting' && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4 pt-16">
            <div className="pointer-events-auto hud-bevel w-full max-w-sm space-y-4 border border-cyan-400/40 bg-slate-950/80 p-5 text-center shadow-[0_0_40px_rgba(34,211,238,0.2)] backdrop-blur-md">
              {mode === 'multiplayer' ? (
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-widest text-slate-400">
                    Código de sala
                  </div>
                  <div className="font-mono text-4xl font-black tracking-[0.25em] text-cyan-300">
                    {roomCode}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyInvite}
                    className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-xs font-bold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                  >
                    {copied ? 'Enlace copiado ✓' : 'Copiar enlace de invitación'}
                  </button>
                  <div>
                    <span
                      className={`inline-block rounded-full border px-3 py-1 text-xs font-bold ${
                        peerConnected
                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                          : 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                      }`}
                    >
                      {peerConnected ? 'Director conectado' : 'Esperando al Director...'}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <span className="inline-block rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-amber-200">
                    Modo Práctica (Solo)
                  </span>
                  <p className="text-xs text-slate-300">
                    Golpea las esferas cuando entren en la zona iluminada y esquiva los muros.
                  </p>
                </div>
              )}

              {vrSupported && !flatModeChosen ? (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => void handleEnterVr()}
                    className="hud-bevel-sm w-full bg-gradient-to-r from-fuchsia-600 to-purple-600 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-fuchsia-500/25 transition active:scale-[0.98] cursor-pointer"
                  >
                    Entrar en VR (Quest)
                  </button>
                  <button
                    type="button"
                    onClick={handleChooseFlatScreen}
                    className="hud-bevel-sm w-full border border-cyan-400/50 bg-cyan-500/15 py-3 text-sm font-bold text-cyan-200 hover:bg-cyan-500/25 transition active:scale-[0.98] cursor-pointer"
                  >
                    Jugar en pantalla (Móvil / PC)
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    synthAudio.unlock();
                    onToggleReady();
                  }}
                  disabled={mode === 'multiplayer' && !peerConnected}
                  className={`hud-bevel-sm w-full py-3.5 text-sm font-extrabold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    localReady
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-lg shadow-cyan-500/30'
                  }`}
                >
                  {mode === 'practice'
                    ? '¡Empezar práctica!'
                    : localReady
                      ? 'Listo ✓ (Esperando Director...)'
                      : '¡Listo!'}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  synthAudio.unlock();
                  setHelpOpen(true);
                }}
                className="w-full rounded-xl border border-slate-700/90 bg-slate-900/75 py-2 text-xs font-bold text-cyan-200 transition hover:border-cyan-400/50 hover:bg-slate-900 cursor-pointer"
              >
                ? Ayuda / Cómo jugar
              </button>
            </div>
          </div>
        )}

        {/* Calibration 3-2-1 countdown overlay */}
        {!xrActive &&
          status === 'calibrating' &&
          hudSnapshot.status === 'calibrating' &&
          hudSnapshot.calibrationCountdown > 0 && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
            <div className="hud-bevel border border-amber-400/45 bg-slate-950/80 px-8 py-6 text-center backdrop-blur-md">
              <div className="text-xs font-bold uppercase tracking-widest text-amber-300">
                ¡Prepárate!
              </div>
              <div className="mt-1 font-mono text-6xl font-black text-cyan-300">
                {hudSnapshot.calibrationCountdown}
              </div>
              <div className="mt-1 text-xs text-slate-300">
                {isTouchDevice
                  ? 'Toca la esfera dentro de la zona neón'
                  : 'Clic izq: Cian · Clic der: Magenta'}
              </div>
            </div>
          </div>
        )}

        {/* Desktop controls discrete legend */}
        {!xrActive && !isTouchDevice && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3">
            <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2 text-[11px] text-slate-300 backdrop-blur">
              {showControlsHelp ? (
                <span>
                  <strong className="text-cyan-300">Clic Izq:</strong> Cian ·{' '}
                  <strong className="text-fuchsia-300">Clic Der:</strong> Magenta ·{' '}
                  <strong>A / ← · D / →:</strong> Esquivar ·{' '}
                  <strong>S / ↓ / Ctrl / Espacio:</strong> Agacharse
                </span>
              ) : (
                <span>Controles ocultos</span>
              )}
              <button
                type="button"
                onClick={() => setShowControlsHelp((prev) => !prev)}
                className="text-cyan-300 underline cursor-pointer"
              >
                {showControlsHelp ? 'Ocultar' : 'Mostrar'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 3. Mobile Multi-Touch Control Panel (reserved below canvas so bottom 3x3 row is never covered) */}
      {!xrActive && isTouchDevice && (
        <section
          aria-label="Controles táctiles del Defensor"
          className="shrink-0 space-y-2 border-t border-slate-800/90 bg-slate-950/95 px-2.5 pt-2 pb-[max(0.6rem,env(safe-area-inset-bottom))] touch-none"
        >
          {/* Row 1: Active Hand Selector */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleSelectHand('left');
              }}
              className={`flex h-12 items-center justify-center rounded-xl border-2 text-sm font-black tracking-wider uppercase transition cursor-pointer ${
                activeHand === 'left'
                  ? 'border-cyan-300 bg-cyan-500/25 text-cyan-100 shadow-[0_0_18px_rgba(34,211,238,0.45)] ring-1 ring-white/70'
                  : 'border-cyan-500/35 bg-slate-900/80 text-cyan-300/75'
              }`}
            >
              CIAN
            </button>
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleSelectHand('right');
              }}
              className={`flex h-12 items-center justify-center rounded-xl border-2 text-sm font-black tracking-wider uppercase transition cursor-pointer ${
                activeHand === 'right'
                  ? 'border-fuchsia-300 bg-fuchsia-500/25 text-fuchsia-100 shadow-[0_0_18px_rgba(232,121,249,0.45)] ring-1 ring-white/70'
                  : 'border-fuchsia-500/35 bg-slate-900/80 text-fuchsia-300/75'
              }`}
            >
              MAGENTA
            </button>
          </div>

          {/* Row 2: Hold-to-Dodge Multi-Touch Buttons */}
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { dir: 'left', label: '← IZQ' },
                { dir: 'duck', label: '↓ AGACHAR' },
                { dir: 'right', label: 'DER →' },
              ] as const
            ).map(({ dir, label }) => {
              const pressed = activeDodges[dir];
              return (
                <button
                  key={dir}
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    synthAudio.unlock();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    updateDodgePointer(dir, e.pointerId, true);
                  }}
                  onPointerUp={(e) => {
                    e.stopPropagation();
                    updateDodgePointer(dir, e.pointerId, false);
                  }}
                  onPointerCancel={(e) => {
                    e.stopPropagation();
                    updateDodgePointer(dir, e.pointerId, false);
                  }}
                  onLostPointerCapture={(e) => {
                    updateDodgePointer(dir, e.pointerId, false);
                  }}
                  className={`flex h-12 items-center justify-center rounded-xl border text-xs font-extrabold tracking-wide uppercase transition cursor-pointer ${
                    pressed
                      ? 'border-amber-300 bg-amber-500/30 text-amber-100 shadow-[0_0_14px_rgba(250,204,21,0.4)]'
                      : 'border-slate-700 bg-slate-900/90 text-slate-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {!xrActive && debugEnabled && <PerfDebugOverlay stats={perfStats} />}

      <HelpModal
        isOpen={helpOpen && !xrActive}
        onClose={() => setHelpOpen(false)}
        currentRole="vr"
        isPausedPractice={mode === 'practice' && status === 'playing'}
        isXrPresenting={xrActive}
      />

      {status === 'ended' && matchResult && (
        <MatchEndModal
          mode={mode}
          role="vr"
          winner={fallbackWinner}
          stats={fallbackStats}
          localRematchMode={localRematchMode}
          remoteRematchMode={remoteRematchMode}
          onRequestRematch={onRequestRematch}
          onExit={onExit}
        />
      )}
    </div>
  );
}
