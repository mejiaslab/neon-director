import * as THREE from 'three';
import { synthAudio } from '../../audio/synthAudio';
import type { XRInputSourceLike } from '../../types/webxr';
import { EnergyGloveVisual, GloveTrailPool } from '../gloveVisual';
import { type DefenderHand, type HandColor, type VrHandPose } from './defenderInput';

interface VrHandTracker {
  glove: EnergyGloveVisual;
  color: HandColor;
  colorHex: number;
  prevPos: THREE.Vector3;
  worldPos: THREE.Vector3;
  velocityDir: THREE.Vector3;
  speedMps: number;
  trailCooldown: number;
  inputSource: XRInputSourceLike | null;
  poseOut: VrHandPose;
}

/**
 * WebXR Touch Plus controller adapter preserving 6DoF hand velocity,
 * controller trigger readiness, HMD world head pose, and haptic pulses.
 */
export class WebXRInputAdapter {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly onTriggerReady: () => void;

  private readonly leftGlove: VrHandTracker;
  private readonly rightGlove: VrHandTracker;
  private readonly trailPool = new GloveTrailPool();
  private readonly tmpDelta = new THREE.Vector3();

  private readonly controller0: THREE.XRTargetRaySpace;
  private readonly controller1: THREE.XRTargetRaySpace;
  private readonly grip0: THREE.XRGripSpace;
  private readonly grip1: THREE.XRGripSpace;
  private readonly handToController = new Map<THREE.XRGripSpace, DefenderHand>();

  private readonly onSelectStart = (): void => {
    synthAudio.unlock();
    this.onTriggerReady();
  };

  private readonly gripListeners: Array<{
    grip: THREE.XRGripSpace;
    onConnected: (event: unknown) => void;
    onDisconnected: () => void;
  }> = [];

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    haloTexture: THREE.Texture,
    onTriggerReady: () => void,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.onTriggerReady = onTriggerReady;

    this.leftGlove = this.createGloveTracker('left', 'cyan', 0x00f0ff, haloTexture);
    this.rightGlove = this.createGloveTracker('right', 'magenta', 0xff2bd6, haloTexture);
    this.leftGlove.glove.group.visible = false;
    this.rightGlove.glove.group.visible = false;
    this.scene.add(this.leftGlove.glove.group, this.rightGlove.glove.group, this.trailPool.mesh);

    this.controller0 = this.renderer.xr.getController(0);
    this.controller1 = this.renderer.xr.getController(1);
    this.grip0 = this.renderer.xr.getControllerGrip(0);
    this.grip1 = this.renderer.xr.getControllerGrip(1);
    this.scene.add(this.controller0, this.controller1, this.grip0, this.grip1);

    this.bindXrControllers();
  }

  public setVisible(visible: boolean): void {
    this.leftGlove.glove.group.visible = visible;
    this.rightGlove.glove.group.visible = visible;
    this.trailPool.mesh.visible = visible;
  }

  public update(dt: number): void {
    this.trailPool.update(dt);

    if (!this.renderer.xr.isPresenting) {
      return;
    }

    for (const [grip, handedness] of this.handToController.entries()) {
      const tracker = handedness === 'left' ? this.leftGlove : this.rightGlove;
      tracker.prevPos.copy(tracker.worldPos);
      grip.getWorldPosition(tracker.worldPos);
      grip.getWorldQuaternion(tracker.glove.group.quaternion);
      tracker.glove.group.position.copy(tracker.worldPos);

      this.tmpDelta.subVectors(tracker.worldPos, tracker.prevPos);
      const dist = this.tmpDelta.length();
      tracker.speedMps = dist / dt;
      if (dist > 0.0005) {
        tracker.velocityDir.copy(this.tmpDelta).divideScalar(dist);
      } else {
        tracker.velocityDir.set(0, 0, -1);
      }

      const speedRatio = Math.min(1, tracker.speedMps / 4.0);
      tracker.glove.update(dt, speedRatio, 0.55 + speedRatio * 0.4);

      tracker.trailCooldown -= dt;
      if (tracker.speedMps > 1.8 && tracker.trailCooldown <= 0) {
        tracker.trailCooldown = 0.025;
        this.trailPool.emit(tracker.worldPos, tracker.colorHex);
      }
    }
  }

  public getHeadPosition(out: THREE.Vector3): THREE.Vector3 {
    const xrCam = this.renderer.xr.getCamera();
    xrCam.getWorldPosition(out);
    return out;
  }

  public getHand(hand: DefenderHand): VrHandPose {
    const tracker = hand === 'left' ? this.leftGlove : this.rightGlove;
    tracker.poseOut.speedMps = tracker.speedMps;
    return tracker.poseOut;
  }

  public pulseHaptic(hand: DefenderHand, intensity: number, durationMs: number): void {
    const tracker = hand === 'left' ? this.leftGlove : this.rightGlove;
    const actuator = tracker.inputSource?.gamepad?.hapticActuators?.[0];
    if (actuator) {
      void actuator.pulse(intensity, durationMs).catch(() => undefined);
    }
  }

  public dispose(): void {
    this.controller0.removeEventListener('selectstart', this.onSelectStart);
    this.controller1.removeEventListener('selectstart', this.onSelectStart);

    for (const entry of this.gripListeners) {
      entry.grip.removeEventListener('connected', entry.onConnected as never);
      entry.grip.removeEventListener('disconnected', entry.onDisconnected);
    }
    this.gripListeners.length = 0;

    this.scene.remove(
      this.leftGlove.glove.group,
      this.rightGlove.glove.group,
      this.trailPool.mesh,
      this.controller0,
      this.controller1,
      this.grip0,
      this.grip1,
    );

    this.leftGlove.glove.dispose();
    this.rightGlove.glove.dispose();
    this.trailPool.dispose();
  }

  private createGloveTracker(
    hand: DefenderHand,
    color: HandColor,
    hex: number,
    haloTexture: THREE.Texture,
  ): VrHandTracker {
    const glove = new EnergyGloveVisual(hex, haloTexture, 1.0);
    const prevPos = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const velocityDir = new THREE.Vector3(0, 0, -1);

    return {
      glove,
      color,
      colorHex: hex,
      prevPos,
      worldPos,
      velocityDir,
      speedMps: 0,
      trailCooldown: 0,
      inputSource: null,
      poseOut: {
        hand,
        color,
        worldPos,
        velocityDir,
        speedMps: 0,
      },
    };
  }

  private bindXrControllers(): void {
    this.controller0.addEventListener('selectstart', this.onSelectStart);
    this.controller1.addEventListener('selectstart', this.onSelectStart);

    const registerGrip = (grip: THREE.XRGripSpace, fallbackHand: DefenderHand) => {
      const onConnected = (event: unknown) => {
        const source = (event as { data?: XRInputSourceLike }).data ?? null;
        const handedness: DefenderHand =
          source?.handedness === 'left' || source?.handedness === 'right'
            ? source.handedness
            : fallbackHand;
        this.handToController.set(grip, handedness);
        const tracker = handedness === 'left' ? this.leftGlove : this.rightGlove;
        tracker.inputSource = source;
      };

      const onDisconnected = () => {
        const handedness = this.handToController.get(grip);
        if (handedness) {
          const tracker = handedness === 'left' ? this.leftGlove : this.rightGlove;
          tracker.inputSource = null;
          this.handToController.delete(grip);
        }
      };

      grip.addEventListener('connected', onConnected as never);
      grip.addEventListener('disconnected', onDisconnected);
      this.gripListeners.push({ grip, onConnected, onDisconnected });
    };

    registerGrip(this.grip0, 'left');
    registerGrip(this.grip1, 'right');
  }
}
