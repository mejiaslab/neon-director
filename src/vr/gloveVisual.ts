import * as THREE from 'three';

interface TrailSlot {
  active: boolean;
  life: number;
  maxLife: number;
  position: THREE.Vector3;
  baseColor: THREE.Color;
}

const TRAIL_POOL_SIZE = 28;

/**
 * Single-draw-call additive motion trail shared by both energy gloves.
 * Uses pre-allocated slots and scratch transforms for zero GC pressure.
 */
export class GloveTrailPool {
  public readonly mesh: THREE.InstancedMesh<THREE.OctahedronGeometry, THREE.MeshBasicMaterial>;
  private readonly slots: TrailSlot[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private cursor = 0;
  private hasActive = false;

  constructor() {
    const geometry = new THREE.OctahedronGeometry(0.055, 0);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, TRAIL_POOL_SIZE);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    const black = new THREE.Color(0x000000);

    for (let i = 0; i < TRAIL_POOL_SIZE; i += 1) {
      this.slots.push({
        active: false,
        life: 0,
        maxLife: 0.16,
        position: new THREE.Vector3(),
        baseColor: new THREE.Color(0x00f0ff),
      });
      this.mesh.setMatrixAt(i, zeroMatrix);
      this.mesh.setColorAt(i, black);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public emit(worldPos: THREE.Vector3, colorHex: number): void {
    const idx = this.cursor;
    const slot = this.slots[idx];
    this.cursor = (this.cursor + 1) % TRAIL_POOL_SIZE;

    slot.active = true;
    slot.life = 0;
    slot.maxLife = 0.16;
    slot.position.copy(worldPos);
    slot.baseColor.setHex(colorHex);

    this.dummy.position.copy(worldPos);
    this.dummy.rotation.set(idx * 0.4, idx * 0.7, 0);
    this.dummy.scale.setScalar(1);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(idx, this.dummy.matrix);
    this.mesh.setColorAt(idx, slot.baseColor);

    this.hasActive = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public update(dt: number): void {
    if (!this.hasActive) {
      return;
    }

    let anyRemaining = false;
    for (let i = 0; i < TRAIL_POOL_SIZE; i += 1) {
      const slot = this.slots[i];
      if (!slot.active) {
        continue;
      }

      slot.life += dt;
      if (slot.life >= slot.maxLife) {
        slot.active = false;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      anyRemaining = true;
      const ratio = 1 - slot.life / slot.maxLife;
      this.dummy.position.copy(slot.position);
      this.dummy.rotation.set(slot.life * 8, slot.life * 6, 0);
      this.dummy.scale.setScalar(Math.max(0.01, ratio * 0.95));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);

      this.tmpColor.copy(slot.baseColor).multiplyScalar(ratio * ratio);
      this.mesh.setColorAt(i, this.tmpColor);
    }

    this.hasActive = anyRemaining;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/**
 * Stylized faceted synthwave energy gauntlet with rotating gyro ring and additive halo.
 */
export class EnergyGloveVisual {
  public readonly group = new THREE.Group();

  private readonly shellGeo: THREE.OctahedronGeometry;
  private readonly coreGeo: THREE.OctahedronGeometry;
  private readonly ringGeo: THREE.TorusGeometry;

  private readonly shellMat: THREE.MeshLambertMaterial;
  private readonly wireMat: THREE.MeshBasicMaterial;
  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly haloMat: THREE.SpriteMaterial;

  private readonly ringMesh: THREE.Mesh;
  private readonly wireMesh: THREE.Mesh;
  private readonly haloSprite: THREE.Sprite;

  constructor(colorHex: number, haloTexture: THREE.Texture, scale = 1) {
    this.shellGeo = new THREE.OctahedronGeometry(1, 0);
    this.coreGeo = new THREE.OctahedronGeometry(0.038, 0);
    this.ringGeo = new THREE.TorusGeometry(0.105, 0.011, 6, 20);

    this.shellMat = new THREE.MeshLambertMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.88,
    });
    this.wireMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
    });
    this.coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
    });
    this.haloMat = new THREE.SpriteMaterial({
      map: haloTexture,
      color: colorHex,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });

    const shellMesh = new THREE.Mesh(this.shellGeo, this.shellMat);
    shellMesh.scale.set(0.072, 0.068, 0.115);

    this.wireMesh = new THREE.Mesh(this.shellGeo, this.wireMat);
    this.wireMesh.scale.set(0.078, 0.074, 0.122);

    const coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat);

    this.ringMesh = new THREE.Mesh(this.ringGeo, this.ringMat);
    this.ringMesh.rotation.x = Math.PI * 0.18;

    this.haloSprite = new THREE.Sprite(this.haloMat);
    this.haloSprite.scale.set(0.36, 0.36, 1);

    this.group.add(shellMesh, this.wireMesh, coreMesh, this.ringMesh, this.haloSprite);
    if (scale !== 1) {
      this.group.scale.setScalar(scale);
    }
  }

  public update(dt: number, activityBoost: number, haloOpacity?: number): void {
    const spinSpeed = 3.8 + activityBoost * 9.0;
    this.ringMesh.rotation.z += dt * spinSpeed;
    this.ringMesh.rotation.y += dt * (spinSpeed * 0.45);
    this.wireMesh.rotation.z -= dt * 1.4;

    if (haloOpacity !== undefined) {
      this.haloMat.opacity = haloOpacity;
      this.ringMat.opacity = Math.min(1, haloOpacity + 0.2);
    }
  }

  public dispose(): void {
    this.shellGeo.dispose();
    this.coreGeo.dispose();
    this.ringGeo.dispose();
    this.shellMat.dispose();
    this.wireMat.dispose();
    this.coreMat.dispose();
    this.ringMat.dispose();
    this.haloMat.dispose();
  }
}
