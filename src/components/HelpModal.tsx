import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ATTACK_COSTS,
  ATTACK_DAMAGE,
  CALIBRATION_DURATION_SEC,
  COOLDOWNS_MS,
  EMP_COMBO_INTERVAL,
  EMP_ENERGY_DRAIN,
  EMP_HIT_MIN_SPEED,
  EMP_LOCK_CELL_COUNT,
  EMP_LOCK_DURATION_MS,
  EMP_TAPS_TO_UNLOCK,
  HEAL_COMBO_INTERVAL,
  INITIAL_ENERGY,
  INITIAL_SHIELD,
  MATCH_DURATION_SEC,
  MAX_ENERGY,
  MAX_SHIELD,
  NORMAL_HIT_MIN_SPEED,
  PHASE_TIME_WINDOWS_SEC,
  PHASES,
  TELEGRAPH_DURATION_SEC,
  VR_TELEMETRY_HZ,
} from '../game/constants';
import type { PhaseNumber, PlayerRole } from '../game/types';
import {
  BombSphereIcon,
  CeilingWallIcon,
  CrossSphereIcon,
  FeintSphereIcon,
  GoldenEmpIcon,
  NormalSphereIcon,
  SideWallIcon,
} from './AttackIcons';

export interface HelpModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentRole?: PlayerRole;
  isPausedPractice?: boolean;
  isXrPresenting?: boolean;
}

type HelpTab = 'mechanics' | 'controls' | 'catalog';

function formatEs(value: number, decimals = 1): string {
  return value.toFixed(decimals).replace('.', ',');
}

function formatSecondsEs(ms: number): string {
  const sec = ms / 1000;
  return Number.isInteger(sec) ? `${sec} s` : `${formatEs(sec, 1)} s`;
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex min-w-[1.5rem] items-center justify-center rounded border border-cyan-400/45 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] font-bold text-cyan-200 shadow-[inset_0_-1px_0_rgba(34,211,238,0.25)]">
      {children}
    </kbd>
  );
}

interface CatalogEntry {
  id: string;
  title: string;
  accentBorder: string;
  icon: ReactNode;
  costBadge: string;
  damageBadge: string;
  damageTone: 'danger' | 'warn' | 'emp';
  cooldownBadge: string;
  description: string;
  counter: string;
}

const CATALOG_ENTRIES: ReadonlyArray<CatalogEntry> = [
  {
    id: 'normal',
    title: 'Esfera Normal',
    accentBorder: 'border-cyan-400/40',
    icon: <NormalSphereIcon className="h-14 w-14 shrink-0" />,
    costBadge: `${ATTACK_COSTS.normal} E`,
    damageBadge: `-${ATTACK_DAMAGE.sphere} Escudo`,
    damageTone: 'warn',
    cooldownBadge: `${formatSecondsEs(COOLDOWNS_MS.cell)} celda`,
    description:
      'Ataque base del túnel. El carril izquierdo sale Cian, el derecho Magenta y el centro alterna ambos colores.',
    counter: 'Golpéala en la zona de impacto con la mano del mismo color.',
  },
  {
    id: 'cross',
    title: 'Esfera Cruce',
    accentBorder: 'border-fuchsia-400/45',
    icon: <CrossSphereIcon className="h-14 w-14 shrink-0" />,
    costBadge: `${ATTACK_COSTS.cross} E`,
    damageBadge: `-${ATTACK_DAMAGE.sphere} Escudo`,
    damageTone: 'warn',
    cooldownBadge: `${formatSecondsEs(COOLDOWNS_MS.cell)} celda`,
    description:
      'Lleva una X blanca frontal y aparece con el color invertido respecto al lado del túnel para forzar el cruce.',
    counter: 'Cruza los brazos en VR o cambia de mano/clic al color opuesto del carril.',
  },
  {
    id: 'bomb',
    title: 'Esfera Bomba',
    accentBorder: 'border-rose-500/50',
    icon: <BombSphereIcon className="h-14 w-14 shrink-0" />,
    costBadge: `${ATTACK_COSTS.bomb} E`,
    damageBadge: `-${ATTACK_DAMAGE.bomb} Escudo`,
    damageTone: 'danger',
    cooldownBadge: `${formatSecondsEs(COOLDOWNS_MS.bomb)}`,
    description:
      'Núcleo oscuro con pinchos rojos y anillo de peligro giratorio. Explota al instante si intentas golpearla.',
    counter: 'NO la toques ni hagas clic sobre ella: déjala pasar sin golpear.',
  },
  {
    id: 'feint',
    title: 'Esfera Finta',
    accentBorder: 'border-violet-400/50',
    icon: <FeintSphereIcon className="h-14 w-14 shrink-0" />,
    costBadge: `${ATTACK_COSTS.feint} E`,
    damageBadge: `-${ATTACK_DAMAGE.sphere} Escudo`,
    damageTone: 'warn',
    cooldownBadge: `${formatSecondsEs(COOLDOWNS_MS.feint)}`,
    description:
      'A mitad del túnel emite un destello eléctrico y cambia de carril lateral o invierte su color.',
    counter: 'Espera al destello de mitad de recorrido antes de comprometer la mano.',
  },
  {
    id: 'golden',
    title: 'Esfera Dorada (EMP)',
    accentBorder: 'border-amber-400/55',
    icon: <GoldenEmpIcon className="h-14 w-14 shrink-0" />,
    costBadge: `Combo x${EMP_COMBO_INTERVAL}`,
    damageBadge: `EMP -${EMP_ENERGY_DRAIN} E`,
    damageTone: 'emp',
    cooldownBadge: 'Automática',
    description:
      `Aparece sola cada ${EMP_COMBO_INTERVAL} aciertos seguidos. Si la devuelves, sabotea al Director bloqueando ${EMP_LOCK_CELL_COUNT} celdas durante ${formatSecondsEs(EMP_LOCK_DURATION_MS)}.`,
    counter: `Golpéala con cualquier mano (en VR requiere impulso fuerte >${formatEs(EMP_HIT_MIN_SPEED, 1)} m/s).`,
  },
  {
    id: 'wall_side',
    title: 'Muro Lateral (Izq. / Der.)',
    accentBorder: 'border-amber-400/45',
    icon: <SideWallIcon className="h-14 w-14 shrink-0" />,
    costBadge: `${ATTACK_COSTS.wall_left} E`,
    damageBadge: `-${ATTACK_DAMAGE.wall} Escudo`,
    damageTone: 'danger',
    cooldownBadge: `${formatSecondsEs(COOLDOWNS_MS.wallGlobal)} muros`,
    description:
      'Barrera láser vertical que bloquea toda la altura del lado izquierdo o derecho. Comparte cooldown global con todos los muros.',
    counter: 'Inclínate o desplázate hacia el lado contrario antes de que te alcance.',
  },
  {
    id: 'wall_ceiling',
    title: 'Muro Techo',
    accentBorder: 'border-amber-400/55',
    icon: <CeilingWallIcon className="h-14 w-14 shrink-0" />,
    costBadge: `${ATTACK_COSTS.wall_ceiling} E`,
    damageBadge: `-${ATTACK_DAMAGE.wall} Escudo`,
    damageTone: 'danger',
    cooldownBadge: `${formatSecondsEs(COOLDOWNS_MS.wallGlobal)} muros`,
    description:
      'Barrera láser horizontal que cubre las 3 columnas superiores a la altura de la cabeza. Comparte cooldown global de muros.',
    counter: 'Agáchate de forma física en VR o mantén pulsado el botón/tecla de agachar.',
  },
];

const PHASE_ORDER: readonly PhaseNumber[] = [1, 2, 3];

export function HelpModal({
  isOpen,
  onClose,
  currentRole,
  isPausedPractice = false,
  isXrPresenting = false,
}: HelpModalProps) {
  const [activeTab, setActiveTab] = useState<HelpTab>('mechanics');
  const [selectedRole, setSelectedRole] = useState<PlayerRole>(currentRole ?? 'vr');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedRole(currentRole ?? 'vr');
    }
  }, [isOpen, currentRole]);

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [activeTab, selectedRole, isOpen]);

  useEffect(() => {
    if (!isOpen || isXrPresenting) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isXrPresenting, onClose]);

  if (!isOpen || isXrPresenting || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-2 sm:p-4 backdrop-blur-md"
    >
      <div className="hud-bevel flex max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden border border-cyan-400/45 bg-slate-950/95 text-slate-100 shadow-[0_0_50px_rgba(34,211,238,0.22)]">
        {/* Fixed Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800/90 bg-slate-900/80 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="help-modal-title"
                className="text-base sm:text-lg font-black uppercase tracking-wider text-white"
              >
                Cómo jugar
              </h2>
              {isPausedPractice && (
                <span className="rounded-full border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-200">
                  Práctica en pausa
                </span>
              )}
            </div>
            <p className="text-[11px] sm:text-xs text-slate-300">
              Guía rápida de reglas, controles y ataques · Neon Director
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ayuda"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-base font-black text-slate-200 transition hover:border-cyan-400/60 hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </header>

        {/* Fixed Tab Navigation */}
        <nav
          role="tablist"
          aria-label="Secciones de ayuda"
          className="grid shrink-0 grid-cols-3 gap-1.5 border-b border-slate-800/90 bg-slate-950/95 px-3 py-2 sm:px-5"
        >
          {(
            [
              { id: 'mechanics', label: 'Mecánica' },
              { id: 'controls', label: 'Roles y Controles' },
              { id: 'catalog', label: 'Objetos y Ataques' },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`hud-bevel-sm border px-2 py-2 text-[11px] sm:text-xs font-extrabold uppercase tracking-wide transition cursor-pointer ${
                  active
                    ? 'border-cyan-300/80 bg-cyan-500/20 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.28)]'
                    : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Scrollable Content */}
        <div
          ref={scrollContainerRef}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4 sm:px-5 space-y-4"
        >
          {activeTab === 'mechanics' && (
            <div className="space-y-4">
              {/* General Concept */}
              <section className="rounded-xl border border-cyan-500/35 bg-slate-900/75 p-3.5 sm:p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-black uppercase tracking-widest text-cyan-300">
                    Duelo asimétrico · {MATCH_DURATION_SEC} segundos
                  </h3>
                  <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-200">
                    1 vs 1 en tiempo real
                  </span>
                </div>
                <p className="text-xs sm:text-sm leading-relaxed text-slate-200">
                  El <strong className="text-cyan-300">Defensor</strong> resiste las oleadas dentro
                  del túnel neón (en VR, PC o móvil), mientras el{' '}
                  <strong className="text-fuchsia-300">Director</strong> gestiona su energía desde
                  su consola táctica para combinar ataques y romper su escudo.
                </p>
              </section>

              {/* Win Conditions */}
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-cyan-400/40 bg-cyan-950/25 p-3.5 space-y-1.5">
                  <div className="text-[11px] font-black uppercase tracking-widest text-cyan-300">
                    Victoria del Defensor
                  </div>
                  <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">
                    Llega a <span className="font-mono font-bold text-cyan-200">0:00</span> con al
                    menos <strong className="text-white">1 bloque</strong> de escudo (empieza con{' '}
                    <span className="font-mono font-bold text-cyan-200">
                      {INITIAL_SHIELD}/{MAX_SHIELD}
                    </span>
                    ).
                  </p>
                </div>

                <div className="rounded-xl border border-fuchsia-400/40 bg-fuchsia-950/25 p-3.5 space-y-1.5">
                  <div className="text-[11px] font-black uppercase tracking-widest text-fuchsia-300">
                    Victoria del Director
                  </div>
                  <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">
                    Reduce el escudo del Defensor a{' '}
                    <span className="font-mono font-bold text-rose-300">0</span> antes de que el
                    reloj llegue a cero.
                  </p>
                </div>
              </section>

              {/* Calibration & Telegraph */}
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 space-y-1">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
                    Calibración inicial ({CALIBRATION_DURATION_SEC} s)
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    Al pulsar <em>¡Listo!</em> hay una cuenta atrás de{' '}
                    <span className="font-mono font-bold">{CALIBRATION_DURATION_SEC} s</span> para
                    fijar la altura neutra del Defensor antes de la primera oleada.
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 space-y-1">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
                    Aviso previo ({formatEs(TELEGRAPH_DURATION_SEC, 2)} s)
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    Cada ataque ilumina el carril del túnel durante{' '}
                    <span className="font-mono font-bold">
                      {formatEs(TELEGRAPH_DURATION_SEC, 2)} s
                    </span>{' '}
                    antes de lanzarse, dando margen de lectura al Defensor.
                  </p>
                </div>
              </section>

              {/* Progressive Phases Table */}
              <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-3.5 sm:p-4 space-y-2.5">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200">
                  Fases progresivas
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                        <th className="pb-2 pr-3 font-bold">Fase</th>
                        <th className="pb-2 pr-3 font-bold">Tiempo</th>
                        <th className="pb-2 pr-3 font-bold">Velocidad túnel</th>
                        <th className="pb-2 font-bold">Regen. energía</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {PHASE_ORDER.map((phaseNum) => {
                        const cfg = PHASES[phaseNum];
                        const win = PHASE_TIME_WINDOWS_SEC[phaseNum];
                        const badgeClass =
                          phaseNum === 3
                            ? 'bg-rose-500/20 text-rose-300 border-rose-400/40'
                            : phaseNum === 2
                              ? 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-400/40'
                              : 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40';
                        return (
                          <tr key={phaseNum}>
                            <td className="py-2 pr-3">
                              <span
                                className={`inline-block rounded border px-2 py-0.5 text-[11px] font-black ${badgeClass}`}
                              >
                                {cfg.label}
                              </span>
                            </td>
                            <td className="py-2 pr-3 font-mono font-bold text-slate-200">
                              {win.startSec}–{win.endSec} s
                            </td>
                            <td className="py-2 pr-3 font-mono font-bold text-cyan-200">
                              {formatEs(cfg.speedMps, 1)} m/s
                            </td>
                            <td className="py-2 font-mono font-bold text-emerald-300">
                              +{formatEs(cfg.regenPerSec, 1)} E/s
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Defender Combo Rewards */}
              <section className="rounded-xl border border-amber-400/40 bg-amber-950/20 p-3.5 sm:p-4 space-y-2.5">
                <h3 className="text-xs font-black uppercase tracking-widest text-amber-300">
                  Recompensas de combo del Defensor
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="rounded-lg border border-amber-400/35 bg-slate-950/75 p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-amber-300">
                        {EMP_COMBO_INTERVAL} aciertos seguidos
                      </span>
                      <span className="rounded bg-amber-400/20 px-1.5 py-0.5 font-mono text-[10px] font-black text-amber-200">
                        EMP
                      </span>
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed">
                      Aparece una <strong>Esfera Dorada</strong>. Al devolverla, lanza un{' '}
                      <strong>EMP</strong> al Director:{' '}
                      <span className="font-mono font-bold text-amber-200">
                        -{EMP_ENERGY_DRAIN} E
                      </span>{' '}
                      y{' '}
                      <span className="font-mono font-bold text-amber-200">
                        {EMP_LOCK_CELL_COUNT} celdas bloqueadas
                      </span>{' '}
                      durante {formatSecondsEs(EMP_LOCK_DURATION_MS)} (desbloqueables tocando{' '}
                      {EMP_TAPS_TO_UNLOCK} veces cada celda).
                    </p>
                  </div>

                  <div className="rounded-lg border border-emerald-400/35 bg-slate-950/75 p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-emerald-300">
                        {HEAL_COMBO_INTERVAL} aciertos seguidos
                      </span>
                      <span className="rounded bg-emerald-400/20 px-1.5 py-0.5 font-mono text-[10px] font-black text-emerald-200">
                        +1 ESCUDO
                      </span>
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed">
                      Recupera automáticamente{' '}
                      <strong className="text-emerald-300">+1 bloque de escudo</strong> (hasta el
                      máximo de {MAX_SHIELD}). Recibir daño reinicia la racha de combo a{' '}
                      <span className="font-mono font-bold">0</span>.
                    </p>
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'controls' && (
            <div className="space-y-4">
              {/* Role Selector */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedRole('vr')}
                  className={`hud-bevel-sm flex items-center justify-center gap-2 border px-3 py-2.5 text-xs sm:text-sm font-black uppercase tracking-wide transition cursor-pointer ${
                    selectedRole === 'vr'
                      ? 'border-cyan-300 bg-cyan-500/20 text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.3)]'
                      : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:text-white'
                  }`}
                >
                  <span>Defensor</span>
                  {currentRole === 'vr' && (
                    <span className="rounded bg-cyan-400 px-1.5 py-0.5 text-[9px] font-black text-slate-950">
                      TU ROL
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedRole('director')}
                  className={`hud-bevel-sm flex items-center justify-center gap-2 border px-3 py-2.5 text-xs sm:text-sm font-black uppercase tracking-wide transition cursor-pointer ${
                    selectedRole === 'director'
                      ? 'border-fuchsia-300 bg-fuchsia-500/20 text-fuchsia-100 shadow-[0_0_16px_rgba(232,121,249,0.3)]'
                      : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:text-white'
                  }`}
                >
                  <span>Director</span>
                  {currentRole === 'director' && (
                    <span className="rounded bg-fuchsia-400 px-1.5 py-0.5 text-[9px] font-black text-slate-950">
                      TU ROL
                    </span>
                  )}
                </button>
              </div>

              {selectedRole === 'vr' ? (
                <div className="space-y-3">
                  <div className="rounded-xl border border-cyan-400/40 bg-slate-900/75 p-3.5 space-y-1.5">
                    <h3 className="text-xs font-black uppercase tracking-widest text-cyan-300">
                      Objetivo del Defensor
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                      Golpea las esferas del color correcto con la mano correspondiente: izquierda{' '}
                      <strong className="text-cyan-300">Cian</strong> y derecha{' '}
                      <strong className="text-fuchsia-300">Magenta</strong>. Deja pasar las{' '}
                      <strong className="text-rose-300">Bombas</strong> sin tocarlas y esquiva los{' '}
                      <strong className="text-amber-300">Muros</strong> con la cabeza o el cuerpo.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3">
                    {/* VR */}
                    <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-purple-300">
                          Gafas VR (Meta Quest 3S)
                        </span>
                        <span className="rounded border border-purple-400/40 bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-200">
                          WebXR 6DoF
                        </span>
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-200">
                        <li>
                          • <strong>Golpeo:</strong> puñetazo con mando Touch Plus según color
                          (izquierdo Cian, derecho Magenta) superando{' '}
                          <span className="font-mono font-bold">
                            {formatEs(NORMAL_HIT_MIN_SPEED, 1)} m/s
                          </span>{' '}
                          (<span className="font-mono font-bold">
                            &gt;{formatEs(EMP_HIT_MIN_SPEED, 1)} m/s
                          </span>{' '}
                          para devolver la Esfera Dorada EMP).
                        </li>
                        <li>
                          • <strong>Esquiva física:</strong> inclina el cuerpo a los lados o
                          agáchate físicamente bajo los muros.
                        </li>
                        <li>
                          • <strong>Sala de espera:</strong> pulsa el gatillo para marcar{' '}
                          <em>¡Listo!</em> dentro del visor.
                        </li>
                      </ul>
                    </div>

                    {/* Desktop */}
                    <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-cyan-300">
                          Escritorio (PC)
                        </span>
                        <span className="rounded border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                          Ratón + Teclado
                        </span>
                      </div>
                      <div className="space-y-2 text-xs text-slate-200">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-cyan-300">Mano Cian:</span>
                          <Kbd>Clic Izq</Kbd>
                          <span className="text-slate-400 mx-1">·</span>
                          <span className="font-bold text-fuchsia-300">Mano Magenta:</span>
                          <Kbd>Clic Der</Kbd>
                          <span className="text-slate-300">(cuando la esfera entra en la zona de golpeo)</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-amber-300">Esquivar:</span>
                          <Kbd>A</Kbd> / <Kbd>←</Kbd> <span>izq.</span>
                          <span className="text-slate-500">·</span>
                          <Kbd>D</Kbd> / <Kbd>→</Kbd> <span>der.</span>
                          <span className="text-slate-500">·</span>
                          <Kbd>S</Kbd> / <Kbd>↓</Kbd> / <Kbd>Ctrl</Kbd> / <Kbd>Espacio</Kbd>{' '}
                          <span>agachar</span>
                        </div>
                      </div>
                    </div>

                    {/* Mobile Touch */}
                    <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-emerald-300">
                          Móvil táctil
                        </span>
                        <span className="rounded border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                          Multi-touch
                        </span>
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-200">
                        <li>
                          • <strong>Selector inferior de mano:</strong> alterna entre{' '}
                          <span className="font-bold text-cyan-300">CIAN</span> y{' '}
                          <span className="font-bold text-fuchsia-300">MAGENTA</span> y toca
                          directamente la esfera cuando entre en la zona neón de golpeo.
                        </li>
                        <li>
                          • <strong>Botones inferiores de esquiva:</strong> mantén pulsado{' '}
                          <Kbd>← IZQ</Kbd>, <Kbd>↓ AGACHAR</Kbd> o <Kbd>DER →</Kbd> (puedes
                          esquivar y golpear a la vez gracias al soporte multi-touch).
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-xl border border-fuchsia-400/40 bg-slate-900/75 p-3.5 space-y-1.5">
                    <h3 className="text-xs font-black uppercase tracking-widest text-fuchsia-300">
                      Objetivo del Director
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                      Administra tu energía (empiezas con{' '}
                      <span className="font-mono font-bold text-cyan-200">{INITIAL_ENERGY} E</span>,
                      máximo{' '}
                      <span className="font-mono font-bold text-cyan-200">{MAX_ENERGY} E</span>),
                      vigila la <strong>silueta en vivo de la cabeza del Defensor</strong> sobre la
                      cuadrícula <span className="font-mono font-bold">3×3</span> ({VR_TELEMETRY_HZ}{' '}
                      Hz) y combina esferas, bombas y muros para forzar errores.
                    </p>
                  </div>

                  {/* Ammo Dock & EMP Recovery */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-1.5">
                      <div className="text-xs font-black uppercase tracking-wider text-cyan-300">
                        Dock de munición
                      </div>
                      <p className="text-xs text-slate-200 leading-relaxed">
                        <strong>Un toque</strong> arma el tipo elegido solo para el siguiente
                        disparo (luego vuelve a <em>Normal</em>). <strong>Doble toque</strong> lo
                        deja <strong>FIJADO</strong> hasta que selecciones otro.
                      </p>
                    </div>

                    <div className="rounded-xl border border-amber-400/40 bg-amber-950/20 p-3.5 space-y-1.5">
                      <div className="text-xs font-black uppercase tracking-wider text-amber-300">
                        Limpiar bloqueo EMP
                      </div>
                      <p className="text-xs text-slate-200 leading-relaxed">
                        Si recibes un EMP, cada celda bloqueada muestra un contador.{' '}
                        <strong>Tócala {EMP_TAPS_TO_UNLOCK} veces rápido</strong> (o pulsa su tecla{' '}
                        {EMP_TAPS_TO_UNLOCK} veces) para reactivarla antes de los{' '}
                        {formatSecondsEs(EMP_LOCK_DURATION_MS)}.
                      </p>
                    </div>
                  </div>

                  {/* Director Touch & Keyboard Controls */}
                  <div className="grid grid-cols-1 gap-3">
                    <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-fuchsia-300">
                          Móvil táctil
                        </span>
                        <span className="rounded border border-fuchsia-400/40 bg-fuchsia-500/15 px-2 py-0.5 text-[10px] font-bold text-fuchsia-200">
                          Consola táctica
                        </span>
                      </div>
                      <ul className="space-y-1 text-xs text-slate-200">
                        <li>
                          • <strong>Cuadrícula 3×3 central:</strong> toca cualquier celda (
                          <span className="font-mono">IZQ / CTR / DER</span>) para lanzar la esfera
                          seleccionada.
                        </li>
                        <li>
                          • <strong>Botones exteriores de muro:</strong> toca{' '}
                          <strong>Muro Techo</strong> arriba o <strong>Muro Izq / Der</strong> a
                          los lados.
                        </li>
                      </ul>
                    </div>

                    <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-cyan-300">
                          Escritorio (PC)
                        </span>
                        <span className="rounded border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                          Atajos de teclado
                        </span>
                      </div>
                      <div className="space-y-2 text-xs text-slate-200">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-fuchsia-300">Munición:</span>
                          <Kbd>1</Kbd> Normal · <Kbd>2</Kbd> Cruce · <Kbd>3</Kbd> Bomba ·{' '}
                          <Kbd>4</Kbd> Finta
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-cyan-300">Celdas 3×3:</span>
                          <Kbd>Q</Kbd>
                          <Kbd>W</Kbd>
                          <Kbd>E</Kbd>
                          <span className="text-slate-500">/</span>
                          <Kbd>A</Kbd>
                          <Kbd>S</Kbd>
                          <Kbd>D</Kbd>
                          <span className="text-slate-500">/</span>
                          <Kbd>Z</Kbd>
                          <Kbd>X</Kbd>
                          <Kbd>C</Kbd>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-amber-300">Muros:</span>
                          <Kbd>↑</Kbd> Techo · <Kbd>←</Kbd> Izq. · <Kbd>→</Kbd> Der.
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'catalog' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {CATALOG_ENTRIES.map((item) => {
                const dmgClass =
                  item.damageTone === 'danger'
                    ? 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                    : item.damageTone === 'emp'
                      ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                      : 'border-fuchsia-400/45 bg-fuchsia-500/15 text-fuchsia-200';
                return (
                  <article
                    key={item.id}
                    className={`rounded-xl border ${item.accentBorder} bg-slate-900/80 p-3.5 flex flex-col gap-2.5`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="rounded-lg border border-slate-800 bg-slate-950/90 p-1.5">
                        {item.icon}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <h3 className="text-sm font-black tracking-wide text-white leading-tight">
                          {item.title}
                        </h3>
                        <div className="flex flex-wrap gap-1.5">
                          <span className="rounded border border-cyan-400/45 bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-cyan-200">
                            {item.costBadge}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-extrabold ${dmgClass}`}
                          >
                            {item.damageBadge}
                          </span>
                          <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-300">
                            CD {item.cooldownBadge}
                          </span>
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-slate-200 leading-relaxed">{item.description}</p>

                    <div className="mt-auto rounded-lg border border-slate-800 bg-slate-950/75 px-2.5 py-1.5 text-[11px] text-cyan-200">
                      <strong className="text-cyan-300">Cómo responder:</strong> {item.counter}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Fixed Footer */}
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-800/90 bg-slate-900/80 px-4 py-2.5 sm:px-5">
          <span className="text-[11px] text-slate-400">
            {isPausedPractice
              ? 'La simulación se reanudará al cerrar.'
              : 'Pulsa ESC o toca fuera para volver.'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="hud-bevel-sm border border-cyan-400/65 bg-cyan-500/20 px-4 py-1.5 text-xs font-black uppercase tracking-wider text-cyan-100 transition hover:bg-cyan-500/30 active:scale-[0.98] cursor-pointer"
          >
            Entendido
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
