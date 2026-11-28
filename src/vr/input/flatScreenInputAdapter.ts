import * as THREE from 'three';
import { synthAudio } from '../../audio/synthAudio';
import {
  DEFAULT_DESKTOP_HEAD_Y,
  FLAT_DUCK_OFFSET_Y,
  FLAT_LEAN_OFFSET_X,
  STRIKE_ZONE_NEAR_Z,
} from '../../game/constants';
import {
  handToColor,
  type DefenderHand,
  type DodgeDirection,
  type FlatStrikeRequest,
} from './defenderInput';

interface FlatGloveVisual {
  mesh: THREE.Group;
  coreGeo: THREE.SphereGeometry;
  coreMat: THREE.MeshBasicMaterial;
  haloGeo: THREE.RingGeometry;
  haloMat: THREE.MeshBasicMaterial;
  punchElapsed: number;
  punchDuration: number;
  punchActive: boolean;
  punchTarget: THREE.Vector3;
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
  private readonly pressedKeys = new Set<string>();
  private readonly touchDodge: Record<DodgeDirection, boolean> = {
    left: false,
    right: false,
    duck: false,
  };

  private activeHand: DefenderHand = 'left';
  private touchMode = false;
  private simHeadX = 0;
  private simHeadY = DEFAULT_DESKTOP_HEAD_Y;
  private cameraZ = 1.65;
  private currentAspect = 1.6;

  private readonly tmpLocalRest = new THREE.Vector3();
  private readonly tmpWorldRest = new THREE.Vector3();

  constructor(
    domElement: HTMLCanvasElement,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    callbacks: FlatScreenInputCallbacks,
  ) {
    this.domElement = domElement;
    this.scene = scene;
    this.camera = camera;
    this.callbacks = callbacks;

    this.leftGlove = this.createGloveVisual(0x00f0ff);
    this.rightGlove = this.createGloveVisual(0xff2bd6);
    this.scene.add(this.leftGlove.mesh, this.rightGlove.mesh);

    this.bindEvents();
  }

  public setVisible(visible: boolean): void {
    this.leftGlove.mesh.visible = visible;
    this.rightGlove.mesh.visible = visible;
  }

  public setTouchMode(isTouch: boolean): void {
    this.touchMode = isTouch;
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

  public resetPose(baseHeadY: number): void {
    this.simHeadX = 0;
    this.simHeadY = baseHeadY;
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
    glove.punchTarget.copy(targetWorldPoint);
  }

  public update(dt: number, baseHeadY: number): void {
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

    this.camera.position.set(this.simHeadX, this.simHeadY, this.cameraZ);
    this.camera.lookAt(this.simHeadX * 0.25, baseHeadY - 0.34, -6.5);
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

    this.scene.remove(this.leftGlove.mesh, this.rightGlove.mesh);
    for (const glove of [this.leftGlove, this.rightGlove]) {
      glove.coreGeo.dispose();
      glove.coreMat.dispose();
      glove.haloGeo.dispose();
      glove.haloMat.dispose();
    }
  }

  private createGloveVisual(hex: number): FlatGloveVisual {
    const mesh = new THREE.Group();
    const coreGeo = new THREE.SphereGeometry(0.068, 16, 12);
    const coreMat = new THREE.MeshBasicMaterial({
      color: hex,
      transparent: true,
      opacity: 0.92,
    });
    const haloGeo = new THREE.RingGeometry(0.088, 0.112, 24);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    });

    mesh.add(new THREE.Mesh(coreGeo, coreMat), new THREE.Mesh(haloGeo, haloMat));

    return {
      mesh,
      coreGeo,
      coreMat,
      haloGeo,
      haloMat,
      punchElapsed: 0,
      punchDuration: 0.18,
      punchActive: false,
      punchTarget: new THREE.Vector3(),
    };
  }

  private updateGlove(glove: FlatGloveVisual, hand: DefenderHand, dt: number): void {
    const isNarrow = this.currentAspect < 0.75;
    const baseOffsetX = isNarrow ? 0.22 : 0.32;
    const restX = hand === 'left' ? -baseOffsetX : baseOffsetX;
    const restY = -0.32;
    const isSelectedTouch = this.touchMode && this.activeHand === hand;
    const restZ = isSelectedTouch ? -0.66 : -0.82;

    this.tmpLocalRest.set(restX, restY, restZ);
    this.tmpWorldRest.copy(this.tmpLocalRest).applyMatrix4(this.camera.matrixWorld);

    if (glove.punchActive) {
      glove.punchElapsed += dt;
      const t = Math.min(1, glove.punchElapsed / glove.punchDuration);
      const extendRatio = t < 0.38 ? t / 0.38 : 1 - (t - 0.38) / 0.62;
      const eased = 1 - Math.pow(1 - Math.max(0, extendRatio), 2.5);

      glove.mesh.position.lerpVectors(this.tmpWorldRest, glove.punchTarget, eased);
      glove.mesh.scale.setScalar(1 + 0.45 * eased);
      glove.haloMat.opacity = 0.95;

      if (t >= 1) {
        glove.punchActive = false;
      }
    } else {
      glove.mesh.position.copy(this.tmpWorldRest);
      glove.mesh.scale.setScalar(isSelectedTouch ? 1.14 : 0.96);
      glove.haloMat.opacity = isSelectedTouch ? 0.95 : 0.62;
    }

    glove.mesh.quaternion.copy(this.camera.quaternion);
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (!this.callbacks.isEnabled()) {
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
    if (!this.callbacks.isEnabled()) {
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
