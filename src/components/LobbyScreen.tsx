import { useEffect, useMemo, useState } from 'react';
import { synthAudio } from '../audio/synthAudio';
import { ROOM_CODE_LENGTH } from '../game/constants';
import { sanitizeRoomCode } from '../game/rules';
import type { RenderPerfStats } from '../vr/vrEngine';
import { AudioModeButton } from './AudioModeButton';
import { HelpModal } from './HelpModal';
import { LobbyTunnelBackdrop } from './LobbyTunnelBackdrop';
import { isDebugQueryEnabled, PerfDebugOverlay } from './PerfDebugOverlay';

interface LobbyScreenProps {
  initialRoomCode: string;
  supabaseReady: boolean;
  connecting: boolean;
  errorMessage: string | null;
  onCreateVrRoom: () => void;
  onJoinDirectorRoom: (code: string) => void;
  onStartPractice: () => void;
}

export function LobbyScreen({
  initialRoomCode,
  supabaseReady,
  connecting,
  errorMessage,
  onCreateVrRoom,
  onJoinDirectorRoom,
  onStartPractice,
}: LobbyScreenProps) {
  const [roomInput, setRoomInput] = useState<string>(() => sanitizeRoomCode(initialRoomCode));
  const debugEnabled = useMemo(() => isDebugQueryEnabled(), []);
  const [perfStats, setPerfStats] = useState<RenderPerfStats | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    synthAudio.setMusicPhase(1);
    synthAudio.setMusicState('ambient');
    return () => {
      synthAudio.setMusicState('stopped');
    };
  }, []);

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    synthAudio.unlock();
    if (roomInput.length === ROOM_CODE_LENGTH && !connecting) {
      onJoinDirectorRoom(roomInput);
    }
  };

  return (
    <div
      onPointerDown={() => synthAudio.unlock()}
      className="relative min-h-[100dvh] w-full overflow-x-hidden bg-[#05030e] text-slate-100 flex flex-col items-center justify-center px-4 py-8"
    >
      <LobbyTunnelBackdrop debugEnabled={debugEnabled} onPerfStats={setPerfStats} />

      {/* Subtle vignette & scanline texture over the 3D tunnel */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(circle_at_center,transparent_25%,rgba(5,3,14,0.72)_100%)]"
      />
      <div aria-hidden="true" className="hud-scanlines pointer-events-none fixed inset-0 z-0" />

      <div className="fixed right-3 top-3 z-20 sm:right-5 sm:top-4">
        <AudioModeButton />
      </div>

      <div className="relative z-10 w-full max-w-md space-y-5">
        <header className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/50 bg-slate-950/60 px-3.5 py-1 text-[11px] font-black tracking-[0.2em] uppercase text-cyan-300 shadow-[0_0_16px_rgba(34,211,238,0.25)] backdrop-blur-md">
            VR · PC · Móvil
          </div>
          <h1 className="text-4xl sm:text-5xl font-black italic tracking-tight bg-gradient-to-r from-cyan-300 via-fuchsia-400 to-amber-300 bg-clip-text text-transparent drop-shadow-[0_0_24px_rgba(34,211,238,0.45)]">
            NEON DIRECTOR
          </h1>
          <p className="text-xs sm:text-sm font-medium text-slate-200 drop-shadow">
            Modo <span className="font-bold text-fuchsia-300">Director de Oleadas</span> · 90 segundos de pura adrenalina
          </p>
        </header>

        {!supabaseReady && (
          <div className="rounded-xl border border-amber-400/55 bg-slate-950/75 px-4 py-3 text-xs text-amber-200 backdrop-blur-md">
            Configuración de Supabase Realtime no detectada (<code className="font-mono">VITE_SUPABASE_URL</code> / <code className="font-mono">VITE_SUPABASE_ANON_KEY</code>). Puedes probar el <strong>Modo Práctica</strong> sin conexión.
          </div>
        )}

        {errorMessage && (
          <div className="rounded-xl border border-rose-500/65 bg-slate-950/80 px-4 py-3 text-sm text-rose-200 backdrop-blur-md">
            {errorMessage}
          </div>
        )}

        <div className="hud-bevel space-y-4 border border-cyan-400/35 bg-slate-950/60 p-5 shadow-[0_0_45px_rgba(34,211,238,0.18),inset_0_0_24px_rgba(15,23,42,0.7)] backdrop-blur-md">
          <button
            type="button"
            disabled={!supabaseReady || connecting}
            onClick={() => {
              synthAudio.unlock();
              onCreateVrRoom();
            }}
            className="hud-bevel-sm w-full border border-cyan-300/60 bg-gradient-to-r from-cyan-500/90 to-blue-600/90 px-5 py-4 text-left shadow-[0_0_22px_rgba(34,211,238,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          >
            <div className="text-base font-black tracking-wide uppercase text-white">
              Crear sala (Defensor)
            </div>
            <div className="text-xs text-cyan-100/95 mt-0.5">
              Genera un código de 4 letras y juega como Defensor en VR, PC o móvil
            </div>
          </button>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-700/70" />
            <span className="mx-3 text-[11px] font-bold uppercase tracking-widest text-slate-400">
              o únete a una sala
            </span>
            <div className="flex-grow border-t border-slate-700/70" />
          </div>

          <form onSubmit={handleJoinSubmit} className="space-y-2.5">
            <label
              htmlFor="room-code-input"
              className="block text-[11px] font-bold uppercase tracking-widest text-fuchsia-300"
            >
              Código de sala (4 letras)
            </label>
            <div className="flex gap-2">
              <input
                id="room-code-input"
                type="text"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                maxLength={ROOM_CODE_LENGTH}
                value={roomInput}
                onChange={(e) => setRoomInput(sanitizeRoomCode(e.target.value))}
                placeholder="ABCD"
                className="w-32 rounded-xl border border-fuchsia-400/50 bg-slate-950/80 px-3 py-3 text-center font-mono text-xl font-black tracking-[0.25em] text-white uppercase placeholder:text-slate-600 focus:border-fuchsia-300 focus:shadow-[0_0_16px_rgba(232,121,249,0.4)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!supabaseReady || connecting || roomInput.length !== ROOM_CODE_LENGTH}
                className="hud-bevel-sm flex-1 border border-fuchsia-300/60 bg-gradient-to-r from-fuchsia-600/90 to-pink-600/90 px-4 py-3 text-sm font-black uppercase tracking-wide text-white shadow-[0_0_20px_rgba(232,121,249,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {connecting ? 'Conectando...' : 'Unirse como Director'}
              </button>
            </div>
          </form>

          <div className="pt-2 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2.5">
            <button
              type="button"
              disabled={connecting}
              onClick={() => {
                synthAudio.unlock();
                onStartPractice();
              }}
              className="hud-bevel-sm w-full border border-amber-400/55 bg-amber-500/15 px-4 py-3 text-sm font-black uppercase tracking-wider text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.16)] transition hover:bg-amber-500/25 active:scale-[0.98] cursor-pointer"
            >
              Modo Práctica (Solo)
            </button>
            <button
              type="button"
              onClick={() => {
                synthAudio.unlock();
                setHelpOpen(true);
              }}
              className="hud-bevel-sm flex items-center justify-center gap-2 border border-cyan-400/55 bg-slate-900/85 px-4 py-3 text-sm font-extrabold uppercase tracking-wider text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.14)] transition hover:bg-cyan-500/20 active:scale-[0.98] cursor-pointer"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full border border-cyan-300/70 bg-cyan-500/20 font-mono text-xs font-black text-cyan-200">
                ?
              </span>
              <span>¿Cómo jugar?</span>
            </button>
          </div>
        </div>

        <footer className="text-center text-xs text-slate-300/90 drop-shadow">
          <p>
            Compatible con <strong>Meta Quest 3S</strong> (WebXR), escritorio y smartphone.
          </p>
        </footer>
      </div>

      <HelpModal isOpen={helpOpen} onClose={() => setHelpOpen(false)} />

      {debugEnabled && <PerfDebugOverlay stats={perfStats} />}
    </div>
  );
}
