## Agent skills

### Issue tracker

Issues and specs for this repo are tracked as GitHub Issues (`nailuenlai/triangle-lands`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical triage roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root, created lazily via `/domain-modeling`). See `docs/agents/domain.md`.

### Coding standards & verification

- **Review & shader/UI/framing/physics judgement calls**: read `CODING_STANDARDS.md`.
- **Visual & map verification**: capture headless 3D WebGL or 2D `#map-canvas` shots in one session via `npm run snap` (`scripts/snap.mjs`; supports `mapCanvas`, `activateTowers`, `discoverWonders`, `pins`).
- **Deterministic simulation & Playwright tests**: drive `window.__game` (`src/dev-harness.ts`, bound in `src/main.ts`); iterate with `npm run check && npm run test:fast`, and run `npm test` before opening a PR (run `npm ci` first if `node_modules` is absent on a fresh VM).
- **Offline terrain/layout math**: import `src/terrain.ts` or `src/world-layout.ts` directly in Node (`node --experimental-strip-types`, zero Three.js dependency).
