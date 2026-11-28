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
  INITIAL_SHIELD,
  MATCH_DURATION_SEC,
  MAX_SHIELD,
  NORMAL_HIT_MIN_SPEED,
  STRIKE_ZONE_NEAR_Z,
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
import { AttackEntityManager, type ActiveAttackEntity } from './entities';
import { VrHud3D } from './hudCanvas';
import {
  type DefenderHand,
  type DodgeDirection,
  type FlatStrikeRequest,
} from './input/defenderInput';
import { FlatScreenInputAdapter } from './input/flatScreenInputAdapter';
import { WebXRInputAdapter } from './input/webXrInputAdapter';
import { ParticlePool } from './particles';
import { NeonTunnel } from './tunnelScene';

interface WebXRCapableNavigator {
  xr?: {
    isSessionSupported(mode: string): Promise<boolean>;
    requestSession(
      mode: string,
      options?: { optionalFeatures?: string[] },
    ): Promise<XRSession>;
  };
}

export interface DefenderHudSnapshot {
  status: MatchStatus;
  phase: PhaseNumber;
  timeRemainingSec: number;
  calibrationCountdown: number;
  shield: number;
  maxShield: number;
  combo: number;
  accuracy: number;
  bannerText: string;
  bannerColor: string;
  activeHand: DefenderHand;
}

export interface VrEngineCallbacks {
  onTelemetry?: (payload: VrTelemetryPayload) => void;
  onStateUpdate?: (payload: VrStateUpdatePayload) => void;
  onEmpTriggered?: (payload: EmpTriggeredPayload) => void;
  onMatchEnd?: (payload: MatchEndPayload) => void;
  onVrTriggerReady?: () => void;
  onCalibrationComplete?: () => void;
  onXrSessionChange?: (active: boolean) => void;
  onHudSnapshot?: (snapshot: DefenderHudSnapshot) => void;
}

const GLOVE_RADIUS = 0.24;

/**
 * Shared Three.js game engine orchestrating match state, waves, scoring, EMP,
 * and telemetry across both WebXR (Meta Quest 3S) and flat-screen adapters.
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

  private readonly webXrInput: WebXRInputAdapter;
  private readonly flatInput: FlatScreenInputAdapter;
  private readonly raycaster = new THREE.Raycaster();
  private readonly resizeObserver: ResizeObserver | null = null;

  private readonly tmpHeadPos = new THREE.Vector3();
  private readonly tmpNdc = new THREE.Vector2();
  private readonly tmpFallbackTarget = new THREE.Vector3();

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
  private lastHudSignature = '';
  private disposed = false;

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
    this.camera.position.set(0, DEFAULT_DESKTOP_HEAD_Y, 1.65);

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

    this.webXrInput = new WebXRInputAdapter(this.renderer, this.scene, () => {
      if (this.status === 'waiting') {
        this.callbacks.onVrTriggerReady?.();
      }
    });

    this.flatInput = new FlatScreenInputAdapter(
      this.renderer.domElement,
      this.scene,
      this.camera,
      {
        onStrike: (req) => this.handleFlatStrike(req),
        onActiveHandChange: () => this.emitHudSnapshotIfChanged(),
        isEnabled: () => !this.isXrPresenting(),
      },
    );

    this.syncInputModeVisuals();
    this.handleResize();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.handleResize();
      });
      this.resizeObserver.observe(container);
    }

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
        this.syncInputModeVisuals();
        this.handleResize();
        this.callbacks.onXrSessionChange?.(false);
      });
      await this.renderer.xr.setSession(session);
      this.syncInputModeVisuals();
      this.callbacks.onXrSessionChange?.(true);
      return true;
    } catch (error) {
      console.warn('Unable to enter WebXR VR session:', error);
      return false;
    }
  }

  public setTouchMode(isTouch: boolean): void {
    this.flatInput.setTouchMode(isTouch);
  }

  public setFlatActiveHand(hand: DefenderHand): void {
    this.flatInput.setActiveHand(hand);
    this.emitHudSnapshotIfChanged();
  }

  public setFlatTouchDodge(direction: DodgeDirection, active: boolean): void {
    this.flatInput.setTouchDodge(direction, active);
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
    this.flatInput.resetPose(this.baseHeadY);
    this.emitHudSnapshotIfChanged();
  }

  public startMatch(calibrationSec = CALIBRATION_DURATION_SEC): void {
    this.resetToWaiting();
    this.status = 'calibrating';
    this.calibrationRemainingSec = calibrationSec;
    this.lastCalibrationBeep = -1;
    this.localReady = true;
    synthAudio.unlock();
    this.emitHudSnapshotIfChanged();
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
    this.emitHudSnapshotIfChanged();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this.handleResize);
    this.resizeObserver?.disconnect();

    this.webXrInput.dispose();
    this.flatInput.dispose();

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

  private isXrPresenting(): boolean {
    return this.renderer.xr.isPresenting;
  }

  private syncInputModeVisuals(): void {
    const xr = this.isXrPresenting();
    this.hud.mesh.visible = xr;
    this.tunnel.setStrikeZoneVisible(!xr);
    this.webXrInput.setVisible(xr);
    this.flatInput.setVisible(!xr);
  }

  private readonly handleResize = (): void => {
    if (this.isXrPresenting()) {
      return;
    }
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height);
    this.flatInput.applyResponsiveCamera(width / height);
  };

  private readonly tick = (nowMs: number): void => {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.syncInputModeVisuals();

    if (this.isXrPresenting()) {
      this.webXrInput.update(dt);
    } else {
      this.flatInput.update(dt, this.baseHeadY);
    }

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

    if (this.isXrPresenting()) {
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
    } else {
      this.emitHudSnapshotIfChanged();
    }

    this.renderer.render(this.scene, this.camera);
  };

  private updateCalibration(dt: number, nowMs: number): void {
    this.calibrationRemainingSec -= dt;
    const whole = Math.max(1, Math.ceil(this.calibrationRemainingSec));
    if (whole !== this.lastCalibrationBeep) {
      this.lastCalibrationBeep = whole;
      synthAudio.playCountdown(false);
    }

    if (this.calibrationRemainingSec <= 0) {
      const liveHeadY = this.isXrPresenting()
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
      this.emitHudSnapshotIfChanged();
      this.callbacks.onCalibrationComplete?.();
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

    this.entities.step(dt, phaseCfg.speedMps, !this.isXrPresenting(), (feintEntity) => {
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

  private handleFlatStrike(req: FlatStrikeRequest): void {
    if (this.isXrPresenting()) {
      return;
    }

    this.tmpNdc.set(req.ndcX, req.ndcY);
    this.raycaster.setFromCamera(this.tmpNdc, this.camera);
    this.raycaster.ray.at(2.1, this.tmpFallbackTarget);

    if (this.status !== 'playing') {
      this.flatInput.triggerPunch(req.hand, this.tmpFallbackTarget);
      return;
    }

    const colliders = this.entities.getStrikeZoneColliders();
    if (colliders.length === 0) {
      this.flatInput.triggerPunch(req.hand, this.tmpFallbackTarget);
      return;
    }

    const intersections = this.raycaster.intersectObjects(colliders, false);
    if (intersections.length === 0) {
      this.flatInput.triggerPunch(req.hand, this.tmpFallbackTarget);
      return;
    }

    const hitId = intersections[0].object.userData.entityId as string | undefined;
    if (!hitId) {
      this.flatInput.triggerPunch(req.hand, this.tmpFallbackTarget);
      return;
    }

    const idx = this.entities.findIndexById(hitId);
    const entity = idx >= 0 ? this.entities.entities[idx] : undefined;
    if (!entity || !entity.spawned || entity.reversing) {
      this.flatInput.triggerPunch(req.hand, this.tmpFallbackTarget);
      return;
    }

    this.flatInput.triggerPunch(req.hand, entity.group.position);

    if (entity.type === 'bomb') {
      this.resolveBombHit(idx, entity, req.timestampMs, req.hand, false);
    } else if (entity.isGolden) {
      this.resolveGoldenEmpHit(entity, req.timestampMs, req.hand, false);
    } else if (req.color === entity.color) {
      this.resolveValidSphereHit(idx, entity, req.timestampMs, req.hand, false);
    } else {
      this.resolveWrongHandHit(idx, entity, req.timestampMs, req.hand, false);
    }

    if (this.shield <= 0) {
      this.finishMatch('director', req.timestampMs);
    }
  }

  private evaluateCollisions(nowMs: number): void {
    const headPos = this.getLiveHeadPosition();
    const xrActive = this.isXrPresenting();
    const leftHand = xrActive ? this.webXrInput.getHand('left') : null;
    const rightHand = xrActive ? this.webXrInput.getHand('right') : null;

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

      // 1. Walls check against head position (identical in VR and flat-screen)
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
            if (!xrActive) {
              this.vibrateMobile(80);
            }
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

      // 2. Sphere collisions: WebXR physical punch checks vs. flat-screen pass-through expiration
      if (xrActive && leftHand && rightHand) {
        const touchedLeft = leftHand.worldPos.distanceTo(entity.group.position) <= GLOVE_RADIUS;
        const touchedRight = rightHand.worldPos.distanceTo(entity.group.position) <= GLOVE_RADIUS;

        if (entity.type === 'bomb') {
          if (touchedLeft || touchedRight) {
            this.resolveBombHit(i, entity, nowMs, touchedLeft ? 'left' : 'right', true);
            continue;
          }
          if (entity.z > 0.35) {
            this.entities.removeAt(i);
          }
          continue;
        }

        if (entity.isGolden) {
          const leftValid = touchedLeft && leftHand.speedMps > EMP_HIT_MIN_SPEED;
          const rightValid = touchedRight && rightHand.speedMps > EMP_HIT_MIN_SPEED;
          if (leftValid || rightValid) {
            this.resolveGoldenEmpHit(entity, nowMs, leftValid ? 'left' : 'right', true);
            continue;
          }
          if (entity.z > 0.35) {
            this.entities.removeAt(i);
          }
          continue;
        }

        const hitByLeft = touchedLeft && leftHand.speedMps > NORMAL_HIT_MIN_SPEED;
        const hitByRight = touchedRight && rightHand.speedMps > NORMAL_HIT_MIN_SPEED;

        if (hitByLeft || hitByRight) {
          const usedHand: DefenderHand = hitByLeft ? 'left' : 'right';
          const handColor = hitByLeft ? 'cyan' : 'magenta';
          if (handColor === entity.color) {
            this.resolveValidSphereHit(i, entity, nowMs, usedHand, true);
          } else {
            this.resolveWrongHandHit(i, entity, nowMs, usedHand, true);
          }
          continue;
        }

        if (entity.z > 0.35) {
          this.totalTargets += 1;
          this.applyDamage(1, nowMs);
          this.entities.removeAt(i);
        }
        continue;
      }

      // Flat-screen pass-through expiration (strikes are handled immediately via raycasting)
      if (entity.type === 'bomb') {
        if (entity.z > 0.35) {
          this.entities.removeAt(i);
        }
        continue;
      }

      if (entity.isGolden) {
        if (entity.z > STRIKE_ZONE_NEAR_Z + 0.15) {
          this.entities.removeAt(i);
        }
        continue;
      }

      if (entity.z > STRIKE_ZONE_NEAR_Z) {
        this.totalTargets += 1;
        this.applyDamage(1, nowMs);
        this.vibrateMobile(45);
        this.entities.removeAt(i);
      }
    }
  }

  private resolveValidSphereHit(
    entityIndex: number,
    entity: ActiveAttackEntity,
    nowMs: number,
    hand: DefenderHand,
    xrMode: boolean,
  ): void {
    this.registerHit(nowMs);
    this.triggerHitFeedback(hand, xrMode, 0.65, 70, 25);
    synthAudio.playHit(this.combo);
    this.particles.burst(
      entity.group.position,
      entity.color === 'cyan' ? 0x00f0ff : 0xff2bd6,
      20,
      4.2,
    );
    this.entities.removeAt(entityIndex);
  }

  private resolveWrongHandHit(
    entityIndex: number,
    entity: ActiveAttackEntity,
    nowMs: number,
    hand: DefenderHand,
    xrMode: boolean,
  ): void {
    this.totalTargets += 1;
    this.applyDamage(1, nowMs);
    this.triggerHitFeedback(hand, xrMode, 0.85, 120, 45);
    this.particles.burst(entity.group.position, 0xff3b5c, 18, 3.8);
    this.entities.removeAt(entityIndex);
  }

  private resolveBombHit(
    entityIndex: number,
    entity: ActiveAttackEntity,
    nowMs: number,
    hand: DefenderHand,
    xrMode: boolean,
  ): void {
    this.applyDamage(2, nowMs);
    this.triggerHitFeedback(hand, xrMode, 0.9, 140, 80);
    synthAudio.playBombExplosion();
    this.particles.burst(entity.group.position, 0xff1e42, 32, 5.4);
    this.entities.removeAt(entityIndex);
  }

  private resolveGoldenEmpHit(
    entity: ActiveAttackEntity,
    nowMs: number,
    hand: DefenderHand,
    xrMode: boolean,
  ): void {
    entity.reversing = true;
    this.registerHit(nowMs);
    this.empCount += 1;
    this.triggerHitFeedback(hand, xrMode, 1.0, 180, [30, 30, 60]);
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
  }

  private triggerHitFeedback(
    hand: DefenderHand,
    xrMode: boolean,
    xrIntensity: number,
    xrDurationMs: number,
    mobilePattern: number | number[],
  ): void {
    if (xrMode) {
      this.webXrInput.pulseHaptic(hand, xrIntensity, xrDurationMs);
    } else {
      this.vibrateMobile(mobilePattern);
    }
  }

  private vibrateMobile(pattern: number | number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore vibration failures on unsupported browsers.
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
    this.showBanner(
      this.isXrPresenting() ? '¡ESFERA DORADA! GOLPEA FUERTE' : '¡ESFERA DORADA! ¡GOLPEA PARA EMP!',
      '#facc15',
      2.0,
    );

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
    this.emitHudSnapshotIfChanged();
  }

  private getLiveHeadPosition(): THREE.Vector3 {
    return this.isXrPresenting()
      ? this.webXrInput.getHeadPosition(this.tmpHeadPos)
      : this.flatInput.getHeadPosition(this.tmpHeadPos);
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

  private emitStateUpdate(nowMs: number, _immediate: boolean): void {
    this.lastStateBroadcastMs = nowMs;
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

  private emitHudSnapshotIfChanged(): void {
    if (!this.callbacks.onHudSnapshot) {
      return;
    }

    const timeRemainingSec = Math.max(0, Math.ceil(MATCH_DURATION_SEC - this.elapsedMatchSec));
    const calibrationCountdown =
      this.status === 'calibrating'
        ? Math.max(1, Math.ceil(this.calibrationRemainingSec))
        : 0;
    const accuracy = this.getAccuracyPercent();
    const activeHand = this.flatInput.getActiveHand();

    const sig = [
      this.status,
      this.currentPhase,
      timeRemainingSec,
      calibrationCountdown,
      this.shield,
      this.combo,
      accuracy,
      this.bannerText,
      this.bannerColor,
      activeHand,
    ].join('|');

    if (sig === this.lastHudSignature) {
      return;
    }
    this.lastHudSignature = sig;

    this.callbacks.onHudSnapshot({
      status: this.status,
      phase: this.currentPhase,
      timeRemainingSec,
      calibrationCountdown,
      shield: this.shield,
      maxShield: MAX_SHIELD,
      combo: this.combo,
      accuracy,
      bannerText: this.bannerText,
      bannerColor: this.bannerColor,
      activeHand,
    });
  }

  private getAccuracyPercent(): number {
    if (this.totalTargets === 0) return 100;
    return Math.round((this.hits / this.totalTargets) * 100);
  }

  private showBanner(text: string, color: string, durationSec: number): void {
    this.bannerText = text;
    this.bannerColor = color;
    this.bannerRemainingSec = durationSec;
  }
}
