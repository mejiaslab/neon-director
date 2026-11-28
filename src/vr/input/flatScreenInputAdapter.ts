import * as THREE from 'three';
import { synthAudio } from '../../audio/synthAudio';
import {
  DEFAULT_DESKTOP_HEAD_Y,
  FLAT_DUCK_OFFSET_Y,
  FLAT_LEAN_OFFSET_X,
  STRIKE_ZONE_NEAR_Z,
} from '../../game/constants';
import { EnergyGloveVisual, GloveTrailPool } from '../gloveVisual';
import {
  handToColor,
  type DefenderHand,
  type DodgeDirection,
  type FlatStrikeRequest,
} from './defenderInput';

interface FlatGloveVisual {
  glove: EnergyGloveVisual;
  colorHex: number;
  punchElapsed: number;
  punchDuration: number;
  punchActive: boolean;
  punchTarget: THREE.Vector3;
  trailCooldown: number;
}

export interface FlatScreenInputCallbacks {
  onStrike: (req: FlatStrikeRequest) => void;
  onActiveHandChange?: (hand: DefenderHand) => void;
  isEnabled: () => boolean;
}

/**
 * Flat-screen Defender input adapter for desktop (mouse + keyboard) and mobile (multi-touch).
 * Remains completely inert whenever a WebXR session is presenting.
 */
export class FlatScreenInputAdapter {
  private readonly domElement: HTMLCanvasElement;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly callbacks: FlatScreenInputCallbacks;

  private readonly leftGlove: FlatGloveVisual;
  private readonly rightGlove: FlatGloveVisual;
  private readonly trailPool = new GloveTrailPool();
  private readonly pressedKeys = new Set<string>();
  private readonly touchDodge: Record<DodgeDirection, boolean> = {
    left: false,
    right: false,
    duck: false,
  };

  private activeHand: DefenderHand = 'left';
  private touchMode = false;
  private inputBlocked = false;
  private simHeadX = 0;
  private simHeadY = DEFAULT_DESKTOP_HEAD_Y;
  private cameraZ = 1.65;
  private currentAspect = 1.6;
  private shakeX = 0;
  private shakeY = 0;
  private shakeRoll = 0;

  private readonly tmpLocalRest = new THREE.Vector3();
  private readonly tmpWorldRest = new THREE.Vector3();

  constructor(
    domElement: HTMLCanvasElement,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    haloTexture: THREE.Texture,
    callbacks: FlatScreenInputCallbacks,
  ) {
    this.domElement = domElement;
    this.scene = scene;
    this.camera = camera;
    this.callbacks = callbacks;

    this.leftGlove = this.createGloveVisual(0x00f0ff, haloTexture);
    this.rightGlove = this.createGloveVisual(0xff2bd6, haloTexture);
    this.scene.add(this.leftGlove.glove.group, this.rightGlove.glove.group, this.trailPool.mesh);

    this.bindEvents();
  }

  public setVisible(visible: boolean): void {
    this.leftGlove.glove.group.visible = visible;
    this.rightGlove.glove.group.visible = visible;
    this.trailPool.mesh.visible = visible;
  }

  public setTouchMode(isTouch: boolean): void {
    this.touchMode = isTouch;
  }

  public setInputBlocked(blocked: boolean): void {
    this.inputBlocked = blocked;
    if (blocked) {
      this.pressedKeys.clear();
      this.touchDodge.left = false;
      this.touchDodge.right = false;
      this.touchDodge.duck = false;
    }
  }

  public getActiveHand(): DefenderHand {
    return this.activeHand;
  }

  public setActiveHand(hand: DefenderHand): void {
    if (this.activeHand === hand) {
      return;
    }
    this.activeHand = hand;
    this.callbacks.onActiveHandChange?.(hand);
  }

  public setTouchDodge(direction: DodgeDirection, active: boolean): void {
    this.touchDodge[direction] = active;
  }

  public setCameraShakeOffset(x: number, y: number, roll: number): void {
    if (!this.callbacks.isEnabled()) {
      this.shakeX = 0;
      this.shakeY = 0;
      this.shakeRoll = 0;
      return;
    }
    this.shakeX = x;
    this.shakeY = y;
    this.shakeRoll = roll;
  }

  public resetPose(baseHeadY: number): void {
    this.simHeadX = 0;
    this.simHeadY = baseHeadY;
    this.shakeX = 0;
    this.shakeY = 0;
    this.shakeRoll = 0;
    this.pressedKeys.clear();
    this.touchDodge.left = false;
    this.touchDodge.right = false;
    this.touchDodge.duck = false;
  }

  /**
   * Adjusts camera FOV and Z offset for flat-screen aspect ratios so the entire 3x3 grid
   * and side/ceiling walls stay framed with margin on both desktop and portrait mobile.
   * Must never be invoked during WebXR presentation.
   */
  public applyResponsiveCamera(aspect: number): void {
    if (!this.callbacks.isEnabled()) {
      return;
    }

    const safeAspect = Math.max(0.35, aspect);
    this.currentAspect = safeAspect;

    let fov = 66;
    let cameraZ = 1.55;

    if (safeAspect < 1) {
      fov = THREE.MathUtils.clamp(76 + (1 - safeAspect) * 20, 72, 90);
      const tanHalfV = Math.tan(THREE.MathUtils.degToRad(fov / 2));
      const tanHalfH = Math.max(0.25, tanHalfV * safeAspect);
      const distToFront = 1.08 / tanHalfH;
      cameraZ = THREE.MathUtils.clamp(STRIKE_ZONE_NEAR_Z + distToFront, 1.35, 2.65);
    } else {
      fov = 66;
      const tanHalfV = Math.tan(THREE.MathUtils.degToRad(fov / 2));
      const tanHalfH = tanHalfV * safeAspect;
      const distForWidth = 1.15 / tanHalfH;
      const distForHeight = 0.92 / tanHalfV;
      cameraZ = THREE.MathUtils.clamp(
        STRIKE_ZONE_NEAR_Z + Math.max(1.6, distForWidth, distForHeight),
        1.15,
        2.2,
      );
    }

    this.cameraZ = cameraZ;
    this.camera.fov = fov;
    this.camera.aspect = safeAspect;
    this.camera.updateProjectionMatrix();
  }

  public triggerPunch(hand: DefenderHand, targetWorldPoint: THREE.Vector3): void {
    const glove = hand === 'left' ? this.leftGlove : this.rightGlove;
    glove.punchActive = true;
    glove.punchElapsed = 0;
    glove.trailCooldown = 0;
    glove.punchTarget.copy(targetWorldPoint);
  }

  public update(dt: number, baseHeadY: number): void {
    this.trailPool.update(dt);

    if (!this.callbacks.isEnabled()) {
      return;
    }

    const leanLeft =
      this.pressedKeys.has('KeyA') ||
      this.pressedKeys.has('ArrowLeft') ||
      this.touchDodge.left;
    const leanRight =
      this.pressedKeys.has('KeyD') ||
      this.pressedKeys.has('ArrowRight') ||
      this.touchDodge.right;
    const ducking =
      this.pressedKeys.has('KeyS') ||
      this.pressedKeys.has('ArrowDown') ||
      this.pressedKeys.has('ControlLeft') ||
      this.pressedKeys.has('ControlRight') ||
      this.pressedKeys.has('Space') ||
      this.touchDodge.duck;

    const targetX =
      leanLeft && !leanRight
        ? -FLAT_LEAN_OFFSET_X
        : leanRight && !leanLeft
          ? FLAT_LEAN_OFFSET_X
          : 0;
    const targetY = ducking ? baseHeadY - FLAT_DUCK_OFFSET_Y : baseHeadY;

    const alpha = 1 - Math.exp(-14 * dt);
    this.simHeadX += (targetX - this.simHeadX) * alpha;
    this.simHeadY += (targetY - this.simHeadY) * alpha;

    this.camera.position.set(
      this.simHeadX + this.shakeX,
      this.simHeadY + this.shakeY,
      this.cameraZ,
    );
    this.camera.lookAt(this.simHeadX * 0.25, baseHeadY - 0.34, -6.5);
    this.camera.rotation.z += this.shakeRoll;
    this.camera.updateMatrixWorld();

    this.updateGlove(this.leftGlove, 'left', dt);
    this.updateGlove(this.rightGlove, 'right', dt);
  }

  public getHeadPosition(out: THREE.Vector3): THREE.Vector3 {
    out.set(this.simHeadX, this.simHeadY, 0);
    return out;
  }

  public dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.domElement.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);

    this.scene.remove(this.leftGlove.glove.group, this.rightGlove.glove.group, this.trailPool.mesh);
    this.leftGlove.glove.dispose();
    this.rightGlove.glove.dispose();
    this.trailPool.dispose();
  }

  private createGloveVisual(hex: number, haloTexture: THREE.Texture): FlatGloveVisual {
    return {
      glove: new EnergyGloveVisual(hex, haloTexture, 0.85),
      colorHex: hex,
      punchElapsed: 0,
      punchDuration: 0.18,
      punchActive: false,
      punchTarget: new THREE.Vector3(),
      trailCooldown: 0,
    };
  }

  private updateGlove(entry: FlatGloveVisual, hand: DefenderHand, dt: number): void {
    const isNarrow = this.currentAspect < 0.75;
    const baseOffsetX = isNarrow ? 0.22 : 0.32;
    const restX = hand === 'left' ? -baseOffsetX : baseOffsetX;
    const restY = -0.32;
    const isSelectedTouch = this.touchMode && this.activeHand === hand;
    const restZ = isSelectedTouch ? -0.66 : -0.82;

    this.tmpLocalRest.set(restX, restY, restZ);
    this.tmpWorldRest.copy(this.tmpLocalRest).applyMatrix4(this.camera.matrixWorld);

    const mesh = entry.glove.group;
    if (entry.punchActive) {
      entry.punchElapsed += dt;
      const t = Math.min(1, entry.punchElapsed / entry.punchDuration);
      const extendRatio = t < 0.38 ? t / 0.38 : 1 - (t - 0.38) / 0.62;
      const eased = 1 - Math.pow(1 - Math.max(0, extendRatio), 2.5);

      mesh.position.lerpVectors(this.tmpWorldRest, entry.punchTarget, eased);
      mesh.scale.setScalar(0.85 * (1 + 0.42 * eased));
      entry.glove.update(dt, 1.0, 0.95);

      entry.trailCooldown -= dt;
      if (entry.trailCooldown <= 0) {
        entry.trailCooldown = 0.018;
        this.trailPool.emit(mesh.position, entry.colorHex);
      }

      if (t >= 1) {
        entry.punchActive = false;
      }
    } else {
      mesh.position.copy(this.tmpWorldRest);
      mesh.scale.setScalar(0.85 * (isSelectedTouch ? 1.14 : 0.96));
      entry.glove.update(dt, isSelectedTouch ? 0.28 : 0.05, isSelectedTouch ? 0.88 : 0.5);
    }

    mesh.quaternion.copy(this.camera.quaternion);
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (!this.callbacks.isEnabled() || this.inputBlocked) {
      return;
    }

    synthAudio.unlock();

    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);

    let hand: DefenderHand;
    if (e.pointerType === 'mouse') {
      if (e.button === 0) {
        hand = 'left';
      } else if (e.button === 2) {
        hand = 'right';
      } else {
        return;
      }
    } else {
      e.preventDefault();
      hand = this.activeHand;
    }

    this.callbacks.onStrike({
      hand,
      color: handToColor(hand),
      ndcX,
      ndcY,
      pointerType: e.pointerType,
      timestampMs: performance.now(),
    });
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    if (this.callbacks.isEnabled()) {
      e.preventDefault();
    }
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.callbacks.isEnabled() || this.inputBlocked) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }

    if (
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'ArrowDown' ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }

    if (
      e.code === 'KeyA' ||
      e.code === 'ArrowLeft' ||
      e.code === 'KeyD' ||
      e.code === 'ArrowRight' ||
      e.code === 'KeyS' ||
      e.code === 'ArrowDown' ||
      e.code === 'ControlLeft' ||
      e.code === 'ControlRight' ||
      e.code === 'Space'
    ) {
      synthAudio.unlock();
      this.pressedKeys.add(e.code);
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.pressedKeys.delete(e.code);
  };

  private readonly handleWindowBlur = (): void => {
    this.pressedKeys.clear();
    this.touchDodge.left = false;
    this.touchDodge.right = false;
    this.touchDodge.duck = false;
  };

  private bindEvents(): void {
    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.domElement.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
  }
}
