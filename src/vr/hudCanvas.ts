import * as THREE from 'three';
import { formatClock } from '../game/rules';
import type { GameMode, MatchStatus, MatchWinner, PhaseNumber } from '../game/types';

export interface VrHudState {
  roomCode: string;
  mode: GameMode;
  status: MatchStatus;
  phase: PhaseNumber;
  timeRemainingSec: number;
  calibrationCountdown: number;
  shield: number;
  maxShield: number;
  combo: number;
  accuracy: number;
  peerConnected: boolean;
  localReady: boolean;
  bannerText: string;
  bannerColor: string;
  winner: MatchWinner | null;
}

/**
 * Renders a crisp Spanish HUD onto a 3D floating canvas plane above the neon tunnel.
 * Uses dirty-flag checking so textures only re-upload when visible values change.
 */
export class VrHud3D {
  public readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private lastSignature = '';

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 384;

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas context for VR HUD.');
    }
    this.ctx = ctx;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;

    const geometry = new THREE.PlaneGeometry(3.2, 1.2);
    const material = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.position.set(0, 2.52, -4.4);
    this.mesh.rotation.x = 0.14;
  }

  public update(state: VrHudState): void {
    const roundedTime = Math.ceil(state.timeRemainingSec);
    const roundedAcc = Math.round(state.accuracy);
    const signature = [
      state.roomCode,
      state.mode,
      state.status,
      state.phase,
      roundedTime,
      state.calibrationCountdown,
      state.shield,
      state.maxShield,
      state.combo,
      roundedAcc,
      state.peerConnected ? '1' : '0',
      state.localReady ? '1' : '0',
      state.bannerText,
      state.bannerColor,
      state.winner ?? '',
    ].join('|');

    if (signature === this.lastSignature) {
      return;
    }
    this.lastSignature = signature;
    this.draw(state, roundedTime, roundedAcc);
    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.texture.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private draw(state: VrHudState, roundedTime: number, roundedAcc: number): void {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);

    // Translucent dark neon panel background
    ctx.fillStyle = 'rgba(7, 5, 22, 0.84)';
    this.roundRect(ctx, 12, 12, w - 24, h - 24, 24);
    ctx.fill();

    // Glowing border (gold when combo is high)
    ctx.lineWidth = state.combo >= 6 ? 5 : 3;
    ctx.strokeStyle = state.combo >= 6 ? '#facc15' : '#22d3ee';
    this.roundRect(ctx, 12, 12, w - 24, h - 24, 24);
    ctx.stroke();

    // Top row: Room / Mode | Phase | Clock
    ctx.textBaseline = 'middle';
    ctx.font = '700 26px system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    const roomLabel =
      state.mode === 'practice'
        ? 'MODO PRÁCTICA (SOLO VR)'
        : `SALA: ${state.roomCode}`;
    ctx.fillText(roomLabel, 42, 56);

    ctx.textAlign = 'center';
    ctx.fillStyle = state.phase === 3 ? '#f43f5e' : state.phase === 2 ? '#e879f9' : '#38bdf8';
    ctx.fillText(`FASE ${state.phase}`, w / 2, 56);

    ctx.textAlign = 'right';
    ctx.font = '800 44px monospace';
    ctx.fillStyle = roundedTime <= 15 && state.status === 'playing' ? '#fb7185' : '#f8fafc';
    ctx.fillText(formatClock(roundedTime), w - 42, 58);

    // Shield blocks row
    ctx.textAlign = 'left';
    ctx.font = '700 24px system-ui, sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`ESCUDO (${state.shield}/${state.maxShield})`, 42, 122);

    const blockW = 64;
    const blockH = 26;
    const gap = 10;
    const startX = 42;
    const startY = 144;
    for (let i = 0; i < state.maxShield; i += 1) {
      const bx = startX + i * (blockW + gap);
      const active = i < state.shield;
      ctx.fillStyle = active
        ? state.shield <= 2
          ? '#f43f5e'
          : '#22d3ee'
        : 'rgba(51, 65, 85, 0.45)';
      this.roundRect(ctx, bx, startY, blockW, blockH, 6);
      ctx.fill();
    }

    // Combo & Accuracy right block
    ctx.textAlign = 'right';
    ctx.font = '800 44px system-ui, sans-serif';
    ctx.fillStyle = state.combo >= 6 ? '#facc15' : '#e879f9';
    ctx.fillText(`COMBO x${state.combo}`, w - 42, 134);

    ctx.font = '600 24px system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`PRECISIÓN: ${roundedAcc}%`, w - 42, 174);

    // Bottom status / countdown / banner area
    ctx.textAlign = 'center';
    if (state.status === 'waiting') {
      ctx.font = '800 34px system-ui, sans-serif';
      if (!state.peerConnected && state.mode === 'multiplayer') {
        ctx.fillStyle = '#facc15';
        ctx.fillText(`ESPERANDO DIRECTOR · CÓDIGO ${state.roomCode}`, w / 2, 268);
        ctx.font = '600 22px system-ui, sans-serif';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('Abre la web en el móvil y únete con este código', w / 2, 316);
      } else if (!state.localReady) {
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('PULSA "¡LISTO!" O EL GATILLO PARA EMPEZAR', w / 2, 268);
        ctx.font = '600 22px system-ui, sans-serif';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('Mantén la cabeza recta durante la calibración', w / 2, 316);
      } else {
        ctx.fillStyle = '#4ade80';
        ctx.fillText('LISTO · ESPERANDO AL DIRECTOR MÓVIL...', w / 2, 278);
      }
    } else if (state.status === 'calibrating') {
      ctx.font = '800 54px system-ui, sans-serif';
      ctx.fillStyle = '#facc15';
      ctx.fillText(`CALIBRANDO ALTURA · ${Math.max(1, state.calibrationCountdown)}`, w / 2, 270);
      ctx.font = '600 22px system-ui, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText('Permanece erguido mirando al frente', w / 2, 322);
    } else if (state.status === 'ended') {
      ctx.font = '800 42px system-ui, sans-serif';
      const vrWon = state.winner === 'vr';
      ctx.fillStyle = vrWon ? '#22d3ee' : '#f43f5e';
      ctx.fillText(
        vrWon ? '¡VICTORIA DEL DEFENSOR VR!' : 'DERROTA · GANA EL DIRECTOR',
        w / 2,
        268,
      );
      ctx.font = '600 24px system-ui, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('Revisa las estadísticas o solicita revancha en pantalla', w / 2, 318);
    } else if (state.bannerText) {
      ctx.font = '800 40px system-ui, sans-serif';
      ctx.fillStyle = state.bannerColor || '#facc15';
      ctx.fillText(state.bannerText, w / 2, 282);
    } else {
      ctx.font = '600 22px system-ui, sans-serif';
      ctx.fillStyle = '#64748b';
      ctx.fillText('CIAN: MANO IZQ · MAGENTA: MANO DER · EVITA BOMBAS ROJAS Y MUROS', w / 2, 286);
    }
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }
}
