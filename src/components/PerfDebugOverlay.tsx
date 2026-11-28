import type { RenderPerfStats } from '../vr/vrEngine';

export function isDebugQueryEnabled(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return new URLSearchParams(window.location.search).get('debug') === '1';
}

interface PerfDebugOverlayProps {
  stats: RenderPerfStats | null;
}

export function PerfDebugOverlay({ stats }: PerfDebugOverlayProps) {
  if (!stats) {
    return null;
  }

  const healthyFps = stats.fps >= 68;
  const healthyCalls = stats.drawCalls < 80;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed bottom-2 left-2 z-40 flex items-center gap-2 rounded-md border border-cyan-400/35 bg-slate-950/80 px-2.5 py-1 font-mono text-[10px] font-bold tracking-wider text-slate-200 backdrop-blur"
    >
      <span className={healthyFps ? 'text-emerald-300' : 'text-amber-300'}>
        {stats.fps} FPS
      </span>
      <span className="text-slate-600">|</span>
      <span className={healthyCalls ? 'text-cyan-300' : 'text-rose-300'}>
        {stats.drawCalls} DC
      </span>
      <span className="text-slate-600 hidden sm:inline">|</span>
      <span className="text-slate-400 hidden sm:inline">
        {stats.triangles} TRI
      </span>
    </div>
  );
}
