export type PlayerRole = 'vr' | 'director';

export type GameMode = 'multiplayer' | 'practice';

export type GridCoord = 0 | 1 | 2;

export type SphereAttackType = 'normal' | 'cross' | 'bomb' | 'feint';

export type WallAttackType = 'wall_left' | 'wall_right' | 'wall_ceiling';

export type AttackType = SphereAttackType | WallAttackType;

export type AttackColor = 'cyan' | 'magenta' | 'red' | 'gold' | 'amber';

export type FeintVariant = 'flip_color' | 'shift_left' | 'shift_right';

export type PhaseNumber = 1 | 2 | 3;

export type MatchStatus = 'waiting' | 'calibrating' | 'playing' | 'ended';

export type MatchWinner = 'vr' | 'director';

export type RematchMode = 'same_roles' | 'swap_roles';

export interface PresencePeer {
  clientId: string;
  role: PlayerRole;
  ready: boolean;
  calibrated: boolean;
  joinedAt: number;
}

export interface MatchStats {
  survivedSec: number;
  accuracy: number;
  maxCombo: number;
  empCount: number;
  hits: number;
  totalTargets: number;
  remainingShield: number;
}

export interface CellCoord {
  col: GridCoord;
  row: GridCoord;
}

export interface CellLockState {
  col: GridCoord;
  row: GridCoord;
  expiresAt: number;
  tapsRemaining: number;
}

export interface PhaseConfig {
  phase: PhaseNumber;
  label: string;
  regenPerSec: number;
  speedMps: number;
}
