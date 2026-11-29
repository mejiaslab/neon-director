# AGENTS.md — Operational Rules for Coding Agents

## 1. Source of Truth
- **Always read `PROJECT_CONTEXT.md` first** before planning structural refactors, new gameplay mechanics, balance tweaks, input changes, or protocol updates.
- Never assume legacy specs or unverified behavior: inspect the referenced source files directly when in doubt.

## 2. Coding & Language Rules
- **TypeScript:** Keep strict compliance (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch` in `tsconfig.json`).
- **Language Split:**
  - Write all code, identifiers, comments, console logs, documentation, and git commit messages in **English**.
  - Write all user-facing UI strings (React components, `VrHud3D`, floating 3D callouts, `HelpModal`) in **Spanish**.
- **No Duplicated Magic Numbers:** All UI components, `HelpModal.tsx`, `VrView.tsx`, `DirectorMobileView.tsx`, and engine logic must import shared gameplay numbers from `src/game/constants.ts`.

## 3. Non-Regression Guardrails
- **Meta Quest 3S WebXR (`immersive-vr`):**
  - Keep `immersive-vr` support and `WebXRInputAdapter` 6DoF punch/dodge/haptic behavior intact.
  - **Forbidden:** `EffectComposer`, `UnrealBloomPass` (or any post-processing pass), dynamic shadow maps, camera/screen shake during active XR, and `new THREE.*` allocations inside `tick()` or per-frame update loops.
  - **HTML Overlay Isolation:** Never render flat HUDs, touch controls, `HelpModal`, `PerfDebugOverlay`, or damage flashes while `xrActive === true`; all in-VR UI belongs in `VrHud3D` (`src/vr/hudCanvas.ts`).
- **Flat-Screen & Deployment Compatibility:**
  - Preserve desktop (mouse + keyboard) and mobile touch (`100dvh`, `overflow-hidden`, `overscroll-behavior: none`, no accidental scroll/zoom, reserved touch dock below the 3D canvas).
  - Preserve GitHub Pages compatibility (`VITE_BASE_PATH` / relative `./` base in `vite.config.ts` and `.github/workflows/deploy.yml`).
  - Properly dispose WebGL contexts, geometries, materials, textures, and event listeners on unmount (`LobbyTunnelBackdrop` and `VrGameEngine` must never leak contexts).
- **Supabase Safety:**
  - Use Supabase Realtime **in-memory Broadcast and Presence only** (`src/network/supabaseTransport.ts`).
  - Never create, alter, or drop Postgres tables, migrations, or RLS policies (including via Supabase MCP tools) unless explicitly instructed by the user.
- **Secrets Hygiene:**
  - Never commit `.env.local`, API keys, tokens (`sbp_...`, `eyJ...`), or credentials. Documentation may reference variable names (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_BASE_PATH`) only.

## 4. Mandatory Context Maintenance Rule
- Before finishing any task that modifies folder/module structure, `src/game/constants.ts` balance values, the attack catalog, input controls, `src/network/protocol.ts` events, main views, or build/deployment config, you **MUST update `PROJECT_CONTEXT.md` in the same commit** so it stays accurate and concise (<= ~220 lines).

## 5. Verification Checklist
Before marking any task complete:
1. Run `npm run typecheck` (or `npx tsc --noEmit`) and confirm zero errors.
2. Run `npm run build` and confirm a clean production bundle.
3. Check `git status` and `git diff` to confirm no `.env.local` or secrets are staged and `PROJECT_CONTEXT.md` is synced if applicable.
