import { useEffect, useState } from 'react';
import { type AudioMode, synthAudio } from '../audio/synthAudio';

interface AudioModeButtonProps {
  compact?: boolean;
  className?: string;
}

const MODE_LABELS: Record<AudioMode, { label: string; shortLabel: string; style: string }> = {
  all: {
    label: 'Música + FX',
    shortLabel: 'Música + FX',
    style: 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25',
  },
  fx_only: {
    label: 'Solo FX',
    shortLabel: 'Solo FX',
    style: 'border-fuchsia-400/50 bg-fuchsia-500/15 text-fuchsia-200 hover:bg-fuchsia-500/25',
  },
  muted: {
    label: 'Silenciar',
    shortLabel: 'Silenciado',
    style: 'border-slate-700 bg-slate-900/90 text-slate-400 hover:bg-slate-800',
  },
};

export function AudioModeButton({ compact = false, className = '' }: AudioModeButtonProps) {
  const [mode, setMode] = useState<AudioMode>(() => synthAudio.getAudioMode());

  useEffect(() => {
    return synthAudio.subscribeAudioMode(setMode);
  }, []);

  const handleCycle = () => {
    synthAudio.unlock();
    synthAudio.cycleAudioMode();
  };

  const config = MODE_LABELS[mode];

  return (
    <button
      type="button"
      onClick={handleCycle}
      aria-label={`Modo de audio: ${config.shortLabel}. Pulsa para cambiar`}
      title="Cambiar modo de audio (Música + FX / Solo FX / Silenciar)"
      className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold tracking-wide transition cursor-pointer ${config.style} ${className}`}
    >
      {compact ? config.shortLabel : config.label}
    </button>
  );
}
