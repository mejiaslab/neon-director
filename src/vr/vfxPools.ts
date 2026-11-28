import * as THREE from 'three';

interface ShockwaveSlot {
  active: boolean;
  life: number;
  maxLife: number;
  maxScale: number;
  position: THREE.Vector3;
  baseColor: THREE.Color;
}

interface FeintArcSlot {
  active: boolean;
  life: number;
  maxLife: number;
  line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  jitterTimer: number;
}

interface FloatingTextSlot {
  active: boolean;
  life: number;
  maxLife: number;
  sprite: THREE.Sprite;
  startPos: THREE.Vector3;
}

const SHOCKWAVE_POOL_SIZE = 24;
const FEINT_ARC_POOL_SIZE = 4;
const FEINT_ARC_SEGMENTS = 10;
const FLOATING_TEXT_POOL_SIZE = 10;

const PREWARMED_LABELS = [
  '+100',
  '+150',
  '+200',
  'x5',
  'x10',
  'x15',
  'x20',
  'EMP!',
  '+1 ESCUDO',
  'BOMBA!',
  'FALLO',
];

/**
 * Pooled 3D impact feedback effects: expanding shockwave rings, feint electric arcs,
 * and floating 3D score/combo callouts with cached CanvasTextures.
 */
export class VfxManager {
  public readonly root = new THREE.Group();

  // Shockwaves
  private readonly shockwaveMesh: THREE.InstancedMesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly shockwaveSlots: ShockwaveSlot[] = [];
  private shockwaveCursor = 0;
  private shockwavesActive = false;

  // Feint electric arcs
  private readonly feintArcs: FeintArcSlot[] = [];
  private feintArcCursor = 0;

  // Floating 3D text sprites
  private readonly textSlots: FloatingTextSlot[] = [];
  private readonly textTextureCache = new Map<string, THREE.CanvasTexture>();
  private textCursor = 0;

  // Pre-allocated scratch helpers
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpVec = new THREE.Vector3();

  constructor() {
    // 1. Shockwave Ring Pool (single InstancedMesh draw call)
    const ringGeo = new THREE.RingGeometry(0.18, 0.25, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shockwaveMesh = new THREE.InstancedMesh(ringGeo, ringMat, SHOCKWAVE_POOL_SIZE);
    this.shockwaveMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shockwaveMesh.frustumCulled = false;

    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    const black = new THREE.Color(0x000000);
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i += 1) {
      this.shockwaveSlots.push({
        active: false,
        life: 0,
        maxLife: 0.25,
        maxScale: 2.8,
        position: new THREE.Vector3(),
        baseColor: new THREE.Color(0x00f0ff),
      });
      this.shockwaveMesh.setMatrixAt(i, zeroMatrix);
      this.shockwaveMesh.setColorAt(i, black);
    }
    this.shockwaveMesh.instanceMatrix.needsUpdate = true;
    if (this.shockwaveMesh.instanceColor) {
      this.shockwaveMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.shockwaveMesh.instanceColor.needsUpdate = true;
    }
    this.root.add(this.shockwaveMesh);

    // 2. Feint Electric Arc Pool (4 reusable THREE.Line objects)
    for (let i = 0; i < FEINT_ARC_POOL_SIZE; i += 1) {
      const positions = new Float32Array(FEINT_ARC_SEGMENTS * 3);
      const geo = new THREE.BufferGeometry();
      const attr = new THREE.BufferAttribute(positions, 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', attr);

      const mat = new THREE.LineBasicMaterial({
        color: 0xffffff,
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });

      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      this.root.add(line);

      this.feintArcs.push({
        active: false,
        life: 0,
        maxLife: 0.26,
        line,
        fromPos: new THREE.Vector3(),
        toPos: new THREE.Vector3(),
        jitterTimer: 0,
      });
    }

    // 3. Pre-warm floating text texture cache and pool
    for (const label of PREWARMED_LABELS) {
      this.getOrCreateTextTexture(label);
    }

    const fallbackTex = this.getOrCreateTextTexture('+100');
    for (let i = 0; i < FLOATING_TEXT_POOL_SIZE; i += 1) {
      const mat = new THREE.SpriteMaterial({
        map: fallbackTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.scale.set(0.68, 0.28, 1);
      this.root.add(sprite);

      this.textSlots.push({
        active: false,
        life: 0,
        maxLife: 0.68,
        sprite,
        startPos: new THREE.Vector3(),
      });
    }
  }

  public spawnShockwave(
    pos: THREE.Vector3,
    colorHex: number,
    maxScale = 2.8,
    durationSec = 0.25,
  ): void {
    const idx = this.shockwaveCursor;
    const slot = this.shockwaveSlots[idx];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % SHOCKWAVE_POOL_SIZE;

    slot.active = true;
    slot.life = 0;
    slot.maxLife = durationSec;
    slot.maxScale = maxScale;
    slot.position.copy(pos);
    slot.baseColor.setHex(colorHex);

    this.dummy.position.copy(pos);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(0.35);
    this.dummy.updateMatrix();
    this.shockwaveMesh.setMatrixAt(idx, this.dummy.matrix);
    this.shockwaveMesh.setColorAt(idx, slot.baseColor);

    this.shockwavesActive = true;
    this.shockwaveMesh.instanceMatrix.needsUpdate = true;
    if (this.shockwaveMesh.instanceColor) {
      this.shockwaveMesh.instanceColor.needsUpdate = true;
    }
  }

  public spawnFeintArc(fromPos: THREE.Vector3, toPos: THREE.Vector3, colorHex = 0x7df9ff): void {
    const slot = this.feintArcs[this.feintArcCursor];
    this.feintArcCursor = (this.feintArcCursor + 1) % FEINT_ARC_POOL_SIZE;

    slot.active = true;
    slot.life = 0;
    slot.maxLife = 0.26;
    slot.jitterTimer = 0;
    slot.fromPos.copy(fromPos);
    slot.toPos.copy(toPos);
    if (slot.fromPos.distanceToSquared(slot.toPos) < 0.02) {
      // On color inversion without lane shift, draw an energetic vertical/diagonal discharge
      slot.fromPos.x -= 0.24;
      slot.fromPos.y -= 0.2;
      slot.toPos.x += 0.24;
      slot.toPos.y += 0.2;
    }
    slot.line.material.color.setHex(colorHex);
    slot.line.material.opacity = 1;
    slot.line.visible = true;
    this.populateArcVertices(slot);
  }

  public spawnFloatingText(pos: THREE.Vector3, label: string, colorHex: number): void {
    const slot = this.textSlots[this.textCursor];
    this.textCursor = (this.textCursor + 1) % FLOATING_TEXT_POOL_SIZE;

    const texture = this.getOrCreateTextTexture(label);
    const mat = slot.sprite.material;
    if (mat.map !== texture) {
      mat.map = texture;
      mat.needsUpdate = true;
    }
    mat.color.setHex(colorHex);
    mat.opacity = 1;

    slot.active = true;
    slot.life = 0;
    slot.maxLife = 0.68;
    slot.startPos.copy(pos);
    slot.startPos.y += 0.12;
    slot.sprite.position.copy(slot.startPos);
    slot.sprite.scale.set(0.68, 0.28, 1);
    slot.sprite.visible = true;
  }

  public update(dt: number): void {
    // 1. Update shockwaves
    if (this.shockwavesActive) {
      let anyRemaining = false;
      for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i += 1) {
        const slot = this.shockwaveSlots[i];
        if (!slot.active) {
          continue;
        }
        slot.life += dt;
        if (slot.life >= slot.maxLife) {
          slot.active = false;
          this.dummy.scale.setScalar(0);
          this.dummy.updateMatrix();
          this.shockwaveMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
        anyRemaining = true;
        const t = slot.life / slot.maxLife;
        const easeOut = 1 - Math.pow(1 - t, 2);
        const scale = 0.35 + (slot.maxScale - 0.35) * easeOut;

        this.dummy.position.copy(slot.position);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(scale);
        this.dummy.updateMatrix();
        this.shockwaveMesh.setMatrixAt(i, this.dummy.matrix);

        this.tmpColor.copy(slot.baseColor).multiplyScalar((1 - t) * (1 - t));
        this.shockwaveMesh.setColorAt(i, this.tmpColor);
      }

      this.shockwavesActive = anyRemaining;
      this.shockwaveMesh.instanceMatrix.needsUpdate = true;
      if (this.shockwaveMesh.instanceColor) {
        this.shockwaveMesh.instanceColor.needsUpdate = true;
      }
    }

    // 2. Update feint electric arcs
    for (let i = 0; i < FEINT_ARC_POOL_SIZE; i += 1) {
      const arc = this.feintArcs[i];
      if (!arc.active) continue;

      arc.life += dt;
      if (arc.life >= arc.maxLife) {
        arc.active = false;
        arc.line.visible = false;
        continue;
      }

      arc.jitterTimer -= dt;
      if (arc.jitterTimer <= 0) {
        arc.jitterTimer = 0.04;
        this.populateArcVertices(arc);
      }
      arc.line.material.opacity = 1 - arc.life / arc.maxLife;
    }

    // 3. Update floating text sprites
    for (let i = 0; i < FLOATING_TEXT_POOL_SIZE; i += 1) {
      const slot = this.textSlots[i];
      if (!slot.active) continue;

      slot.life += dt;
      if (slot.life >= slot.maxLife) {
        slot.active = false;
        slot.sprite.visible = false;
        continue;
      }

      const t = slot.life / slot.maxLife;
      const pop = t < 0.16 ? 0.72 + (t / 0.16) * 0.42 : 1.14 - (t - 0.16) * 0.18;
      slot.sprite.position.set(
        slot.startPos.x,
        slot.startPos.y + t * 0.55,
        slot.startPos.z,
      );
      slot.sprite.scale.set(0.68 * pop, 0.28 * pop, 1);
      slot.sprite.material.opacity = t < 0.65 ? 1 : Math.max(0, 1 - (t - 0.65) / 0.35);
    }
  }

  public dispose(): void {
    this.shockwaveMesh.geometry.dispose();
    this.shockwaveMesh.material.dispose();

    for (const arc of this.feintArcs) {
      arc.line.geometry.dispose();
      arc.line.material.dispose();
    }

    for (const slot of this.textSlots) {
      slot.sprite.material.dispose();
    }

    for (const tex of this.textTextureCache.values()) {
      tex.dispose();
    }
    this.textTextureCache.clear();
  }

  private populateArcVertices(slot: FeintArcSlot): void {
    const attr = slot.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const count = FEINT_ARC_SEGMENTS;

    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      this.tmpVec.lerpVectors(slot.fromPos, slot.toPos, t);
      if (i > 0 && i < count - 1) {
        const amp = 0.15 * Math.sin(t * Math.PI);
        this.tmpVec.x += (Math.random() - 0.5) * amp;
        this.tmpVec.y += (Math.random() - 0.5) * amp * 1.4;
        this.tmpVec.z += (Math.random() - 0.5) * amp * 0.6;
      }
      arr[i * 3] = this.tmpVec.x;
      arr[i * 3 + 1] = this.tmpVec.y;
      arr[i * 3 + 2] = this.tmpVec.z;
    }

    attr.needsUpdate = true;
  }

  private getOrCreateTextTexture(label: string): THREE.CanvasTexture {
    const cached = this.textTextureCache.get(label);
    if (cached) {
      return cached;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 104;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = '900 50px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';

      ctx.shadowColor = 'rgba(255, 255, 255, 0.85)';
      ctx.shadowBlur = 12;
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(5, 3, 14, 0.92)';
      ctx.strokeText(label, canvas.width / 2, canvas.height / 2);

      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, canvas.width / 2, canvas.height / 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.textTextureCache.set(label, tex);
    return tex;
  }
}
