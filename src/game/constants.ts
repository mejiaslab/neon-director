import type { AttackType, PhaseConfig, PhaseNumber } from './types';

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const ROOM_CODE_LENGTH = 4;

export const MATCH_DURATION_SEC = 90;
export const CALIBRATION_DURATION_SEC = 3;
export const TELEGRAPH_DURATION_SEC = 0.4;

export const MAX_SHIELD = 8;
export const INITIAL_SHIELD = 8;

export const INITIAL_ENERGY = 4;
export const MAX_ENERGY = 10;

export const TUNNEL_DEPTH_M = 14;
export const FEINT_TRIGGER_Z = -7;
export const CEILING_OFFSET_M = 0.25;
export const HIT_PLANE_Z = -0.65;
export const STRIKE_ZONE_FAR_Z = -3.0;
export const STRIKE_ZONE_NEAR_Z = -0.4;
export const FLAT_RAYCAST_RADIUS_MULTIPLIER = 1.35;
export const FLAT_LEAN_OFFSET_X = 0.46;
export const FLAT_DUCK_OFFSET_Y = 0.48;

export const NORMAL_HIT_MIN_SPEED = 1.2;
export const EMP_HIT_MIN_SPEED = 2.5;

export const EMP_COMBO_INTERVAL = 10;
export const HEAL_COMBO_INTERVAL = 15;

export const EMP_ENERGY_DRAIN = 2;
export const EMP_LOCK_DURATION_MS = 4000;
export const EMP_LOCK_CELL_COUNT = 2;
export const EMP_TAPS_TO_UNLOCK = 3;

export const VR_TELEMETRY_HZ = 5;
export const VR_TELEMETRY_INTERVAL_MS = 1000 / VR_TELEMETRY_HZ;

export const GRID_COL_X: readonly [number, number, number] = [-0.58, 0, 0.58];
export const WALL_SIDE_THRESHOLD_X = 0.18;
export const TUNNEL_HALF_WIDTH = 1.4;
export const TUNNEL_HEIGHT = 2.7;
export const DEFAULT_DESKTOP_HEAD_Y = 1.65;

export const PHASES: Record<PhaseNumber, PhaseConfig> = {
  1: {
    phase: 1,
    label: 'FASE 1',
    regenPerSec: 1.2,
    speedMps: 7.0,
  },
  2: {
    phase: 2,
    label: 'FASE 2',
    regenPerSec: 1.6,
    speedMps: 8.5,
  },
  3: {
    phase: 3,
    label: 'FASE 3',
    regenPerSec: 2.2,
    speedMps: 10.0,
  },
};

export const ATTACK_COSTS: Record<AttackType, number> = {
  normal: 1,
  cross: 2,
  bomb: 2,
  feint: 3,
  wall_left: 3,
  wall_right: 3,
  wall_ceiling: 4,
};

export const ATTACK_DAMAGE = {
  sphere: 1,
  bomb: 2,
  wall: 2,
} as const;

export const PHASE_TIME_WINDOWS_SEC: Record<
  PhaseNumber,
  { startSec: number; endSec: number }
> = {
  1: { startSec: 0, endSec: 30 },
  2: { startSec: 30, endSec: 60 },
  3: { startSec: 60, endSec: MATCH_DURATION_SEC },
};

export const COOLDOWNS_MS = {
  cell: 600,
  bomb: 1500,
  feint: 2500,
  wallGlobal: 2200,
} as const;
