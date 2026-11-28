import * as THREE from 'three';
import { synthAudio } from '../../audio/synthAudio';
import type { XRInputSourceLike } from '../../types/webxr';
import { type DefenderHand, type HandColor, type VrHandPose } from './defenderInput';

interface VrHandTracker {
  mesh: THREE.Group;
  coreGeo: THREE.SphereGeometry;
  coreMat: THREE.MeshBasicMaterial;
  haloGeo: THREE.RingGeometry;
  haloMat: THREE.MeshBasicMaterial;
  color: HandColor;
  prevPos: THREE.Vector3;
  worldPos: THREE.Vector3;
  speedMps: number;
  inputSource: XRInputSourceLike | null;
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
    onTriggerReady: () => void,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.onTriggerReady = onTriggerReady;

    this.leftGlove = this.createGloveTracker('cyan', 0x00f0ff);
    this.rightGlove = this.createGloveTracker('magenta', 0xff2bd6);
    this.leftGlove.mesh.visible = false;
    this.rightGlove.mesh.visible = false;
    this.scene.add(this.leftGlove.mesh, this.rightGlove.mesh);

    this.controller0 = this.renderer.xr.getController(0);
    this.controller1 = this.renderer.xr.getController(1);
    this.grip0 = this.renderer.xr.getControllerGrip(0);
    this.grip1 = this.renderer.xr.getControllerGrip(1);
    this.scene.add(this.controller0, this.controller1, this.grip0, this.grip1);

    this.bindXrControllers();
  }

  public setVisible(visible: boolean): void {
    this.leftGlove.mesh.visible = visible;
    this.rightGlove.mesh.visible = visible;
  }

  public update(dt: number): void {
    if (!this.renderer.xr.isPresenting) {
      return;
    }

    for (const [grip, handedness] of this.handToController.entries()) {
      const tracker = handedness === 'left' ? this.leftGlove : this.rightGlove;
      tracker.prevPos.copy(tracker.worldPos);
      grip.getWorldPosition(tracker.worldPos);
      tracker.mesh.position.copy(tracker.worldPos);
      tracker.speedMps = tracker.prevPos.distanceTo(tracker.worldPos) / dt;
    }
  }

  public getHeadPosition(out: THREE.Vector3): THREE.Vector3 {
    const xrCam = this.renderer.xr.getCamera();
    xrCam.getWorldPosition(out);
    return out;
  }

  public getHand(hand: DefenderHand): VrHandPose {
    const tracker = hand === 'left' ? this.leftGlove : this.rightGlove;
    return {
      hand,
      color: tracker.color,
      worldPos: tracker.worldPos,
      speedMps: tracker.speedMps,
    };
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
      this.leftGlove.mesh,
      this.rightGlove.mesh,
      this.controller0,
      this.controller1,
      this.grip0,
      this.grip1,
    );

    for (const tracker of [this.leftGlove, this.rightGlove]) {
      tracker.coreGeo.dispose();
      tracker.coreMat.dispose();
      tracker.haloGeo.dispose();
      tracker.haloMat.dispose();
    }
  }

  private createGloveTracker(color: HandColor, hex: number): VrHandTracker {
    const group = new THREE.Group();
    const coreGeo = new THREE.SphereGeometry(0.085, 16, 12);
    const coreMat = new THREE.MeshBasicMaterial({ color: hex });
    const haloGeo = new THREE.RingGeometry(0.11, 0.135, 20);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
    });
    group.add(new THREE.Mesh(coreGeo, coreMat), new THREE.Mesh(haloGeo, haloMat));

    return {
      mesh: group,
      coreGeo,
      coreMat,
      haloGeo,
      haloMat,
      color,
      prevPos: new THREE.Vector3(),
      worldPos: new THREE.Vector3(),
      speedMps: 0,
      inputSource: null,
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
