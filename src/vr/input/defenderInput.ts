import type * as THREE from 'three';

export type DefenderHand = 'left' | 'right';
export type HandColor = 'cyan' | 'magenta';
export type DodgeDirection = 'left' | 'right' | 'duck';

export interface FlatStrikeRequest {
  hand: DefenderHand;
  color: HandColor;
  ndcX: number;
  ndcY: number;
  pointerType: string;
  timestampMs: number;
}

export interface VrHandPose {
  hand: DefenderHand;
  color: HandColor;
  worldPos: THREE.Vector3;
  velocityDir: THREE.Vector3;
  speedMps: number;
}

/**
 * Maps a defender hand side to its corresponding neon energy color.
 */
export function handToColor(hand: DefenderHand): HandColor {
  return hand === 'left' ? 'cyan' : 'magenta';
}
