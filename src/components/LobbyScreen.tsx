import { useState } from 'react';
import { ROOM_CODE_LENGTH } from '../game/constants';
import { sanitizeRoomCode } from '../game/rules';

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

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (roomInput.length === ROOM_CODE_LENGTH && !connecting) {
      onJoinDirectorRoom(roomInput);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[radial-gradient(circle_at_top,#1e1147_0%,#05030e_65%)] text-slate-100 flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <header className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-cyan-400/40 bg-cyan-500/10 text-cyan-300 text-xs font-bold tracking-widest uppercase">
            VR WebXR vs. Smartphone
          </div>
          <h1 className="text-4xl sm:text-5xl font-black tracking-tight bg-gradient-to-r from-cyan-300 via-fuchsia-400 to-amber-300 bg-clip-text text-transparent">
            NEON DIRECTOR
          </h1>
          <p className="text-sm text-slate-300">
            Modo <span className="font-semibold text-fuchsia-300">Director de Oleadas</span> · 90 segundos de pura adrenalina
          </p>
        </header>

        {!supabaseReady && (
          <div className="rounded-xl border border-amber-400/50 bg-amber-500/15 px-4 py-3 text-xs text-amber-200">
            Configuración de Supabase Realtime no detectada (<code className="font-mono">VITE_SUPABASE_URL</code> / <code className="font-mono">VITE_SUPABASE_ANON_KEY</code>). Puedes probar el <strong>Modo Práctica</strong> sin conexión.
          </div>
        )}

        {errorMessage && (
          <div className="rounded-xl border border-rose-500/60 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
            {errorMessage}
          </div>
        )}

        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-950/80 p-5 shadow-[0_0_40px_rgba(34,211,238,0.12)] backdrop-blur">
          <button
            type="button"
            disabled={!supabaseReady || connecting}
            onClick={onCreateVrRoom}
            className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-5 py-4 text-left shadow-lg shadow-cyan-500/20 transition active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          >
            <div className="text-base font-extrabold text-white">
              Crear sala (Gafas VR)
            </div>
            <div className="text-xs text-cyan-100/90 mt-0.5">
              Genera un código de 4 letras y entra como Defensor VR
            </div>
          </button>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-800" />
            <span className="mx-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              o únete desde el móvil
            </span>
            <div className="flex-grow border-t border-slate-800" />
          </div>

          <form onSubmit={handleJoinSubmit} className="space-y-2.5">
            <label
              htmlFor="room-code-input"
              className="block text-xs font-semibold uppercase tracking-wider text-fuchsia-300"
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
                className="w-32 rounded-xl border border-fuchsia-500/40 bg-slate-900 px-3 py-3 text-center font-mono text-xl font-black tracking-[0.25em] text-white uppercase placeholder:text-slate-600 focus:border-fuchsia-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!supabaseReady || connecting || roomInput.length !== ROOM_CODE_LENGTH}
                className="flex-1 rounded-xl bg-gradient-to-r from-fuchsia-600 to-pink-600 px-4 py-3 text-sm font-extrabold text-white shadow-lg shadow-fuchsia-500/20 transition active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {connecting ? 'Conectando...' : 'Unirse como Director (Móvil)'}
              </button>
            </div>
          </form>

          <div className="pt-2 border-t border-slate-800/80">
            <button
              type="button"
              disabled={connecting}
              onClick={onStartPractice}
              className="w-full rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm font-bold text-amber-200 transition hover:bg-amber-500/20 active:scale-[0.98] cursor-pointer"
            >
              Modo Práctica (Solo VR)
            </button>
          </div>
        </div>

        <footer className="text-center text-xs text-slate-400 space-y-1">
          <p>
            Compatible con <strong>Meta Quest 3S</strong> (WebXR) y navegador de escritorio.
          </p>
        </footer>
      </div>
    </div>
  );
}
