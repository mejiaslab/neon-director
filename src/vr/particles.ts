import * as THREE from 'three';

interface ParticleSlot {
  active: boolean;
  life: number;
  maxLife: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  color: THREE.Color;
}

const POOL_SIZE = 160;

/**
 * Single-draw-call instanced particle burst pool tuned for 72/90 FPS Quest performance.
 */
export class ParticlePool {
  public readonly mesh: THREE.InstancedMesh<THREE.OctahedronGeometry, THREE.MeshBasicMaterial>;
  private readonly slots: ParticleSlot[] = [];
  private readonly dummy = new THREE.Object3D();
  private cursor = 0;

  constructor() {
    const geometry = new THREE.OctahedronGeometry(0.045, 0);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, POOL_SIZE);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    const defaultColor = new THREE.Color(0x00f0ff);

    for (let i = 0; i < POOL_SIZE; i += 1) {
      this.slots.push({
        active: false,
        life: 0,
        maxLife: 0.45,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        color: new THREE.Color(0x00f0ff),
      });
      this.mesh.setMatrixAt(i, zeroMatrix);
      this.mesh.setColorAt(i, defaultColor);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public burst(origin: THREE.Vector3, colorHex: number, count = 18, speed = 3.8): void {
    for (let i = 0; i < count; i += 1) {
      const slot = this.slots[this.cursor];
      this.cursor = (this.cursor + 1) % POOL_SIZE;

      slot.active = true;
      slot.life = 0;
      slot.maxLife = 0.35 + Math.random() * 0.25;
      slot.position.copy(origin);

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const mag = speed * (0.45 + Math.random() * 0.75);
      slot.velocity.set(
        Math.sin(phi) * Math.cos(theta) * mag,
        Math.sin(phi) * Math.sin(theta) * mag + 0.8,
        Math.cos(phi) * mag,
      );
      slot.color.setHex(colorHex);
      this.mesh.setColorAt(this.slots.indexOf(slot), slot.color);
    }

    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public update(dt: number): void {
    let dirty = false;

    for (let i = 0; i < POOL_SIZE; i += 1) {
      const slot = this.slots[i];
      if (!slot.active) {
        continue;
      }

      dirty = true;
      slot.life += dt;
      if (slot.life >= slot.maxLife) {
        slot.active = false;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      slot.velocity.y -= 4.2 * dt;
      slot.position.addScaledVector(slot.velocity, dt);

      const progress = slot.life / slot.maxLife;
      const scale = Math.max(0.001, 1 - progress);
      this.dummy.position.copy(slot.position);
      this.dummy.rotation.set(slot.life * 6, slot.life * 4, 0);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
