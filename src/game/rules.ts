import {
  PHASE_TIME_WINDOWS_SEC,
  PHASES,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from './constants';
import type {
  AttackColor,
  AttackType,
  CellCoord,
  FeintVariant,
  GridCoord,
  PhaseConfig,
} from './types';

/**
 * Generates an unambiguous 4-letter uppercase room code (excluding O/0 and I/1).
 */
export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
    code += ROOM_CODE_ALPHABET[idx];
  }
  return code;
}

/**
 * Sanitizes user-typed room codes to allowed unambiguous uppercase characters.
 */
export function sanitizeRoomCode(raw: string): string {
  const upper = raw.toUpperCase();
  let result = '';
  for (let i = 0; i < upper.length; i += 1) {
    const char = upper[i];
    if (ROOM_CODE_ALPHABET.includes(char)) {
      result += char;
      if (result.length >= ROOM_CODE_LENGTH) {
        break;
      }
    }
  }
  return result;
}

/**
 * Returns the phase configuration for a given elapsed match time in seconds.
 */
export function getPhaseConfig(elapsedSec: number): PhaseConfig {
  if (elapsedSec < PHASE_TIME_WINDOWS_SEC[1].endSec) {
    return PHASES[1];
  }
  if (elapsedSec < PHASE_TIME_WINDOWS_SEC[2].endSec) {
    return PHASES[2];
  }
  return PHASES[3];
}

/**
 * Resolves the sphere or wall color based on attack type, column, and center alternation state.
 */
export function resolveAttackColor(
  type: AttackType,
  col: GridCoord,
  centerAlternator: boolean,
): AttackColor {
  if (type === 'bomb') {
    return 'red';
  }
  if (type === 'wall_left' || type === 'wall_right' || type === 'wall_ceiling') {
    return 'amber';
  }

  const baseColor: 'cyan' | 'magenta' =
    col === 0 ? 'cyan' : col === 2 ? 'magenta' : centerAlternator ? 'cyan' : 'magenta';

  if (type === 'cross') {
    return baseColor === 'cyan' ? 'magenta' : 'cyan';
  }

  return baseColor;
}

/**
 * Chooses a feint behavior at tunnel midpoint: lateral shift when possible or color inversion.
 */
export function chooseFeintVariant(col: GridCoord): FeintVariant {
  const options: FeintVariant[] = ['flip_color'];
  if (col > 0) {
    options.push('shift_left');
  }
  if (col < 2) {
    options.push('shift_right');
  }
  const index = Math.floor(Math.random() * options.length);
  return options[index];
}

/**
 * Computes the 3 vertical row Y positions relative to calibrated neutral head height.
 */
export function computeRowHeights(baseHeadY: number): [number, number, number] {
  return [
    baseHeadY - 0.02,
    baseHeadY - 0.36,
    Math.max(0.45, baseHeadY - 0.7),
  ];
}

/**
 * Picks `count` unique grid coordinates from the 3x3 board.
 */
export function pickRandomDistinctCells(count: number): CellCoord[] {
  const all: CellCoord[] = [];
  const coords: readonly GridCoord[] = [0, 1, 2];
  for (const row of coords) {
    for (const col of coords) {
      all.push({ col, row });
    }
  }

  for (let i = all.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = all[i];
    all[i] = all[j];
    all[j] = tmp;
  }

  return all.slice(0, Math.min(count, all.length));
}

export function createAttackId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `atk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatClock(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
