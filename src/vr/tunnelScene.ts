import * as THREE from 'three';
import {
  CEILING_OFFSET_M,
  DEFAULT_DESKTOP_HEAD_Y,
  GRID_COL_X,
  HIT_PLANE_Z,
  STRIKE_ZONE_FAR_Z,
  STRIKE_ZONE_NEAR_Z,
  TUNNEL_DEPTH_M,
  TUNNEL_HALF_WIDTH,
  TUNNEL_HEIGHT,
  WALL_SIDE_THRESHOLD_X,
} from '../game/constants';
import { computeRowHeights } from '../game/rules';
import type { AttackColor, AttackType, GridCoord, PhaseNumber } from '../game/types';

interface TelegraphPulse {
  material: THREE.MeshBasicMaterial;
  remaining: number;
  duration: number;
}

const COLOR_HEX: Record<AttackColor, number> = {
  cyan: 0x00f0ff,
  magenta: 0xff2bd6,
  red: 0xff2244,
  gold: 0xffd700,
  amber: 0xff9f1c,
};

/**
 * Synthwave 14m neon corridor with perspective arches, 3x3 target frame,
 * and 0.40s telegraph highlights for cells and walls.
 */
export class NeonTunnel {
  public readonly group = new THREE.Group();

  private readonly archMaterial: THREE.LineBasicMaterial;
  private readonly gridLinesMaterial: THREE.LineBasicMaterial;
  private readonly cellFrames: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[][] = [];
  private readonly cellTelegraphs: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[][] = [];
  private readonly wallTelegraphs: Record<'wall_left' | 'wall_right' | 'wall_ceiling', THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>>;
  private readonly strikeZoneGroup = new THREE.Group();
  private readonly strikeZoneFarMaterial: THREE.LineBasicMaterial;
  private readonly strikeZoneNearMaterial: THREE.LineBasicMaterial;
  private readonly strikeZoneFloorMaterial: THREE.MeshBasicMaterial;
  private readonly pulses: TelegraphPulse[] = [];
  private rowHeights: [number, number, number];
  private baseHeadY = DEFAULT_DESKTOP_HEAD_Y;
  private elapsedSec = 0;

  constructor() {
    this.rowHeights = computeRowHeights(this.baseHeadY);

    // 1. Floor + side rails luminous grid (single LineSegments draw call)
    const gridPoints: number[] = [];
    const halfW = TUNNEL_HALF_WIDTH;
    const depth = TUNNEL_DEPTH_M;

    for (let x = -halfW; x <= halfW + 0.001; x += 0.35) {
      gridPoints.push(x, 0, 0, x, 0, -depth);
    }
    for (let z = 0; z >= -depth; z -= 0.7) {
      gridPoints.push(-halfW, 0, z, halfW, 0, z);
    }
    // Side wall longitudinal neon rails
    for (const y of [0.55, 1.35, 2.15]) {
      gridPoints.push(-halfW, y, 0, -halfW, y, -depth);
      gridPoints.push(halfW, y, 0, halfW, y, -depth);
    }

    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPoints, 3));
    this.gridLinesMaterial = new THREE.LineBasicMaterial({
      color: 0x2d1b69,
      transparent: true,
      opacity: 0.78,
    });
    this.group.add(new THREE.LineSegments(gridGeo, this.gridLinesMaterial));

    // 2. Perspective neon arches every 2m along the 14m tunnel
    const archVerts = new Float32Array([
      -halfW, 0, 0, -halfW, TUNNEL_HEIGHT, 0,
      -halfW, TUNNEL_HEIGHT, 0, halfW, TUNNEL_HEIGHT, 0,
      halfW, TUNNEL_HEIGHT, 0, halfW, 0, 0,
    ]);
    const archGeo = new THREE.BufferGeometry();
    archGeo.setAttribute('position', new THREE.BufferAttribute(archVerts, 3));
    this.archMaterial = new THREE.LineBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.52,
    });

    for (let z = 0; z >= -depth; z -= 2) {
      const arch = new THREE.LineSegments(archGeo, this.archMaterial);
      arch.position.z = z;
      this.group.add(arch);
    }

    // 3. Subtle 3x3 hit-plane rings & far-tunnel telegraph rings
    const hitRingGeo = new THREE.RingGeometry(0.16, 0.185, 24);
    const teleRingGeo = new THREE.RingGeometry(0.21, 0.27, 24);

    for (let row = 0; row < 3; row += 1) {
      const hitRow: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];
      const teleRow: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];

      for (let col = 0; col < 3; col += 1) {
        const hitMat = new THREE.MeshBasicMaterial({
          color: 0x334155,
          transparent: true,
          opacity: 0.35,
          side: THREE.DoubleSide,
        });
        const hitMesh = new THREE.Mesh(hitRingGeo, hitMat);
        hitMesh.position.set(GRID_COL_X[col], this.rowHeights[row], HIT_PLANE_Z);
        this.group.add(hitMesh);
        hitRow.push(hitMesh);

        const teleMat = new THREE.MeshBasicMaterial({
          color: 0x00f0ff,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
        });
        const teleMesh = new THREE.Mesh(teleRingGeo, teleMat);
        teleMesh.position.set(GRID_COL_X[col], this.rowHeights[row], -TUNNEL_DEPTH_M + 0.3);
        this.group.add(teleMesh);
        teleRow.push(teleMesh);
      }

      this.cellFrames.push(hitRow);
      this.cellTelegraphs.push(teleRow);
    }

    // 4. Wall telegraph warning planes at the spawn gate
    const sideWidth = halfW - WALL_SIDE_THRESHOLD_X;
    const leftGeo = new THREE.PlaneGeometry(sideWidth, TUNNEL_HEIGHT);
    const rightGeo = new THREE.PlaneGeometry(sideWidth, TUNNEL_HEIGHT);
    const ceilingGeo = new THREE.PlaneGeometry(halfW * 2, 1.0);

    const makeWallTele = (geo: THREE.PlaneGeometry, x: number, y: number) => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff9f1c,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, -TUNNEL_DEPTH_M + 0.25);
      this.group.add(mesh);
      return mesh;
    };

    const sideCenterX = WALL_SIDE_THRESHOLD_X + sideWidth / 2;
    this.wallTelegraphs = {
      wall_left: makeWallTele(leftGeo, -sideCenterX, TUNNEL_HEIGHT / 2),
      wall_right: makeWallTele(rightGeo, sideCenterX, TUNNEL_HEIGHT / 2),
      wall_ceiling: makeWallTele(
        ceilingGeo,
        0,
        this.baseHeadY - CEILING_OFFSET_M + 0.5,
      ),
    };

    // 5. Flat-screen visible Strike Zone frame between z = -3.0m and z = -0.4m (hidden in WebXR)
    const defaultRows = computeRowHeights(DEFAULT_DESKTOP_HEAD_Y);
    const szHalfW = 0.94;
    const szBottom = defaultRows[2] - 0.28;
    const szTop = defaultRows[0] + 0.28;
    const szFar = STRIKE_ZONE_FAR_Z;
    const szNear = STRIKE_ZONE_NEAR_Z;

    const makeRectLoop = (z: number): THREE.BufferGeometry => {
      const verts = new Float32Array([
        -szHalfW, szBottom, z, szHalfW, szBottom, z,
        szHalfW, szBottom, z, szHalfW, szTop, z,
        szHalfW, szTop, z, -szHalfW, szTop, z,
        -szHalfW, szTop, z, -szHalfW, szBottom, z,
      ]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      return geo;
    };

    this.strikeZoneFarMaterial = new THREE.LineBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.72,
    });
    this.strikeZoneNearMaterial = new THREE.LineBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.85,
    });

    const railVerts = new Float32Array([
      -szHalfW, szBottom, szFar, -szHalfW, szBottom, szNear,
      szHalfW, szBottom, szFar, szHalfW, szBottom, szNear,
      -szHalfW, szTop, szFar, -szHalfW, szTop, szNear,
      szHalfW, szTop, szFar, szHalfW, szTop, szNear,
    ]);
    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.BufferAttribute(railVerts, 3));

    const floorGeo = new THREE.PlaneGeometry(szHalfW * 2, Math.abs(szNear - szFar));
    this.strikeZoneFloorMaterial = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const floorStrip = new THREE.Mesh(floorGeo, this.strikeZoneFloorMaterial);
    floorStrip.rotation.x = -Math.PI / 2;
    floorStrip.position.set(0, szBottom, (szFar + szNear) / 2);

    this.strikeZoneGroup.add(
      new THREE.LineSegments(makeRectLoop(szFar), this.strikeZoneFarMaterial),
      new THREE.LineSegments(makeRectLoop(szNear), this.strikeZoneNearMaterial),
      new THREE.LineSegments(railGeo, this.strikeZoneFarMaterial),
      floorStrip,
    );
    this.group.add(this.strikeZoneGroup);
  }

  public setStrikeZoneVisible(visible: boolean): void {
    this.strikeZoneGroup.visible = visible;
  }

  public setBaseHeadY(baseHeadY: number): void {
    this.baseHeadY = baseHeadY;
    this.rowHeights = computeRowHeights(baseHeadY);

    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        this.cellFrames[row][col].position.y = this.rowHeights[row];
        this.cellTelegraphs[row][col].position.y = this.rowHeights[row];
      }
    }

    this.wallTelegraphs.wall_ceiling.position.y = baseHeadY - CEILING_OFFSET_M + 0.5;
    this.strikeZoneGroup.position.y = baseHeadY - DEFAULT_DESKTOP_HEAD_Y;
  }

  public getRowHeights(): [number, number, number] {
    return this.rowHeights;
  }

  public setPhasePalette(phase: PhaseNumber): void {
    if (phase === 1) {
      this.archMaterial.color.setHex(0x00f0ff);
      this.gridLinesMaterial.color.setHex(0x311b92);
    } else if (phase === 2) {
      this.archMaterial.color.setHex(0xe879f9);
      this.gridLinesMaterial.color.setHex(0x581c87);
    } else {
      this.archMaterial.color.setHex(0xf43f5e);
      this.gridLinesMaterial.color.setHex(0x701a75);
    }
  }

  public triggerTelegraph(
    type: AttackType,
    col: GridCoord,
    row: GridCoord,
    color: AttackColor,
    durationSec: number,
  ): void {
    const hex = COLOR_HEX[color];
    if (type === 'wall_left' || type === 'wall_right' || type === 'wall_ceiling') {
      const mat = this.wallTelegraphs[type].material;
      mat.color.setHex(hex);
      mat.opacity = 0.48;
      this.pulses.push({ material: mat, remaining: durationSec, duration: durationSec });
      return;
    }

    const teleMat = this.cellTelegraphs[row][col].material;
    teleMat.color.setHex(hex);
    teleMat.opacity = 0.95;
    this.pulses.push({ material: teleMat, remaining: durationSec, duration: durationSec });
  }

  public update(dt: number): void {
    this.elapsedSec += dt;
    if (this.strikeZoneGroup.visible) {
      const pulse = 0.65 + 0.2 * Math.sin(this.elapsedSec * 4.2);
      this.strikeZoneNearMaterial.opacity = pulse;
      this.strikeZoneFarMaterial.opacity = 0.45 + 0.18 * Math.sin(this.elapsedSec * 4.2 + 0.8);
      this.strikeZoneFloorMaterial.opacity = 0.08 + 0.04 * Math.sin(this.elapsedSec * 4.2);
    }

    for (let i = this.pulses.length - 1; i >= 0; i -= 1) {
      const pulse = this.pulses[i];
      pulse.remaining -= dt;
      if (pulse.remaining <= 0) {
        pulse.material.opacity = 0;
        this.pulses.splice(i, 1);
      } else {
        const ratio = pulse.remaining / pulse.duration;
        pulse.material.opacity = ratio * 0.95;
      }
    }
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
