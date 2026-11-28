import { useEffect, useRef, useState } from 'react';
import { synthAudio } from '../audio/synthAudio';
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
import { VrGameEngine } from '../vr/vrEngine';
import { MatchEndModal } from './MatchEndModal';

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
  onTelemetry: (payload: VrTelemetryPayload) => void;
  onStateUpdate: (payload: VrStateUpdatePayload) => void;
  onEmpTriggered: (payload: EmpTriggeredPayload) => void;
  onLocalMatchEnd: (payload: MatchEndPayload) => void;
  onRequestRematch: (mode: RematchMode) => void;
  onExit: () => void;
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
  onTelemetry,
  onStateUpdate,
  onEmpTriggered,
  onLocalMatchEnd,
  onRequestRematch,
  onExit,
}: VrViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<VrGameEngine | null>(null);

  const [vrSupported, setVrSupported] = useState(false);
  const [xrActive, setXrActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showControlsHelp, setShowControlsHelp] = useState(true);

  const callbacksRef = useRef({
    onTelemetry,
    onStateUpdate,
    onEmpTriggered,
    onLocalMatchEnd,
    onToggleReady,
  });
  callbacksRef.current = {
    onTelemetry,
    onStateUpdate,
    onEmpTriggered,
    onLocalMatchEnd,
    onToggleReady,
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const engine = new VrGameEngine(container, {
      onTelemetry: (payload) => callbacksRef.current.onTelemetry(payload),
      onStateUpdate: (payload) => callbacksRef.current.onStateUpdate(payload),
      onEmpTriggered: (payload) => callbacksRef.current.onEmpTriggered(payload),
      onMatchEnd: (payload) => callbacksRef.current.onLocalMatchEnd(payload),
      onVrTriggerReady: () => callbacksRef.current.onToggleReady(),
      onXrSessionChange: (active) => setXrActive(active),
    });

    engineRef.current = engine;
    void engine.checkVrSupport().then(setVrSupported);

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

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

  const handleEnterVr = async () => {
    synthAudio.unlock();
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

  const handleToggleMute = () => {
    setMuted(synthAudio.toggleMute());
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

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#05030e] text-slate-100 select-none">
      <div ref={containerRef} className="h-full w-full" />

      {/* Top translucent overlay bar */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          {mode === 'multiplayer' ? (
            <div className="flex items-center gap-2 rounded-xl border border-cyan-400/40 bg-slate-950/80 px-3 py-2 backdrop-blur">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Sala
              </span>
              <span className="font-mono text-2xl font-black tracking-[0.2em] text-cyan-300">
                {roomCode}
              </span>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="ml-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-xs font-bold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
              >
                {copied ? 'Copiado ✓' : 'Copiar enlace'}
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-amber-400/40 bg-slate-950/80 px-3 py-2 text-xs font-extrabold uppercase tracking-wider text-amber-300 backdrop-blur">
              Modo Práctica · Solo VR
            </div>
          )}

          {mode === 'multiplayer' && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs font-bold backdrop-blur ${
                peerConnected
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-amber-400/40 bg-amber-500/15 text-amber-200'
              }`}
            >
              {peerConnected ? 'Director conectado' : 'Esperando al Director móvil...'}
            </div>
          )}
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          {status === 'waiting' && (
            <button
              type="button"
              onClick={() => {
                synthAudio.unlock();
                onToggleReady();
              }}
              disabled={mode === 'multiplayer' && !peerConnected}
              className={`rounded-xl px-4 py-2 text-sm font-extrabold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                localReady
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-lg shadow-cyan-500/30'
              }`}
            >
              {localReady ? 'Listo ✓' : '¡Listo!'}
            </button>
          )}

          {vrSupported ? (
            <button
              type="button"
              onClick={() => void handleEnterVr()}
              className="rounded-xl border border-fuchsia-400/60 bg-fuchsia-600/80 px-3.5 py-2 text-xs font-extrabold uppercase tracking-wider text-white shadow-lg shadow-fuchsia-500/25 cursor-pointer"
            >
              {xrActive ? 'Salir de VR' : 'Entrar en VR'}
            </button>
          ) : (
            <span className="rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs font-semibold text-slate-300 backdrop-blur">
              Modo Escritorio
            </span>
          )}

          <button
            type="button"
            onClick={handleToggleMute}
            className="rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            {muted ? 'Sonido: OFF' : 'Sonido: ON'}
          </button>

          <button
            type="button"
            onClick={onExit}
            className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
          >
            Salir
          </button>
        </div>
      </div>

      {/* Desktop fallback control legend */}
      {!xrActive && (
        <div className="pointer-events-none fixed inset-x-0 bottom-3 z-20 flex justify-center px-3">
          <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2 text-[11px] text-slate-300 backdrop-blur">
            {showControlsHelp ? (
              <span>
                <strong className="text-cyan-300">Clic Izq:</strong> Mano Cian ·{' '}
                <strong className="text-fuchsia-300">Clic Der:</strong> Mano Magenta ·{' '}
                <strong className="text-amber-300">Espacio:</strong> Golpe doble (EMP) ·{' '}
                <strong>A / D:</strong> Esquivar · <strong>S:</strong> Agacharse
              </span>
            ) : (
              <span>Controles de escritorio ocultos</span>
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
