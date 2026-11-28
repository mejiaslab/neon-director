import { formatClock } from '../game/rules';
import type { GameMode, MatchStats, MatchWinner, PlayerRole, RematchMode } from '../game/types';

interface MatchEndModalProps {
  mode: GameMode;
  role: PlayerRole;
  winner: MatchWinner;
  stats: MatchStats;
  localRematchMode: RematchMode | null;
  remoteRematchMode: RematchMode | null;
  onRequestRematch: (mode: RematchMode) => void;
  onExit: () => void;
}

export function MatchEndModal({
  mode,
  role,
  winner,
  stats,
  localRematchMode,
  remoteRematchMode,
  onRequestRematch,
  onExit,
}: MatchEndModalProps) {
  const isWinner = winner === role;
  const headline =
    winner === 'vr'
      ? '¡Victoria del Defensor VR!'
      : '¡Victoria del Director de Oleadas!';

  const subtext = isWinner
    ? 'Has dominado el túnel neón.'
    : 'Tu rival se llevó esta ronda. ¿Listo para la revancha?';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md">
      <div className="w-full max-w-md rounded-2xl border border-cyan-400/40 bg-slate-900/95 p-6 text-slate-100 shadow-[0_0_50px_rgba(34,211,238,0.22)] space-y-5">
        <div className="text-center space-y-1.5">
          <span
            className={`inline-block rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-widest ${
              isWinner
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                : 'bg-rose-500/20 text-rose-300 border border-rose-400/40'
            }`}
          >
            {isWinner ? 'Victoria' : 'Derrota'}
          </span>
          <h2 className="text-2xl font-black tracking-tight text-white">
            {headline}
          </h2>
          <p className="text-xs text-slate-300">{subtext}</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-center">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Tiempo sobrevivido
            </div>
            <div className="mt-1 font-mono text-xl font-black text-cyan-300">
              {formatClock(stats.survivedSec)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-center">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Precisión
            </div>
            <div className="mt-1 font-mono text-xl font-black text-fuchsia-300">
              {stats.accuracy}%
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-center">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Combo máximo
            </div>
            <div className="mt-1 font-mono text-xl font-black text-amber-300">
              x{stats.maxCombo}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-center">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Contraataques EMP
            </div>
            <div className="mt-1 font-mono text-xl font-black text-yellow-300">
              {stats.empCount}
            </div>
          </div>
        </div>

        {mode === 'multiplayer' && (localRematchMode || remoteRematchMode) && (
          <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-center text-xs text-amber-200">
            {localRematchMode
              ? 'Esperando confirmación del otro jugador...'
              : remoteRematchMode === 'swap_roles'
                ? 'Tu rival propone cambiar papeles para la revancha.'
                : 'Tu rival está listo para una revancha rápida.'}
          </div>
        )}

        <div className="space-y-2.5">
          {mode === 'practice' ? (
            <button
              type="button"
              onClick={() => onRequestRematch('same_roles')}
              className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-cyan-500/20 active:scale-[0.98] cursor-pointer"
            >
              Jugar otra vez
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onRequestRematch('same_roles')}
                className={`w-full rounded-xl py-3.5 text-sm font-extrabold text-white transition active:scale-[0.98] cursor-pointer ${
                  localRematchMode === 'same_roles'
                    ? 'bg-emerald-600'
                    : 'bg-gradient-to-r from-cyan-500 to-blue-600 shadow-lg shadow-cyan-500/20'
                }`}
              >
                {localRematchMode === 'same_roles' ? 'Revancha solicitada ✓' : 'Revancha rápida'}
              </button>
              <button
                type="button"
                onClick={() => onRequestRematch('swap_roles')}
                className={`w-full rounded-xl border py-3 text-sm font-bold transition active:scale-[0.98] cursor-pointer ${
                  localRematchMode === 'swap_roles'
                    ? 'border-fuchsia-400 bg-fuchsia-600 text-white'
                    : 'border-fuchsia-500/50 bg-fuchsia-500/15 text-fuchsia-200 hover:bg-fuchsia-500/25'
                }`}
              >
                {localRematchMode === 'swap_roles' ? 'Cambio de papeles solicitado ✓' : 'Cambiar papeles'}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onExit}
            className="w-full rounded-xl border border-slate-700 bg-slate-800/70 py-3 text-xs font-bold uppercase tracking-wider text-slate-300 hover:bg-slate-800 active:scale-[0.98] cursor-pointer"
          >
            Salir al inicio
          </button>
        </div>
      </div>
    </div>
  );
}
