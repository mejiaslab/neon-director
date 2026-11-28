import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { synthAudio } from '../audio/synthAudio';
import { DEFAULT_DESKTOP_HEAD_Y } from '../game/constants';
import type { PhaseNumber } from '../game/types';
import { SynthTextureAtlas } from '../vr/synthTextures';
import { NeonTunnel } from '../vr/tunnelScene';
import type { RenderPerfStats } from '../vr/vrEngine';

interface LobbyTunnelBackdropProps {
  debugEnabled?: boolean;
  onPerfStats?: (stats: RenderPerfStats) => void;
}

/**
 * Lightweight animated synthwave tunnel backdrop for the 2D lobby.
 * Properly disposes its single WebGL context before entering gameplay so no duplicate contexts exist.
 */
export function LobbyTunnelBackdrop({
  debugEnabled = false,
  onPerfStats,
}: LobbyTunnelBackdropProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const perfCallbackRef = useRef(onPerfStats);
  perfCallbackRef.current = onPerfStats;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const bgColor = new THREE.Color(0x050718);
    scene.background = bgColor;
    const fog = new THREE.FogExp2(0x050718, 0.024);
    scene.fog = fog;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(68, width / height, 0.1, 75);
    camera.position.set(0, DEFAULT_DESKTOP_HEAD_Y + 0.05, 1.5);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.shadowMap.enabled = false;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const textures = new SynthTextureAtlas();
    const tunnel = new NeonTunnel(textures, { ambientOnly: true });
    scene.add(tunnel.group);

    const handleResize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    window.addEventListener('resize', handleResize);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(container);
    }

    let lastMs = performance.now();
    let elapsedSec = 0;
    let paletteClockSec = 0;
    let currentPhase: PhaseNumber = 1;
    let perfFrames = 0;
    let perfAccum = 0;

    const tick = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) / 1000));
      lastMs = nowMs;
      elapsedSec += dt;
      paletteClockSec += dt;

      if (paletteClockSec >= 10) {
        paletteClockSec = 0;
        currentPhase = currentPhase === 1 ? 2 : 1;
        tunnel.setPhasePalette(currentPhase);
      }

      const swayX = Math.sin(elapsedSec * 0.45) * 0.22;
      const swayY = Math.cos(elapsedSec * 0.65) * 0.06;
      camera.position.set(swayX, DEFAULT_DESKTOP_HEAD_Y + 0.05 + swayY, 1.5);
      camera.lookAt(swayX * 0.35, DEFAULT_DESKTOP_HEAD_Y - 0.12, -24);

      const beat = synthAudio.getBeatIntensity();
      tunnel.update(dt, 5.2, beat);
      bgColor.copy(tunnel.getCurrentBgColor());
      fog.color.copy(bgColor);

      if (debugEnabled) {
        perfFrames += 1;
        perfAccum += dt;
        if (perfAccum >= 0.4) {
          perfCallbackRef.current?.({
            fps: Math.round(perfFrames / perfAccum),
            drawCalls: renderer.info.render.calls,
            triangles: renderer.info.render.triangles,
          });
          perfFrames = 0;
          perfAccum = 0;
        }
      }

      renderer.render(scene, camera);
    };

    renderer.setAnimationLoop(tick);

    return () => {
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
      tunnel.dispose();
      textures.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [debugEnabled]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    />
  );
}
