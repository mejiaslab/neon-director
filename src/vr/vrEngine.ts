import * as THREE from 'three';
import { synthAudio } from '../audio/synthAudio';
import {
  CALIBRATION_DURATION_SEC,
  CEILING_OFFSET_M,
  DEFAULT_DESKTOP_HEAD_Y,
  EMP_COMBO_INTERVAL,
  EMP_ENERGY_DRAIN,
  EMP_HIT_MIN_SPEED,
  EMP_LOCK_CELL_COUNT,
  EMP_LOCK_DURATION_MS,
  HEAL_COMBO_INTERVAL,
  HIT_PLANE_Z,
  INITIAL_SHIELD,
  MATCH_DURATION_SEC,
  MAX_SHIELD,
  NORMAL_HIT_MIN_SPEED,
  TELEGRAPH_DURATION_SEC,
  TUNNEL_DEPTH_M,
  VR_TELEMETRY_INTERVAL_MS,
  WALL_SIDE_THRESHOLD_X,
} from '../game/constants';
import { PracticeWaveDirector } from '../game/practiceDirector';
import {
  createAttackId,
  getPhaseConfig,
  pickRandomDistinctCells,
} from '../game/rules';
import type {
  GameMode,
  GridCoord,
  MatchStats,
  MatchStatus,
  MatchWinner,
  PhaseNumber,
} from '../game/types';
import type {
  EmpTriggeredPayload,
  MatchEndPayload,
  SpawnAttackPayload,
  VrStateUpdatePayload,
  VrTelemetryPayload,
} from '../network/protocol';
import type { XRInputSourceLike } from '../types/webxr';
import { AttackEntityManager } from './entities';
import { VrHud3D } from './hudCanvas';
import { ParticlePool } from './particles';
import { NeonTunnel } from './tunnelScene';

interface HandTracker {
  mesh: THREE.Group;
  color: 'cyan' | 'magenta';
  prevPos: THREE.Vector3;
  worldPos: THREE.Vector3;
  speedMps: number;
  inputSource: XRInputSourceLike | null;
  punchBoostRemaining: number;
}

interface WebXRCapableNavigator {
  xr?: {
    isSessionSupported(mode: string): Promise<boolean>;
    requestSession(
      mode: string,
      options?: { optionalFeatures?: string[] },
    ): Promise<XRSession>;
  };
}

export interface VrEngineCallbacks {
  onTelemetry?: (payload: VrTelemetryPayload) => void;
  onStateUpdate?: (payload: VrStateUpdatePayload) => void;
  onEmpTriggered?: (payload: EmpTriggeredPayload) => void;
  onMatchEnd?: (payload: MatchEndPayload) => void;
  onVrTriggerReady?: () => void;
  onXrSessionChange?: (active: boolean) => void;
}

const GLOVE_RADIUS = 0.24;

/**
 * Three.js + WebXR engine for Meta Quest 3S with full desktop mouse/keyboard fallback.
 */
export class VrGameEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: VrEngineCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly tunnel: NeonTunnel;
  private readonly entities: AttackEntityManager;
  private readonly particles: ParticlePool;
  private readonly hud: VrHud3D;
  private readonly practiceDirector = new PracticeWaveDirector();

  private readonly leftGlove: HandTracker;
  private readonly rightGlove: HandTracker;
  private readonly controller0: THREE.XRTargetRaySpace;
  private readonly controller1: THREE.XRTargetRaySpace;
  private readonly grip0: THREE.XRGripSpace;
  private readonly grip1: THREE.XRGripSpace;
  private readonly handToController = new Map<THREE.XRGripSpace, 'left' | 'right'>();

  private mode: GameMode = 'multiplayer';
  private roomCode = '----';
  private status: MatchStatus = 'waiting';
  private peerConnected = false;
  private localReady = false;
  private winner: MatchWinner | null = null;

  private shield = INITIAL_SHIELD;
  private combo = 0;
  private maxCombo = 0;
  private hits = 0;
  private totalTargets = 0;
  private empCount = 0;
  private lastEmpComboMilestone = 0;
  private lastHealComboMilestone = 0;

  private baseHeadY = DEFAULT_DESKTOP_HEAD_Y;
  private calibrationRemainingSec = CALIBRATION_DURATION_SEC;
  private lastCalibrationBeep = -1;
  private elapsedMatchSec = 0;
  private currentPhase: PhaseNumber = 1;

  private bannerText = '';
  private bannerColor = '#facc15';
  private bannerRemainingSec = 0;

  private lastFrameMs = performance.now();
  private lastTelemetryMs = 0;
  private lastStateBroadcastMs = 0;
  private disposed = false;

  // Desktop fallback state
  private desktopPointerX = 0;
  private desktopPointerY = 0;
  private desktopLeanX = 0;
  private desktopDucking = false;
  private desktopPunchHand: 'left' | 'right' = 'left';

  private xrSession: XRSession | null = null;

  constructor(container: HTMLElement, callbacks: VrEngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05030e);
    this.scene.fog = new THREE.FogExp2(0x05030e, 0.045);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(72, width / height, 0.05, 45);
    this.camera.position.set(0, DEFAULT_DESKTOP_HEAD_Y, 0.25);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(width, height);
    this.renderer.xr.enabled = true;
    container.appendChild(this.renderer.domElement);

    const hemi = new THREE.HemisphereLight(0x8be9fd, 0x240b36, 1.35);
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(1.5, 4, 2);
    this.scene.add(hemi, dir);

    this.tunnel = new NeonTunnel();
    this.entities = new AttackEntityManager();
    this.particles = new ParticlePool();
    this.hud = new VrHud3D();

    this.scene.add(this.tunnel.group);
    this.scene.add(this.entities.root);
    this.scene.add(this.particles.mesh);
    this.scene.add(this.hud.mesh);

    this.leftGlove = this.createGloveTracker('cyan', 0x00f0ff);
    this.rightGlove = this.createGloveTracker('magenta', 0xff2bd6);
    this.scene.add(this.leftGlove.mesh);
    this.scene.add(this.rightGlove.mesh);

    this.controller0 = this.renderer.xr.getController(0);
    this.controller1 = this.renderer.xr.getController(1);
    this.grip0 = this.renderer.xr.getControllerGrip(0);
    this.grip1 = this.renderer.xr.getControllerGrip(1);
    this.scene.add(this.controller0, this.controller1, this.grip0, this.grip1);

    this.bindXrControllers();
    this.bindDesktopEvents();

    window.addEventListener('resize', this.handleResize);
    this.renderer.setAnimationLoop(this.tick);
  }

  public async checkVrSupport(): Promise<boolean> {
    const nav = navigator as unknown as WebXRCapableNavigator;
    if (!nav.xr) {
      return false;
    }
    try {
      return await nav.xr.isSessionSupported('immersive-vr');
    } catch {
      return false;
    }
  }

  public async enterVr(): Promise<boolean> {
    const nav = navigator as unknown as WebXRCapableNavigator;
    if (!nav.xr) {
      return false;
    }
    try {
      synthAudio.unlock();
      if (this.xrSession) {
        await this.xrSession.end();
        return false;
      }
      const session = await nav.xr.requestSession('immersive-vr', {
        optionalFeatures: ['local-floor', 'bounded-floor'],
      });
      this.xrSession = session;
      session.addEventListener('end', () => {
        this.xrSession = null;
        this.callbacks.onXrSessionChange?.(false);
      });
      await this.renderer.xr.setSession(session);
      this.callbacks.onXrSessionChange?.(true);
      return true;
    } catch (error) {
      console.warn('Unable to enter WebXR VR session:', error);
      return false;
    }
  }

  public setRoomContext(
    roomCode: string,
    mode: GameMode,
    peerConnected: boolean,
    localReady: boolean,
  ): void {
    this.roomCode = roomCode;
    this.mode = mode;
    this.peerConnected = peerConnected;
    this.localReady = localReady;
  }

  public resetToWaiting(): void {
    this.status = 'waiting';
    this.winner = null;
    this.shield = INITIAL_SHIELD;
    this.combo = 0;
    this.maxCombo = 0;
    this.hits = 0;
    this.totalTargets = 0;
    this.empCount = 0;
    this.lastEmpComboMilestone = 0;
    this.lastHealComboMilestone = 0;
    this.elapsedMatchSec = 0;
    this.currentPhase = 1;
    this.bannerText = '';
    this.bannerRemainingSec = 0;
    this.entities.clear();
    this.tunnel.setPhasePalette(1);
  }

  public startMatch(calibrationSec = CALIBRATION_DURATION_SEC): void {
    this.resetToWaiting();
    this.status = 'calibrating';
    this.calibrationRemainingSec = calibrationSec;
    this.lastCalibrationBeep = -1;
    this.localReady = true;
    synthAudio.unlock();
  }

  public enqueueAttack(payload: SpawnAttackPayload): void {
    if (this.status !== 'playing') {
      return;
    }
    const phase = getPhaseConfig(this.elapsedMatchSec);
    this.tunnel.triggerTelegraph(
      payload.type,
      payload.col,
      payload.row,
      payload.color,
      TELEGRAPH_DURATION_SEC,
    );
    synthAudio.playTelegraph();

    this.entities.queueAttack({
      id: payload.id,
      type: payload.type,
      col: payload.col,
      row: payload.row,
      color: payload.color,
      isGolden: false,
      feintVariant: payload.feintVariant,
      speedMps: phase.speedMps,
      telegraphSec: TELEGRAPH_DURATION_SEC,
      rowHeights: this.tunnel.getRowHeights(),
      baseHeadY: this.baseHeadY,
    });
  }

  public forceEndFromRemote(payload: MatchEndPayload): void {
    if (this.status === 'ended') {
      return;
    }
    this.status = 'ended';
    this.winner = payload.winner;
    this.entities.clear();
    synthAudio.playMatchEnd(payload.winner === 'vr');
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this.handleResize);
    this.unbindDesktopEvents();

    if (this.xrSession) {
      void this.xrSession.end().catch(() => undefined);
      this.xrSession = null;
    }

    this.tunnel.dispose();
    this.entities.dispose();
    this.particles.dispose();
    this.hud.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private createGloveTracker(color: 'cyan' | 'magenta', hex: number): HandTracker {
    const group = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 16, 12),
      new THREE.MeshBasicMaterial({ color: hex }),
    );
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.11, 0.135, 20),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
      }),
    );
    group.add(core, halo);

    return {
      mesh: group,
      color,
      prevPos: new THREE.Vector3(),
      worldPos: new THREE.Vector3(),
      speedMps: 0,
      inputSource: null,
      punchBoostRemaining: 0,
    };
  }

  private bindXrControllers(): void {
    const onSelectStart = () => {
      synthAudio.unlock();
      if (this.status === 'waiting') {
        this.callbacks.onVrTriggerReady?.();
      }
    };

    this.controller0.addEventListener('selectstart', onSelectStart);
    this.controller1.addEventListener('selectstart', onSelectStart);

    const registerGrip = (grip: THREE.XRGripSpace, fallbackHand: 'left' | 'right') => {
      grip.addEventListener('connected', (event) => {
        const source = (event as unknown as { data?: XRInputSourceLike }).data ?? null;
        const handedness =
          source?.handedness === 'left' || source?.handedness === 'right'
            ? source.handedness
            : fallbackHand;
        this.handToController.set(grip, handedness);
        const tracker = handedness === 'left' ? this.leftGlove : this.rightGlove;
        tracker.inputSource = source;
      });

      grip.addEventListener('disconnected', () => {
        const handedness = this.handToController.get(grip);
        if (handedness) {
          const tracker = handedness === 'left' ? this.leftGlove : this.rightGlove;
          tracker.inputSource = null;
          this.handToController.delete(grip);
        }
      });
    };

    registerGrip(this.grip0, 'left');
    registerGrip(this.grip1, 'right');
  }

  private readonly handleResize = (): void => {
    if (this.renderer.xr.isPresenting) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.desktopPointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.desktopPointerY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (this.renderer.xr.isPresenting) return;
    synthAudio.unlock();
    if (e.button === 2) {
      this.desktopPunchHand = 'right';
      this.rightGlove.punchBoostRemaining = 0.2;
    } else {
      this.desktopPunchHand = 'left';
      this.leftGlove.punchBoostRemaining = 0.2;
    }
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (this.renderer.xr.isPresenting) return;
    synthAudio.unlock();
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
      this.desktopLeanX = -0.45;
    } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
      this.desktopLeanX = 0.45;
    } else if (e.code === 'KeyS' || e.code === 'ArrowDown' || e.code === 'ControlLeft') {
      this.desktopDucking = true;
    } else if (e.code === 'Space') {
      e.preventDefault();
      this.leftGlove.punchBoostRemaining = 0.22;
      this.rightGlove.punchBoostRemaining = 0.22;
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
      if (this.desktopLeanX < 0) this.desktopLeanX = 0;
    } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
      if (this.desktopLeanX > 0) this.desktopLeanX = 0;
    } else if (e.code === 'KeyS' || e.code === 'ArrowDown' || e.code === 'ControlLeft') {
      this.desktopDucking = false;
    }
  };

  private bindDesktopEvents(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointermove', this.handlePointerMove);
    el.addEventListener('pointerdown', this.handlePointerDown);
    el.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
  }

  private unbindDesktopEvents(): void {
    const el = this.renderer.domElement;
    el.removeEventListener('pointermove', this.handlePointerMove);
    el.removeEventListener('pointerdown', this.handlePointerDown);
    el.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
  }

  private readonly tick = (nowMs: number): void => {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.updateHeadAndHands(dt);
    this.tunnel.update(dt);
    this.particles.update(dt);

    if (this.bannerRemainingSec > 0) {
      this.bannerRemainingSec -= dt;
      if (this.bannerRemainingSec <= 0) {
        this.bannerText = '';
      }
    }

    if (this.status === 'calibrating') {
      this.updateCalibration(dt, nowMs);
    } else if (this.status === 'playing') {
      this.updatePlaying(dt, nowMs);
    }

    if (nowMs - this.lastTelemetryMs >= VR_TELEMETRY_INTERVAL_MS) {
      this.lastTelemetryMs = nowMs;
      this.emitTelemetry(nowMs);
    }

    this.hud.update({
      roomCode: this.roomCode,
      mode: this.mode,
      status: this.status,
      phase: this.currentPhase,
      timeRemainingSec: Math.max(0, MATCH_DURATION_SEC - this.elapsedMatchSec),
      calibrationCountdown: Math.ceil(this.calibrationRemainingSec),
      shield: this.shield,
      maxShield: MAX_SHIELD,
      combo: this.combo,
      accuracy: this.getAccuracyPercent(),
      peerConnected: this.peerConnected,
      localReady: this.localReady,
      bannerText: this.bannerText,
      bannerColor: this.bannerColor,
      winner: this.winner,
    });

    this.renderer.render(this.scene, this.camera);
  };

  private updateHeadAndHands(dt: number): void {
    if (this.renderer.xr.isPresenting) {
      for (const [grip, handedness] of this.handToController.entries()) {
        const tracker = handedness === 'left' ? this.leftGlove : this.rightGlove;
        tracker.prevPos.copy(tracker.worldPos);
        grip.getWorldPosition(tracker.worldPos);
        tracker.mesh.position.copy(tracker.worldPos);
        tracker.speedMps = tracker.prevPos.distanceTo(tracker.worldPos) / dt;
      }
      return;
    }

    // Desktop fallback head pose
    const targetHeadY = this.desktopDucking ? this.baseHeadY - 0.45 : this.baseHeadY;
    this.camera.position.x += (this.desktopLeanX - this.camera.position.x) * Math.min(1, dt * 12);
    this.camera.position.y += (targetHeadY - this.camera.position.y) * Math.min(1, dt * 12);
    this.camera.lookAt(this.camera.position.x * 0.35, this.baseHeadY - 0.32, -8);

    // Desktop fallback hand positioning
    const rows = this.tunnel.getRowHeights();
    const minY = rows[2] - 0.1;
    const maxY = rows[0] + 0.1;
    const pointerWorldX = THREE.MathUtils.clamp(this.desktopPointerX * 0.9, -0.85, 0.85);
    const pointerWorldY = THREE.MathUtils.clamp(
      (minY + maxY) * 0.5 + this.desktopPointerY * 0.55,
      minY,
      maxY,
    );

    const updateDesktopHand = (
      tracker: HandTracker,
      restX: number,
      isActive: boolean,
    ) => {
      tracker.prevPos.copy(tracker.worldPos);
      if (isActive) {
        tracker.worldPos.set(pointerWorldX, pointerWorldY, HIT_PLANE_Z);
      } else {
        tracker.worldPos.set(restX, rows[1], HIT_PLANE_Z + 0.12);
      }
      tracker.mesh.position.copy(tracker.worldPos);

      if (tracker.punchBoostRemaining > 0) {
        tracker.punchBoostRemaining = Math.max(0, tracker.punchBoostRemaining - dt);
        tracker.speedMps = 3.4;
        tracker.mesh.scale.setScalar(1.32);
      } else {
        tracker.speedMps = tracker.prevPos.distanceTo(tracker.worldPos) / dt;
        tracker.mesh.scale.setScalar(1.0);
      }
    };

    updateDesktopHand(this.leftGlove, -0.45, this.desktopPunchHand === 'left');
    updateDesktopHand(this.rightGlove, 0.45, this.desktopPunchHand === 'right');
  }

  private updateCalibration(dt: number, nowMs: number): void {
    this.calibrationRemainingSec -= dt;
    const whole = Math.max(1, Math.ceil(this.calibrationRemainingSec));
    if (whole !== this.lastCalibrationBeep) {
      this.lastCalibrationBeep = whole;
      synthAudio.playCountdown(false);
    }

    if (this.calibrationRemainingSec <= 0) {
      const liveHeadY = this.renderer.xr.isPresenting
        ? this.getLiveHeadPosition().y
        : DEFAULT_DESKTOP_HEAD_Y;
      this.baseHeadY = THREE.MathUtils.clamp(liveHeadY, 1.0, 2.2);
      this.tunnel.setBaseHeadY(this.baseHeadY);
      this.status = 'playing';
      this.elapsedMatchSec = 0;
      this.currentPhase = 1;
      this.practiceDirector.reset(nowMs);
      synthAudio.playCountdown(true);
      this.showBanner('¡OLEADAS ACTIVAS!', '#22d3ee', 1.4);
      this.emitStateUpdate(nowMs, true);
    }
  }

  private updatePlaying(dt: number, nowMs: number): void {
    this.elapsedMatchSec += dt;
    const phaseCfg = getPhaseConfig(this.elapsedMatchSec);
    if (phaseCfg.phase !== this.currentPhase) {
      this.currentPhase = phaseCfg.phase;
      this.tunnel.setPhasePalette(this.currentPhase);
      this.showBanner(`¡FASE ${this.currentPhase}!`, '#e879f9', 1.8);
    }

    if (this.mode === 'practice') {
      const aiAttack = this.practiceDirector.update(dt, this.elapsedMatchSec, nowMs);
      if (aiAttack) {
        this.enqueueAttack(aiAttack);
      }
    }

    this.entities.step(dt, phaseCfg.speedMps, (feintEntity) => {
      synthAudio.playFeintShift();
      this.particles.burst(feintEntity.group.position, 0xffffff, 12, 3.0);
    });

    this.evaluateCollisions(nowMs);

    if (this.shield <= 0) {
      this.finishMatch('director', nowMs);
      return;
    }

    if (this.elapsedMatchSec >= MATCH_DURATION_SEC) {
      this.finishMatch('vr', nowMs);
      return;
    }

    if (nowMs - this.lastStateBroadcastMs >= 500) {
      this.emitStateUpdate(nowMs, false);
    }
  }

  private evaluateCollisions(nowMs: number): void {
    const headPos = this.getLiveHeadPosition();

    for (let i = this.entities.entities.length - 1; i >= 0; i -= 1) {
      const entity = this.entities.entities[i];
      if (!entity.spawned) {
        continue;
      }

      if (entity.reversing) {
        if (entity.z <= -TUNNEL_DEPTH_M) {
          this.particles.burst(entity.group.position, 0xffd700, 34, 5.5);
          this.entities.removeAt(i);
        }
        continue;
      }

      // 1. Walls check against head position
      if (
        entity.type === 'wall_left' ||
        entity.type === 'wall_right' ||
        entity.type === 'wall_ceiling'
      ) {
        if (entity.z >= -0.22 && entity.z <= 0.22) {
          const hitLeft = entity.type === 'wall_left' && headPos.x < -WALL_SIDE_THRESHOLD_X;
          const hitRight = entity.type === 'wall_right' && headPos.x > WALL_SIDE_THRESHOLD_X;
          const hitCeiling =
            entity.type === 'wall_ceiling' && headPos.y > this.baseHeadY - CEILING_OFFSET_M;

          if (hitLeft || hitRight || hitCeiling) {
            this.applyDamage(2, nowMs);
            this.particles.burst(new THREE.Vector3(headPos.x, headPos.y, -0.3), 0xff4d6d, 24, 4.2);
            this.entities.removeAt(i);
            continue;
          }
        }
        if (entity.z > 0.55) {
          this.entities.removeAt(i);
        }
        continue;
      }

      // 2. Sphere proximity check against both hands
      const touchedLeft = this.leftGlove.worldPos.distanceTo(entity.group.position) <= GLOVE_RADIUS;
      const touchedRight = this.rightGlove.worldPos.distanceTo(entity.group.position) <= GLOVE_RADIUS;

      if (entity.type === 'bomb') {
        if (touchedLeft || touchedRight) {
          this.applyDamage(2, nowMs);
          this.pulseHaptic(touchedLeft ? this.leftGlove : this.rightGlove, 0.9, 140);
          synthAudio.playBombExplosion();
          this.particles.burst(entity.group.position, 0xff1e42, 32, 5.4);
          this.entities.removeAt(i);
          continue;
        }
        if (entity.z > 0.35) {
          this.entities.removeAt(i);
        }
        continue;
      }

      // Golden EMP sphere: either hand at > 2.5 m/s
      if (entity.isGolden) {
        const leftValid = touchedLeft && this.leftGlove.speedMps > EMP_HIT_MIN_SPEED;
        const rightValid = touchedRight && this.rightGlove.speedMps > EMP_HIT_MIN_SPEED;
        if (leftValid || rightValid) {
          entity.reversing = true;
          this.registerHit(nowMs);
          this.empCount += 1;
          this.pulseHaptic(leftValid ? this.leftGlove : this.rightGlove, 1.0, 180);
          synthAudio.playEmpBlast();
          this.particles.burst(entity.group.position, 0xffd700, 26, 4.6);
          this.showBanner('¡EMP ACTIVADO!', '#facc15', 1.8);

          const lockedCells = pickRandomDistinctCells(EMP_LOCK_CELL_COUNT);
          const empPayload: EmpTriggeredPayload = {
            lockedCells,
            energyDrain: EMP_ENERGY_DRAIN,
            lockDurationMs: EMP_LOCK_DURATION_MS,
            empCount: this.empCount,
            timestamp: nowMs,
          };
          if (this.mode === 'practice') {
            this.practiceDirector.applyEmp(
              lockedCells,
              EMP_ENERGY_DRAIN,
              EMP_LOCK_DURATION_MS,
              nowMs,
            );
          }
          this.callbacks.onEmpTriggered?.(empPayload);
          this.emitStateUpdate(nowMs, true);
          continue;
        }
        if (entity.z > 0.35) {
          this.entities.removeAt(i);
        }
        continue;
      }

      // Standard / Cross / Feint spheres
      const hitByLeft = touchedLeft && this.leftGlove.speedMps > NORMAL_HIT_MIN_SPEED;
      const hitByRight = touchedRight && this.rightGlove.speedMps > NORMAL_HIT_MIN_SPEED;

      if (hitByLeft || hitByRight) {
        const handColor: 'cyan' | 'magenta' = hitByLeft ? 'cyan' : 'magenta';
        const usedTracker = hitByLeft ? this.leftGlove : this.rightGlove;

        if (handColor === entity.color) {
          this.registerHit(nowMs);
          this.pulseHaptic(usedTracker, 0.65, 70);
          synthAudio.playHit(this.combo);
          this.particles.burst(
            entity.group.position,
            entity.color === 'cyan' ? 0x00f0ff : 0xff2bd6,
            20,
            4.2,
          );
          this.entities.removeAt(i);
        } else {
          // Wrong hand color penalty
          this.totalTargets += 1;
          this.applyDamage(1, nowMs);
          this.pulseHaptic(usedTracker, 0.85, 120);
          this.particles.burst(entity.group.position, 0xff3b5c, 18, 3.8);
          this.entities.removeAt(i);
        }
        continue;
      }

      // Missed sphere passed behind player
      if (entity.z > 0.35) {
        this.totalTargets += 1;
        this.applyDamage(1, nowMs);
        this.entities.removeAt(i);
      }
    }
  }

  private registerHit(nowMs: number): void {
    this.hits += 1;
    this.totalTargets += 1;
    this.combo += 1;
    if (this.combo > this.maxCombo) {
      this.maxCombo = this.combo;
    }

    if (
      this.combo >= EMP_COMBO_INTERVAL &&
      this.combo % EMP_COMBO_INTERVAL === 0 &&
      this.combo !== this.lastEmpComboMilestone
    ) {
      this.lastEmpComboMilestone = this.combo;
      this.spawnGoldenEmpSphere();
    }

    if (
      this.combo >= HEAL_COMBO_INTERVAL &&
      this.combo % HEAL_COMBO_INTERVAL === 0 &&
      this.combo !== this.lastHealComboMilestone
    ) {
      this.lastHealComboMilestone = this.combo;
      if (this.shield < MAX_SHIELD) {
        this.shield = Math.min(MAX_SHIELD, this.shield + 1);
        synthAudio.playHeal();
        this.showBanner('+1 ESCUDO RESTAURADO', '#4ade80', 1.7);
      }
    }

    this.emitStateUpdate(nowMs, true);
  }

  private applyDamage(amount: number, nowMs: number): void {
    this.shield = Math.max(0, this.shield - amount);
    this.combo = 0;
    this.lastEmpComboMilestone = 0;
    this.lastHealComboMilestone = 0;
    synthAudio.playDamage();
    this.showBanner(`-${amount} ESCUDO`, '#fb7185', 1.1);
    this.emitStateUpdate(nowMs, true);
  }

  private spawnGoldenEmpSphere(): void {
    const col = Math.floor(Math.random() * 3) as GridCoord;
    const row = Math.floor(Math.random() * 3) as GridCoord;
    this.tunnel.triggerTelegraph('normal', col, row, 'gold', TELEGRAPH_DURATION_SEC);
    synthAudio.playGoldenSpawn();
    this.showBanner('¡ESFERA DORADA! GOLPEA FUERTE', '#facc15', 2.0);

    const phase = getPhaseConfig(this.elapsedMatchSec);
    this.entities.queueAttack({
      id: createAttackId(),
      type: 'normal',
      col,
      row,
      color: 'gold',
      isGolden: true,
      speedMps: Math.max(6.8, phase.speedMps * 0.9),
      telegraphSec: TELEGRAPH_DURATION_SEC,
      rowHeights: this.tunnel.getRowHeights(),
      baseHeadY: this.baseHeadY,
    });
  }

  private finishMatch(winner: MatchWinner, nowMs: number): void {
    if (this.status === 'ended') {
      return;
    }
    this.status = 'ended';
    this.winner = winner;
    this.entities.clear();
    synthAudio.playMatchEnd(winner === 'vr');

    const stats: MatchStats = {
      survivedSec: Math.min(MATCH_DURATION_SEC, Math.round(this.elapsedMatchSec)),
      accuracy: this.getAccuracyPercent(),
      maxCombo: this.maxCombo,
      empCount: this.empCount,
      hits: this.hits,
      totalTargets: this.totalTargets,
      remainingShield: this.shield,
    };

    this.emitStateUpdate(nowMs, true);
    this.callbacks.onMatchEnd?.({
      winner,
      stats,
      endedAt: nowMs,
    });
  }

  private getLiveHeadPosition(): THREE.Vector3 {
    const vec = new THREE.Vector3();
    if (this.renderer.xr.isPresenting) {
      const xrCam = this.renderer.xr.getCamera();
      xrCam.getWorldPosition(vec);
      return vec;
    }
    vec.copy(this.camera.position);
    return vec;
  }

  private emitTelemetry(nowMs: number): void {
    const head = this.getLiveHeadPosition();
    const normX = THREE.MathUtils.clamp(head.x / 0.75, -1, 1);
    const normY = THREE.MathUtils.clamp((head.y - this.baseHeadY) / 0.55, -1, 1);
    this.callbacks.onTelemetry?.({
      x: Number(normX.toFixed(3)),
      y: Number(normY.toFixed(3)),
      timestamp: nowMs,
    });
  }

  private emitStateUpdate(nowMs: number, immediate: boolean): void {
    if (immediate) {
      this.lastStateBroadcastMs = nowMs;
    } else {
      this.lastStateBroadcastMs = nowMs;
    }
    this.callbacks.onStateUpdate?.({
      shield: this.shield,
      maxShield: MAX_SHIELD,
      combo: this.combo,
      maxCombo: this.maxCombo,
      accuracy: this.getAccuracyPercent(),
      phase: this.currentPhase,
      timeRemainingSec: Math.max(0, Math.ceil(MATCH_DURATION_SEC - this.elapsedMatchSec)),
      empCount: this.empCount,
    });
  }

  private getAccuracyPercent(): number {
    if (this.totalTargets === 0) return 100;
    return Math.round((this.hits / this.totalTargets) * 100);
  }

  private pulseHaptic(tracker: HandTracker, intensity: number, durationMs: number): void {
    const actuator = tracker.inputSource?.gamepad?.hapticActuators?.[0];
    if (actuator) {
      void actuator.pulse(intensity, durationMs).catch(() => undefined);
    }
  }

  private showBanner(text: string, color: string, durationSec: number): void {
    this.bannerText = text;
    this.bannerColor = color;
    this.bannerRemainingSec = durationSec;
  }
}
