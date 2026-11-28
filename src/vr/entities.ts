import * as THREE from 'three';
import {
  CEILING_OFFSET_M,
  FEINT_TRIGGER_Z,
  FLAT_RAYCAST_RADIUS_MULTIPLIER,
  GRID_COL_X,
  STRIKE_ZONE_FAR_Z,
  STRIKE_ZONE_NEAR_Z,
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
import type { SynthTextureAtlas } from './synthTextures';

export interface ActiveAttackEntity {
  id: string;
  type: AttackType;
  col: GridCoord;
  row: GridCoord;
  color: AttackColor;
  isGolden: boolean;
  feintVariant?: FeintVariant;
  feintTriggered: boolean;
  feintFlashRemaining: number;
  targetX: number;
  x: number;
  y: number;
  z: number;
  speedMps: number;
  telegraphRemaining: number;
  spawned: boolean;
  reversing: boolean;
  inStrikeZone: boolean;
  group: THREE.Group;
  visualGroup: THREE.Group;
  cageMesh?: THREE.Mesh;
  cageMaterial?: THREE.MeshBasicMaterial;
  haloMaterial?: THREE.SpriteMaterial;
  spikeMaterial?: THREE.MeshBasicMaterial;
  hitCollider?: THREE.Mesh;
  strikeHighlight?: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  disposableMaterials: THREE.Material[];
  trailX: Float32Array;
  trailY: Float32Array;
  trailZ: Float32Array;
  trailCount: number;
  trailSampleTimer: number;
}

export interface FeintMidpointEvent {
  entity: ActiveAttackEntity;
  fromX: number;
  toX: number;
  variant: FeintVariant;
}

const COLOR_VALUES: Record<AttackColor, number> = {
  cyan: 0x00f0ff,
  magenta: 0xff2bd6,
  red: 0xff1e42,
  gold: 0xffd700,
  amber: 0xff9f1c,
};

const SPHERE_RADIUS = 0.17;
const TRAIL_DISCS_PER_ENTITY = 4;
const TRAIL_POOL_CAPACITY = 96;

/**
 * Shared-geometry procedural entity manager for spheres, bombs, feints, golden EMP orbs, and walls.
 * Uses only lightweight materials (MeshBasicMaterial / MeshLambertMaterial / SpriteMaterial),
 * additive fake-bloom sprites, and a single InstancedMesh for pooled Z-trails.
 */
export class AttackEntityManager {
  public readonly root = new THREE.Group();
  public readonly entities: ActiveAttackEntity[] = [];

  private readonly textures: SynthTextureAtlas;

  // Shared geometries
  private readonly coreSphereGeo = new THREE.SphereGeometry(0.105, 14, 10);
  private readonly cageGeo = new THREE.IcosahedronGeometry(0.185, 0);
  private readonly hitColliderGeo = new THREE.SphereGeometry(
    SPHERE_RADIUS * FLAT_RAYCAST_RADIUS_MULTIPLIER,
    12,
    10,
  );
  private readonly strikeHighlightGeo = new THREE.RingGeometry(0.23, 0.285, 24);
  private readonly ringGeo = new THREE.TorusGeometry(0.225, 0.015, 6, 24);
  private readonly crossBarGeo = new THREE.BoxGeometry(0.32, 0.036, 0.036);
  private readonly bombCoreGeo = new THREE.IcosahedronGeometry(0.145, 1);
  private readonly bombSpikesGeo: THREE.BufferGeometry;

  private readonly sideWallWidth = TUNNEL_HALF_WIDTH - WALL_SIDE_THRESHOLD_X;
  private readonly sideWallGeo: THREE.BoxGeometry;
  private readonly sideWallEdgesGeo: THREE.EdgesGeometry;
  private readonly ceilingWallGeo: THREE.BoxGeometry;
  private readonly ceilingWallEdgesGeo: THREE.EdgesGeometry;

  // Shared materials (never disposed per entity)
  private readonly hitColliderMat = new THREE.MeshBasicMaterial({ visible: false });
  private readonly coreWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private readonly bombDarkMat = new THREE.MeshLambertMaterial({ color: 0x161124 });
  private readonly wallHazardMat: THREE.MeshBasicMaterial;
  private readonly wallEdgeMat = new THREE.LineBasicMaterial({ color: 0xfff3b0 });

  // Single InstancedMesh for all sphere translucent Z-trail discs (1 draw call)
  private readonly trailMesh: THREE.InstancedMesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private readonly trailDummy = new THREE.Object3D();
  private readonly trailColor = new THREE.Color();
  private readonly strikeColliderScratch: THREE.Mesh[] = [];

  private pulseClockSec = 0;

  constructor(textures: SynthTextureAtlas) {
    this.textures = textures;
    this.bombSpikesGeo = this.buildMergedBombSpikesGeometry();

    this.sideWallGeo = new THREE.BoxGeometry(this.sideWallWidth, TUNNEL_HEIGHT, 0.22);
    this.scaleBoxUvs(this.sideWallGeo, 1.0, 2.5);
    this.sideWallEdgesGeo = new THREE.EdgesGeometry(this.sideWallGeo);

    this.ceilingWallGeo = new THREE.BoxGeometry(TUNNEL_HALF_WIDTH * 2, 1.15, 0.22);
    this.scaleBoxUvs(this.ceilingWallGeo, 2.4, 1.0);
    this.ceilingWallEdgesGeo = new THREE.EdgesGeometry(this.ceilingWallGeo);

    this.wallHazardMat = new THREE.MeshBasicMaterial({
      map: textures.hazardStripeTexture,
      color: 0xffb347,
      transparent: true,
      opacity: 0.74,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const trailGeo = new THREE.CircleGeometry(0.115, 12);
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.trailMesh = new THREE.InstancedMesh(trailGeo, trailMat, TRAIL_POOL_CAPACITY);
    this.trailMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.trailMesh.frustumCulled = false;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const black = new THREE.Color(0x000000);
    for (let i = 0; i < TRAIL_POOL_CAPACITY; i += 1) {
      this.trailMesh.setMatrixAt(i, zeroMat);
      this.trailMesh.setColorAt(i, black);
    }
    this.trailMesh.instanceMatrix.needsUpdate = true;
    if (this.trailMesh.instanceColor) {
      this.trailMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.trailMesh.instanceColor.needsUpdate = true;
    }
    this.root.add(this.trailMesh);
  }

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
    const visual = this.createVisual(params.id, params.type, params.color, params.isGolden);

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

    visual.group.position.set(x, y, -TUNNEL_DEPTH_M);
    visual.group.visible = false;
    this.root.add(visual.group);

    this.entities.push({
      id: params.id,
      type: params.type,
      col: params.col,
      row: params.row,
      color: params.color,
      isGolden: params.isGolden,
      feintVariant: params.feintVariant,
      feintTriggered: false,
      feintFlashRemaining: 0,
      targetX: x,
      x,
      y,
      z: -TUNNEL_DEPTH_M,
      speedMps: params.speedMps,
      telegraphRemaining: params.telegraphSec,
      spawned: false,
      reversing: false,
      inStrikeZone: false,
      group: visual.group,
      visualGroup: visual.visualGroup,
      cageMesh: visual.cageMesh,
      cageMaterial: visual.cageMaterial,
      haloMaterial: visual.haloMaterial,
      spikeMaterial: visual.spikeMaterial,
      hitCollider: visual.hitCollider,
      strikeHighlight: visual.strikeHighlight,
      disposableMaterials: visual.disposableMaterials,
      trailX: new Float32Array(TRAIL_DISCS_PER_ENTITY),
      trailY: new Float32Array(TRAIL_DISCS_PER_ENTITY),
      trailZ: new Float32Array(TRAIL_DISCS_PER_ENTITY),
      trailCount: 0,
      trailSampleTimer: 0,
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
    flatStrikeZoneActive: boolean,
    onFeintMidpoint: (event: FeintMidpointEvent) => void,
  ): void {
    this.pulseClockSec += dt;

    // Animate scrolling diagonal hazard stripes on laser walls
    this.textures.hazardStripeTexture.offset.x =
      (this.textures.hazardStripeTexture.offset.x + dt * 0.85) % 1;
    this.textures.hazardStripeTexture.offset.y =
      (this.textures.hazardStripeTexture.offset.y - dt * 0.45) % 1;

    let trailInstanceIdx = 0;

    for (let idx = 0; idx < this.entities.length; idx += 1) {
      const entity = this.entities[idx];
      if (!entity.spawned) {
        entity.telegraphRemaining -= dt;
        if (entity.telegraphRemaining <= 0) {
          entity.spawned = true;
          entity.group.visible = true;
        }
        continue;
      }

      if (entity.reversing) {
        entity.inStrikeZone = false;
        if (entity.strikeHighlight) {
          entity.strikeHighlight.visible = false;
        }
        entity.z -= 24 * dt;
        entity.group.position.z = entity.z;
        entity.visualGroup.rotation.z += dt * 10;
        continue;
      }

      const speed = entity.speedMps || currentSpeedMps;
      entity.z += speed * dt;

      if (entity.type === 'feint' && !entity.feintTriggered && entity.z >= FEINT_TRIGGER_Z) {
        entity.feintTriggered = true;
        const fromX = entity.x;
        const variant = this.applyFeint(entity);
        entity.feintFlashRemaining = 0.28;
        onFeintMidpoint({
          entity,
          fromX,
          toX: entity.targetX,
          variant,
        });
      }

      if (Math.abs(entity.targetX - entity.x) > 0.002) {
        entity.x += (entity.targetX - entity.x) * Math.min(1, dt * 12);
      }

      entity.group.position.set(entity.x, entity.y, entity.z);

      // Update feint flash scale/wireframe feedback
      if (entity.feintFlashRemaining > 0) {
        entity.feintFlashRemaining = Math.max(0, entity.feintFlashRemaining - dt);
        const flashRatio = entity.feintFlashRemaining / 0.28;
        entity.visualGroup.scale.setScalar(1 + 0.38 * flashRatio);
        if (entity.cageMaterial && entity.feintFlashRemaining === 0) {
          entity.cageMaterial.color.setHex(COLOR_VALUES[entity.color]);
        }
      } else {
        entity.visualGroup.scale.setScalar(1);
      }

      // Spin outer wireframe cages and bomb warning rings
      if (entity.cageMesh) {
        const spinMult = entity.isGolden ? 1.6 : entity.type === 'bomb' ? 1.4 : 1.0;
        entity.cageMesh.rotation.y += dt * 2.6 * spinMult;
        entity.cageMesh.rotation.x += dt * 1.5 * spinMult;
      } else if (
        entity.isGolden ||
        entity.type === 'bomb' ||
        entity.type === 'feint' ||
        entity.type === 'cross'
      ) {
        entity.visualGroup.rotation.y += dt * 2.8;
        entity.visualGroup.rotation.x += dt * 1.4;
      }

      // Pulsing red emissive spikes on bombs
      if (entity.type === 'bomb' && entity.spikeMaterial) {
        const pulse = 0.55 + 0.45 * Math.sin(this.pulseClockSec * 16);
        entity.spikeMaterial.color.setRGB(1.0, 0.1 + 0.25 * pulse, 0.2 + 0.2 * pulse);
      }

      // Sample and render translucent Z-trails behind spheres
      if (entity.hitCollider) {
        entity.trailSampleTimer -= dt;
        if (entity.trailSampleTimer <= 0) {
          entity.trailSampleTimer = 0.032;
          for (let t = TRAIL_DISCS_PER_ENTITY - 1; t > 0; t -= 1) {
            entity.trailX[t] = entity.trailX[t - 1];
            entity.trailY[t] = entity.trailY[t - 1];
            entity.trailZ[t] = entity.trailZ[t - 1];
          }
          entity.trailX[0] = entity.x;
          entity.trailY[0] = entity.y;
          entity.trailZ[0] = entity.z - 0.14;
          if (entity.trailCount < TRAIL_DISCS_PER_ENTITY) {
            entity.trailCount += 1;
          }
        }

        const trailHex = entity.isGolden ? COLOR_VALUES.gold : COLOR_VALUES[entity.color];
        for (let t = 0; t < entity.trailCount; t += 1) {
          if (trailInstanceIdx >= TRAIL_POOL_CAPACITY) {
            break;
          }
          const fade = 1 - t / TRAIL_DISCS_PER_ENTITY;
          this.trailDummy.position.set(
            entity.trailX[t],
            entity.trailY[t],
            entity.trailZ[t] - t * 0.05,
          );
          this.trailDummy.rotation.set(0, 0, 0);
          this.trailDummy.scale.setScalar(0.9 * fade);
          this.trailDummy.updateMatrix();
          this.trailMesh.setMatrixAt(trailInstanceIdx, this.trailDummy.matrix);

          this.trailColor.setHex(trailHex).multiplyScalar(0.75 * fade);
          this.trailMesh.setColorAt(trailInstanceIdx, this.trailColor);
          trailInstanceIdx += 1;
        }

        // Strike zone highlighting for flat-screen play
        const inZone =
          flatStrikeZoneActive &&
          entity.z >= STRIKE_ZONE_FAR_Z &&
          entity.z <= STRIKE_ZONE_NEAR_Z;
        entity.inStrikeZone = inZone;

        if (entity.strikeHighlight) {
          entity.strikeHighlight.visible = inZone;
          if (inZone) {
            const pulse = 1 + 0.14 * Math.sin(this.pulseClockSec * 14);
            entity.strikeHighlight.scale.setScalar(pulse);
            entity.strikeHighlight.material.opacity =
              0.72 + 0.25 * Math.sin(this.pulseClockSec * 14);
          }
        }

        if (entity.haloMaterial) {
          entity.haloMaterial.opacity = inZone ? 0.92 : entity.isGolden ? 0.88 : 0.68;
        }
      }
    }

    // Zero out remaining unused trail slots
    if (trailInstanceIdx > 0 || this.entities.length === 0) {
      this.trailDummy.scale.setScalar(0);
      this.trailDummy.updateMatrix();
      for (let i = trailInstanceIdx; i < TRAIL_POOL_CAPACITY; i += 1) {
        this.trailMesh.setMatrixAt(i, this.trailDummy.matrix);
      }
      this.trailMesh.instanceMatrix.needsUpdate = true;
      if (this.trailMesh.instanceColor) {
        this.trailMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public getStrikeZoneColliders(): THREE.Mesh[] {
    this.strikeColliderScratch.length = 0;
    for (const entity of this.entities) {
      if (entity.spawned && !entity.reversing && entity.inStrikeZone && entity.hitCollider) {
        this.strikeColliderScratch.push(entity.hitCollider);
      }
    }
    return this.strikeColliderScratch;
  }

  public findIndexById(id: string): number {
    return this.entities.findIndex((entity) => entity.id === id);
  }

  public removeAt(index: number): void {
    const entity = this.entities[index];
    if (!entity) return;
    this.root.remove(entity.group);
    for (const mat of entity.disposableMaterials) {
      mat.dispose();
    }
    this.entities.splice(index, 1);
  }

  public clear(): void {
    while (this.entities.length > 0) {
      this.removeAt(0);
    }
    this.trailDummy.scale.setScalar(0);
    this.trailDummy.updateMatrix();
    for (let i = 0; i < TRAIL_POOL_CAPACITY; i += 1) {
      this.trailMesh.setMatrixAt(i, this.trailDummy.matrix);
    }
    this.trailMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.clear();

    this.coreSphereGeo.dispose();
    this.cageGeo.dispose();
    this.hitColliderGeo.dispose();
    this.strikeHighlightGeo.dispose();
    this.ringGeo.dispose();
    this.crossBarGeo.dispose();
    this.bombCoreGeo.dispose();
    this.bombSpikesGeo.dispose();
    this.sideWallGeo.dispose();
    this.sideWallEdgesGeo.dispose();
    this.ceilingWallGeo.dispose();
    this.ceilingWallEdgesGeo.dispose();

    this.hitColliderMat.dispose();
    this.coreWhiteMat.dispose();
    this.bombDarkMat.dispose();
    this.wallHazardMat.dispose();
    this.wallEdgeMat.dispose();

    this.trailMesh.geometry.dispose();
    this.trailMesh.material.dispose();
  }

  private applyFeint(entity: ActiveAttackEntity): FeintVariant {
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
      if (entity.haloMaterial) {
        entity.haloMaterial.color.setHex(hex);
      }
    }

    if (entity.cageMaterial) {
      entity.cageMaterial.color.setHex(0xffffff);
    }
    return variant;
  }

  private createVisual(
    id: string,
    type: AttackType,
    color: AttackColor,
    isGolden: boolean,
  ): {
    group: THREE.Group;
    visualGroup: THREE.Group;
    cageMesh?: THREE.Mesh;
    cageMaterial?: THREE.MeshBasicMaterial;
    haloMaterial?: THREE.SpriteMaterial;
    spikeMaterial?: THREE.MeshBasicMaterial;
    hitCollider?: THREE.Mesh;
    strikeHighlight?: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
    disposableMaterials: THREE.Material[];
  } {
    const group = new THREE.Group();
    const visualGroup = new THREE.Group();
    group.add(visualGroup);

    const disposableMaterials: THREE.Material[] = [];
    const hex = isGolden ? COLOR_VALUES.gold : COLOR_VALUES[color];

    // Laser hazard walls
    if (type === 'wall_left' || type === 'wall_right' || type === 'wall_ceiling') {
      const boxGeo = type === 'wall_ceiling' ? this.ceilingWallGeo : this.sideWallGeo;
      const edgeGeo = type === 'wall_ceiling' ? this.ceilingWallEdgesGeo : this.sideWallEdgesGeo;

      visualGroup.add(new THREE.Mesh(boxGeo, this.wallHazardMat));
      visualGroup.add(new THREE.LineSegments(edgeGeo, this.wallEdgeMat));
      return {
        group,
        visualGroup,
        disposableMaterials,
      };
    }

    const hitCollider = new THREE.Mesh(this.hitColliderGeo, this.hitColliderMat);
    hitCollider.userData = { entityId: id };
    group.add(hitCollider);

    const strikeHighlightMat = new THREE.MeshBasicMaterial({
      color: isGolden ? 0xffe066 : type === 'bomb' ? 0xff4d6d : 0xffffff,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    disposableMaterials.push(strikeHighlightMat);

    const strikeHighlight = new THREE.Mesh(this.strikeHighlightGeo, strikeHighlightMat);
    strikeHighlight.position.z = 0.16;
    strikeHighlight.visible = false;
    group.add(strikeHighlight);

    // Additive fake-bloom sprite behind sphere/bomb
    const haloMaterial = new THREE.SpriteMaterial({
      map: this.textures.haloTexture,
      color: hex,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: isGolden ? 0.88 : 0.68,
      depthWrite: false,
    });
    disposableMaterials.push(haloMaterial);

    const haloSprite = new THREE.Sprite(haloMaterial);
    haloSprite.scale.set(isGolden ? 0.82 : 0.66, isGolden ? 0.82 : 0.66, 1);
    haloSprite.position.z = -0.05;
    group.add(haloSprite);

    // Bomb: dark matte icosahedron + merged pulsing red spikes + rotating warning ring
    if (type === 'bomb') {
      visualGroup.add(new THREE.Mesh(this.bombCoreGeo, this.bombDarkMat));

      const spikeMaterial = new THREE.MeshBasicMaterial({ color: 0xff1e3c });
      disposableMaterials.push(spikeMaterial);
      visualGroup.add(new THREE.Mesh(this.bombSpikesGeo, spikeMaterial));

      const warnRingMat = new THREE.MeshBasicMaterial({
        color: 0xff4d6d,
        transparent: true,
        opacity: 0.88,
      });
      disposableMaterials.push(warnRingMat);
      const warnRing = new THREE.Mesh(this.ringGeo, warnRingMat);
      visualGroup.add(warnRing);

      return {
        group,
        visualGroup,
        cageMesh: warnRing,
        haloMaterial,
        spikeMaterial,
        hitCollider,
        strikeHighlight,
        disposableMaterials,
      };
    }

    // Normal / Cross / Feint / Golden: bright white core + rotating neon wireframe icosahedron cage
    visualGroup.add(new THREE.Mesh(this.coreSphereGeo, this.coreWhiteMat));

    const cageMaterial = new THREE.MeshBasicMaterial({
      color: hex,
      wireframe: true,
      transparent: true,
      opacity: 0.92,
    });
    disposableMaterials.push(cageMaterial);

    const cageMesh = new THREE.Mesh(this.cageGeo, cageMaterial);
    visualGroup.add(cageMesh);

    if (isGolden) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
      });
      disposableMaterials.push(ringMat);
      const ringA = new THREE.Mesh(this.ringGeo, ringMat);
      const ringB = new THREE.Mesh(this.ringGeo, ringMat);
      ringB.rotation.x = Math.PI / 2;
      visualGroup.add(ringA, ringB);
    } else if (type === 'cross') {
      const crossMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
      });
      disposableMaterials.push(crossMat);
      const bar1 = new THREE.Mesh(this.crossBarGeo, crossMat);
      bar1.rotation.z = Math.PI / 4;
      bar1.position.z = 0.16;
      const bar2 = new THREE.Mesh(this.crossBarGeo, crossMat);
      bar2.rotation.z = -Math.PI / 4;
      bar2.position.z = 0.16;
      visualGroup.add(bar1, bar2);
    } else if (type === 'feint') {
      const feintRingMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.72,
      });
      disposableMaterials.push(feintRingMat);
      visualGroup.add(new THREE.Mesh(this.ringGeo, feintRingMat));
    }

    return {
      group,
      visualGroup,
      cageMesh,
      cageMaterial,
      haloMaterial,
      hitCollider,
      strikeHighlight,
      disposableMaterials,
    };
  }

  private buildMergedBombSpikesGeometry(): THREE.BufferGeometry {
    const spikeDirs: ReadonlyArray<[number, number, number]> = [
      [0, 1, 0],
      [0, -1, 0],
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
      [0.7, 0.7, 0],
      [-0.7, 0.7, 0],
      [0.7, -0.7, 0],
      [-0.7, -0.7, 0],
    ];

    const proto = new THREE.ConeGeometry(0.036, 0.125, 5);
    const nonIndexed = proto.toNonIndexed();
    proto.dispose();

    const protoPos = nonIndexed.getAttribute('position') as THREE.BufferAttribute;
    const vertsPerSpike = protoPos.count;
    const mergedPositions = new Float32Array(spikeDirs.length * vertsPerSpike * 3);

    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3(1, 1, 1);
    const v = new THREE.Vector3();

    let offset = 0;
    for (const [dx, dy, dz] of spikeDirs) {
      dir.set(dx, dy, dz).normalize();
      quat.setFromUnitVectors(up, dir);
      pos.copy(dir).multiplyScalar(0.165);
      mat.compose(pos, quat, scale);

      for (let i = 0; i < vertsPerSpike; i += 1) {
        v.fromBufferAttribute(protoPos, i).applyMatrix4(mat);
        mergedPositions[offset] = v.x;
        mergedPositions[offset + 1] = v.y;
        mergedPositions[offset + 2] = v.z;
        offset += 3;
      }
    }

    nonIndexed.dispose();

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(mergedPositions, 3));
    merged.computeVertexNormals();
    return merged;
  }

  private scaleBoxUvs(geo: THREE.BoxGeometry, repeatX: number, repeatY: number): void {
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
    if (!uv) return;
    for (let i = 0; i < uv.count; i += 1) {
      uv.setXY(i, uv.getX(i) * repeatX, uv.getY(i) * repeatY);
    }
    uv.needsUpdate = true;
  }
}
