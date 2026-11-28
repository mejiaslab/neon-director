import {
  ATTACK_COSTS,
  COOLDOWNS_MS,
  INITIAL_ENERGY,
  MAX_ENERGY,
} from './constants';
import {
  chooseFeintVariant,
  createAttackId,
  getPhaseConfig,
  resolveAttackColor,
} from './rules';
import type { SpawnAttackPayload } from '../network/protocol';
import type { AttackType, CellCoord, GridCoord } from './types';

/**
 * Autonomous local wave director used in solo VR practice mode.
 * Respects the exact same energy, cooldown, and EMP rules as the mobile player.
 */
export class PracticeWaveDirector {
  private energy = INITIAL_ENERGY;
  private centerAlternator = false;
  private nextDecisionAt = 0;
  private cellCooldownUntil = new Map<string, number>();
  private bombCooldownUntil = 0;
  private feintCooldownUntil = 0;
  private wallCooldownUntil = 0;
  private lockedCells: Array<{ col: GridCoord; row: GridCoord; expiresAt: number }> = [];

  public reset(nowMs: number): void {
    this.energy = INITIAL_ENERGY;
    this.centerAlternator = false;
    this.nextDecisionAt = nowMs + 700;
    this.cellCooldownUntil.clear();
    this.bombCooldownUntil = 0;
    this.feintCooldownUntil = 0;
    this.wallCooldownUntil = 0;
    this.lockedCells = [];
  }

  public applyEmp(cells: CellCoord[], drain: number, lockDurationMs: number, nowMs: number): void {
    this.energy = Math.max(0, this.energy - drain);
    const expiresAt = nowMs + lockDurationMs;
    this.lockedCells = cells.map((cell) => ({
      col: cell.col,
      row: cell.row,
      expiresAt,
    }));
    this.nextDecisionAt = Math.max(this.nextDecisionAt, nowMs + 900);
  }

  public update(dtSec: number, elapsedSec: number, nowMs: number): SpawnAttackPayload | null {
    const phase = getPhaseConfig(elapsedSec);
    this.energy = Math.min(MAX_ENERGY, this.energy + phase.regenPerSec * dtSec);
    this.lockedCells = this.lockedCells.filter((cell) => cell.expiresAt > nowMs);

    if (nowMs < this.nextDecisionAt) {
      return null;
    }

    const attack = this.pickNextAttack(elapsedSec, nowMs);
    if (!attack) {
      this.nextDecisionAt = nowMs + 240;
      return null;
    }

    const paceMs = phase.phase === 1 ? 820 : phase.phase === 2 ? 640 : 480;
    const jitterMs = Math.floor(Math.random() * 260);
    this.nextDecisionAt = nowMs + paceMs + jitterMs;
    return attack;
  }

  private pickNextAttack(elapsedSec: number, nowMs: number): SpawnAttackPayload | null {
    const phase = getPhaseConfig(elapsedSec).phase;

    // Try firing a wall occasionally when energy allows and cooldown is ready
    if (nowMs >= this.wallCooldownUntil && this.energy >= ATTACK_COSTS.wall_left) {
      const wallChance = phase === 1 ? 0.14 : phase === 2 ? 0.22 : 0.28;
      if (Math.random() < wallChance) {
        const wallChoices: AttackType[] = ['wall_left', 'wall_right'];
        if (this.energy >= ATTACK_COSTS.wall_ceiling) {
          wallChoices.push('wall_ceiling');
        }
        const chosenWall = wallChoices[Math.floor(Math.random() * wallChoices.length)];
        const cost = ATTACK_COSTS[chosenWall];
        if (this.energy >= cost) {
          this.energy -= cost;
          this.wallCooldownUntil = nowMs + COOLDOWNS_MS.wallGlobal;
          return {
            id: createAttackId(),
            type: chosenWall,
            col: chosenWall === 'wall_left' ? 0 : chosenWall === 'wall_right' ? 2 : 1,
            row: 0,
            color: 'amber',
            timestamp: nowMs,
          };
        }
      }
    }

    const availableCells = this.getAvailableCells(nowMs);
    if (availableCells.length === 0) {
      return null;
    }

    const cell = availableCells[Math.floor(Math.random() * availableCells.length)];
    const candidateTypes: AttackType[] = ['normal', 'normal'];

    if (elapsedSec > 8 && this.energy >= ATTACK_COSTS.cross) {
      candidateTypes.push('cross');
    }
    if (elapsedSec > 12 && nowMs >= this.bombCooldownUntil && this.energy >= ATTACK_COSTS.bomb) {
      candidateTypes.push('bomb');
    }
    if (elapsedSec > 20 && nowMs >= this.feintCooldownUntil && this.energy >= ATTACK_COSTS.feint) {
      candidateTypes.push('feint');
    }

    const chosenType = candidateTypes[Math.floor(Math.random() * candidateTypes.length)];
    const cost = ATTACK_COSTS[chosenType];
    if (this.energy < cost) {
      return null;
    }

    this.energy -= cost;
    this.cellCooldownUntil.set(`${cell.col}_${cell.row}`, nowMs + COOLDOWNS_MS.cell);

    if (chosenType === 'bomb') {
      this.bombCooldownUntil = nowMs + COOLDOWNS_MS.bomb;
    } else if (chosenType === 'feint') {
      this.feintCooldownUntil = nowMs + COOLDOWNS_MS.feint;
    }

    if (cell.col === 1 && (chosenType === 'normal' || chosenType === 'cross' || chosenType === 'feint')) {
      this.centerAlternator = !this.centerAlternator;
    }

    const color = resolveAttackColor(chosenType, cell.col, this.centerAlternator);

    return {
      id: createAttackId(),
      type: chosenType,
      col: cell.col,
      row: cell.row,
      color,
      timestamp: nowMs,
      feintVariant: chosenType === 'feint' ? chooseFeintVariant(cell.col) : undefined,
    };
  }

  private getAvailableCells(nowMs: number): CellCoord[] {
    const coords: readonly GridCoord[] = [0, 1, 2];
    const available: CellCoord[] = [];

    for (const row of coords) {
      for (const col of coords) {
        const isLocked = this.lockedCells.some(
          (locked) => locked.col === col && locked.row === row && locked.expiresAt > nowMs,
        );
        if (isLocked) {
          continue;
        }
        const cooldown = this.cellCooldownUntil.get(`${col}_${row}`) ?? 0;
        if (nowMs >= cooldown) {
          available.push({ col, row });
        }
      }
    }

    return available;
  }
}
