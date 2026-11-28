import * as THREE from 'three';

/**
 * Procedural 2D canvas texture atlas shared across the synthwave tunnel,
 * additive fake-bloom halos, laser walls, and directional telegraphs.
 */
export class SynthTextureAtlas {
  public readonly haloTexture: THREE.CanvasTexture;
  public readonly sunTexture: THREE.CanvasTexture;
  public readonly hazardStripeTexture: THREE.CanvasTexture;
  public readonly arrowRightTexture: THREE.CanvasTexture;
  public readonly arrowLeftTexture: THREE.CanvasTexture;
  public readonly arrowDownTexture: THREE.CanvasTexture;

  constructor() {
    this.haloTexture = this.createHaloTexture();
    this.sunTexture = this.createSunTexture();
    this.hazardStripeTexture = this.createHazardStripeTexture();
    this.arrowRightTexture = this.createArrowTexture('right');
    this.arrowLeftTexture = this.createArrowTexture('left');
    this.arrowDownTexture = this.createArrowTexture('down');
  }

  public dispose(): void {
    this.haloTexture.dispose();
    this.sunTexture.dispose();
    this.hazardStripeTexture.dispose();
    this.arrowRightTexture.dispose();
    this.arrowLeftTexture.dispose();
    this.arrowDownTexture.dispose();
  }

  private createHaloTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size / 2;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.22, 'rgba(255, 255, 255, 0.85)');
      grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.28)');
      grad.addColorStop(0.78, 'rgba(255, 255, 255, 0.06)');
      grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createSunTexture(): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      const cx = size / 2;
      const cy = size / 2;
      const radius = size * 0.46;

      // Warm Outrun vertical gradient sun disc
      const grad = ctx.createLinearGradient(0, cy - radius, 0, cy + radius);
      grad.addColorStop(0.0, '#fff7ae');
      grad.addColorStop(0.26, '#ffbd39');
      grad.addColorStop(0.55, '#ff4d8d');
      grad.addColorStop(0.82, '#c026d3');
      grad.addColorStop(1.0, '#6d28d9');

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Cut horizontal synthwave scanline slices across the lower half
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000000';
      const bands = [
        { yRatio: 0.51, h: 4 },
        { yRatio: 0.57, h: 7 },
        { yRatio: 0.635, h: 10 },
        { yRatio: 0.705, h: 14 },
        { yRatio: 0.785, h: 19 },
        { yRatio: 0.875, h: 25 },
      ];
      for (const band of bands) {
        ctx.fillRect(0, size * band.yRatio, size, band.h);
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createHazardStripeTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Translucent dark crimson base
      ctx.fillStyle = 'rgba(28, 6, 16, 0.42)';
      ctx.fillRect(0, 0, size, size);

      // Seamless 45-degree glowing diagonal stripes
      const stripePeriod = 64;
      ctx.lineWidth = 22;
      for (let offset = -size; offset < size * 2; offset += stripePeriod) {
        const grad = ctx.createLinearGradient(offset, 0, offset + size, size);
        grad.addColorStop(0, 'rgba(255, 196, 54, 0.92)');
        grad.addColorStop(0.5, 'rgba(255, 68, 92, 0.92)');
        grad.addColorStop(1, 'rgba(255, 196, 54, 0.92)');
        ctx.strokeStyle = grad;
        ctx.beginPath();
        ctx.moveTo(offset, 0);
        ctx.lineTo(offset + size, size);
        ctx.stroke();
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.needsUpdate = true;
    return tex;
  }

  private createArrowTexture(direction: 'left' | 'right' | 'down'): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, size, size);

      // Subtle glowing border bar
      ctx.fillStyle = 'rgba(255, 159, 28, 0.14)';
      ctx.fillRect(10, 10, size - 20, size - 20);
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.72)';
      ctx.lineWidth = 6;
      ctx.strokeRect(12, 12, size - 24, size - 24);

      ctx.save();
      ctx.translate(size / 2, size / 2);
      if (direction === 'left') {
        ctx.rotate(Math.PI);
      } else if (direction === 'down') {
        ctx.rotate(Math.PI / 2);
      }

      // Draw triple crisp directional chevrons (>>>)
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const offsets = [-56, 0, 56];
      offsets.forEach((xOffset, idx) => {
        const alpha = 0.65 + idx * 0.16;
        ctx.strokeStyle = `rgba(255, 240, 160, ${alpha})`;
        ctx.shadowColor = 'rgba(255, 140, 0, 0.95)';
        ctx.shadowBlur = 16;
        ctx.lineWidth = 16;
        ctx.beginPath();
        ctx.moveTo(xOffset - 22, -46);
        ctx.lineTo(xOffset + 22, 0);
        ctx.lineTo(xOffset - 22, 46);
        ctx.stroke();
      });

      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }
}
