import type {
  AttackColor,
  AttackType,
  CellCoord,
  FeintVariant,
  GridCoord,
  MatchStats,
  MatchWinner,
  PhaseNumber,
  PlayerRole,
  RematchMode,
} from '../game/types';

export interface PlayerReadyPayload {
  clientId: string;
  role: PlayerRole;
  ready: boolean;
  calibrated: boolean;
}

export interface MatchStartPayload {
  startedAt: number;
  durationSec: number;
  calibrationSec: number;
}

export interface SpawnAttackPayload {
  id: string;
  type: AttackType;
  col: GridCoord;
  row: GridCoord;
  color: AttackColor;
  timestamp: number;
  feintVariant?: FeintVariant;
}

export interface VrTelemetryPayload {
  x: number;
  y: number;
  timestamp: number;
}

export interface VrStateUpdatePayload {
  shield: number;
  maxShield: number;
  combo: number;
  maxCombo: number;
  accuracy: number;
  phase: PhaseNumber;
  timeRemainingSec: number;
  empCount: number;
}

export interface EmpTriggeredPayload {
  lockedCells: CellCoord[];
  energyDrain: number;
  lockDurationMs: number;
  empCount: number;
  timestamp: number;
}

export interface MatchEndPayload {
  winner: MatchWinner;
  stats: MatchStats;
  endedAt: number;
}

export interface RematchRequestPayload {
  clientId: string;
  mode: RematchMode;
  timestamp: number;
}

export interface GameEventPayloadMap {
  player_ready: PlayerReadyPayload;
  match_start: MatchStartPayload;
  spawn_attack: SpawnAttackPayload;
  vr_telemetry: VrTelemetryPayload;
  vr_state_update: VrStateUpdatePayload;
  emp_triggered: EmpTriggeredPayload;
  match_end: MatchEndPayload;
  rematch_request: RematchRequestPayload;
}

export type GameEventType = keyof GameEventPayloadMap;

export type GameEvent = {
  [K in GameEventType]: {
    type: K;
    payload: GameEventPayloadMap[K];
  };
}[GameEventType];

export const GAME_EVENT_TYPES: readonly GameEventType[] = [
  'player_ready',
  'match_start',
  'spawn_attack',
  'vr_telemetry',
  'vr_state_update',
  'emp_triggered',
  'match_end',
  'rematch_request',
];
