import * as THREE from 'three';

interface ParticleSlot {
  active: boolean;
  life: number;
  maxLife: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  baseColor: THREE.Color;
}

const POOL_SIZE = 220;

/**
 * Single-draw-call instanced triangular shard particle pool tuned for 72/90 FPS Quest performance.
 * Supports directional impact cones with zero hot allocations.
 */
export class ParticlePool {
  public readonly mesh: THREE.InstancedMesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>;
  private readonly slots: ParticleSlot[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly altUp = new THREE.Vector3(1, 0, 0);
  private cursor = 0;
  private hasActive = false;

  constructor() {
    const geometry = new THREE.ConeGeometry(0.036, 0.11, 3);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, POOL_SIZE);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    const black = new THREE.Color(0x000000);

    for (let i = 0; i < POOL_SIZE; i += 1) {
      this.slots.push({
        active: false,
        life: 0,
        maxLife: 0.45,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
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

  public burst(
    origin: THREE.Vector3,
    colorHex: number,
    count = 20,
    speed = 4.2,
    direction?: THREE.Vector3,
  ): void {
    let hasDir = false;
    if (direction && direction.lengthSq() > 0.0001) {
      this.tmpDir.copy(direction).normalize();
      const refUp = Math.abs(this.tmpDir.y) > 0.92 ? this.altUp : this.worldUp;
      this.tmpRight.crossVectors(this.tmpDir, refUp).normalize();
      this.tmpUp.crossVectors(this.tmpRight, this.tmpDir).normalize();
      hasDir = true;
    }

    for (let i = 0; i < count; i += 1) {
      const idx = this.cursor;
      const slot = this.slots[idx];
      this.cursor = (this.cursor + 1) % POOL_SIZE;

      slot.active = true;
      slot.life = 0;
      slot.maxLife = 0.34 + Math.random() * 0.24;
      slot.position.copy(origin);

      const mag = speed * (0.5 + Math.random() * 0.75);
      if (hasDir) {
        const angle = Math.random() * Math.PI * 2;
        const spread = 0.18 + Math.random() * 0.72;
        const forwardWeight = 0.72 + Math.random() * 0.55;
        slot.velocity
          .copy(this.tmpDir)
          .multiplyScalar(forwardWeight)
          .addScaledVector(this.tmpRight, Math.cos(angle) * spread)
          .addScaledVector(this.tmpUp, Math.sin(angle) * spread)
          .normalize()
          .multiplyScalar(mag);
      } else {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        slot.velocity.set(
          Math.sin(phi) * Math.cos(theta) * mag,
          Math.sin(phi) * Math.sin(theta) * mag + 0.8,
          Math.cos(phi) * mag,
        );
      }

      slot.baseColor.setHex(colorHex);
      this.mesh.setColorAt(idx, slot.baseColor);
    }

    this.hasActive = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public update(dt: number): void {
    if (!this.hasActive) {
      return;
    }

    let anyRemaining = false;
    for (let i = 0; i < POOL_SIZE; i += 1) {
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
      slot.velocity.y -= 4.2 * dt;
      slot.position.addScaledVector(slot.velocity, dt);

      const progress = slot.life / slot.maxLife;
      const scale = Math.max(0.01, 1 - progress);
      this.dummy.position.copy(slot.position);
      this.dummy.rotation.set(slot.life * 9, slot.life * 7, slot.life * 5);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);

      this.tmpColor.copy(slot.baseColor).multiplyScalar(1 - progress * 0.85);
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
