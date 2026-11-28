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
import type { SynthTextureAtlas } from './synthTextures';

interface TelegraphPulse {
  material: THREE.MeshBasicMaterial;
  remaining: number;
  duration: number;
  isWall: boolean;
}

interface PhasePalette {
  arch: number;
  grid: number;
  mountain: number;
  speed: number;
  sunHalo: number;
  bg: number;
}

interface SpeedLineSlot {
  x: number;
  y: number;
  z: number;
  speedMult: number;
  lengthScale: number;
}

const COLOR_HEX: Record<AttackColor, number> = {
  cyan: 0x00f0ff,
  magenta: 0xff2bd6,
  red: 0xff2244,
  gold: 0xffd700,
  amber: 0xff9f1c,
};

const PHASE_PALETTES: Record<PhaseNumber, PhasePalette> = {
  1: {
    arch: 0x00f0ff,
    grid: 0x1d4ed8,
    mountain: 0x0ea5e9,
    speed: 0x38bdf8,
    sunHalo: 0xff3b9a,
    bg: 0x050718,
  },
  2: {
    arch: 0xe879f9,
    grid: 0x6b21a8,
    mountain: 0xd946ef,
    speed: 0xf472b6,
    sunHalo: 0xc026d3,
    bg: 0x0c041c,
  },
  3: {
    arch: 0xff2a55,
    grid: 0x9a3412,
    mountain: 0xf59e0b,
    speed: 0xfbbf24,
    sunHalo: 0xff5e1a,
    bg: 0x16040b,
  },
};

const PALETTE_TRANSITION_SEC = 1.5;
const ARCH_SPACING_M = 2.0;
const ARCH_COUNT = 9;
const GRID_STEP_Z = 0.8;
const SPEED_LINE_COUNT = 48;

export interface NeonTunnelOptions {
  ambientOnly?: boolean;
}

/**
 * Synthwave neon corridor with scrolling arches & floor grid, segmented Outrun sun,
 * starfield, wireframe low-poly mountains, lateral speed lines, and smooth phase palettes.
 */
export class NeonTunnel {
  public readonly group = new THREE.Group();

  private readonly ambientOnly: boolean;
  private readonly archInstancedMesh: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
  private readonly archMaterial: THREE.MeshBasicMaterial;
  private readonly gridLinesMaterial: THREE.LineBasicMaterial;
  private readonly crossGridLines: THREE.LineSegments;
  private readonly crossGridMaterial: THREE.LineBasicMaterial;
  private readonly mountainWireMaterial: THREE.LineBasicMaterial;
  private readonly speedLinesMesh: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
  private readonly speedLinesMaterial: THREE.MeshBasicMaterial;
  private readonly speedSlots: SpeedLineSlot[] = [];

  private readonly sunMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly sunHaloSprite: THREE.Sprite;
  private readonly sunHaloMaterial: THREE.SpriteMaterial;

  private readonly cellFrames: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[][] = [];
  private readonly cellTelegraphs: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[][] = [];
  private readonly wallTelegraphs: Record<
    'wall_left' | 'wall_right' | 'wall_ceiling',
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  >;
  private readonly strikeZoneGroup = new THREE.Group();
  private readonly strikeZoneFarMaterial: THREE.LineBasicMaterial;
  private readonly strikeZoneNearMaterial: THREE.LineBasicMaterial;
  private readonly strikeZoneFloorMaterial: THREE.MeshBasicMaterial;
  private readonly pulses: TelegraphPulse[] = [];

  private rowHeights: [number, number, number];
  private baseHeadY = DEFAULT_DESKTOP_HEAD_Y;
  private elapsedSec = 0;
  private archScrollM = 0;
  private gridScrollM = 0;
  private damageFlashRemaining = 0;

  // Palette interpolation state (zero allocations during update)
  private paletteTransitionProgress = 1;
  private readonly fromArchColor = new THREE.Color(PHASE_PALETTES[1].arch);
  private readonly toArchColor = new THREE.Color(PHASE_PALETTES[1].arch);
  private readonly currentArchColor = new THREE.Color(PHASE_PALETTES[1].arch);

  private readonly fromGridColor = new THREE.Color(PHASE_PALETTES[1].grid);
  private readonly toGridColor = new THREE.Color(PHASE_PALETTES[1].grid);
  private readonly currentGridColor = new THREE.Color(PHASE_PALETTES[1].grid);

  private readonly fromMountainColor = new THREE.Color(PHASE_PALETTES[1].mountain);
  private readonly toMountainColor = new THREE.Color(PHASE_PALETTES[1].mountain);

  private readonly fromSpeedColor = new THREE.Color(PHASE_PALETTES[1].speed);
  private readonly toSpeedColor = new THREE.Color(PHASE_PALETTES[1].speed);

  private readonly fromSunHaloColor = new THREE.Color(PHASE_PALETTES[1].sunHalo);
  private readonly toSunHaloColor = new THREE.Color(PHASE_PALETTES[1].sunHalo);

  private readonly fromBgColor = new THREE.Color(PHASE_PALETTES[1].bg);
  private readonly toBgColor = new THREE.Color(PHASE_PALETTES[1].bg);
  private readonly currentBgColor = new THREE.Color(PHASE_PALETTES[1].bg);

  private readonly damageCrimsonColor = new THREE.Color(0xff1e38);
  private readonly beatTintWhite = new THREE.Color(0xffffff);
  private readonly tmpDummy = new THREE.Object3D();

  constructor(textures: SynthTextureAtlas, options?: NeonTunnelOptions) {
    this.ambientOnly = options?.ambientOnly ?? false;
    this.rowHeights = computeRowHeights(this.baseHeadY);

    const halfW = TUNNEL_HALF_WIDTH;
    const depth = TUNNEL_DEPTH_M;
    const visualDepth = depth + 2.5;

    // 1. Static longitudinal floor lines + side wall neon rails (1 draw call)
    const staticGridPoints: number[] = [];
    for (let x = -halfW; x <= halfW + 0.001; x += 0.35) {
      staticGridPoints.push(x, 0, 1.0, x, 0, -visualDepth);
    }
    for (const y of [0.55, 1.35, 2.15]) {
      staticGridPoints.push(-halfW, y, 1.0, -halfW, y, -visualDepth);
      staticGridPoints.push(halfW, y, 1.0, halfW, y, -visualDepth);
    }

    const staticGridGeo = new THREE.BufferGeometry();
    staticGridGeo.setAttribute('position', new THREE.Float32BufferAttribute(staticGridPoints, 3));
    this.gridLinesMaterial = new THREE.LineBasicMaterial({
      color: PHASE_PALETTES[1].grid,
      transparent: true,
      opacity: 0.82,
    });
    this.group.add(new THREE.LineSegments(staticGridGeo, this.gridLinesMaterial));

    // 2. Scrolling transverse floor lines (1 draw call, shifted along Z modulo GRID_STEP_Z)
    const crossGridPoints: number[] = [];
    for (let z = 0; z >= -visualDepth - GRID_STEP_Z; z -= GRID_STEP_Z) {
      crossGridPoints.push(-halfW, 0.002, z, halfW, 0.002, z);
    }
    const crossGridGeo = new THREE.BufferGeometry();
    crossGridGeo.setAttribute('position', new THREE.Float32BufferAttribute(crossGridPoints, 3));
    this.crossGridMaterial = new THREE.LineBasicMaterial({
      color: PHASE_PALETTES[1].grid,
      transparent: true,
      opacity: 0.72,
    });
    this.crossGridLines = new THREE.LineSegments(crossGridGeo, this.crossGridMaterial);
    this.group.add(this.crossGridLines);

    // 3. Scrolling neon tunnel arches (single InstancedMesh draw call)
    const archBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.archMaterial = new THREE.MeshBasicMaterial({
      color: PHASE_PALETTES[1].arch,
      transparent: true,
      opacity: 0.68,
    });
    this.archInstancedMesh = new THREE.InstancedMesh(archBoxGeo, this.archMaterial, ARCH_COUNT * 3);
    this.archInstancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.archInstancedMesh.frustumCulled = false;
    this.group.add(this.archInstancedMesh);
    this.updateArchInstances(1.0);

    // 4. Synthwave Horizon: Outrun segmented sun + additive corona + starfield + low-poly mountains
    this.sunHaloMaterial = new THREE.SpriteMaterial({
      map: textures.haloTexture,
      color: PHASE_PALETTES[1].sunHalo,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      fog: false,
    });
    this.sunHaloSprite = new THREE.Sprite(this.sunHaloMaterial);
    this.sunHaloSprite.position.set(0, 4.8, -34.6);
    this.sunHaloSprite.scale.set(21, 21, 1);
    this.group.add(this.sunHaloSprite);

    const sunGeo = new THREE.PlaneGeometry(11.2, 11.2);
    const sunMat = new THREE.MeshBasicMaterial({
      map: textures.sunTexture,
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    this.sunMesh = new THREE.Mesh(sunGeo, sunMat);
    this.sunMesh.position.set(0, 4.8, -34.0);
    this.group.add(this.sunMesh);

    // Starfield (single Points draw call, ~360 stars)
    this.group.add(this.buildStarfield());

    // Low-poly wireframe mountains flanking the corridor (1 fill + 1 wireframe draw call)
    const mountainGeo = this.buildMountainsGeometry();
    const mountainFillMat = new THREE.MeshBasicMaterial({
      color: 0x060314,
      fog: false,
    });
    const mountainFill = new THREE.Mesh(mountainGeo, mountainFillMat);
    const mountainWireGeo = new THREE.WireframeGeometry(mountainGeo);
    this.mountainWireMaterial = new THREE.LineBasicMaterial({
      color: PHASE_PALETTES[1].mountain,
      transparent: true,
      opacity: 0.65,
      fog: false,
    });
    const mountainWire = new THREE.LineSegments(mountainWireGeo, this.mountainWireMaterial);
    this.group.add(mountainFill, mountainWire);

    // 5. Lateral speed lines (single InstancedMesh draw call)
    const speedGeo = new THREE.BoxGeometry(0.018, 0.018, 1.35);
    this.speedLinesMaterial = new THREE.MeshBasicMaterial({
      color: PHASE_PALETTES[1].speed,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.speedLinesMesh = new THREE.InstancedMesh(
      speedGeo,
      this.speedLinesMaterial,
      SPEED_LINE_COUNT,
    );
    this.speedLinesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.speedLinesMesh.frustumCulled = false;

    for (let i = 0; i < SPEED_LINE_COUNT; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      const onCeiling = i % 5 === 0;
      const x = onCeiling
        ? (Math.random() - 0.5) * (halfW * 1.7)
        : side * (halfW - 0.08 + Math.random() * 0.45);
      const y = onCeiling
        ? TUNNEL_HEIGHT - 0.06 + Math.random() * 0.35
        : 0.25 + Math.random() * (TUNNEL_HEIGHT - 0.35);
      const z = -Math.random() * 17;
      this.speedSlots.push({
        x,
        y,
        z,
        speedMult: 1.65 + Math.random() * 0.75,
        lengthScale: 0.65 + Math.random() * 0.9,
      });
    }
    this.updateSpeedLineInstances(0, 5.0);
    this.group.add(this.speedLinesMesh);

    // 6. 3x3 hit-plane rings & far-tunnel telegraph rings (hidden in ambient lobby mode)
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
        hitMesh.visible = !this.ambientOnly;
        this.group.add(hitMesh);
        hitRow.push(hitMesh);

        const teleMat = new THREE.MeshBasicMaterial({
          color: 0x00f0ff,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const teleMesh = new THREE.Mesh(teleRingGeo, teleMat);
        teleMesh.position.set(GRID_COL_X[col], this.rowHeights[row], -TUNNEL_DEPTH_M + 0.3);
        teleMesh.visible = !this.ambientOnly;
        this.group.add(teleMesh);
        teleRow.push(teleMesh);
      }

      this.cellFrames.push(hitRow);
      this.cellTelegraphs.push(teleRow);
    }

    // 7. Directional chevron wall telegraphs at spawn gate
    const sideWidth = halfW - WALL_SIDE_THRESHOLD_X;
    const leftGeo = new THREE.PlaneGeometry(sideWidth, TUNNEL_HEIGHT);
    const rightGeo = new THREE.PlaneGeometry(sideWidth, TUNNEL_HEIGHT);
    const ceilingGeo = new THREE.PlaneGeometry(halfW * 2, 1.0);

    const makeWallTele = (
      geo: THREE.PlaneGeometry,
      texture: THREE.Texture,
      x: number,
      y: number,
    ) => {
      const mat = new THREE.MeshBasicMaterial({
        map: texture,
        color: 0xffb703,
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, -TUNNEL_DEPTH_M + 0.25);
      mesh.visible = !this.ambientOnly;
      this.group.add(mesh);
      return mesh;
    };

    const sideCenterX = WALL_SIDE_THRESHOLD_X + sideWidth / 2;
    this.wallTelegraphs = {
      wall_left: makeWallTele(
        leftGeo,
        textures.arrowRightTexture,
        -sideCenterX,
        TUNNEL_HEIGHT / 2,
      ),
      wall_right: makeWallTele(
        rightGeo,
        textures.arrowLeftTexture,
        sideCenterX,
        TUNNEL_HEIGHT / 2,
      ),
      wall_ceiling: makeWallTele(
        ceilingGeo,
        textures.arrowDownTexture,
        0,
        this.baseHeadY - CEILING_OFFSET_M + 0.5,
      ),
    };

    // 8. Flat-screen visible Strike Zone frame between z = -3.0m and z = -0.4m (hidden in WebXR & lobby)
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
    this.strikeZoneGroup.visible = !this.ambientOnly;
    this.group.add(this.strikeZoneGroup);
  }

  public setStrikeZoneVisible(visible: boolean): void {
    if (this.ambientOnly) {
      this.strikeZoneGroup.visible = false;
      return;
    }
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

  public getCurrentBgColor(): THREE.Color {
    return this.currentBgColor;
  }

  public setPhasePalette(phase: PhaseNumber, instant = false): void {
    const target = PHASE_PALETTES[phase];
    if (instant) {
      this.fromArchColor.setHex(target.arch);
      this.toArchColor.setHex(target.arch);
      this.fromGridColor.setHex(target.grid);
      this.toGridColor.setHex(target.grid);
      this.fromMountainColor.setHex(target.mountain);
      this.toMountainColor.setHex(target.mountain);
      this.fromSpeedColor.setHex(target.speed);
      this.toSpeedColor.setHex(target.speed);
      this.fromSunHaloColor.setHex(target.sunHalo);
      this.toSunHaloColor.setHex(target.sunHalo);
      this.fromBgColor.setHex(target.bg);
      this.toBgColor.setHex(target.bg);
      this.paletteTransitionProgress = 1;
      this.applyInterpolatedPalette(1, 0);
      return;
    }

    this.fromArchColor.copy(this.currentArchColor);
    this.toArchColor.setHex(target.arch);
    this.fromGridColor.copy(this.currentGridColor);
    this.toGridColor.setHex(target.grid);
    this.fromMountainColor.copy(this.mountainWireMaterial.color);
    this.toMountainColor.setHex(target.mountain);
    this.fromSpeedColor.copy(this.speedLinesMaterial.color);
    this.toSpeedColor.setHex(target.speed);
    this.fromSunHaloColor.copy(this.sunHaloMaterial.color);
    this.toSunHaloColor.setHex(target.sunHalo);
    this.fromBgColor.copy(this.currentBgColor);
    this.toBgColor.setHex(target.bg);
    this.paletteTransitionProgress = 0;
  }

  public triggerDamageFlash(): void {
    this.damageFlashRemaining = 0.28;
  }

  public triggerTelegraph(
    type: AttackType,
    col: GridCoord,
    row: GridCoord,
    color: AttackColor,
    durationSec: number,
  ): void {
    if (this.ambientOnly) {
      return;
    }
    const hex = COLOR_HEX[color];
    if (type === 'wall_left' || type === 'wall_right' || type === 'wall_ceiling') {
      const mat = this.wallTelegraphs[type].material;
      mat.color.setHex(hex);
      mat.opacity = 0.92;
      this.pulses.push({
        material: mat,
        remaining: durationSec,
        duration: durationSec,
        isWall: true,
      });
      return;
    }

    const teleMat = this.cellTelegraphs[row][col].material;
    teleMat.color.setHex(hex);
    teleMat.opacity = 0.95;
    this.pulses.push({
      material: teleMat,
      remaining: durationSec,
      duration: durationSec,
      isWall: false,
    });
  }

  public update(dt: number, speedMps = 7.0, beatIntensity = 0): void {
    this.elapsedSec += dt;

    // 1. Scroll floor transverse lines & neon arches at active phase speed
    this.gridScrollM = (this.gridScrollM + speedMps * dt) % GRID_STEP_Z;
    this.crossGridLines.position.z = this.gridScrollM;

    this.archScrollM = (this.archScrollM + speedMps * dt) % ARCH_SPACING_M;
    const beatScale = 1 + beatIntensity * 0.35;
    this.updateArchInstances(beatScale);

    // 2. Stream lateral speed lines
    this.updateSpeedLineInstances(dt, speedMps);

    // 3. Smooth 1.5s palette interpolation + beat & damage flash reactivity
    if (this.paletteTransitionProgress < 1) {
      this.paletteTransitionProgress = Math.min(
        1,
        this.paletteTransitionProgress + dt / PALETTE_TRANSITION_SEC,
      );
    }

    if (this.damageFlashRemaining > 0) {
      this.damageFlashRemaining = Math.max(0, this.damageFlashRemaining - dt);
    }
    this.applyInterpolatedPalette(this.paletteTransitionProgress, beatIntensity);

    // 4. Pulse retro sun & corona to the beat
    const sunScale = 1 + beatIntensity * 0.032;
    this.sunMesh.scale.setScalar(sunScale);
    const haloScale = 20.5 + beatIntensity * 3.2;
    this.sunHaloSprite.scale.set(haloScale, haloScale, 1);
    this.sunHaloMaterial.opacity = 0.54 + beatIntensity * 0.22;

    // 5. Strike zone & telegraph pulses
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
        if (pulse.isWall) {
          const blink = 0.65 + 0.35 * Math.sin((1 - ratio) * Math.PI * 6);
          pulse.material.opacity = Math.min(1, ratio * 1.15) * blink;
        } else {
          pulse.material.opacity = ratio * 0.95;
        }
      }
    }
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.LineSegments ||
        obj instanceof THREE.Points
      ) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      } else if (obj instanceof THREE.Sprite) {
        obj.material.dispose();
      }
    });
  }

  private applyInterpolatedPalette(t: number, beatIntensity: number): void {
    this.currentArchColor.lerpColors(this.fromArchColor, this.toArchColor, t);
    this.currentGridColor.lerpColors(this.fromGridColor, this.toGridColor, t);
    this.mountainWireMaterial.color.lerpColors(this.fromMountainColor, this.toMountainColor, t);
    this.speedLinesMaterial.color.lerpColors(this.fromSpeedColor, this.toSpeedColor, t);
    this.sunHaloMaterial.color.lerpColors(this.fromSunHaloColor, this.toSunHaloColor, t);
    this.currentBgColor.lerpColors(this.fromBgColor, this.toBgColor, t);

    this.gridLinesMaterial.color.copy(this.currentGridColor);
    this.crossGridMaterial.color.copy(this.currentGridColor);

    if (this.damageFlashRemaining > 0) {
      const flashRatio = this.damageFlashRemaining / 0.28;
      this.archMaterial.color.lerpColors(
        this.currentArchColor,
        this.damageCrimsonColor,
        Math.min(1, flashRatio * 1.15),
      );
      this.archMaterial.opacity = 0.72 + 0.28 * flashRatio;
    } else {
      this.archMaterial.color
        .copy(this.currentArchColor)
        .lerp(this.beatTintWhite, beatIntensity * 0.22);
      this.archMaterial.opacity = 0.56 + beatIntensity * 0.24;
    }
  }

  private updateArchInstances(beatScale: number): void {
    const halfW = TUNNEL_HALF_WIDTH;
    const thickness = 0.032 * beatScale;
    let instanceIdx = 0;

    for (let i = 0; i < ARCH_COUNT; i += 1) {
      const z = 0.5 - i * ARCH_SPACING_M + this.archScrollM;

      // Left pillar
      this.tmpDummy.position.set(-halfW, TUNNEL_HEIGHT / 2, z);
      this.tmpDummy.rotation.set(0, 0, 0);
      this.tmpDummy.scale.set(thickness, TUNNEL_HEIGHT, thickness);
      this.tmpDummy.updateMatrix();
      this.archInstancedMesh.setMatrixAt(instanceIdx, this.tmpDummy.matrix);
      instanceIdx += 1;

      // Ceiling bar
      this.tmpDummy.position.set(0, TUNNEL_HEIGHT, z);
      this.tmpDummy.scale.set(halfW * 2 + thickness, thickness, thickness);
      this.tmpDummy.updateMatrix();
      this.archInstancedMesh.setMatrixAt(instanceIdx, this.tmpDummy.matrix);
      instanceIdx += 1;

      // Right pillar
      this.tmpDummy.position.set(halfW, TUNNEL_HEIGHT / 2, z);
      this.tmpDummy.scale.set(thickness, TUNNEL_HEIGHT, thickness);
      this.tmpDummy.updateMatrix();
      this.archInstancedMesh.setMatrixAt(instanceIdx, this.tmpDummy.matrix);
      instanceIdx += 1;
    }

    this.archInstancedMesh.instanceMatrix.needsUpdate = true;
  }

  private updateSpeedLineInstances(dt: number, speedMps: number): void {
    for (let i = 0; i < SPEED_LINE_COUNT; i += 1) {
      const slot = this.speedSlots[i];
      if (dt > 0) {
        slot.z += speedMps * slot.speedMult * dt;
        if (slot.z > 1.2) {
          slot.z -= 18.2;
        }
      }

      this.tmpDummy.position.set(slot.x, slot.y, slot.z);
      this.tmpDummy.rotation.set(0, 0, 0);
      this.tmpDummy.scale.set(1, 1, slot.lengthScale);
      this.tmpDummy.updateMatrix();
      this.speedLinesMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }

    this.speedLinesMesh.instanceMatrix.needsUpdate = true;
  }

  private buildStarfield(): THREE.Points {
    const count = 360;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);

    const palette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0x67e8f9),
      new THREE.Color(0xe879f9),
      new THREE.Color(0xfde047),
    ];

    for (let i = 0; i < count; i += 1) {
      // Deterministic pseudo-random distribution for consistent framing
      const s1 = Math.sin(i * 12.9898) * 43758.5453;
      const s2 = Math.sin(i * 78.233) * 19341.123;
      const s3 = Math.sin(i * 37.719) * 28491.771;
      const rx = s1 - Math.floor(s1);
      const ry = s2 - Math.floor(s2);
      const rz = s3 - Math.floor(s3);

      positions[i * 3] = (rx - 0.5) * 66;
      positions[i * 3 + 1] = 2.6 + ry * 22;
      positions[i * 3 + 2] = -28 - rz * 18;

      const c = palette[i % palette.length];
      const dim = 0.55 + (i % 5) * 0.1;
      colors[i * 3] = c.r * dim;
      colors[i * 3 + 1] = c.g * dim;
      colors[i * 3 + 2] = c.b * dim;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.17,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      fog: false,
      depthWrite: false,
    });

    return new THREE.Points(geo, mat);
  }

  private buildMountainsGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const cols = 12;
    const rows = 9;
    const zStart = -8;
    const zEnd = -33.5;

    const sampleHeight = (sideSign: number, col: number, row: number): number => {
      if (col === 0) return 0;
      const xNorm = col / cols;
      const zNorm = row / rows;
      const waveA = Math.abs(Math.sin(col * 1.45 + row * 1.15 + sideSign * 0.9));
      const waveB = Math.abs(Math.cos(col * 0.7 - row * 1.65));
      const ridge = (0.35 + xNorm * 0.85) * (1.2 + zNorm * 1.4);
      return 0.4 + ridge * (0.45 + 0.55 * waveA) + waveB * 1.35;
    };

    const appendFlank = (sideSign: number) => {
      const xInner = sideSign * 2.15;
      const xOuter = sideSign * 23.0;

      for (let r = 0; r < rows; r += 1) {
        const z0 = THREE.MathUtils.lerp(zStart, zEnd, r / rows);
        const z1 = THREE.MathUtils.lerp(zStart, zEnd, (r + 1) / rows);

        for (let c = 0; c < cols; c += 1) {
          const x0 = THREE.MathUtils.lerp(xInner, xOuter, c / cols);
          const x1 = THREE.MathUtils.lerp(xInner, xOuter, (c + 1) / cols);

          const h00 = sampleHeight(sideSign, c, r);
          const h10 = sampleHeight(sideSign, c + 1, r);
          const h01 = sampleHeight(sideSign, c, r + 1);
          const h11 = sampleHeight(sideSign, c + 1, r + 1);

          if (sideSign > 0) {
            positions.push(
              x0, h00, z0, x1, h10, z0, x1, h11, z1,
              x0, h00, z0, x1, h11, z1, x0, h01, z1,
            );
          } else {
            positions.push(
              x0, h00, z0, x1, h11, z1, x1, h10, z0,
              x0, h00, z0, x0, h01, z1, x1, h11, z1,
            );
          }
        }
      }
    };

    appendFlank(-1);
    appendFlank(1);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
  }
}
