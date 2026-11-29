# Neon Director — Technical & Design Context

## 1. Project Overview & Stack
- **Purpose:** Real-time 1v1 asymmetric synthwave arcade game ("Wave Director", 90 s rounds). A **Defender** inside a 3D neon tunnel (Meta Quest 3S WebXR, desktop, or mobile touch) resists waves launched by a **Director** on a tactical console (mobile or desktop). Includes an offline solo **Practice** mode (`PracticeWaveDirector`).
- **Stack (`package.json`):** React `^19.1.0`, TypeScript `^5.8.2` (`strict`), Vite `^6.2.3`, Three.js `^0.175.0`, Tailwind CSS `^4.1.4` (`@tailwindcss/vite`), `@supabase/supabase-js` `^2.49.4`. CI uses Node `22`.
- **Deployment:** GitHub Pages via `.github/workflows/deploy.yml` on push to `main` (or `workflow_dispatch`), live at `https://mejiaslab.github.io/neon-director/`.
- **Env Vars (names only):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_BASE_PATH` (defaults to `./` in `vite.config.ts`; set to `/neon-director/` in CI).
- **Commands:** `npm run dev` (`vite --host`) | `npm run typecheck` (`tsc --noEmit`) | `npm run build` (`vite build`) | `npm run preview` (`vite preview --host`)

## 2. Repository Map (`src/`)
```text
src/
├── App.tsx                        # Root state machine: lobby/game routing, ?room=CODE, Realtime wiring, rematch/swap, VR host match_start
├── main.tsx / index.css           # React bootstrap; Tailwind v4 + HUD bevels, scanlines, EMP glitch, radar ping, damage edge flash
├── game/
│   ├── constants.ts               # Single source of truth: timers, shield, energy, tunnel/strike geometry, phases, costs, cooldowns, EMP
│   ├── types.ts                   # Domain types: PlayerRole, GameMode, AttackType, PhaseNumber, MatchStatus, PresencePeer, MatchStats
│   ├── rules.ts                   # Pure helpers: room codes, getPhaseConfig, resolveAttackColor, chooseFeintVariant, row heights, clock
│   └── practiceDirector.ts        # Offline PracticeWaveDirector AI obeying exact energy/cooldown/EMP rules (cross>8s, bomb>12s, feint>20s)
├── network/
│   ├── transport.ts / protocol.ts # GameTransport interface + 8 typed Broadcast event payloads (GAME_EVENT_TYPES)
│   └── supabaseTransport.ts       # In-memory Supabase Realtime Broadcast & Presence on room:<CODE> (zero Postgres queries)
├── audio/
│   └── synthAudio.ts              # Zero-asset Web Audio FX + 16-step lookahead synthwave sequencer (110/125/140 BPM) + beat intensity
├── vr/
│   ├── vrEngine.ts                # Core Three.js VrGameEngine: WebXR lifecycle, render loop, collisions, scoring/EMP/heal, HUD diffing
│   ├── tunnelScene.ts             # NeonTunnel: instanced arches & speed lines, Outrun sun, starfield, wireframe mountains, phase palettes
│   ├── entities.ts                # AttackEntityManager: shared-geo spheres, crosses, bombs, feints, golden EMP, laser walls, Z-trails
│   ├── gloveVisual.ts             # EnergyGloveVisual + pooled GloveTrailPool (28 octahedron instances)
│   ├── particles.ts / vfxPools.ts # ParticlePool (220 shards); VfxManager (24 shockwaves, 4 feint arcs, 10 cached-canvas 3D callouts)
│   ├── synthTextures.ts / hudCanvas.ts # Procedural CanvasTexture atlas; dirty-checked 1024x384 floating VrHud3D plane
│   └── input/
│       ├── defenderInput.ts       # Shared DefenderHand, HandColor, DodgeDirection, FlatStrikeRequest, VrHandPose types
│       ├── webXrInputAdapter.ts   # 6DoF Touch Plus tracking, punch velocity, trigger ready, HMD head pose, controller haptics
│       └── flatScreenInputAdapter.ts # Mouse/keyboard/touch raycast, responsive camera framing, lean/duck smoothing, flat-only shake
├── components/
│   ├── LobbyScreen.tsx / LobbyTunnelBackdrop.tsx # Entry UI + ?room=CODE prefill + disposable ambient 3D tunnel backdrop
│   ├── VrView.tsx                 # Defender viewport, top HUD, touch dock, XR overlay isolation, ?debug=1 hook
│   ├── DirectorMobileView.tsx     # Tactical 3x3 + wall console, 5 Hz head tracker, ammo dock, PC keyboard shortcuts
│   ├── HelpModal.tsx / AttackIcons.tsx # Portal 3-tab guide (auto-role, constant-driven) + matching procedural SVG icons
│   ├── MatchEndModal.tsx / AudioModeButton.tsx / PerfDebugOverlay.tsx # End stats/rematch, 3-way audio toggle, FPS/DC/TRI badge
└── types/webxr.d.ts               # Minimal GamepadHapticActuator / XRInputSourceLike declarations
```

## 3. Gameplay Rules & Active Balance
- **Match & Calibration:** Duration `90 s` | Calibration `3 s` (captures neutral `baseHeadY` clamped `1.0–2.2 m` in XR; `1.65 m` flat-screen) | Telegraph `0.40 s` | Shield `8 / 8` | Director Energy `4 E` start / `10 E` max.
- **Spatial & Hit Rules:** Tunnel `14 m` deep, `2.8 m` wide (`±1.4 m`), `2.7 m` high; Grid `X = [-0.58, 0, +0.58] m`; Rows `[baseHeadY - 0.02, baseHeadY - 0.36, max(0.45, baseHeadY - 0.70)]`; Hit plane `z = -0.65 m`; Flat strike zone `z ∈ [-3.0, -0.4] m` (raycast radius `×1.35` on `0.17 m` sphere); Feint trigger `z = -7 m`; Wall collision `z ∈ [-0.22, 0.22]` (`|x| > 0.18 m` sides, `y > baseHeadY - 0.25 m` ceiling); Flat dodge `±0.46 m` X / `-0.48 m` Y; VR punch speed `> 1.2 m/s` normal / `> 2.5 m/s` EMP (glove radius `0.24 m`).

| Phase | Window | Tunnel Speed | Energy Regen | Music BPM | Palette |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Phase 1 | `0–30 s` | `7.0 m/s` | `+1.2 E/s` | `110 BPM` | Cyan / Blue |
| Phase 2 | `30–60 s` | `8.5 m/s` | `+1.6 E/s` | `125 BPM` | Magenta / Purple |
| Phase 3 | `60–90 s` | `10.0 m/s` | `+2.2 E/s` | `140 BPM` | Crimson / Amber |

| Attack Type | Cost | Cooldown | Damage | Behavior & Counter |
| :--- | :--- | :--- | :--- | :--- |
| `normal` | `1 E` | `0.6 s` cell | `-1` shield | Col 0 Cyan, Col 2 Magenta, Col 1 alternates. Match hand color. |
| `cross` | `2 E` | `0.6 s` cell | `-1` shield | White front `X`; inverts lane color to force cross-body/opposite hit. |
| `bomb` | `2 E` | `1.5 s` bomb (+`0.6 s` cell) | `-2` shield | Dark core + pulsing red spikes; explodes only if struck. Let pass. |
| `feint` | `3 E` | `2.5 s` feint (+`0.6 s` cell) | `-1` shield | At `z = -7 m` flashes & triggers `flip_color`, `shift_left`, or `shift_right`. |
| `wall_left` / `wall_right` | `3 E` | `2.2 s` global wall | `-2` shield | Vertical amber laser wall (`|x| > 0.18 m`). Lean/step opposite side. |
| `wall_ceiling` | `4 E` | `2.2 s` global wall | `-2` shield | Wide upper laser barrier (`y > baseHeadY - 0.25 m`). Duck beneath. |
| Golden EMP (auto) | `10` combo | Auto | EMP `-2 E` | Travels at `max(6.8, speed*0.9) m/s`; hit any hand (`>2.5 m/s` VR) to reverse, drain `2 E` & lock `2` cells for `4.0 s` (`3` taps unlock early). |

- **Combo, Heal & Win Conditions:** Combo `>= 6` triggers gold HUD aura; every `15` consecutive hits restores `+1` shield (cap `8`); any damage resets combo & milestones to `0`. **Defender wins** at `0:00` with `shield >= 1`; **Director wins** if `shield === 0`.

## 4. Input & Multiplatform Matrix
| Role & Platform | Strike / Fire | Dodge / Special | UI & Feedback |
| :--- | :--- | :--- | :--- |
| **Defender — Quest 3S (WebXR)** | 6DoF Touch Plus punch (`L`=Cyan, `R`=Magenta, `>1.2 m/s`, EMP `>2.5 m/s`) | Physical lean/sidestep & physical duck | Trigger (`selectstart`) = Ready; controller haptics; 3D `VrHud3D` only |
| **Defender — Desktop (PC)** | `Left Click` = Cyan, `Right Click` = Magenta (raycast in strike zone) | `A`/`←` left, `D`/`→` right, `S`/`↓`/`Ctrl`/`Space` duck | Toggleable bottom legend; flat camera shake & edge flash |
| **Defender — Mobile Touch** | Tap sphere in strike zone using active hand (`CIAN` / `MAGENTA` dock) | Multi-touch hold `← IZQ`, `↓ AGACHAR`, `DER →` (pointer capture) | Reserved bottom panel (no overlap with bottom row); `navigator.vibrate` |
| **Director — Mobile Touch** | Tap `3×3` cells (`IZQ`/`CTR`/`DER`) or outer wall buttons | Dock: 1 tap arms 1 shot; double tap (`<350 ms`) pins `FIJADO`; 3 taps clear EMP | `5 Hz` live Defender head silhouette; 10-segment energy bar |
| **Director — Desktop (PC)** | `Q W E` / `A S D` / `Z X C` cells; `↑` ceiling, `←` left, `→` right wall | `1` Normal, `2` Cruce, `3` Bomba, `4` Finta; cell keys also clear EMP | Centered `460px` console; keycap hints on `hover: hover & pointer: fine` |

- **`HelpModal` Behavior:** Accessible from Lobby, Defender (`VrView`), and Director (`DirectorMobileView`) via `?` button; renders via React Portal to `document.body` with 3 tabs (`Mecánica`, `Roles y Controles`, `Objetos y Ataques`); auto-selects active role and reads all stats from `constants.ts`; closes on `ESC`, backdrop click, XR entry, or match end; suppressed when `isXrPresenting`; blocks flat input and pauses active solo Practice while open.

## 5. Network & Realtime Protocol
- **Transport:** `GameTransport` (`SupabaseRealtimeTransport`) uses Supabase Realtime **in-memory Broadcast & Presence only** (`persistSession: false`, `eventsPerSecond: 20`, `broadcast: { self: false, ack: false }`, `presence.key = clientId`). Zero Postgres tables/queries.
- **Rooms & Authority:** 4-letter codes from `ABCDEFGHJKLMNPQRSTUVWXYZ` (no `I`/`O`/digits) on channel `room:<CODE>`, deep-link `?room=<CODE>` (Practice uses offline `PRAC`). VR Defender is authoritative for match start, telemetry (`5 Hz` / `200 ms`), state updates (events + `500 ms` heartbeat), EMP, and match end.
- **Presence (`PresencePeer`):** `{ clientId, role ('vr'|'director'), ready, calibrated, joinedAt }`.

| Broadcast Event | Direction | Exact Payload Fields |
| :--- | :--- | :--- |
| `player_ready` | Both | `{ clientId, role, ready, calibrated }` |
| `match_start` | VR → Dir | `{ startedAt, durationSec, calibrationSec }` |
| `spawn_attack` | Dir → VR | `{ id, type, col, row, color, timestamp, feintVariant? }` |
| `vr_telemetry` | VR → Dir | `{ x, y, timestamp }` (normalized `[-1, 1]` at `5 Hz`) |
| `vr_state_update` | VR → Dir | `{ shield, maxShield, combo, maxCombo, accuracy, phase, timeRemainingSec, empCount }` |
| `emp_triggered` | VR → Dir | `{ lockedCells: [{ col, row }], energyDrain, lockDurationMs, empCount, timestamp }` |
| `match_end` | VR → Dir | `{ winner ('vr'|'director'), stats: { survivedSec, accuracy, maxCombo, empCount, hits, totalTargets, remainingShield }, endedAt }` |
| `rematch_request` | Both | `{ clientId, mode ('same_roles'|'swap_roles'), timestamp }` |

## 6. 3D Engine, Audio & Quest 3S Performance Budget
- **Renderer:** `WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })`, `shadowMap.enabled = false`, `pixelRatio = min(dpr, 2)`, `xr.enabled = true`. `LobbyTunnelBackdrop` disposes its WebGL context on unmount.
- **Fake Bloom & Pooling:** Additive radial `CanvasTexture` sprites (`SynthTextureAtlas`) + lightweight materials (`MeshBasicMaterial`, `MeshLambertMaterial`, `SpriteMaterial`, `LineBasicMaterial`, `PointsMaterial`). Pooled/instanced draw calls: tunnel arches (`InstancedMesh` 27), speed lines (`InstancedMesh` 48), starfield (`Points` 360), sphere trails (`InstancedMesh` 96), particles (`InstancedMesh` 220), shockwaves (`InstancedMesh` 24), feint arcs (4 `THREE.Line`), floating callouts (10 cached-canvas `Sprite`s), glove trails (`InstancedMesh` 28).
- **Procedural Audio (`SynthAudioEngine`):** Zero audio files; Web Audio synth FX + 16-step lookahead sequencer (`25 ms` tick / `120 ms` ahead; A-minor bass, kick, Phase 2 hi-hat, Phase 3 snare) exposing `getBeatIntensity()` for tunnel/sun sync; modes: `all` / `fx_only` / `muted`.
- **Diagnostics (`?debug=1`):** `PerfDebugOverlay` (`FPS | DC | TRI` sampled every `0.4 s`, green at `>= 68 FPS` & `< 80 DC`) + `VrHud3D` footer line.
- **Quest 3S Guardrails:** Target 72/90 FPS and `< 80` draw calls; **zero** post-processing (`EffectComposer`/`UnrealBloomPass`), **zero** dynamic shadows, **zero** XR camera shake, **zero** `new THREE.*` allocations inside `tick()`, and primitive dirty-checking on `VrHud3D` & flat HUD snapshots.

## 7. Hard Constraints & Conventions
- **Code vs. UI Language:** TypeScript `strict` (`noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`); code, comments, logs, docs, and commits in **English**; all visible UI text (DOM, `VrHud3D`, 3D callouts) in **Spanish**.
- **Single Source of Truth:** UI and `HelpModal` must import gameplay values from `src/game/constants.ts` (never duplicate magic numbers).
- **Supabase Policy:** Realtime Broadcast/Presence in-memory only; never create, alter, or drop DB tables, migrations, or RLS policies unless explicitly requested.
- **WebXR Overlay Isolation:** When `xrActive === true`, unmount/hide all flat HTML overlays, touch panels, `HelpModal`, `PerfDebugOverlay`, and damage flashes (only `VrHud3D` in 3D + minimal `Salir de VR` mirror button).
- **Flat Viewport & Security:** Keep `100dvh`, `overflow-hidden`, `overscroll-behavior: none` (no scroll/zoom). Never commit `.env.local` or secrets.
