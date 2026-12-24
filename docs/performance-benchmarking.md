# Performance Benchmarking Plan

This document specifies the automated performance benchmarking architecture for **The Field Agent's Handbook** (`spycraft2`) on Foundry VTT v14 (tracking issue: [#383](https://github.com/sachamm/foundry4spycraft2/issues/383)).

Its goal is to locate slow paths, memory/GC allocation hotspots, Forced Synchronous Layouts (FSL), and hook/database-write cascades through reproducible, scripted runs—without manual gameplay recording or production runtime overhead.

---

## 1. Architecture Overview

Benchmarking is split into two complementary tracks plus an isolated real-GPU check, all sharing one statistics library (`tools/bench/lib/stats.mjs`) and one versioned JSON output envelope (`schemaVersion: 1`):

| Track | Location | Runtime | Purpose |
| --- | --- | --- | --- |
| **Track A: Headless Node** | `tools/bench/` | Pure Node.js (optional `FOUNDRY_APP_PATH` for `common/` schemas) | Rules engine (`computeAgent`), DataModel validation & `prepareDerivedData`, sheet context & Handlebars rendering, roll pipeline, allocation rate (`KB/op`), GC pause pressure, and deterministic hook/DB-write fan-out counts. |
| **Track B1: Offline Browser (UI-Lab)** | `tools/bench-browser/` | Chromium via Playwright library + local `127.0.0.1` HTTP server | Real Blink Style Recalc, Layout, Paint, Event Timing, LoAF, and deterministic Chrome-Trace FSL detection across sheets, roll dialogs, chat cards, `chat-search.mjs`, `ui-tooltips.mjs`, `token-movement.mjs`, and `browser.mjs`. |
| **Track B2: Automated Local Foundry v14** | `tools/bench-browser/` | Chromium via Playwright library against an isolated local Foundry v14 server (`core.noCanvas = true`) | Ground-truth world hydration, dev vs. release bundle + 80 ms HTTP RTT waterfalls, real `TextEditor.implementation.enrichHTML`, multi-phase `ActiveEffect`s, synthetic `ActorDelta` tokens, LevelDB compendium `getIndex`, Socket.IO v4 roundtrips, and 2-client (GC + Player) broadcasts. |
| **Real-GPU Canvas & Idle Suite** | `tools/bench-browser/` (`bench:gpu`) | Headed hardware-GPU Chromium (rejects SwiftShader) | Canvas token drag (`token-movement.mjs`, `token-labels.mjs`) and idle PixiJS + DOM/tooltip overhead measured strictly as a delta over an empty Foundry canvas baseline. |

No instrumentation code ships in release builds. Any optimization to `module/rules/engine.mjs` must keep `tools/test-engine-golden.mjs` (`tools/golden/engine.json`) and `tools/check-engine-fixtures.mjs` green.

---

## 2. Target Hotspot Catalog

Auditing the current codebase identifies five primary performance risk areas that the benchmark suites explicitly exercise:

1. **Rules Engine & Data Preparation** (`module/rules/engine.mjs`, `module/data/actor.mjs`, `module/documents/actor.mjs`)
   - `computeAgent()` runs 15 private step functions in a fixed-point loop until feat prerequisites and expert classes converge. Within `settlePrerequisites`, temporary and virtual feats trigger recursive `computeAgent()` calls (`permanentSystem` and `classQualificationSystem`) using `sys.toObject?.() ?? structuredClone(sys)` on every fixed-point pass.
   - `Bonuses.add()` re-groups and re-sorts entries for a target on each insertion ($O(K^2)$ per target), and `delete sys.*` calls transition derived objects into V8 dictionary mode.
   - `AgentData.prepareDerivedData()` runs 10 separate `combat?.turns?.find` / `findIndex` loops even when stance/boost fields are unset, plus a linear `game.actors` scan for `operatingVehicle`. `NpcData.prepareDerivedData()` performs two `structuredClone(this.npcProfile)` calls per prepare.
   - `SpycraftActor.prepareData()` runs inside Foundry v14's multi-phase `ActiveEffect` pipeline (`drainedActiveEffectClass`) and fires `Hooks.callAll("spycraft2.agentPrepared", this)`.
2. **Sheet Context & Rendering** (`module/sheets/actor-sheet.mjs`)
   - `SpycraftAgentSheet` defines 8 ApplicationV2 `PARTS` (`rail`, `track`, `tabs`, `play`, `skills`, `gear`, `abilities`, `dossier`), yet `_preparePartContext()` is a 2-line stub. `_prepareContext()` (~970 lines) unconditionally builds context for all tabs and awaits ~95+ `enrich()` (`foundry.applications.ux.TextEditor.implementation.enrichHTML`) calls across origins, feats, weapons, armor, gear, vehicles, and biography on every full or partial render, plus scans `game.actors` for Pointman teammates.
   - `SpycraftNpcSheet._npcContext()` recomputes `conditionNpcProfile(computeNpcProfile(...))` (duplicating `NpcData.prepareDerivedData`) and rebuilds 20×10 `referenceTables` on every render even in Play mode.
3. **Hook Cascades & DB Roundtrip Amplifiers** (`spycraft2.mjs`, `module/apps/chat-search.mjs`, `module/services/transactions.mjs`, `module/apps/gc/state.mjs`)
   - `chat-search.mjs` hooks `updateActor` (and chat message hooks) to run `refreshChatSearch()` unconditionally—even when chat search is closed—calling `new DOMParser().parseFromString(...)` twice per message (`flavor` + `content`) across all `game.messages` ($2M$ parses per `updateActor`).
   - `transactions.mjs` (`runNativeResourceTransaction`, default `spycraft2.lockMode = "items"`) brackets every resource edit with `createEmbeddedDocuments` (triggering `createItem` → `prepareData`/`computeAgent`), 3–4 parallel DB reads, the work `update`, and `deleteEmbeddedDocuments` (triggering a second `prepareData`/`computeAgent`), compared to opt-in GM locking (`spycraft2.lockMode = "gm"`).
   - `spycraft2.mjs` coalesces combat updates behind `setTimeout(..., 0)` (`refreshCombatActorData`), `gcActionDice` `onChange` updates every drawn `.chat-message` in the DOM and all open sheets, and `gc/state.mjs` resets every world actor, unlinked scene token, and canvas placeable on `mission`, `campaign`, or `organizations` changes (including ticking a single objective).
4. **Chat Log & Roll Pipeline** (`module/apps/chat-controls.mjs`, `module/rolls/chat-compact.mjs`, `module/rolls/chat-breakdown.mjs`, `module/apps/pending-card-cue.mjs`, `module/rules/roll-pipeline.mjs`)
   - `renderCheckControls` runs `damageCardsOf` / `damageStarted` (linear scans of `game.messages` → $O(M^2)$ across a chat log), scans `game.actors` for `generousDonorExists`, and calls `quickBoost()` twice per card.
   - `pending-card-cue.mjs` schedules `setTimeout(..., 0)` per `renderChatMessageHTML` calling `checkVisibility()` + `getBoundingClientRect()` before filtering by `user.isGM` or freshness.
   - `roll-contributors.mjs` registers ~200 contributors (sorting on each `register()` at startup) and linearly filters all contributors per phase.
5. **Interactive DOM, Compendium Browser & Canvas Hooks** (`module/apps/browser.mjs`, `module/apps/token-movement.mjs`, `module/apps/ui-tooltips.mjs`, `module/apps/dialog-space.mjs`)
   - `SpycraftBrowser._prepareContext()` re-runs `pack.getIndex({ fields })` on every filter keystroke (spanning 5 packs for Gear), computes `gearCaliberLimit` inside the per-item loop, attaches a `ResizeObserver` to every row (300+ rows), and fetches `fromUuid` + `enrichHTML` on preview selection.
   - `token-movement.mjs` (`SpycraftTokenRuler._preparePath`) calls `color()` twice per drag frame, appending a `<span>` to `document.body` and calling `getComputedStyle(scope)` (forced document style recalc).
   - `ui-tooltips.mjs` installs a global `document.body` subtree `MutationObserver`, runs a 400 ms `setInterval` (`getBoundingClientRect` + `elementFromPoint`) while any tooltip is open, and runs `syncTabs()` + `cloneNode(true)` on `pointerover`/`focusin`.
   - `dialog-space.mjs` executes a write-then-read FSL (`app.style.maxHeight = ...` followed by `app.getBoundingClientRect()`).
   - **CSS reality:** All 12 stylesheets in `system.json` contain zero `@keyframes`, zero `filter`, and zero `backdrop-filter` (with `:has()` and `container-type: inline-size`), so idle overhead is driven by JS timers/observers and PixiJS canvas interaction rather than CSS animations.

---

## 3. Track A — Headless Node Benchmark Suite (`tools/bench/`)

Track A stays 100% pure JS/Node (no JS DOM shim such as `happy-dom` or `jsdom`). All DOM-dependent hooks (`chat-search.mjs`, `renderCheckControls` DOM mutation, `compactChatCard`, `ui-tooltips.mjs`, `token-movement.mjs`) belong in Track B1 where real Blink/Chromium runs.

### 3.1 Deterministic Fixtures (`tools/bench/fixtures.mjs`)
- Built with fixed IDs and a deterministic PRNG (never `randomID()` or `Date.now()`) so `Map`/`Set` iteration orders and hash layouts are identical across runs.
- The parent orchestrator builds and serializes the fixture bundle **once** into a temp file before spawning worker processes, preventing `buildPacks()` heap residue from polluting measurements.
- Fixture catalog:
  - `pack-sample-agents`: Built Level-1 agents from the `sample-agents` pack (`tools/lib/sample-agents.mjs`).
  - `engine-fixtures`: Higher-level canonical fixtures from `tools/fixtures/*.json`.
  - `agent-l1`: Minimal Level-1 starter agent (baseline).
  - `agent-l10`: Level-10 multiclass agent (12 feats, 25 weapons/gear, 2 classes, 3 active conditions).
  - `agent-l20-stress`: Level-20 multiclass + expert class, 30+ feats (prerequisite chains + temporary and virtual feats to exercise fixed-point convergence and recursive `permanentSystem`/`classQualificationSystem` passes), 60 weapons/armor/gear/vehicle items with realistic rich text (`@UUID[...]` and `[[1d6]]`), 8 active conditions, drained state, active combat, and fortune teammates.
  - `npc-special-stress`: High-TL Special NPC / Villain with packages, qualities, feats, and weapons.
  - `combat-12`: Started mid-round combat with 4 agents and 8 NPCs (standard and special).
  - `chat-log-200`: 200 synthetic check/attack/damage message records with realistic `flags.spycraft2` payloads.

### 3.2 Node Sheet & App Shim (`tools/bench/sheet-shim.mjs`)
Extends `tools/lib/fake-foundry.mjs` and is installed *before* dynamic `await import(...)` (matching `tools/test-gc-apps.mjs`):
- Minimal `ApplicationV2`, `ActorSheetV2`, `AbstractSidebarTab`, and `HandlebarsApplicationMixin`.
- `Math.clamp` polyfill (or real `common/primitives/_module.mjs` when `FOUNDRY_APP_PATH` is set).
- Foundry `Collection`-compatible wrapper (`contents`, `.filter`, `.some`, `.get`, iterable).
- Instrumented `foundry.applications.ux.TextEditor.implementation.enrichHTML` stub that returns `Promise.resolve(str)` while counting exact invocation counts and total input bytes per render.
- `game.keybindings`, `fromUuidSync`, `CONFIG.SPYCRAFT`, and `tools/lib/setup-roll-dialogs.mjs` loaded for roll dialog templates.

### 3.3 Node Benchmark Suites
1. **`engine`**
   - Benchmarks `computeAgent()` across `agent-l1`, `agent-l10`, `agent-l20-stress`, `pack-sample-agents`, and `engine-fixtures`.
   - Separates plain-object (`structuredClone`) vs. Foundry `DataModel` (`toObject()`, when `FOUNDRY_APP_PATH` is set) cases—since `settlePrerequisites` takes `sys.toObject?.() ?? structuredClone(sys)`—plus an explicit mixed-party polymorphic case.
   - Records wall-clock stats, `KB/op`, GC pause rate, deterministic fixed-point pass count, and recursive sub-call count.
   - **`--breakdown`**: Runs a separate post-warmup pass under `node:inspector` (`Profiler.setSamplingInterval(100)`) targeting at least 10,000 non-idle samples (capped at 5 s). Each sample is attributed to the **innermost (deepest) stack frame matching one of `engine.mjs`'s 15 private step names**—preventing recursive double-counting and capturing anonymous `.map`/`.filter` callees with zero production code changes. Prints actual sample count and effective sampling interval.
2. **`data-models`**
   - When `FOUNDRY_APP_PATH` is set (same discovery as `tools/check-schemas.mjs`), benchmarks real Foundry `common/` `DataModel` schema `clean()` + `validate()` + `RecordField` checks + `BaseActor` construction across pack docs and stress fixtures. Explicitly tags output with `foundryMode: "real" | "fake"`.
   - Benchmarks `AgentData.prototype.prepareDerivedData()`, `NpcData.prototype.prepareDerivedData()`, and `SpycraftActor.prototype.prepareData()` over a minimal stub `Actor` superclass. *(Ground-truth client multi-phase `ActiveEffect` application and `drainedActiveEffectClass` run in Mode B2, because Foundry's `common/` omits client `Actor` preparation.)*
3. **`sheets-and-templates`**
   - Benchmarks `SpycraftAgentSheet._prepareContext()`, `SpycraftNpcSheet._prepareContext()`, and `consoleContext()` (GC Console).
   - Async benchmarks run sequentially (`for (let i = 0; i < B; i++) await fn()`, never `Promise.all`). Headline Track A metrics are **`enrichHTML` call count and input bytes**; Node wall time is explicitly labeled as JS-orchestration-only (stubbed `enrichHTML`; real enrichment cost is measured in Mode B2).
   - Benchmarks `createEnvironment().render(...)` (`tools/lib/hbs-harness.mjs`) across all 8 agent `PARTS` templates, `npc-sheet.hbs`, and `gc-console.hbs`, split into **Cold** (fresh child process, uncompiled template + lazy `lang/en.json`) and **Warm** (compiled cache).
4. **`rolls`**
   - Benchmarks startup contributor registration (`module/apps/roll-contributors.mjs`).
   - Benchmarks pure JS `rollPipeline.dialog(...)`, modifier evaluation, `rollPipeline.chatControls(...)`, and `breakdownTipRows(...)` on `agent-l20-stress` and `chat-log-200`.
5. **`cascades` (Deterministic Fan-Out Accounting)**
   - Drains both `setTimeout(0)` macrotasks and microtasks; stubs `.chat-message[data-message-id]` query results (200 entries) so `gcActionDice` chat fan-out is exercised.
   - Exercises: combat turn/round advance (`updateCombat`, `updateCombatant`, `updateWorldTime`) on `combat-12`; `updateActor` / `updateItem` / `createItem`; `queueResources` transactions (`lockMode: "items"` vs. `"gm"`); and setting updates (`gcActionDice`, `usagePeriods`, `gc/state.mjs` `mission`/`campaign`/`organizations`).
   - Records exact counts (`computeAgent`, `prepareData`, `actor.reset`, `sheet.render`, `gc.console.render`, `ui.chat.updateMessage`, `actor.update`, embedded lock creates/deletes, `refreshCurrentFeatAcquisitions`). Every assertion checks **both `min` and `max` bounds** plus a checksum so a broken hook returning `0` cannot register as a speedup. *(DOM-dependent `chat-search.mjs` `refreshChatSearch` fan-out is measured in Track B1 and B2.)*

### 3.4 Isolation, Allocation Accounting & Statistics (`tools/bench/run.mjs`)
- **Child-process isolation:** The orchestrator spawns `R` fresh child Node processes per benchmark case so `delete sys.*` dictionary transitions, mixed-shape megamorphic ICs, lazy caches, and old-space heap residue never leak across cases.
- **Timer, batching & clone pools:** Uses `process.hrtime.bigint()`. Calibration chooses batch size `B` so each timed batch spans ≥ 5–15 ms (minimum `B = 1`). For mutating operations (`computeAgent`), a clean pool of `B` cloned inputs is prepared *outside* the timed loop (and *before* `global.gc()` in allocation passes) so `structuredClone` neither enters `[t0, t1]` nor floods V8's nursery right before execution.
- **DCE sink & correctness check:** Every timed iteration folds a lightweight result fingerprint into a blackhole `sink` verified at exit; warmup validates the expected output checksum once.
- **Bounded warmup:** Time-and-iteration bounded (at least 50 iterations and 300 ms, capped at 2,000 ms) to tier through Sparkplug/Maglev/TurboFan without stalling on slow stress fixtures.
- **Three explicit regimes:**
  1. **Cold:** Fresh child process, first invocation.
  2. **Warm (timed batches):** Post-warmup batches reporting `median`, `IQR`, `MAD%`, `max`, plus `p95` only when `N ≥ 100` and `p99` only when `N ≥ 300`.
  3. **Allocation Rate & Steady-State GC Pressure:**
     - Dedicated allocation worker (`--expose-gc --max-semi-space-size=64`): pre-allocates clone pool → runs `global.gc()` → snapshots `v8.getHeapSpaceStatistics()` summing `space_used_size` across **all V8 JS object spaces** (`new_space`, `old_space`, `new_large_object_space`, `large_object_space`, and `map_space` if present; excluding `read_only_space`/`code_space`) → executes `K` ops verified to trigger **zero** GC events via `PerformanceObserver({ entryTypes: ["gc"] })` (halving `K` if GC fires) → exact **KB/op**.
     - Sustained 2 s unforced loop with `gc` observer → `gcMinorPer1k`, `gcMajorPer1k`, and `gcMsPer1k`.
- **Profiling:** `--profile` runs `node:inspector` (`Profiler.start`/`stop`) strictly over the post-warmup measurement window to emit clean `.cpuprofile` files loadable in Chrome DevTools or speedscope.
- **Interleaved A/B Comparison (`npm run bench:compare -- --ref=main`):**
  1. Resolves `<ref>` to a commit SHA (`git rev-parse --verify <ref>^{commit}`) and creates a detached temporary worktree in `os.tmpdir()` (`git worktree add --detach <tmpDir> <sha>`) so it never collides with an integration checkout holding `main`.
  2. Links `node_modules` via `fs.symlinkSync(src, dst, "junction")` (works unprivileged on Windows; symlink on POSIX), warning or aborting if `package-lock.json` hashes differ. Unlinks the junction *first* before `git worktree remove --force <tmpDir>` inside `finally` and `SIGINT`/`SIGTERM` handlers.
  3. Builds and serializes fixtures **once** from `HEAD`, passing the identical fixture bundle and `--target-root=<dir>` to both `A` (`<ref>`) and `B` (`HEAD`) so fixture edits don't skew comparisons and `<ref>` works even if it predates `tools/bench/`.
  4. Runs interleaved paired child forks (`A_1, B_1, ..., A_R, B_R`, `R ≥ 5`) to cancel CPU thermal and OS scheduler drift.
  5. Evaluates regressions with a **two-gate test**:
     - **Statistical gate:** Fork-clustered (hierarchical) bootstrap 99% CI (2,000 resamples: resample forks with replacement, then batches within each fork) on `median_B / median_A` excludes `1.0`.
     - **Practical gate:** `|pctDelta| > max(minPct, 3 * robustSigmaPct)` (where `robustSigmaPct = 1.4826 * baselineMADPct`; `minPct = 5%` for interleaved A/B, `15%` for same-machine static baseline) AND `|absDelta| > 0.05 ms`.
     - **Fingerprint guard:** Refuses static-baseline comparison (unless `--force`) if `foundryMode` differs; warns on Node/V8/CPU/OS mismatch.

---

## 4. Track B — Playwright Browser Benchmarks (`tools/bench-browser/`)

Track B is implemented as a **plain Node CLI** (`tools/bench-browser/run.mjs`) importing `{ chromium }` directly from `@playwright/test`—not through the `@playwright/test` test runner. This avoids test-runner CLI/timeout/parallelism friction (`tools/playwright.config.mjs` runs `workers: 2, fullyParallel: true`) and shares `tools/bench/lib/stats.mjs`, CLI flags, JSON schema, and `--compare` directly with Track A.

All browser runs use a single worker, fixed viewport (`1366×768`), and Chromium launch flags `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows`.

### 4.1 Shared Measurement Primitives (`tools/bench-browser/metrics.mjs`)
- **Post-commit paint barrier (`afterPaint`):**
  ```js
  const afterPaint = () =>
    new Promise(resolve =>
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => resolve();
        channel.port2.postMessage(null);
      })
    );
  ```
  `rAF → MessageChannel` avoids both Chromium's 4 ms nested-`setTimeout` clamping and double-`rAF` vsync quantization while guaranteeing Blink has completed Style → Layout → PrePaint → Paint → Commit on the main thread.
- **Trusted input without locator actionability overhead:** Resolve element bounding boxes *outside* the timed window, then dispatch **trusted** input via `page.mouse.click(x, y)` / `page.keyboard.press(key)` or CDP `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent`. Never use `el.click()` / `el.dispatchEvent(...)` when measuring Event Timing, because `isTrusted: false` events emit zero `PerformanceEventTiming` entries.
- **Unified in-page collector (`window.__sc2Bench`):**
  - **Long Animation Frames (LoAF)** (`PerformanceObserver` on `long-animation-frame`): records `duration`, `blockingDuration`, `styleAndLayoutStart`, and `scripts[].{ sourceURL, invoker, forcedStyleAndLayoutDuration }`.
  - **Event Timing API** (`type: "event"`, `durationThreshold: 16`): filtered by `entry.interactionId > 0`, separating `inputDelay`, `processingDuration`, and `presentationDelay`. *(Note: Chromium clamps `durationThreshold` to ≥ 16 ms and rounds `duration` to 8 ms granularity; use Event Timing for INP / >16 ms jank in B2 and throttled B1, not sub-ms deltas.)*
  - **rAF frame-gap histogram:** Counts frame intervals `>16.7 ms`, `>33.3 ms`, and `>50 ms` to cover the 16–49 ms window below LoAF's 50 ms threshold.
  - **CDP `Performance.getMetrics` deltas:** `ScriptDuration`, `RecalcStyleDuration`, `LayoutDuration`, `Nodes`, plus `JSHeapUsedSize` captured strictly after `HeapProfiler.collectGarbage`.
- **Separate-pass `--trace` & Deterministic FSL Table:** Never collect timing numbers while `Tracing.start` is active (5–25% CPU tax). Run `--trace` as an isolated single-iteration diagnostic pass (`transferMode: "ReturnAsStream"` + `IO.read`, categories `devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,toplevel,v8.execute,cc`), sliced strictly between `performance.mark("sc2:start")` and `performance.mark("sc2:end")`. Auto-post-process into:
  - Phase totals: `EvaluateScript`, `UpdateLayoutTree`, `Layout`, `PrePaint`, `Paint`, `CompositeLayers`, `Commit`.
  - **FSL table:** Count, total ms, and top `args.beginData.stackTrace[0]` frames whose URL falls under repo `module/` (used for the deterministic CI FSL gate instead of `LayoutCount` or CPU-dependent LoAF).

### 4.2 Mode B1 — Offline UI-Lab Browser Benchmarks (No Foundry Server)
- Serves the repository root directly from a minimal `127.0.0.1:0` HTTP server (no `about:blank` `page.setContent()`, no base64 `data:` URLs or regex import rewriting) so LoAF `sourceURL` and Chrome Trace stack frames attribute cleanly to `http://127.0.0.1:<port>/module/...`.
- Loads `systemCss()` once per scenario (keeping real transitions intact; optionally layering Foundry v14 `foundry2.css` when `FOUNDRY_APP_PATH` is available).
- Unthrottled (`1×`) by default for clean CDP metrics; opt-in `--throttle=4` (`Emulation.setCPUThrottlingRate(4)`) to amplify sub-ms work above LoAF's 50 ms threshold.
- 3 warmups + 15 measured iterations with CDP GC between iterations; reports `median`, `IQR`, `MAD%`, `max` (never `p95` at `N = 15`), DOM `Nodes`, and deterministic 1-iteration trace FSL count.
- **Scenarios:**
  1. **Heavy Agent sheet (`agent-l20-stress`)**: Render and tab-switch across all 8 `PARTS` + `enhanceAgentSheet` + `keep-place.mjs` scroll restore.
  2. **NPC sheet & GC Console**: Standard/Special NPC sheets (480 px) and GC Console (300 px sidebar & 720 px popout with `combat-12`).
  3. **Roll dialogs & `dialog-space.mjs`**: Skill and Attack dialogs + explicit FSL check on `dialog-space.mjs`.
  4. **200-card chat log**: `renderCheckControls` + `compactChatCard` + `renderCheckBreakdown` + `pending-card-cue.mjs`.
  5. **`chat-search.mjs`**: `refreshChatSearch()` over 200 cards (measures the `DOMParser` storm triggered by `updateActor`).
  6. **`ui-tooltips.mjs`**: `enhanceTooltips()` on full Agent sheet + 50-control hover sweep + active tooltip 400 ms poll check.
  7. **`token-movement.mjs`**: Repeated `_preparePath()` / `color()` calls (reusing the minimal `Base` + `Ray` stub pattern from `tools/tests/token-movement.spec.mjs`; no PixiJS required).
  8. **`browser.mjs`**: 300+ feat/gear rows built from `buildPacks()` behind a lightweight in-memory `game.packs` + `debounce` shim, measuring DOM mount, `ResizeObserver` setup, `DOMParser` text stripping, and 5-character filter typing. *(Real LevelDB `getIndex` I/O is measured in B2 Scenario 5.)*

### 4.3 Mode B2 — Automated Local Foundry v14 Benchmarks (`FOUNDRY_URL`)
Runs scripted scenarios against a dedicated, disposable local Foundry v14 instance using an isolated `--dataPath=<repo>/.bench-foundry-data` (gitignored; copies or links `Config/license.json` from `FOUNDRY_DATA_PATH`) so a developer's real Foundry `Data/` folder and played worlds are never touched.

#### World Seeding, Staging & Clean Snapshot Restore
- **Live-API Seeder (`tools/bench-browser/seed-world.mjs`):** Boots Foundry once against a fresh `spycraft2-bench` world and seeds via the live Foundry client API (never raw `classic-level` writes, which risk sublevel/schema drift):
  - Creates two passwordless users: `GC` (`GAMEMASTER`) and `Player1` (`PLAYER`, `OWNER` on Agent 1, `OBSERVER` on teammates).
  - Creates 4 linked L20 stress agents (with multi-phase `ActiveEffect`s, drained state, rich text `@UUID`/`[[1d6]]`, 30+ feats, 60 items), 8 unlinked synthetic (`ActorDelta`) NPC tokens on a real scene with walls/lights, a started 12-combatant combat, and 200 chat messages with rich `flags.spycraft2` payloads.
  - Lets `runWorldMigrations()` and all first-load setups (`setupSampleScenes`, `setupActorFolders`, `setupGCTables`, `setupSoundtrack`) complete once, then cleanly stops Foundry to flush Windows LevelDB `LOCK` handles and copies `worlds/spycraft2-bench` to `worlds/spycraft2-bench.snapshot`.
- **Snapshot restore:** Cold runs always **stop Foundry → replace `worlds/spycraft2-bench` from snapshot → start Foundry with `--world=spycraft2-bench`** (avoiding Windows `EBUSY` LevelDB lock errors and API-teardown cache/compaction drift).
- **Dev vs. Bundle staging:** Stages `.bench-foundry-data/Data/systems/spycraft2/` with `system.json`, `styles/`, `templates/`, `lang/`, `assets/`, `packs/`, plus either dev `spycraft2.mjs` + `module/` or the release bundle (`dist/spycraft2.mjs` placed at `spycraft2.mjs`), leaving the git worktree clean.
- **Client settings & auth:** Injects client-scoped `localStorage` settings (`core.noCanvas`, `core.maxFPS`, `core.performanceMode`, `core.tourState`) via Playwright `storageState` / `addInitScript` on a single consistent `127.0.0.1` origin, and automates `/join` user selection (`select[name="userid"]`).

#### Local-Only Instrumentation Module (`tools/bench-browser/bench-probe/`)
Lives strictly under `tools/` (never under `module/`, keeping `tools/test-module-graph.mjs`, `system.json`, `tools/check-release.mjs`, and release archives clean) and obeys `eslint.config.mjs` (always `foundry.applications.ux.TextEditor.implementation.enrichHTML`, never bare `TextEditor`). Staged into `.bench-foundry-data/Data/modules/spycraft2-bench-probe/` and enabled only in `spycraft2-bench`:
- **Top-level module evaluation** (runs before `game.initialize()` fires `Hooks.callAll("init")`):
  - Wraps `Hooks.callAll`, `foundry.applications.ux.TextEditor.implementation.enrichHTML` (count + total ms), `CompendiumCollection.prototype.{getIndex, getDocument}`, and `CONFIG.Dice.randomUniform` (exposing `window.__SC2_BENCH__.resetRng(seedOrFixed)` called before every Scenario 3 iteration so rolls never randomly branch into threat/error/critical paths).
- **`Hooks.once("setup")`** (runs after `spycraft2`'s `init` registers document/sheet/UI classes and before document hydration):
  - Wraps `CONFIG.Actor.documentClass.prototype.prepareData` (`SpycraftActor`).
  - Wraps concrete registered Spycraft classes (`SpycraftAgentSheet`, `SpycraftNpcSheet`, `SpycraftBrowser`, `GCConsole`) plus `ApplicationV2.prototype.render` with `WeakSet`-guarded lazy subclass prototype wrapping for `{_prepareContext, _renderHTML, _replaceHTML, _onRender}` (accurately capturing subclasses mixed with `HandlebarsApplicationMixin` as well as `ChatLog`).
  - Stubs `foundry.nue.Tour.prototype.start = async () => {}` so tours never block GC or Player contexts.
- All wrappers use a defensive helper (`if (typeof proto?.[name] === "function") ...`) so minor Foundry updates degrade gracefully.

#### Socket.IO v4 Inspector & Settle Barrier
- **Socket.IO v4 parser:** Attaches CDP `Network.enable` *before* `page.goto()`, captures `Network.webSocketFrameSent`/`Received` and `/socket.io/?transport=polling` bodies (splitting batched polling packets on `\x1e`), drops Engine.IO pings (`"2"`/`"3"`), and matches `/^4([23])(\d*)(\[[\s\S]*\])$/`. Aggregates counts and UTF-8 bytes by event and document type (`modifyDocument:Actor`, `Combatant`, `Setting`, `ChatMessage`, `manageCompendium`), and tracks active `ackId`s from `42<id>` → `43<id>` for an exact in-flight ACK counter.
- **Settle barrier without quiet-window padding:** Inside `window.__SC2_BENCH__`, updates `lastPaintedTs = performance.now()` after every `43<id>` ACK, `renderApplicationV2`, `spycraft2.agentPrepared`, and subsequent `afterPaint()`. Each scenario waits until in-flight ACKs reach `0`, macrotasks flush, and 100 ms pass with no new render/prepare events, then records **`elapsed = lastPaintedTs - startTs`** (true settle time without baking the 100 ms quiescence window into the result).

#### B2 Scenarios (Headless, `core.noCanvas = true`)
Running Scenarios 1–5 with `core.noCanvas = true` prevents headless SwiftShader software WebGL from contaminating JS/DOM/Socket timings (all `canvas` reads in `spycraft2` are safely guarded):
1. **World Load & ChatLog Hydration:** Fresh `BrowserContext`, `Network.setCacheDisabled(true)`, cleared storage/IndexedDB. Matrix: **Dev (unbundled) vs. Release Bundle** × **0 ms RTT vs. `--latency=80ms`** *(note: CDP `Network.emulateNetworkConditions` throttles HTTP/ESM/template/asset loads in Scenario 1 only; it does not throttle established WebSocket frames)*. Reports navigation timing, measured HTTP request count, transfer bytes, `init` → `setup` → `ready` → `spycraft2.ready`, initial `Actor.prepareData` count/ms (including multi-phase `ActiveEffect`s), initial `ChatLog` render (`CONFIG.ChatMessage.batchSize`), and **scroll-up `renderBatch`** for older messages.
2. **Heavy Agent Sheet Lifecycle:** Cold open (first template fetches), warm reopen, switching all 5 tabs, single-field edit (DB roundtrip + `prepareData` + `enrichHTML` count/ms + `_renderHTML`/`_replaceHTML`), Play↔Edit toggle, and a direct probe comparing full `sheet.render(false)` vs. partial `sheet.render({ parts: ["play"] })`.
3. **End-to-End Roll & Damage Workflow:** Attack button → dialog open → target chosen explicitly in the dialog (since `map.mjs` canvas targeting is inactive under `noCanvas`) → submit (with `resetRng()`) → chat card rendered → damage applied to an unlinked synthetic `ActorDelta` NPC token. Run under both **`lockMode: "items"`** and **`lockMode: "gm"`** to compare WebSocket roundtrips and extra `prepareData` passes.
4. **Combat Round, 2-Client Broadcast & GC World Reset:** Two separate `BrowserContext`s (`GC` + `Player1`), each with its own `CDPSession` and `window.__sc2Bench` collector (reported separately under `gc` and `player`):
   - Advance 12 turns (full round + rollover) with 2 open sheets + GC Console + Player open.
   - Spend 1 GC Action Die while 100+ chat cards are drawn (exercises `gcActionDice` `onChange` chat storm on both clients).
   - Tick a GC Console mission objective (exercises `gc/state.mjs` world-wide actor + unlinked-token reset).
5. **Compendium Browser:** Cold open Gear (5 LevelDB packs) vs. warm open; type 5-character search filter (Event Timing + `getIndex` call count); select 5 rows (`fromUuid` + `enrichHTML` preview latency).

### 4.4 Real-GPU Canvas & Idle Suite (`npm run bench:gpu`)
Separated from headless runs because headless Chromium falls back to SwiftShader (CPU-emulated WebGL), invalidating canvas and idle GPU measurements:
- Launches headed hardware-GPU Chromium in a **visible, non-minimized, non-occluded window** (Windows DWM throttles `SwapBuffers` on minimized/occluded windows) and verifies `gl.getParameter(UNMASKED_RENDERER_WEBGL)` is not SwiftShader (fails/warns clearly if software WebGL is active).
- Fixes Foundry `core.maxFPS` and `core.performanceMode`; performs a full page reload whenever toggling `core.noCanvas`.
- Includes `gpu,cc,viz` alongside `devtools.timeline` in trace passes to capture compositor/GPU frame work (`Display::DrawAndSwap`, `SwapBuffers`).
- **Scenarios:**
  1. **Canvas Token Drag:** Pans to an active token (`canvas.pan({ x, y, scale: 1 })`), projects world coordinates to viewport pixels via `canvas.stage.worldTransform.apply(...)`, and drags with `page.mouse.move(..., { steps: 10 })` to exercise `SpycraftTokenRuler._preparePath()`, `token-labels.mjs`, and `recordTokenMovement`.
  2. **Idle Canvas & Tooltip Overhead (10 s window, delta over empty canvas baseline):**
     - Baseline A: `core.noCanvas = true`, 0 Spycraft apps open.
     - Baseline B: `core.noCanvas = false` (scene loaded), 0 Spycraft apps open.
     - Test C: `core.noCanvas = false`, heavy Agent sheet + GC Console open, idle.
     - Test D: Same as C with an active Spycraft tooltip visible (exercises `ui-tooltips.mjs` 400 ms `setInterval` + `elementFromPoint`).

---

## 5. Unified Output Schema & CI Governance

### 5.1 Shared JSON Envelope (`schemaVersion: 1`)
Track A, B1, B2, and `bench:gpu` all emit one JSON format via `tools/bench/lib/stats.mjs`:

```json
{
  "schemaVersion": 1,
  "env": {
    "node": "24.15.0",
    "v8": "13.x",
    "chromium": "136.x",
    "webglRenderer": null,
    "os": "win32",
    "cpuModel": "...",
    "foundryMode": "real",
    "bundleMode": "dev",
    "throttle": 1,
    "latencyMs": 0,
    "gitSha": "...",
    "dirty": false,
    "timestamp": "2026-12-10T00:00:00Z"
  },
  "cases": {
    "engine/agent-l20-stress": {
      "regime": "warm",
      "samples": { "forks": 5, "perFork": 40, "batchSize": 10, "unit": "ms", "rawByFork": [] },
      "timing": { "median": 0, "iqr": 0, "madPct": 0, "max": 0, "p95": 0 },
      "alloc": { "kbPerOp": 0, "gcMinorPer1k": 0, "gcMajorPer1k": 0, "gcMsPer1k": 0 },
      "counters": { "passes": 2, "subCalls": 1 },
      "checksum": "..."
    }
  }
}
```

Percentile reporting follows one rule across all tracks: `p95` is emitted only when total measured samples `N ≥ 100`, and `p99` only when `N ≥ 300`. Smaller sample sets (B1 `N = 15`, B2 `N = 3–5`) report `median`, `iqr`, `madPct`, and `max`.

### 5.2 CI vs. Local Execution Matrix
CI commands run in `.github/workflows/validate.yml`'s two jobs (`validate` has Node only; `layout` installs Chromium) and never hard-gate PRs on noisy shared-runner wall-clock timing:

| Tier | Command | Where | Gate Type | What It Checks |
| --- | --- | --- | --- | --- |
| **CI Node Gate** | `npm run bench:ci:node` | PR CI (`validate` job) | **Hard gate** | Track A `cascades` (`min` + `max`), `engine` fixed-point passes, `enrichHTML` counts, and `KB/op` ceilings (+10% headroom in `tools/bench/ci-budgets.json`, recorded on CI's Node major, Node 22; auto-downgraded to advisory if runner `nodeMajor` differs, as on a newer local Node). |
| **CI Browser Gate** | `npm run bench:ci:browser` | PR CI (`layout` job) | Advisory (the step may fail without failing the job) | Track B1 1-iteration Chrome Trace FSL count (strictly sliced by `sc2:start`/`sc2:end` and filtered to `module/`) and DOM `Nodes` (+10% headroom), plus a per-case checksum of what the scenario must reach (tab shown, fixture rows, layout cleared). Counts that follow markup, such as a sheet's controls or tooltips, enter the checksum only as present or absent, so a surface that gains or loses a control is judged by its node and FSL budgets. |
| **Fast Local Check** | `npm run bench:quick` | Local dev (~15 s) | Advisory | `R = 1` Track A stress timings, allocations, and cascade counts. |
| **Full Local Node** | `npm run bench` | Local dev (~60–90 s) | Advisory + JSON | `R = 5` forks, full warmup, allocations, GC pressure, `--breakdown`, `--profile`. |
| **Interleaved A/B** | `npm run bench:compare -- --ref=main` | Local perf PRs | **Statistical gate** | Same-machine interleaved `A/B` forks with fork-clustered bootstrap 99% CI + 5% / `3 × 1.4826 × MAD%` practical floor. |
| **Live Foundry E2E** | `npm run bench:foundry` | Local dev / pre-release | Advisory + budgets | Mode B2 scenarios (dev vs. bundle, 0 ms vs. 80 ms HTTP RTT, Socket.IO & `enrichHTML` budgets, optional `--trace`). |
| **Real-GPU Canvas/Idle** | `npm run bench:gpu` | Local GPU machine | Advisory | Hardware-GPU token drag + idle/tooltip delta vs. empty canvas baseline. |

Intentional budget updates (e.g., adding a new sheet section) go through `npm run bench:ci:update` (run it on Node 22, so the KB/op ceilings stay hard in CI) or `npm run bench:ci:browser:update`, and are reviewed in the PR diff of `tools/bench/ci-budgets.json`. Fix a regression before updating a budget over it.

### 5.3 Repo Hygiene & Implementation Slices
- **Linting & gitignore:** All files under `tools/bench/` and `tools/bench-browser/` must satisfy `eslint . --max-warnings 0`, `prettier --check "**/*.{mjs,css}"`, and `node --check`. Generated directories (`.bench-foundry-data/`, `.bench-results/`) belong in `.gitignore` (and `eslint.config.mjs` `ignores` if needed).
- **Planned implementation slices** (tracked via GitHub issues linked from [#383](https://github.com/sachamm/foundry4spycraft2/issues/383)):
  1. **Slice 1 (Track A Core):** `tools/bench/lib/stats.mjs`, `fixtures.mjs`, child-process runner `run.mjs`, allocation/GC worker, `engine` (+ `--breakdown` / `--profile`), `data-models`, `cascades`, and `bench:compare`.
  2. **Slice 2 (Track A Sheets/Rolls + CI Node Gate):** `sheet-shim.mjs`, `sheets-and-templates`, `rolls`, `ci-budgets.json`, and `bench:ci:node`.
  3. **Slice 3 (Track B1 Offline Browser + CI Browser Gate):** `tools/bench-browser/run.mjs`, local HTTP fixture server, `metrics.mjs` (LoAF, Event Timing, `afterPaint`, Trace FSL post-processor), all 8 B1 scenarios, and `bench:ci:browser`.
  4. **Slice 4 (Track B2 Local Foundry v14 + Real-GPU Suite):** `seed-world.mjs`, `tools/bench-browser/bench-probe/`, dev/bundle staging, Socket.IO v4 parser + settle barrier, Scenarios 1–5 (2-client + 80 ms RTT), and `bench:gpu`.
