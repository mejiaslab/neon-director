import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DirectorMobileView } from './components/DirectorMobileView';
import { LobbyScreen } from './components/LobbyScreen';
import { VrView } from './components/VrView';
import {
  CALIBRATION_DURATION_SEC,
  MATCH_DURATION_SEC,
  MAX_SHIELD,
} from './game/constants';
import { generateRoomCode, sanitizeRoomCode } from './game/rules';
import type {
  GameMode,
  MatchStatus,
  PlayerRole,
  PresencePeer,
  RematchMode,
} from './game/types';
import type {
  EmpTriggeredPayload,
  MatchEndPayload,
  MatchStartPayload,
  SpawnAttackPayload,
  VrStateUpdatePayload,
  VrTelemetryPayload,
} from './network/protocol';
import {
  isSupabaseConfigured,
  SupabaseRealtimeTransport,
} from './network/supabaseTransport';

type ScreenMode = 'lobby' | 'game';

function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cli_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const DEFAULT_VR_STATE: VrStateUpdatePayload = {
  shield: MAX_SHIELD,
  maxShield: MAX_SHIELD,
  combo: 0,
  maxCombo: 0,
  accuracy: 100,
  phase: 1,
  timeRemainingSec: MATCH_DURATION_SEC,
  empCount: 0,
};

export function App() {
  const clientId = useMemo(() => createClientId(), []);
  const supabaseReady = useMemo(() => isSupabaseConfigured(), []);
  const initialRoomCode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return sanitizeRoomCode(params.get('room') ?? '');
  }, []);

  const transportRef = useRef<SupabaseRealtimeTransport | null>(null);
  if (!transportRef.current) {
    transportRef.current = new SupabaseRealtimeTransport();
  }

  const [screen, setScreen] = useState<ScreenMode>('lobby');
  const [gameMode, setGameMode] = useState<GameMode>('multiplayer');
  const [role, setRole] = useState<PlayerRole>('vr');
  const [roomCode, setRoomCode] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [peers, setPeers] = useState<PresencePeer[]>([]);
  const [localReady, setLocalReady] = useState(false);
  const [status, setStatus] = useState<MatchStatus>('waiting');

  const [matchStartSignal, setMatchStartSignal] = useState<MatchStartPayload | null>(null);
  const [incomingAttack, setIncomingAttack] = useState<SpawnAttackPayload | null>(null);
  const [telemetry, setTelemetry] = useState<VrTelemetryPayload>({ x: 0, y: 0, timestamp: 0 });
  const [vrState, setVrState] = useState<VrStateUpdatePayload>(DEFAULT_VR_STATE);
  const [empEvent, setEmpEvent] = useState<EmpTriggeredPayload | null>(null);
  const [matchResult, setMatchResult] = useState<MatchEndPayload | null>(null);

  const [localRematchMode, setLocalRematchMode] = useState<RematchMode | null>(null);
  const [remoteRematchMode, setRemoteRematchMode] = useState<RematchMode | null>(null);

  const statusRef = useRef(status);
  statusRef.current = status;
  const roleRef = useRef(role);
  roleRef.current = role;
  const localRematchRef = useRef(localRematchMode);
  localRematchRef.current = localRematchMode;

  const resetMatchState = useCallback(() => {
    setLocalReady(false);
    setStatus('waiting');
    setMatchStartSignal(null);
    setIncomingAttack(null);
    setTelemetry({ x: 0, y: 0, timestamp: 0 });
    setVrState(DEFAULT_VR_STATE);
    setEmpEvent(null);
    setMatchResult(null);
    setLocalRematchMode(null);
    setRemoteRematchMode(null);
  }, []);

  const applyRematchAgreement = useCallback(
    async (rematchMode: RematchMode) => {
      const nextRole: PlayerRole =
        rematchMode === 'swap_roles'
          ? roleRef.current === 'vr'
            ? 'director'
            : 'vr'
          : roleRef.current;

      setRole(nextRole);
      resetMatchState();
      await transportRef.current?.updatePresence({
        role: nextRole,
        ready: false,
        calibrated: false,
      });
    },
    [resetMatchState],
  );

  // Subscribe to transport events and presence updates
  useEffect(() => {
    const transport = transportRef.current;
    if (!transport) return;

    const unsubPresence = transport.onPresenceChange((nextPeers) => {
      setPeers(nextPeers);
    });

    const unsubEvent = transport.onEvent((event) => {
      switch (event.type) {
        case 'player_ready':
          // Presence handles canonical readiness; broadcast acts as immediate hint.
          break;
        case 'match_start':
          setMatchResult(null);
          setLocalRematchMode(null);
          setRemoteRematchMode(null);
          setVrState(DEFAULT_VR_STATE);
          setStatus('calibrating');
          setMatchStartSignal(event.payload);
          break;
        case 'spawn_attack':
          setIncomingAttack(event.payload);
          break;
        case 'vr_telemetry':
          setTelemetry(event.payload);
          break;
        case 'vr_state_update':
          setVrState(event.payload);
          break;
        case 'emp_triggered':
          setEmpEvent(event.payload);
          break;
        case 'match_end':
          setMatchResult(event.payload);
          setStatus('ended');
          break;
        case 'rematch_request': {
          if (event.payload.clientId === clientId) {
            break;
          }
          setRemoteRematchMode(event.payload.mode);
          const localChoice = localRematchRef.current;
          if (localChoice) {
            const agreed: RematchMode =
              localChoice === 'swap_roles' || event.payload.mode === 'swap_roles'
                ? 'swap_roles'
                : 'same_roles';
            void applyRematchAgreement(agreed);
          }
          break;
        }
      }
    });

    const unsubConnection = transport.onConnectionStateChange((connStatus, err) => {
      if (connStatus === 'error' && err) {
        setErrorMessage(err);
      }
    });

    return () => {
      unsubPresence();
      unsubEvent();
      unsubConnection();
    };
  }, [applyRematchAgreement, clientId]);

  // Calibration -> playing transition safety timer (synced with VR engine callback)
  useEffect(() => {
    if (status !== 'calibrating' || !matchStartSignal) {
      return;
    }
    const timer = window.setTimeout(() => {
      setStatus((prev) => (prev === 'calibrating' ? 'playing' : prev));
    }, matchStartSignal.calibrationSec * 1000);
    return () => window.clearTimeout(timer);
  }, [status, matchStartSignal]);

  // Host (VR role) triggers match_start once both VR & Director peers are ready
  useEffect(() => {
    if (
      screen !== 'game' ||
      gameMode !== 'multiplayer' ||
      role !== 'vr' ||
      status !== 'waiting' ||
      !localReady
    ) {
      return;
    }

    const vrPeer = peers.find((p) => p.role === 'vr');
    const directorPeer = peers.find((p) => p.role === 'director');

    if (vrPeer?.ready && directorPeer?.ready) {
      const payload: MatchStartPayload = {
        startedAt: Date.now(),
        durationSec: MATCH_DURATION_SEC,
        calibrationSec: CALIBRATION_DURATION_SEC,
      };
      setStatus('calibrating');
      setMatchStartSignal(payload);
      void transportRef.current?.send('match_start', payload);
    }
  }, [screen, gameMode, role, status, localReady, peers]);

  const joinMultiplayerRoom = async (code: string, chosenRole: PlayerRole) => {
    setConnecting(true);
    setErrorMessage(null);
    resetMatchState();

    const peer: PresencePeer = {
      clientId,
      role: chosenRole,
      ready: false,
      calibrated: false,
      joinedAt: Date.now(),
    };

    try {
      await transportRef.current?.connect(code, peer);
      setGameMode('multiplayer');
      setRole(chosenRole);
      setRoomCode(code);
      setScreen('game');
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'No se pudo conectar con la sala en tiempo real.';
      setErrorMessage(msg);
    } finally {
      setConnecting(false);
    }
  };

  const handleCreateVrRoom = () => {
    const code = generateRoomCode();
    void joinMultiplayerRoom(code, 'vr');
  };

  const handleJoinDirectorRoom = (code: string) => {
    void joinMultiplayerRoom(code, 'director');
  };

  const handleStartPractice = () => {
    setErrorMessage(null);
    resetMatchState();
    setGameMode('practice');
    setRole('vr');
    setRoomCode('PRAC');
    setScreen('game');
  };

  const handleToggleReady = () => {
    if (statusRef.current !== 'waiting') return;

    if (gameMode === 'practice') {
      const payload: MatchStartPayload = {
        startedAt: Date.now(),
        durationSec: MATCH_DURATION_SEC,
        calibrationSec: CALIBRATION_DURATION_SEC,
      };
      setLocalReady(true);
      setStatus('calibrating');
      setMatchStartSignal(payload);
      return;
    }

    const nextReady = !localReady;
    setLocalReady(nextReady);
    void transportRef.current?.updatePresence({ ready: nextReady });
    void transportRef.current?.send('player_ready', {
      clientId,
      role,
      ready: nextReady,
      calibrated: false,
    });
  };

  const handleRequestRematch = (rematchMode: RematchMode) => {
    if (gameMode === 'practice') {
      resetMatchState();
      const payload: MatchStartPayload = {
        startedAt: Date.now(),
        durationSec: MATCH_DURATION_SEC,
        calibrationSec: CALIBRATION_DURATION_SEC,
      };
      setLocalReady(true);
      setStatus('calibrating');
      setMatchStartSignal(payload);
      return;
    }

    setLocalRematchMode(rematchMode);
    void transportRef.current?.send('rematch_request', {
      clientId,
      mode: rematchMode,
      timestamp: Date.now(),
    });

    if (remoteRematchMode) {
      const agreed: RematchMode =
        rematchMode === 'swap_roles' || remoteRematchMode === 'swap_roles'
          ? 'swap_roles'
          : 'same_roles';
      void applyRematchAgreement(agreed);
    }
  };

  const handleExit = () => {
    void transportRef.current?.disconnect();
    setPeers([]);
    resetMatchState();
    setScreen('lobby');
  };

  const opponentRole: PlayerRole = role === 'vr' ? 'director' : 'vr';
  const peerConnected = peers.some(
    (peer) => peer.role === opponentRole && peer.clientId !== clientId,
  );

  if (screen === 'lobby') {
    return (
      <LobbyScreen
        initialRoomCode={initialRoomCode}
        supabaseReady={supabaseReady}
        connecting={connecting}
        errorMessage={errorMessage}
        onCreateVrRoom={handleCreateVrRoom}
        onJoinDirectorRoom={handleJoinDirectorRoom}
        onStartPractice={handleStartPractice}
      />
    );
  }

  if (role === 'director') {
    return (
      <DirectorMobileView
        key={`director-${roomCode}`}
        roomCode={roomCode}
        vrConnected={peerConnected}
        localReady={localReady}
        status={status}
        matchStartSignal={matchStartSignal}
        telemetry={telemetry}
        vrState={vrState}
        empEvent={empEvent}
        matchResult={matchResult}
        localRematchMode={localRematchMode}
        remoteRematchMode={remoteRematchMode}
        onToggleReady={handleToggleReady}
        onSpawnAttack={(payload) => {
          void transportRef.current?.send('spawn_attack', payload);
        }}
        onRequestRematch={handleRequestRematch}
        onExit={handleExit}
      />
    );
  }

  return (
    <VrView
      key={`vr-${roomCode}`}
      mode={gameMode}
      roomCode={roomCode}
      peerConnected={peerConnected}
      localReady={localReady}
      status={status}
      matchStartSignal={matchStartSignal}
      incomingAttack={incomingAttack}
      matchResult={matchResult}
      localRematchMode={localRematchMode}
      remoteRematchMode={remoteRematchMode}
      onToggleReady={handleToggleReady}
      onMatchPlaying={() => {
        setStatus((prev) => (prev === 'calibrating' ? 'playing' : prev));
      }}
      onTelemetry={(payload) => {
        if (gameMode === 'multiplayer') {
          void transportRef.current?.send('vr_telemetry', payload);
        }
      }}
      onStateUpdate={(payload) => {
        setVrState(payload);
        if (gameMode === 'multiplayer') {
          void transportRef.current?.send('vr_state_update', payload);
        }
      }}
      onEmpTriggered={(payload) => {
        setEmpEvent(payload);
        if (gameMode === 'multiplayer') {
          void transportRef.current?.send('emp_triggered', payload);
        }
      }}
      onLocalMatchEnd={(payload) => {
        setMatchResult(payload);
        setStatus('ended');
        if (gameMode === 'multiplayer') {
          void transportRef.current?.send('match_end', payload);
        }
      }}
      onRequestRematch={handleRequestRematch}
      onExit={handleExit}
    />
  );
}
export default App;
