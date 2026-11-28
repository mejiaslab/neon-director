import * as THREE from 'three';
import {
  CEILING_OFFSET_M,
  FEINT_TRIGGER_Z,
  GRID_COL_X,
  TUNNEL_DEPTH_M,
  TUNNEL_HALF_WIDTH,
  TUNNEL_HEIGHT,
  WALL_SIDE_THRESHOLD_X,
} from '../game/constants';
import type {
  AttackColor,
  AttackType,
  FeintVariant,
  GridCoord,
} from '../game/types';

export interface ActiveAttackEntity {
  id: string;
  type: AttackType;
  col: GridCoord;
  row: GridCoord;
  color: AttackColor;
  isGolden: boolean;
  feintVariant?: FeintVariant;
  feintTriggered: boolean;
  targetX: number;
  x: number;
  y: number;
  z: number;
  speedMps: number;
  telegraphRemaining: number;
  spawned: boolean;
  reversing: boolean;
  group: THREE.Group;
  coreMaterial: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  wireMaterial?: THREE.MeshBasicMaterial;
}

const COLOR_VALUES: Record<AttackColor, number> = {
  cyan: 0x00f0ff,
  magenta: 0xff2bd6,
  red: 0xff1e42,
  gold: 0xffd700,
  amber: 0xff9f1c,
};

/**
 * Shared-geometry procedural entity pool for spheres, bombs, feints, golden EMP orbs, and walls.
 */
export class AttackEntityManager {
  public readonly root = new THREE.Group();
  public readonly entities: ActiveAttackEntity[] = [];

  private readonly sphereGeo = new THREE.SphereGeometry(0.17, 18, 14);
  private readonly ringGeo = new THREE.TorusGeometry(0.22, 0.018, 8, 24);
  private readonly crossBarGeo = new THREE.BoxGeometry(0.32, 0.036, 0.036);
  private readonly bombCoreGeo = new THREE.IcosahedronGeometry(0.16, 0);
  private readonly spikeGeo = new THREE.ConeGeometry(0.04, 0.13, 6);
  private readonly feintHaloGeo = new THREE.OctahedronGeometry(0.24, 0);

  private readonly sideWallWidth = TUNNEL_HALF_WIDTH - WALL_SIDE_THRESHOLD_X;
  private readonly sideWallGeo = new THREE.BoxGeometry(
    TUNNEL_HALF_WIDTH - WALL_SIDE_THRESHOLD_X,
    TUNNEL_HEIGHT,
    0.22,
  );
  private readonly sideWallEdgesGeo = new THREE.EdgesGeometry(this.sideWallGeo);
  private readonly ceilingWallGeo = new THREE.BoxGeometry(TUNNEL_HALF_WIDTH * 2, 1.15, 0.22);
  private readonly ceilingWallEdgesGeo = new THREE.EdgesGeometry(this.ceilingWallGeo);

  public queueAttack(params: {
    id: string;
    type: AttackType;
    col: GridCoord;
    row: GridCoord;
    color: AttackColor;
    isGolden: boolean;
    feintVariant?: FeintVariant;
    speedMps: number;
    telegraphSec: number;
    rowHeights: [number, number, number];
    baseHeadY: number;
  }): void {
    const { group, coreMaterial, wireMaterial } = this.createVisual(
      params.type,
      params.color,
      params.isGolden,
    );

    let x = GRID_COL_X[params.col];
    let y = params.rowHeights[params.row];

    if (params.type === 'wall_left') {
      x = -(WALL_SIDE_THRESHOLD_X + this.sideWallWidth / 2);
      y = TUNNEL_HEIGHT / 2;
    } else if (params.type === 'wall_right') {
      x = WALL_SIDE_THRESHOLD_X + this.sideWallWidth / 2;
      y = TUNNEL_HEIGHT / 2;
    } else if (params.type === 'wall_ceiling') {
      x = 0;
      y = params.baseHeadY - CEILING_OFFSET_M + 0.575;
    }

    group.position.set(x, y, -TUNNEL_DEPTH_M);
    group.visible = false;
    this.root.add(group);

    this.entities.push({
      id: params.id,
      type: params.type,
      col: params.col,
      row: params.row,
      color: params.color,
      isGolden: params.isGolden,
      feintVariant: params.feintVariant,
      feintTriggered: false,
      targetX: x,
      x,
      y,
      z: -TUNNEL_DEPTH_M,
      speedMps: params.speedMps,
      telegraphRemaining: params.telegraphSec,
      spawned: false,
      reversing: false,
      group,
      coreMaterial,
      wireMaterial,
    });
  }

  public updateCeilingHeight(baseHeadY: number): void {
    for (const entity of this.entities) {
      if (entity.type === 'wall_ceiling') {
        entity.y = baseHeadY - CEILING_OFFSET_M + 0.575;
        entity.group.position.y = entity.y;
      }
    }
  }

  public step(
    dt: number,
    currentSpeedMps: number,
    onFeintMidpoint: (entity: ActiveAttackEntity) => void,
  ): void {
    for (const entity of this.entities) {
      if (!entity.spawned) {
        entity.telegraphRemaining -= dt;
        if (entity.telegraphRemaining <= 0) {
          entity.spawned = true;
          entity.group.visible = true;
        }
        continue;
      }

      if (entity.reversing) {
        entity.z -= 24 * dt;
        entity.group.position.z = entity.z;
        entity.group.rotation.z += dt * 10;
        continue;
      }

      const speed = entity.speedMps || currentSpeedMps;
      entity.z += speed * dt;

      if (entity.type === 'feint' && !entity.feintTriggered && entity.z >= FEINT_TRIGGER_Z) {
        entity.feintTriggered = true;
        this.applyFeint(entity);
        onFeintMidpoint(entity);
      }

      if (Math.abs(entity.targetX - entity.x) > 0.002) {
        entity.x += (entity.targetX - entity.x) * Math.min(1, dt * 12);
      }

      entity.group.position.set(entity.x, entity.y, entity.z);

      if (entity.isGolden || entity.type === 'bomb' || entity.type === 'feint' || entity.type === 'cross') {
        entity.group.rotation.y += dt * 2.8;
        entity.group.rotation.x += dt * 1.4;
      }
    }
  }

  public removeAt(index: number): void {
    const entity = this.entities[index];
    if (!entity) return;
    this.root.remove(entity.group);
    entity.coreMaterial.dispose();
    entity.wireMaterial?.dispose();
    this.entities.splice(index, 1);
  }

  public clear(): void {
    while (this.entities.length > 0) {
      this.removeAt(0);
    }
  }

  public dispose(): void {
    this.clear();
    this.sphereGeo.dispose();
    this.ringGeo.dispose();
    this.crossBarGeo.dispose();
    this.bombCoreGeo.dispose();
    this.spikeGeo.dispose();
    this.feintHaloGeo.dispose();
    this.sideWallGeo.dispose();
    this.sideWallEdgesGeo.dispose();
    this.ceilingWallGeo.dispose();
    this.ceilingWallEdgesGeo.dispose();
  }

  private applyFeint(entity: ActiveAttackEntity): void {
    const variant = entity.feintVariant ?? 'flip_color';
    if (variant === 'shift_left' && entity.col > 0) {
      entity.col = (entity.col - 1) as GridCoord;
      entity.targetX = GRID_COL_X[entity.col];
    } else if (variant === 'shift_right' && entity.col < 2) {
      entity.col = (entity.col + 1) as GridCoord;
      entity.targetX = GRID_COL_X[entity.col];
    } else {
      entity.color = entity.color === 'cyan' ? 'magenta' : 'cyan';
      const hex = COLOR_VALUES[entity.color];
      if (entity.coreMaterial instanceof THREE.MeshStandardMaterial) {
        entity.coreMaterial.color.setHex(hex);
        entity.coreMaterial.emissive.setHex(hex);
      } else {
        entity.coreMaterial.color.setHex(hex);
      }
    }

    if (entity.wireMaterial) {
      entity.wireMaterial.color.setHex(0xffffff);
    }
  }

  private createVisual(
    type: AttackType,
    color: AttackColor,
    isGolden: boolean,
  ): {
    group: THREE.Group;
    coreMaterial: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
    wireMaterial?: THREE.MeshBasicMaterial;
  } {
    const group = new THREE.Group();
    const hex = isGolden ? COLOR_VALUES.gold : COLOR_VALUES[color];

    if (type === 'wall_left' || type === 'wall_right' || type === 'wall_ceiling') {
      const boxGeo = type === 'wall_ceiling' ? this.ceilingWallGeo : this.sideWallGeo;
      const edgeGeo = type === 'wall_ceiling' ? this.ceilingWallEdgesGeo : this.sideWallEdgesGeo;

      const coreMaterial = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.28,
      });
      const wireMaterial = new THREE.MeshBasicMaterial({
        color: 0xffd166,
      });

      group.add(new THREE.Mesh(boxGeo, coreMaterial));
      group.add(new THREE.LineSegments(edgeGeo, wireMaterial));
      return { group, coreMaterial, wireMaterial };
    }

    if (type === 'bomb') {
      const coreMaterial = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 0.75,
        roughness: 0.3,
        metalness: 0.2,
      });
      group.add(new THREE.Mesh(this.bombCoreGeo, coreMaterial));

      const wireMaterial = new THREE.MeshBasicMaterial({ color: 0xffb3c1 });
      const dirs: ReadonlyArray<[number, number, number]> = [
        [0, 1, 0],
        [0, -1, 0],
        [1, 0, 0],
        [-1, 0, 0],
        [0, 0, 1],
        [0, 0, -1],
      ];
      const up = new THREE.Vector3(0, 1, 0);
      for (const [dx, dy, dz] of dirs) {
        const spike = new THREE.Mesh(this.spikeGeo, wireMaterial);
        const dirVec = new THREE.Vector3(dx, dy, dz);
        spike.position.copy(dirVec).multiplyScalar(0.18);
        spike.quaternion.setFromUnitVectors(up, dirVec);
        group.add(spike);
      }
      return { group, coreMaterial, wireMaterial };
    }

    const coreMaterial = new THREE.MeshStandardMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: isGolden ? 0.95 : 0.7,
      roughness: 0.2,
      metalness: 0.15,
    });
    group.add(new THREE.Mesh(this.sphereGeo, coreMaterial));

    const wireMaterial = new THREE.MeshBasicMaterial({
      color: isGolden ? 0xffffff : type === 'cross' ? 0xffffff : hex,
      wireframe: type === 'feint',
      transparent: true,
      opacity: 0.85,
    });

    if (isGolden) {
      const ringA = new THREE.Mesh(this.ringGeo, wireMaterial);
      const ringB = new THREE.Mesh(this.ringGeo, wireMaterial);
      ringB.rotation.x = Math.PI / 2;
      group.add(ringA, ringB);
    } else if (type === 'cross') {
      const bar1 = new THREE.Mesh(this.crossBarGeo, wireMaterial);
      bar1.rotation.z = Math.PI / 4;
      bar1.position.z = 0.16;
      const bar2 = new THREE.Mesh(this.crossBarGeo, wireMaterial);
      bar2.rotation.z = -Math.PI / 4;
      bar2.position.z = 0.16;
      group.add(bar1, bar2, new THREE.Mesh(this.ringGeo, wireMaterial));
    } else if (type === 'feint') {
      group.add(new THREE.Mesh(this.feintHaloGeo, wireMaterial));
    } else {
      group.add(new THREE.Mesh(this.ringGeo, wireMaterial));
    }

    return { group, coreMaterial, wireMaterial };
  }
}
