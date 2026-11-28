import { useEffect, useRef, useState } from 'react';
import { synthAudio } from '../audio/synthAudio';
import {
  ATTACK_COSTS,
  COOLDOWNS_MS,
  INITIAL_ENERGY,
  MAX_ENERGY,
  MAX_SHIELD,
  PHASES,
} from '../game/constants';
import {
  chooseFeintVariant,
  createAttackId,
  formatClock,
  resolveAttackColor,
} from '../game/rules';
import type {
  CellLockState,
  GridCoord,
  MatchStatus,
  PhaseNumber,
  RematchMode,
  SphereAttackType,
} from '../game/types';
import type {
  EmpTriggeredPayload,
  MatchEndPayload,
  MatchStartPayload,
  SpawnAttackPayload,
  VrStateUpdatePayload,
  VrTelemetryPayload,
} from '../network/protocol';
import { MatchEndModal } from './MatchEndModal';

interface DirectorMobileViewProps {
  roomCode: string;
  vrConnected: boolean;
  localReady: boolean;
  status: MatchStatus;
  matchStartSignal: MatchStartPayload | null;
  telemetry: VrTelemetryPayload;
  vrState: VrStateUpdatePayload;
  empEvent: EmpTriggeredPayload | null;
  matchResult: MatchEndPayload | null;
  localRematchMode: RematchMode | null;
  remoteRematchMode: RematchMode | null;
  onToggleReady: () => void;
  onSpawnAttack: (payload: SpawnAttackPayload) => void;
  onRequestRematch: (mode: RematchMode) => void;
  onExit: () => void;
}

const SPHERE_MODES: ReadonlyArray<{
  type: SphereAttackType;
  label: string;
  cost: number;
  shortcut: string;
  accent: string;
}> = [
  { type: 'normal', label: 'NORMAL', cost: ATTACK_COSTS.normal, shortcut: '1', accent: 'border-cyan-400/70 bg-cyan-500/15 text-cyan-200' },
  { type: 'cross', label: 'CRUCE', cost: ATTACK_COSTS.cross, shortcut: '2', accent: 'border-fuchsia-400/70 bg-fuchsia-500/15 text-fuchsia-200' },
  { type: 'bomb', label: 'BOMBA', cost: ATTACK_COSTS.bomb, shortcut: '3', accent: 'border-rose-500/75 bg-rose-500/15 text-rose-200' },
  { type: 'feint', label: 'FINTA', cost: ATTACK_COSTS.feint, shortcut: '4', accent: 'border-violet-400/75 bg-violet-500/15 text-violet-200' },
];

const CELL_KEY_LABELS: readonly (readonly [string, string, string])[] = [
  ['Q', 'W', 'E'],
  ['A', 'S', 'D'],
  ['Z', 'X', 'C'],
];

const KEY_TO_CELL: Record<string, { col: GridCoord; row: GridCoord }> = {
  KeyQ: { col: 0, row: 0 },
  KeyW: { col: 1, row: 0 },
  KeyE: { col: 2, row: 0 },
  KeyA: { col: 0, row: 1 },
  KeyS: { col: 1, row: 1 },
  KeyD: { col: 2, row: 1 },
  KeyZ: { col: 0, row: 2 },
  KeyX: { col: 1, row: 2 },
  KeyC: { col: 2, row: 2 },
};

function detectDesktopKeyboard(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function DirectorMobileView({
  roomCode,
  vrConnected,
  localReady,
  status,
  matchStartSignal,
  telemetry,
  vrState,
  empEvent,
  matchResult,
  localRematchMode,
  remoteRematchMode,
  onToggleReady,
  onSpawnAttack,
  onRequestRematch,
  onExit,
}: DirectorMobileViewProps) {
  const [energy, setEnergy] = useState(INITIAL_ENERGY);
  const [selectedAmmo, setSelectedAmmo] = useState<SphereAttackType>('normal');
  const [pinnedAmmo, setPinnedAmmo] = useState<SphereAttackType | null>(null);
  const [calibrationLeft, setCalibrationLeft] = useState(0);
  const [nowMs, setNowMs] = useState(() => performance.now());

  const [cellCooldowns, setCellCooldowns] = useState<Record<string, number>>({});
  const [bombCooldownUntil, setBombCooldownUntil] = useState(0);
  const [feintCooldownUntil, setFeintCooldownUntil] = useState(0);
  const [wallCooldownUntil, setWallCooldownUntil] = useState(0);
  const [lockedCells, setLockedCells] = useState<CellLockState[]>([]);
  const [showKeyHints, setShowKeyHints] = useState<boolean>(() => detectDesktopKeyboard());

  const centerAltRef = useRef(false);
  const lastAmmoTapRef = useRef<{ type: SphereAttackType; at: number } | null>(null);
  const lastEmpTimestampRef = useRef<number>(0);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const sync = () => setShowKeyHints(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Reset match local timers when returning to waiting or starting calibration
  useEffect(() => {
    if (status === 'waiting') {
      setEnergy(INITIAL_ENERGY);
      setSelectedAmmo('normal');
      setPinnedAmmo(null);
      setCellCooldowns({});
      setBombCooldownUntil(0);
      setFeintCooldownUntil(0);
      setWallCooldownUntil(0);
      setLockedCells([]);
      setCalibrationLeft(0);
    }
  }, [status]);

  // Calibration 3-2-1 countdown driven by match_start
  useEffect(() => {
    if (status !== 'calibrating' || !matchStartSignal) {
      return;
    }
    const totalMs = matchStartSignal.calibrationSec * 1000;
    const endAt = performance.now() + totalMs;
    setCalibrationLeft(matchStartSignal.calibrationSec);

    const timer = window.setInterval(() => {
      const remSec = Math.ceil((endAt - performance.now()) / 1000);
      setCalibrationLeft(Math.max(1, remSec));
    }, 150);

    return () => window.clearInterval(timer);
  }, [status, matchStartSignal]);

  // Continuous 60fps UI ticker for energy regeneration and cooldown rings
  useEffect(() => {
    let rafId = 0;
    let lastTick = performance.now();

    const frame = (ts: number) => {
      const dt = Math.min(0.1, (ts - lastTick) / 1000);
      lastTick = ts;
      setNowMs(ts);

      if (status === 'playing') {
        const regen = PHASES[vrState.phase as PhaseNumber].regenPerSec;
        setEnergy((prev) => Math.min(MAX_ENERGY, prev + regen * dt));
        setLockedCells((prev) =>
          prev.some((c) => c.expiresAt <= ts) ? prev.filter((c) => c.expiresAt > ts) : prev,
        );
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [status, vrState.phase]);

  // Handle incoming EMP counterattack
  useEffect(() => {
    if (!empEvent || empEvent.timestamp === lastEmpTimestampRef.current) {
      return;
    }
    lastEmpTimestampRef.current = empEvent.timestamp;

    synthAudio.playEmpBlast();
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([120, 60, 180]);
    }

    const now = performance.now();
    setEnergy((prev) => Math.max(0, prev - empEvent.energyDrain));
    setLockedCells(
      empEvent.lockedCells.map((cell) => ({
        col: cell.col,
        row: cell.row,
        expiresAt: now + empEvent.lockDurationMs,
        tapsRemaining: 3,
      })),
    );
  }, [empEvent]);

  const handleAmmoSelect = (type: SphereAttackType) => {
    synthAudio.unlock();
    const ts = performance.now();
    const prevTap = lastAmmoTapRef.current;

    if (type !== 'normal' && prevTap && prevTap.type === type && ts - prevTap.at < 350) {
      // Double tap pins or unpins modifier
      setPinnedAmmo((current) => (current === type ? null : type));
      setSelectedAmmo(type);
      lastAmmoTapRef.current = null;
      return;
    }

    lastAmmoTapRef.current = { type, at: ts };
    if (type === 'normal') {
      setPinnedAmmo(null);
    } else if (pinnedAmmo && pinnedAmmo !== type) {
      setPinnedAmmo(null);
    }
    setSelectedAmmo(type);
  };

  const handleCellPress = (col: GridCoord, row: GridCoord) => {
    if (status !== 'playing') return;
    synthAudio.unlock();
    const ts = performance.now();

    // Check EMP lock first — tapping 3 times clears it early
    const lockIdx = lockedCells.findIndex(
      (cell) => cell.col === col && cell.row === row && cell.expiresAt > ts,
    );
    if (lockIdx !== -1) {
      const target = lockedCells[lockIdx];
      const nextTaps = target.tapsRemaining - 1;
      synthAudio.playEmpTap(nextTaps <= 0);
      if (nextTaps <= 0) {
        setLockedCells((prev) => prev.filter((_, idx) => idx !== lockIdx));
      } else {
        setLockedCells((prev) =>
          prev.map((item, idx) =>
            idx === lockIdx ? { ...item, tapsRemaining: nextTaps } : item,
          ),
        );
      }
      return;
    }

    const key = `${col}_${row}`;
    if ((cellCooldowns[key] ?? 0) > ts) return;

    const activeType = pinnedAmmo ?? selectedAmmo;
    if (activeType === 'bomb' && bombCooldownUntil > ts) return;
    if (activeType === 'feint' && feintCooldownUntil > ts) return;

    const cost = ATTACK_COSTS[activeType];
    if (energy < cost) return;

    setEnergy((prev) => Math.max(0, prev - cost));
    setCellCooldowns((prev) => ({ ...prev, [key]: ts + COOLDOWNS_MS.cell }));

    if (activeType === 'bomb') {
      setBombCooldownUntil(ts + COOLDOWNS_MS.bomb);
    } else if (activeType === 'feint') {
      setFeintCooldownUntil(ts + COOLDOWNS_MS.feint);
    }

    if (col === 1 && activeType !== 'bomb') {
      centerAltRef.current = !centerAltRef.current;
    }

    const color = resolveAttackColor(activeType, col, centerAltRef.current);
    onSpawnAttack({
      id: createAttackId(),
      type: activeType,
      col,
      row,
      color,
      timestamp: Date.now(),
      feintVariant: activeType === 'feint' ? chooseFeintVariant(col) : undefined,
    });
    synthAudio.playDirectorFire(activeType);

    if (!pinnedAmmo && activeType !== 'normal') {
      setSelectedAmmo('normal');
    }
  };

  const handleWallPress = (wallType: 'wall_left' | 'wall_right' | 'wall_ceiling') => {
    if (status !== 'playing') return;
    synthAudio.unlock();
    const ts = performance.now();
    if (wallCooldownUntil > ts) return;

    const cost = ATTACK_COSTS[wallType];
    if (energy < cost) return;

    setEnergy((prev) => Math.max(0, prev - cost));
    setWallCooldownUntil(ts + COOLDOWNS_MS.wallGlobal);

    onSpawnAttack({
      id: createAttackId(),
      type: wallType,
      col: wallType === 'wall_left' ? 0 : wallType === 'wall_right' ? 2 : 1,
      row: 0,
      color: 'amber',
      timestamp: Date.now(),
    });
    synthAudio.playDirectorFire(wallType);
  };

  const shortcutHandlersRef = useRef({
    status,
    handleAmmoSelect,
    handleCellPress,
    handleWallPress,
  });
  shortcutHandlersRef.current = {
    status,
    handleAmmoSelect,
    handleCellPress,
    handleWallPress,
  };

  // Optional desktop keyboard shortcuts (1-4 ammo, QWE/ASD/ZXC cells, ArrowUp/Left/Right walls)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shortcutHandlersRef.current.status !== 'playing') return;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      if (e.code === 'Digit1' || e.key === '1') {
        shortcutHandlersRef.current.handleAmmoSelect('normal');
        return;
      }
      if (e.code === 'Digit2' || e.key === '2') {
        shortcutHandlersRef.current.handleAmmoSelect('cross');
        return;
      }
      if (e.code === 'Digit3' || e.key === '3') {
        shortcutHandlersRef.current.handleAmmoSelect('bomb');
        return;
      }
      if (e.code === 'Digit4' || e.key === '4') {
        shortcutHandlersRef.current.handleAmmoSelect('feint');
        return;
      }

      const cell = KEY_TO_CELL[e.code];
      if (cell) {
        shortcutHandlersRef.current.handleCellPress(cell.col, cell.row);
        return;
      }

      if (e.code === 'ArrowUp') {
        e.preventDefault();
        shortcutHandlersRef.current.handleWallPress('wall_ceiling');
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        shortcutHandlersRef.current.handleWallPress('wall_left');
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        shortcutHandlersRef.current.handleWallPress('wall_right');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const wallCdRatio = Math.max(
    0,
    Math.min(1, (wallCooldownUntil - nowMs) / COOLDOWNS_MS.wallGlobal),
  );
  const bombCdRatio = Math.max(0, Math.min(1, (bombCooldownUntil - nowMs) / COOLDOWNS_MS.bomb));
  const feintCdRatio = Math.max(
    0,
    Math.min(1, (feintCooldownUntil - nowMs) / COOLDOWNS_MS.feint),
  );

  const highCombo = vrState.combo >= 6;
  const currentRegen = PHASES[vrState.phase as PhaseNumber].regenPerSec;

  const headLeftPct = 50 + telemetry.x * 38;
  const headTopPct = 50 - telemetry.y * 38;

  return (
    <div className="flex h-[100dvh] w-full items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_top,#1a0f3e_0%,#05030e_70%)]">
      <div
        className={`relative flex h-[100dvh] w-full flex-col justify-between overflow-hidden bg-[#05030e] px-2.5 py-2.5 text-slate-100 select-none touch-manipulation md:max-w-[460px] ${
          highCombo
            ? 'neon-gold-aura border-2 border-amber-400/80'
            : 'border border-slate-900 md:border-cyan-400/35 md:shadow-[0_0_50px_rgba(34,211,238,0.16)]'
        }`}
      >
        {/* 1. TOP HUD */}
        <header className="shrink-0 space-y-1.5 rounded-xl border border-slate-800/90 bg-slate-950/90 px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xl font-black text-white">
                {formatClock(vrState.timeRemainingSec)}
              </span>
              <span
                className={`rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase ${
                  vrState.phase === 3
                    ? 'bg-rose-500/25 text-rose-300'
                    : vrState.phase === 2
                      ? 'bg-fuchsia-500/25 text-fuchsia-300'
                      : 'bg-cyan-500/25 text-cyan-300'
                }`}
              >
                FASE {vrState.phase}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {highCombo && (
                <span className="rounded-md bg-amber-400/25 px-2 py-0.5 text-[10px] font-black uppercase text-amber-300">
                  Combo x{vrState.combo}
                </span>
              )}
              <span className="font-mono text-xs font-bold text-slate-400">
                {roomCode}
              </span>
              <button
                type="button"
                onClick={onExit}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-bold text-slate-300 cursor-pointer"
              >
                Salir
              </button>
            </div>
          </div>

          {/* 8 Defender Shield blocks */}
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Escudo
            </span>
            <div className="grid flex-1 grid-cols-8 gap-1">
              {Array.from({ length: MAX_SHIELD }).map((_, idx) => {
                const active = idx < vrState.shield;
                return (
                  <div
                    key={idx}
                    className={`h-2.5 rounded-sm transition-colors ${
                      active
                        ? vrState.shield <= 2
                          ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]'
                          : 'bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.65)]'
                        : 'bg-slate-800'
                    }`}
                  />
                );
              })}
            </div>
            <span className="font-mono text-xs font-extrabold text-cyan-300">
              {vrState.shield}/{MAX_SHIELD}
            </span>
          </div>
        </header>

        {/* 2. CENTRAL FIRE ZONE */}
        <main className="my-1.5 flex min-h-0 flex-1 flex-col gap-1.5">
          {/* Ceiling Wall Button */}
          <button
            type="button"
            onPointerDown={() => handleWallPress('wall_ceiling')}
            disabled={status !== 'playing' || wallCdRatio > 0 || energy < ATTACK_COSTS.wall_ceiling}
            className="relative h-11 shrink-0 overflow-hidden rounded-xl border border-amber-400/60 bg-amber-500/15 font-extrabold tracking-wide text-amber-200 transition active:scale-[0.98] disabled:opacity-45 cursor-pointer"
          >
            {wallCdRatio > 0 && (
              <div
                className="absolute inset-y-0 left-0 bg-amber-400/30"
                style={{ width: `${wallCdRatio * 100}%` }}
              />
            )}
            <span className="relative z-10 text-xs uppercase">
              Muro Techo ({ATTACK_COSTS.wall_ceiling} E)
            </span>
            {showKeyHints && (
              <span className="absolute right-2.5 top-1/2 z-10 -translate-y-1/2 rounded border border-amber-400/40 bg-slate-950/75 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                ↑
              </span>
            )}
          </button>

          {/* Side Walls + 3x3 Grid */}
          <div className="flex min-h-0 flex-1 items-stretch gap-1.5">
            {/* Left Wall */}
            <button
              type="button"
              onPointerDown={() => handleWallPress('wall_left')}
              disabled={status !== 'playing' || wallCdRatio > 0 || energy < ATTACK_COSTS.wall_left}
              className="relative flex w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-amber-400/60 bg-amber-500/15 font-extrabold text-amber-200 transition active:scale-[0.97] disabled:opacity-45 cursor-pointer"
            >
              {wallCdRatio > 0 && (
                <div
                  className="absolute inset-x-0 bottom-0 bg-amber-400/30"
                  style={{ height: `${wallCdRatio * 100}%` }}
                />
              )}
              <span className="relative z-10 -rotate-90 whitespace-nowrap text-[11px] uppercase tracking-wider">
                Muro Izq ({ATTACK_COSTS.wall_left}E)
              </span>
              {showKeyHints && (
                <span className="absolute bottom-1.5 z-10 rounded border border-amber-400/40 bg-slate-950/75 px-1 font-mono text-[10px] font-bold text-amber-200">
                  ←
                </span>
              )}
            </button>

            {/* 3x3 Touch Grid with live Defender head silhouette */}
            <div className="relative grid flex-1 grid-cols-3 grid-rows-3 gap-1.5 rounded-2xl border border-slate-800 bg-slate-950/75 p-1.5">
              {/* Live Defender Head Silhouette (5 Hz telemetry) */}
              {status === 'playing' && (
                <div
                  className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 transition-all duration-150"
                  style={{
                    left: `${headLeftPct}%`,
                    top: `${headTopPct}%`,
                  }}
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-cyan-300/75 bg-cyan-400/20 shadow-[0_0_16px_rgba(34,211,238,0.5)]">
                    <div className="h-3.5 w-6 rounded-sm border border-cyan-200/80 bg-cyan-300/40" />
                  </div>
                </div>
              )}

              {([0, 1, 2] as const).map((row) =>
                ([0, 1, 2] as const).map((col) => {
                  const key = `${col}_${row}`;
                  const cdUntil = cellCooldowns[key] ?? 0;
                  const cdRatio = Math.max(0, Math.min(1, (cdUntil - nowMs) / COOLDOWNS_MS.cell));
                  const empLock = lockedCells.find(
                    (cell) => cell.col === col && cell.row === row && cell.expiresAt > nowMs,
                  );

                  const activeType = pinnedAmmo ?? selectedAmmo;
                  const canAfford = energy >= ATTACK_COSTS[activeType];

                  const colHint =
                    col === 0
                      ? 'border-cyan-500/45 bg-cyan-950/35'
                      : col === 2
                        ? 'border-fuchsia-500/45 bg-fuchsia-950/35'
                        : 'border-indigo-400/45 bg-slate-900/65';

                  const dashOffset = 100 * (1 - cdRatio);

                  return (
                    <button
                      key={key}
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        handleCellPress(col, row);
                      }}
                      className={`relative flex items-center justify-center overflow-hidden rounded-xl border transition active:scale-95 cursor-pointer ${
                        empLock
                          ? 'emp-glitch-cell border-yellow-400 shadow-[inset_0_0_18px_rgba(250,204,21,0.45)]'
                          : colHint
                      } ${!empLock && !canAfford ? 'opacity-55' : ''}`}
                    >
                      {showKeyHints && !empLock && (
                        <span className="pointer-events-none absolute left-1.5 top-1 rounded bg-slate-950/75 px-1 font-mono text-[10px] font-bold text-slate-400">
                          {CELL_KEY_LABELS[row][col]}
                        </span>
                      )}
                      {empLock ? (
                        <div className="relative z-10 flex flex-col items-center text-yellow-300">
                          <span className="text-[10px] font-black uppercase tracking-widest">
                            EMP
                          </span>
                          <span className="font-mono text-2xl font-black leading-none">
                            {empLock.tapsRemaining}
                          </span>
                        </div>
                      ) : (
                        <>
                          {/* SVG 0.6s cell recharge ring */}
                          {cdRatio > 0 && (
                            <svg
                              viewBox="0 0 36 36"
                              className="pointer-events-none absolute h-12 w-12 -rotate-90"
                            >
                              <circle
                                cx="18"
                                cy="18"
                                r="15.915"
                                fill="none"
                                stroke="rgba(34,211,238,0.85)"
                                strokeWidth="3"
                                strokeDasharray="100 100"
                                strokeDashoffset={dashOffset}
                              />
                            </svg>
                          )}
                          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-300/80">
                            {col === 0 ? 'IZQ' : col === 2 ? 'DER' : 'CTR'}
                          </span>
                        </>
                      )}
                    </button>
                  );
                }),
              )}
            </div>

            {/* Right Wall */}
            <button
              type="button"
              onPointerDown={() => handleWallPress('wall_right')}
              disabled={status !== 'playing' || wallCdRatio > 0 || energy < ATTACK_COSTS.wall_right}
              className="relative flex w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-amber-400/60 bg-amber-500/15 font-extrabold text-amber-200 transition active:scale-[0.97] disabled:opacity-45 cursor-pointer"
            >
              {wallCdRatio > 0 && (
                <div
                  className="absolute inset-x-0 bottom-0 bg-amber-400/30"
                  style={{ height: `${wallCdRatio * 100}%` }}
                />
              )}
              <span className="relative z-10 rotate-90 whitespace-nowrap text-[11px] uppercase tracking-wider">
                Muro Der ({ATTACK_COSTS.wall_right}E)
              </span>
              {showKeyHints && (
                <span className="absolute bottom-1.5 z-10 rounded border border-amber-400/40 bg-slate-950/75 px-1 font-mono text-[10px] font-bold text-amber-200">
                  →
                </span>
              )}
            </button>
          </div>
        </main>

        {/* 3. ENERGY BAR (10 discrete segments + continuous fractional fill) */}
        <section className="shrink-0 space-y-1 rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-2">
          <div className="flex items-center justify-between text-xs font-bold">
            <span className="text-cyan-300">
              ENERGÍA: <span className="font-mono text-sm">{energy.toFixed(1)}</span> / {MAX_ENERGY} E
            </span>
            <span className="font-mono text-emerald-300">
              +{currentRegen.toFixed(1)}/s
            </span>
          </div>
          <div className="grid grid-cols-10 gap-1">
            {Array.from({ length: MAX_ENERGY }).map((_, idx) => {
              const fill = Math.max(0, Math.min(1, energy - idx));
              return (
                <div
                  key={idx}
                  className="relative h-3 overflow-hidden rounded-sm bg-slate-800"
                >
                  <div
                    className="h-full bg-gradient-to-r from-cyan-400 to-fuchsia-400"
                    style={{ width: `${fill * 100}%` }}
                  />
                </div>
              );
            })}
          </div>
        </section>

        {/* 4. BOTTOM AMMO DOCK */}
        <footer className="mt-1.5 grid shrink-0 grid-cols-4 gap-1.5">
          {SPHERE_MODES.map((ammo) => {
            const isPinned = pinnedAmmo === ammo.type;
            const isSelected = (pinnedAmmo ?? selectedAmmo) === ammo.type;
            const cdRatio =
              ammo.type === 'bomb'
                ? bombCdRatio
                : ammo.type === 'feint'
                  ? feintCdRatio
                  : 0;

            return (
              <button
                key={ammo.type}
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleAmmoSelect(ammo.type);
                }}
                className={`relative flex h-14 flex-col items-center justify-center overflow-hidden rounded-xl border px-1 transition active:scale-95 cursor-pointer ${
                  ammo.accent
                } ${
                  isSelected
                    ? 'ring-2 ring-white shadow-[0_0_16px_rgba(255,255,255,0.3)]'
                    : 'opacity-75'
                }`}
              >
                {cdRatio > 0 && (
                  <div
                    className="absolute inset-x-0 bottom-0 bg-slate-950/80"
                    style={{ height: `${cdRatio * 100}%` }}
                  />
                )}
                {showKeyHints && (
                  <span className="pointer-events-none absolute right-1.5 top-1 font-mono text-[10px] font-bold opacity-75">
                    {ammo.shortcut}
                  </span>
                )}
                <span className="relative z-10 text-xs font-black tracking-wide">
                  {ammo.label}
                </span>
                <span className="relative z-10 font-mono text-[11px] font-bold opacity-90">
                  {ammo.cost} E
                </span>
                {isPinned && (
                  <span className="relative z-10 rounded bg-amber-400 px-1 text-[9px] font-black text-slate-950">
                    FIJADO
                  </span>
                )}
              </button>
            );
          })}
        </footer>

        {/* Waiting / Calibration Overlay */}
        {(status === 'waiting' || status === 'calibrating') && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/85 p-5 backdrop-blur-sm">
            <div className="w-full max-w-sm space-y-4 rounded-2xl border border-fuchsia-400/40 bg-slate-900/95 p-6 text-center shadow-[0_0_40px_rgba(232,121,249,0.2)]">
              <div className="text-xs font-bold uppercase tracking-widest text-slate-400">
                Sala {roomCode} · Director
              </div>

              {status === 'waiting' ? (
                <>
                  <div
                    className={`inline-block rounded-full border px-3 py-1 text-xs font-bold ${
                      vrConnected
                        ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                        : 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                    }`}
                  >
                    {vrConnected ? 'Defensor conectado' : 'Esperando al Defensor...'}
                  </div>
                  <p className="text-xs text-slate-300">
                    Un toque en la munición la arma para el siguiente disparo; doble toque la deja fijada.
                  </p>
                  <button
                    type="button"
                    disabled={!vrConnected}
                    onClick={() => {
                      synthAudio.unlock();
                      onToggleReady();
                    }}
                    className={`w-full rounded-xl py-3.5 text-sm font-extrabold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      localReady
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-gradient-to-r from-fuchsia-600 to-pink-600 text-white shadow-lg shadow-fuchsia-500/25'
                    }`}
                  >
                    {localReady ? 'Listo ✓ (Esperando Defensor...)' : '¡Listo!'}
                  </button>
                </>
              ) : (
                <div className="space-y-2 py-2">
                  <div className="text-xs font-bold uppercase tracking-widest text-amber-300">
                    Calibrando Defensor
                  </div>
                  <div className="font-mono text-6xl font-black text-cyan-300">
                    {Math.max(1, calibrationLeft)}
                  </div>
                  <p className="text-xs text-slate-300">
                    Prepárate para lanzar la primera oleada...
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={onExit}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/70 py-2.5 text-xs font-bold text-slate-300 cursor-pointer"
              >
                Volver al inicio
              </button>
            </div>
          </div>
        )}

        {status === 'ended' && matchResult && (
          <MatchEndModal
            mode="multiplayer"
            role="director"
            winner={matchResult.winner}
            stats={matchResult.stats}
            localRematchMode={localRematchMode}
            remoteRematchMode={remoteRematchMode}
            onRequestRematch={onRequestRematch}
            onExit={onExit}
          />
        )}
      </div>
    </div>
  );
}
