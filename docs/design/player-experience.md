# Player Experience: the Foundry-first design (plan v4)

This is the consolidated design specification for the Spycraft 2.0 player experience in Foundry VTT v14 (tracking issue #531). It covers the full player journey from joining a world through character creation, mission readiness and gear, everyday play, combat and dramatic conflicts, multi-session return, downtime, XP settling, and advancement.

It builds directly on:

- [docs/ui-style-guide.md](../ui-style-guide.md) (visual, interaction, accessibility, and vocabulary standards);
- [docs/design/gc-console.md](gc-console.md) (GC Console v18, including Sacha's three principles in §19);
- Issue #531 Round 29 (Foundry-first audit), Sacha's post-Round-29 advisory rule-exception policy, Wave 2's verified existing-sheet patterns (Rounds 30–37), and Round 38's six-seat council review against `main`.

Reusable interaction findings and edge cases from the Wave 1 standalone prototypes (Rounds 1–28) have been scraped into this document; Wave 1 itself is retired and archived (see §11). Page numbers refer to the printed Spycraft 2.0 rulebook; all examples are original.

---

## 0. Decisions in brief

1. **Foundry owns documents and surfaces; Spycraft owns rules.** Actors, Items, JournalEntries, Scenes, ChatMessages, Combat, Hotbar, and Permissions stay native Foundry. New Spycraft UI is added only where a rule requires it or a measured obstacle blocks invoking an existing action.
2. **One agent sheet, Play and Edit modes.** Creation, editing, gear, play, and advancement all happen on `SpycraftAgentSheet`. No separate Campaign Home, Agent Builder app, Fast Play shell, parallel chat feed, or second combat board.
3. **Discord for voice, Foundry for truth, no AI at the table.** Verbal narration never has to be transcribed to unlock a roll. Both prepared and improvised (narrated) missions use the same mission record and the same sheet.
4. **Advisory rule exceptions with configurable GC logging.** For an authorized user (`actor.isOwner` or `game.user.isGM`), rule conflicts warn with a Before → After preview and allow deliberate override rather than imposing a hard veto. Confirmed overrides are logged by default in an append-only keyed actor flag, with per-category GC world settings to suppress future log entries without hiding warnings. Foundry permissions remain strictly enforced.
5. **Fewest clicks, zero dead ends.** Common loops stay within 0–2 clicks from the active tab. Interruptions (combat, disconnects, overlapping saves, stale skill filters, scrolled chat, multi-agent ambiguity) always offer a clear path back without losing work or acting on the wrong character.

---

## 1. Principles

Ranked. When two conflict, the higher one wins (aligned with [ui-style-guide.md](../ui-style-guide.md) §2 and [gc-console.md](gc-console.md) §19):

1. **The table can override the rules; Foundry still enforces permissions.** Rules compute defaults and warn on conflicts. An Owner or GC can deliberately proceed past a rule warning; an `OBSERVER` or unassigned user can never mutate an actor or setting.
2. **Narrated play works beside prepared play.** Starting a mission requires no map, briefing handout, or checklist. Prepared handouts, Caliber limits, and structured combat enhance play without gating it.
3. **Fewest clicks on the core loop.** Concrete budgets:
   - Start play with current kit (from open Play): **0 clicks**, 0 GC actions.
   - Roll a visible skill (from Play): **1 click** (with `skipRollDialogs` or `Shift`-click) or **2 clicks** (default modifier dialog).
   - Read a shared Briefing (from Play or Gear): **1 click**, 0 GC actions.
   - Open Gear and pack suggested gear (from Play → Gear → inline-previewed `Pack suggested`): **2 clicks**, 0 GC actions.
   - Pack a compatible saved loadout (from Gear → `Saved` disclosure → loadout): **2 clicks** (3 from Play), 0 GC actions.
   - Use a pinned item (from Play): **1 click**, 0 GC actions.
   - Request personal possession approval (from Gear): **1 click** (+1 non-blocking GC click when online; never blocks play).
   - Settle XP from report card or sheet cue: **2 clicks** (1 player click + 1 GC confirmation).
4. **Resolve on the map and in chat.** Keep sheets for reading state and initiating a character's actions; resolve targets on the canvas and boosts, defenses, rulings, and XP settling on their chat cards.
5. **Whose action, what it costs, where it went.** Every control and shortcut makes clear which actor acts, what resource or half action it spends, and where the result appears. Nothing silently spends a scarce resource or substitutes a different actor.
6. **Novice clarity, expert speed — one model.** Design the default path for a first-time Foundry and Spycraft player; give experienced players Shift-click, `skipRollDialogs`, hotbar macros, and keyboard shortcuts (`Alt+C`, `Alt+E`, `Alt+Enter`) to reach the same actions faster. Surface active `shortcutLabel(...)` (`module/apps/keybindings.mjs:816–826`) in tooltips on primary Play controls, card next-step buttons, and the first-join orientation card so shortcuts are learned organically.

---

## 2. Foundry-first boundary, layout invariants & vocabulary

Use the glossary in [ui-style-guide.md](../ui-style-guide.md) §4 and [gc-console.md](gc-console.md) §2 (`mission`, `story scene`, `map`, `Intel Phase`, `season`, `filed`, `Career Level`, lowercase `vitality`, Roman-numeral `Caliber II`, true arrows `16 → 25`, avoid `"settlement"` in user-facing copy).

### 2.1 Non-scrolling Play rail & placement invariants (`ui-style-guide.md` §6.3, §9.2)

The agent sheet rail (`.sheet-rail`) **must not scroll in Play mode at 1280×720**, and GC Console Play must stay within v18 §6.6's 696/704px height budget. Every new surface has a fixed slot:

- **Folded setup cue (§4.1):** Bound to `@container (max-width: 720px)` (`styles/sheet-agent.css:502`), never viewport width; replaces/hides `.sc2-next-setup` when folded rather than duplicating it, stacked directly above `.creation-track`.
- **Briefing link (§5.1):** One compact secondary button in `.gear-loadout` top bar on Gear, and in a single-row mission context strip (max 28–36px, hidden when unshared) at the top of `dashboard.hbs` — never in `.sheet-rail`.
- **Round-start Boost Defense cue (§7.1):** Annotates the existing `boostDefense` control in `.action-dice` (relabeled **`Boost Defense`** to eliminate the duplicate `"Defense"` label at `agent-rail.hbs:76` vs `:102`) — 0px added when inactive.
- **Dramatic conflict strip (§7.2):** One compact read-only strip in `dashboard.hbs` above `.quick-actions` when active (hidden otherwise).
- **Season, `downtimeFrom` healing & Owner exception log (§8.1, §9.3):** Placed on the **Dossier** tab (Look-up tier, closed-by-default `<details>`), leaving only existing Burned/Liquidation stamps on the rail (`agent-rail.hbs:48–50`).
- **Pending XP cue (§8.2):** One compact clickable chip inline in `.rail-id .summary` only when pending (same slot behavior as `levelUpReady`).
- **`OBSERVER` read-only banner (§3.1), `Unconfirmed rule overrides · Review` chip (§4.2, §9.1) & Play-tab waiting badge (§6.3):** `OBSERVER` banner sits at the top of the sheet body above tabs (0px on rail); `Unconfirmed rule overrides · Review` sits in the Edit header / Play Look-up notice (0px on rail); waiting-action indicator is a compact inline dot/badge on the **Play** tab label itself (0px on rail).
- **GC exception log & pending possession queue (§5.3, §9.3):** Inside GC Console's existing `> Game clock and Reference` fold (0px added to Play) plus Foundry Settings.

### 2.2 Boundary table

| Journey stage | Native Foundry owns | Existing Spycraft on `main` | New / updated Spycraft work (#531) | Retired Wave 1 concept (archived) |
| --- | --- | --- | --- | --- |
| Join & ownership | Actors directory, User Configuration, Ownership levels | `character-ownership.mjs`, `keybindings.mjs` (`Alt+C`) | First-join auto-open / Chat orientation card; single-instance multi-agent `Alt+C` chooser; `OBSERVER` read-only banner | Standalone Campaign Home, Resume launcher |
| Creation & editing | Actor document, Compendium import, embedded Items | `SpycraftAgentSheet` (Play/Edit), `agent-ux.mjs` (`Next setup step`), `save-feedback.mjs` | Optional 16 starting plans on sheet; direct overrides + per-field `Restore`; interrupted-edit resume; field-level `save-feedback.mjs` Review; batched §9 modal on `Done` | Separate 11-step Agent Builder app, JSON profile handoff, separate manual editor dialog |
| Briefing & Gear | `JournalEntry` + page permissions, owned `Item`s | `agent-gear.hbs`, `gear-acquisition.mjs`, `gear-approval.mjs`, GC v18 page ownership | Active Caliber & swap header; permitted Briefing link (`journal.sheet.render` + live hooks); all 8 pick pools + Common Items + Reserves (`E/S/V/W` vs `G/T/V/R` CHA flex); `Finalize Intel Phase reserves`; `Pack suggested`, issued-only `Saved` loadouts, 1-step Gear undo, progressive `rollGearAcquisition`; non-blocking Possession approval + term revocation | Practice shop, second inventory store, required readiness checklist |
| Play & Chat | `ChatMessage`, `Roll`, Hotbar, Keybindings | `dashboard.hbs`, `agent-rail.hbs`, `remembered-choices.mjs`, `request-check.mjs`, `hotbar.mjs` | Auto-focus Chat on roll; `All skills` + `Restore previous filters` + active-filter chip; `rollKnowledge` quick-roll parity; skill macro naming fix; `request-check.mjs` notification/Play line/derived `Rolled` state; multi-agent `Alt+Enter` chooser; owner undo on open boosts & separate dice via `voidCardSpend` | Parallel chat feed, custom dice formula engine, separate Fast Play shell |
| Combat & Conflicts | `Combat`, `CombatTracker`, Canvas tokens | `target-response.mjs`, `dashboard.hbs` half-actions, `conflicts.mjs`, `conflict-choice.mjs` | Shared 12s double-click End-turn guard; stale-dialog state stamping; visible half-action cost badges; `Boost Defense` relabel & round-start cue; sent vs pending Defense + Damage handoff; `combat.rollInitiative([combatant.id])`; token targeting tip + pan-to-token; whitelisted Play dramatic conflict strip + non-chase `actorUuid` | Custom 3-zone Ballroom combat board, second turn order, open opposing conflict strategies |
| Multi-session, Settling & Advancement | World persistence, `JournalEntry` mission records | `game-clock.mjs`, `report-card.mjs`, `progression.mjs`, `advancement.mjs`, `downtimeFrom` | Sheet-level pending XP chip + `"Requested — waiting for GC…"` state; `settleLate({ resettle })` differential corrections; `Continue as <Class>` primary Level-up; unified 3-route level-up handoff + 4-part resumable vitality banner; aligned `levelUpReady` + off-window §9 exception; Dossier downtime/season summary | Local award ledger, "Review as", second player calendar, single-slot injury/project tracker |

---

## 3. Joining the table & actor ownership

### 3.1 First-join landing & entry paths

Foundry opens new players on the **Chat** sidebar tab, not **Actors**, so directory-only help is invisible on first join.

- **On player `ready` (opt-out client setting):**
  - If the player has an assigned `game.user.character` or a sole owned agent, auto-open its sheet (Play mode for ready/prebuilt agents, Edit mode for level-0 or unfinished builds).
  - If the player owns 2+ agents with no `game.user.character`, open the single-instance **Choose agent** dialog below.
  - If the player owns 0 agents, render one deduplicated (non-persisted local) orientation notice in Chat explaining how to open **Actors** (and create an Agent if `ACTOR_CREATE` is granted) or wait for the GC, plus noting that double-clicking a sheet header minimizes it to view the map (refreshing before receiving an agent never posts duplicate cards).
- **When the GC grants ownership (`character-ownership.mjs:184–191, 257–286`):** Cover both `updateActor` (`announceNewOwnership`) and `createActor` (`newAgentForPlayer`, when `userId !== game.user.id && !game.user.isGM && actor.type === "agent" && actor.isOwner`), deduplicated per actor — auto-opening the newly owned sheet for the connected player (or posting a clickable whispered link if auto-open is opted out) rather than relying solely on a 5-second toast.
- **Multi-agent `Alt+C` chooser (`module/apps/keybindings.mjs:1065–1114`):** Replace the dead-end User Configuration toast when a player owns 2+ agents without `user.character` with a single-instance, keyboard-accessible **Choose agent** dialog listing only `actor.isOwner` agents (name + portrait).
  - If the chooser is already open, focus it instead of stacking duplicates.
  - Pre-focus the acting combatant (if owned) or single canvas-controlled owned token so `Alt+C` → `Enter` opens it in two keystrokes.
  - On selection, recheck `actor.isOwner`, call `openMySheet`'s `bringToFront()` + actionable-control focus handoff, and never overwrite `game.user.character`.
  - `Escape` / Cancel closes the dialog and restores focus.
- **Observer vs Owner clarity (`character-ownership.mjs:19, 204–208`):** Because `characterDefaultOwnership` defaults to `OBSERVER`, teammates' agents appear in Actors. Show a clear, non-intrusive read-only banner at the top of `OBSERVER` sheets (`Viewing <Agent> (read-only — owned by another player)`) and tag owned agents (`Your agent`) in the Actors directory so newcomers never mistake a teammate's read-only sheet for a broken sheet.

### 3.2 First-session briefing copy

Place three short orientation lines in starter player journals (e.g., Operation Glass Wake) and in the first-join deduplicated local Chat orientation notice:

1. Open **Actors** and choose your agent (or ask the GC to assign one). Double-click a sheet header to collapse it and view the map.
2. Describe what you try; when asked for a check, open **Play**, pick a skill or **All skills**, and read the result in **Chat**.
3. Returning after a disconnect? Check **Play** for any waiting **Check Defense** prompt.

---

## 4. Character creation, onboarding & editing

All creation and editing stay on `SpycraftAgentSheet` in Edit mode (`module/sheets/actor-sheet.mjs`, `module/sheets/agent-ux.mjs`).

### 4.1 Zero-gate entry, mode clarity & optional starting plans

- **Mode clarity & auto-save:** Display a concise mode cue in Edit (`Play: roll & track · Edit: change build & overrides, saved automatically`) and keep the existing **`Done`** / **`Open Play`** toggle (`agent-rail.hbs:8, 35`) — never introduce a duplicate `"Save & play"` label. Leaving Edit mode works even when setup choices remain incomplete.
- **Optional 16 starting plans (across 12 base classes):**
  - On a blank/level-0 agent, surface **"Start from a template (16 plans)"** open by default at the top of Edit mode (Main/Attributes) and as the first optional shortcut in `setupGuide`, ahead of manual point-buy. Once the agent has a class, keep it in a closed-by-default `<details>`.
  - Applying a plan establishes a Career Level 1 build on level-0 or level-1 drafts (scoped to level-0/level-1 builds so higher-level agents never desynchronize multi-level progression), populating class, origin, attributes, skills, training, and feats using the system's existing calculation engine while preserving `name`, `codename`, bio, contacts, subplots, physical details, portrait, current action dice, XP, kit, wealth, reputation, net worth, and affiliation.
  - Prompt for confirmation (with a concise overwrite-vs-kept preview) only when the draft already has non-identity edits or a prior plan.
  - **Level-1 INT & repeatable feats:** Scope clearing cached `startingIntelligenceModifier` / `progression[0].intelligenceModifier` strictly to `level === 1` (`progression.mjs:526, 565`) so Career Level 2+ history is never mutated. Deduplicate `_id` when cloning repeatable feats with distinct choices.
- **Setup guide (`Next setup step`):** Keep `buildSetupGuide` and `buildCreationTrack` (`module/sheets/agent-ux.mjs`), adding `orderedClassChoices` (`actor-sheet.mjs:2139`) and pending `I Can Swim` deferred skill points (`progression.mjs:465`).
  - Jumping to a skill field snapshots prior skill filters (if any), clears `.skill-search`, unchecks `.trained-filter`, opens enclosing `<details>`, focuses, scrolls to center, and selects input text.
  - Show Base → Final labels on derived values and support feat prerequisites, slot checks, and editable follow-up choices (e.g., Talented).
  - At `@container (max-width: 720px)`, display the compact setup cue above `.creation-track` and hide the rail's duplicate `.sc2-next-setup`.

### 4.2 Direct edits, overrides & per-field restore

- Every calculated value on the sheet can be overridden directly by an authorized user (`Owner` or `GC`) alongside its calculated base, with a per-field **Restore** button that resets only that field without wiping other deliberate overrides.
- **No modal fatigue on auto-save (per-field baseline batching):** While in Edit mode, auto-save continues normally for scalar `submitOnChange` actor fields while recording a **per-field** map `flags.spycraft2.pendingExceptionBaseline.<keyId>` using opaque/dot-encoded map keys (avoiding Foundry `expandObject` nesting on dotted paths) with `{ fieldPath, baselineValue, category, userId, userName, role, at }` across all 6 categories. (Discrete embedded-item/loadout Gear and creation actions always confirm immediately via §9 regardless of Play/Edit mode.) Each field's baseline is captured **only on the first Edit-mode write** while no pending entry exists for that field (never overwritten on Edit re-entry, e.g., via `Resume <Section>`), and Edit-mode auto-saves pass `options.spycraft2.editBatch = true` so subsequent Edit-mode saves by the **same author** (Owner or GM) keep the original baseline intact until **`Done`** (clearing `<keyId>` immediately if an Edit write returns the field to `baselineValue`). Define an **active conflict** as `preValue !== baselineValue` **and** — for state/constraint-validated categories (`creation`, `override`, `gear`) — violating **either** a field-level constraint **or** an actor-level aggregate budget constraint that depends on that field (e.g., attribute point-buy budget, level-1 skill-point budget, `CHA`-flex pick-allowance pools). All flush paths (cross-author `editBatch`, Play-action flush, non-`editBatch` GM flush, and `Done`) append to `exceptionLog` only for active conflicts; otherwise they clear or re-baseline silently without logging. If a **different author** (`user.id !== entry.userId`) makes an `editBatch: true` save to a tracked field, `_preUpdate` atomically flushes the prior author's active conflict delta (if any and unmuted) and re-baselines `<keyId>` at the pre-edit value for the new author. When a legitimate non-Edit Play action or confirmed Play-mode manual `dice`/`xp` edit mutates a tracked field, the update atomically flushes any active prior Edit conflict (attributed strictly to the pending entry's verified `userId`/`userName`/`role` if unmuted, even if the Play action happens to land on `baselineValue`) and clears that pending entry in the same update. On non-`editBatch` GM updates to a tracked field, relative/additive updates (`options.spycraft2.relativeUpdate === true` for `missionSettle`, GM damage/healing, and GM-relayed `voidCardSpend`) take precedence and **always flush** any active prior conflict (`baselineValue → pre-GM value`, preserving the pending entry's verified `userId`/`userName`/`role` if unmuted) before clearing — even when `postValue === baselineValue`; otherwise `SpycraftActor#_preUpdate` **clears without logging** when `options.spycraft2.absoluteReset === true` (`Begin session` dice reset) or a direct manual GM edit reverts the field to `baselineValue`, and **flushes** before clearing on other non-reverting GM edits. Inline warnings, the **`Unconfirmed rule overrides · Review`** chip, the **`Done`** modal, and **`Revert to standard`** scope strictly to entries with an active conflict (including all modified entries contributing to an active aggregate budget violation, while silently clearing already-reverted or standard-valid entries), and are guarded in `SpycraftActor#_preUpdate` (§9.3).

### 4.3 Interruption & save recovery

- **Combat interrupts Edit mode:** Existing combat auto-switch (`actor-sheet.mjs:1692–1701`) opens Play once per combat without stealing focus. Remember the interrupted Edit section/field in sheet instance state. On returning to Edit mode, render a quiet `<button type="button" class="sc2-quiet-action">` (`Resume <Section>`, e.g., `Resume Skills`) at the top of Edit. Clear it on click, manual edit elsewhere, or sheet close; if the target field was deleted during combat, focus the section heading or clear cleanly.
- **Overlapping save failures (`module/sheets/save-feedback.mjs`):**
  - Separate the `role="status"` (`aria-live="polite"`) text (`Some changes didn't save`) from a real `<button type="button">` (`Review`) inside `.window-header`.
  - Because `ApplicationV2` `submitOnChange` submits the entire form, track dirty field keys per revision via `input`/`change` listeners and diff submitted values against `actor._source` so only genuinely failed field keys are recorded. A later successful save of a *different* field never clears an earlier unresolved failure; a newer saved value on the *same* field supersedes it.
  - **`Review`** opens a non-blocking sheet popover/dialog listing known unresolved fields (`attempted → saved`), supports cross-tab jump (switch tab, open `<details>`, focus field, close Review), offers **`Keep saved value` / `Dismiss`** to clear the badge without dummy edits, and restores focus on `Escape`/Close. Closing the sheet with unresolved failures warns once or clears the transient state cleanly.

---

## 5. Mission readiness, briefing & gear

Grounded in [gc-console.md](gc-console.md) §4.1, §4.9, §6.6, §6.7, §19.2, `module/rules/gear-acquisition.mjs`, and Wave 2's verified Gear slice (`docs/design/onboarding/mission-gear.md`, archived under `archive/531-wave2-prototypes`; see §11).

### 5.1 Briefing & mission context

- **One mission, narrated or prepared:** The GC's active mission record is authoritative. No map, briefing handout, or player acknowledgment is required to play.
- **Permitted Briefing shortcut:** When the active mission journal has at least one non-`mission` page (`page.type !== "mission"`, strictly excluding GC-only `Mission summary`) where the current user holds `OBSERVER`+ via `JournalEntryPage#testUserPermission`, surface a 1-click **Briefing** secondary button in `.gear-loadout` top bar on Gear and in a single-row mission context strip (max 28–36px, hidden when unshared) at the top of `dashboard.hbs`.
  - **Page precedence & Foundry v14 open call:** Prefer the Intel Phase's permitted `Briefing` page, else the first permitted non-`mission` page in `sort` order. Open via `journal.sheet.render({ force: true, pageId: page.id })` with the journal's native page list open so all shared handouts are 1 click away.
  - **Live appearance & revocation:** Register and clean up `createJournalEntryPage`, `updateJournalEntry`, `updateJournalEntryPage`, `deleteJournalEntry`, `deleteJournalEntryPage`, and mission-setting hooks on `SpycraftAgentSheet` so newly shared handouts appear and revoked pages hide immediately without leaking private titles or counts.
- **Active Caliber & swap cue on Gear (`templates/actor/agent-gear.hbs`):**
  - When touching `agent-gear.hbs`, fix both `<summary><h3>` accessibility violations (`agent-gear.hbs:5, 99`, `ui-style-guide.md §6.9`) to plain-text `<summary>` + visually-hidden headings, and enforce at most 1 primary action per region (remove `.sc2-primary-action` from every weapon row, and keep `Pack suggested` secondary whenever `chaPickOwed` renders its own primary action).
  - At the top of Gear whenever a mission is active, show the mission name, Roman-numeral **Caliber** (`Caliber II`), a 1-line plain cue (`Caliber II: mission gear up to Caliber II is available; issued gear uses picks and returns at mission end; personal possessions cost 0 picks`), and any **`Caliber rose — gear swap allowed`** badge driven by an explicit scene-scoped flag (`caliberRoseInScene`, cleared on `Next story scene` / `End mission`).

### 5.2 All 8 pick pools, Charisma flex, Reserves & loadouts

- **Unified actor item list:** Mission-issued items, personal possessions, and pinned Play shortcuts all live on the actor's native `items` collection.
- **All 8 pick pools + Common Items + Reserves (`module/rules/gear-acquisition.mjs:18, 184`):**
  - Display all **8 pick pools** spelled out alongside abbreviations — **W**eapons, **S**ecurity, **V**ehicles, **E**lectronics, **G**adgets, **T**actical, **R**econ, and **CHA**risma — plus remaining **Common Items** (`system.commonItems`) and **Reserve capacity** (Wisdom modifier, +2 with Intruder's `Procure`).
  - **Spycraft 2.0 Charisma flex rules:** Personal possessions cost 0 picks; issued items spend their pick even if over Caliber. `CHA` flexes into **`E, S, V, W`** for `freelance` affiliation and **`G, T, V, R`** for `faction` affiliation in deterministic pool order. Show flex explicitly in text (e.g., `E 2/1 (1 from CHA)`, negative-CHA `chaPickOwed`) and over-budget states using `ui-style-guide.md §5.6` (`danger` border + `⚠` icon + `over by N` + `aria-describedby`, never color alone). Reserved `CHA` picks must be assigned to an allowed category during Intel Phase (`reserveInitialization`, `gear-acquisition.mjs:191`).
- **Intel Phase → Field Play Reserves handoff:** Surface a compact **Reserves & Field Requests** summary on Gear showing remaining unassigned reserve picks/Common Items, pending deliveries ready to claim, available `Personal Stash` / `Privileged` / `Rescuer` free picks, and a **`Finalize Intel Phase reserves`** button (`allocateMissionReserves`) so field Requests never hit a dead-end refusal. Note Burned (p.440, except `Personal Stash` at home) and Personal Lieutenant restrictions (`gear-acquisition.mjs:166, 250`), routing deliberate overrides via §9.
- **`Pack suggested` & `Saved` loadouts:**
  - Place **`Pack suggested`** in the open top `.gear-loadout` bar (primary only when no issued gear is packed yet, else secondary) with an **inline pick-cost summary** beside it so 1 click packs immediately (2 clicks from Play) and 1-step Undo protects against mistakes.
  - Keep **`Saved` loadouts** (issued items only, case-insensitive unique names, merging missing items while preserving edited/personal versions as `Kept as edited`, plus an optional "Reuse last mission's Common Items" action) and **`Return issued`** (showing item counts, e.g., `Return 4 issued items (2 personal kept)`) inside a closed-by-default `<details>` disclosure.
- **Over-Caliber / over-budget row visibility:** Surface visible `Caliber` / `Pick` tags and `Over Caliber` / `Over budget` badges with 1-click `Remove` / `Return` directly on offending weapon, armor, and gear rows (`agent-gear.hbs:52–54`) without expanding `<details>`.
- **1-step Gear undo:** Render as an inline `role="status"` bar at the top of Gear (`Undo packing 3 items`), kept in sheet instance state (cleared on sheet close). Invalidate cleanly on any external/co-owner `createItem`/`updateItem`/`deleteItem`, Caliber change, or `Start mission` boundary. Clicking Undo restores the prior issued list while preserving pin toggles made afterward and returns focus to the Gear action bar. In `Return issued`, preserve (and exclude with an explicit count) **only** issued items with `possessionApproved === true` (awaiting `Make personal`) so a GC grant is never destroyed; delete `pending` and `denied` issued items normally (cleaning up `pending`; orphaned `denied` entries are already ignored per §5.3) and **invalidate 1-step Undo** whenever any returned item had a `gearApprovalRequests.<itemId>` entry (`pending` or `denied`) so Undo cannot recreate it under a new `_id` and detach the decision.
- **Progressive `rollGearAcquisition` (`gear-acquisition.mjs:233–348`):** Hide all conditional inputs and notes (`Political feats`, `Sources`, `Origin resources`, `Agency Sites`, `requestAbility` when empty, `hourAvailable`, `homeTurf`, `useProcure`, `Privileged`/`Rescuer` notes) unless the actor actually possesses those features.

### 5.3 Caliber drops & Personal Possession approval

- **Lowering mission Caliber or pick allowances:** Check **all affected roster actors**. Trigger the §9 warning modal **only when at least one affected actor carries an issued item above the new Caliber or incurs a new or increased pick-pool deficit** (0 extra clicks when no conflict exists, preserving v18 §19.3's 2-click budget). Log one entry per affected actor's `exceptionLog` and **keep carried items intact** on `Proceed`.
- **Personal Possession approval (`module/apps/gear-approval.mjs`, generalized across `gcGrant` and `possessionSource` items — e.g., Personal GPS):**
  - States: `none` → `pending` (player `Request` / `Withdraw` while pending) → `approved` or `denied` (GC `Approve` / `Decline`; **`Reopen decision`** is GC-only with confirmation). Respects `ownerApprovals` delegation when enabled.
  - **Non-blocking GC decision, offline persistence & transition guard:** Derive **`approved`** purely from `item.system.possessionApproved === true` (never duplicating `approved` in the request map). Store only `pending` (with a unique `requestId` and bound term snapshot `{ name, cost, caliber, pick }`) or `denied` in `actor.flags.spycraft2.gearApprovalRequests.<itemId>` (lifting `gear-approval.mjs:164`'s `!gcAvailable()` early refusal and 5-minute `expiresAt` TTL for pending requests). Online requests post a non-blocking GC chat card (`askInChat` pattern, 1-click `Approve` / `Decline` — replacing `gear-approval.mjs:218`'s interrupting modal) stamped with `requestId`, and offline/pending requests appear in an aggregated pending-approvals indicator inside GC Console's `> Game clock and Reference` fold on GC reconnect (also stamped with `requestId`, ignoring entries whose item no longer exists or already has `possessionApproved === true` in case the second write raced or failed). Both **`Approve`** and **`Decline`** handlers require `!item.system.possessionApproved` (cleaning up any stale `pending` entry if the item is already approved, guarding against half-completed `Approve` writes) **and** `pending.requestId === actionRequestId` (preventing stale chat cards from approving or declining a withdrawn-and-recreated request), and **`Approve`** additionally verifies that live item terms match the request's snapshot before setting `item.system.possessionApproved = true` and removing `gearApprovalRequests.<itemId>`. In `SpycraftActor#_preUpdate`, guard `gearApprovalRequests` against whole-map deletion/replacement (`-=gearApprovalRequests`, `==gearApprovalRequests`, `null`, `options.recursive === false`), gate all `denied` transitions strictly on `user.isGM` (keeping `Reopen decision` GC-only even when `ownerApprovals` is enabled), and for non-`canApprove` users allow only `none → pending` and `pending → deleted`. Ignore/clean up entries whose `itemId` no longer exists on the actor.
  - **In-place conversion:** When `item.system.possessionApproved === true` and the agent already carries that item as issued gear, offer **Make personal** with an exact pick-refund preview (e.g., `Make personal · refund 1 Electronics pick (0 → 1 left)`). Any `gcGrant` / `possessionSource` item requires `item.system.possessionApproved === true` to receive the 0-pick personal-possession exemption.
  - **Grant term integrity (`module/approvals.mjs:119`):** Bind both pending requests and granted approvals to the item's terms (`name`, `cost`, `Caliber`, `pick`). Inside `Item#_preUpdate` (mutating **only** the item's own `changed` payload, never updating the parent Actor, and reading parent flags via §9.3's delta-scoped reader): (a) reject non-GM `false → true` transitions of `system.possessionApproved` whenever the delta-scoped `gearApprovalRequests?.[item.id]?.status === "denied"` so `ownerApprovals` can never bypass an explicit GM `denied` decision; and (b) whenever any bound term changes without `canApprove`, automatically revoke `system.possessionApproved` (`true → false`, stamping `approvalAudit` with `approved: false`; updating `approvals.mjs` to permit Owner `true → false` revocation while still forbidding `false → true` without `canApprove`) **and**, when revoking `possessionApproved: true` (or on restricted `gcGrant`/`possessionSource` items, leaving unrestricted personal possessions untouched), revert the item's personal-possession state back to mission-issued so a tampered item never retains a 0-pick personal exemption. Because `approved` is derived from `item.system.possessionApproved`, revocation immediately returns the item to `none` so the owner can re-request under the new terms. Post-commit in `Item#_onUpdate` (gated on `userId === game.user.id` and triggered **only when a bound term changed** so live terms diverged from the pending snapshot — never dropping active requests on benign edits like pinning, equipping, or ammo/charges), remove the stale `pending` entry from `actor.flags.spycraft2.gearApprovalRequests.<itemId>`. Inside the GC `Approve` handler, re-verify `pending.requestId === actionRequestId` and live item terms against the snapshot before granting, refusing with an explanation if withdrawn, superseded, or drifted.

---

## 6. Everyday play, Chat & shortcuts

Everything in Play runs on `templates/actor/play/dashboard.hbs`, `templates/actor/agent-rail.hbs`, and native Foundry `ChatMessage` cards.

### 6.1 Skills, Chat visibility, filters & quick-roll parity

- **Auto-focus Chat on roll:** When a player posts a roll from their sheet (and Chat is not popped out), expand the right sidebar if `ui.sidebar.expanded === false` and unconditionally call `ui.sidebar.changeTab("chat", "primary")` (with an opt-out client setting) so players immediately see their roll and Boost button even when the sidebar is already expanded on **Actors**.
- **Trained and pinned skills + `All skills`:** Wrap the Play skill heading `<h3>` and a secondary/quiet **`All skills`** button in a flex header (matching `.combat-tool-head`; no duplicate button in the empty state).
  - Clicking **`All skills`** opens Skills, snapshots `{ search, trainedOnly }`, clears both, focuses **Find a skill**, and shows **`Restore previous filters`** inside `.skill-filters` (persisting while typing, clearing on click or tab leave).
  - Whenever a manual search or `Trained only` filter is active on Skills, display a prominent inline filter chip (`Showing 2 of 24 skills · Clear filters`) so newcomers never think skills vanished.
  - Pinning a skill (`pinPlaySkill`) restores focus by `data-skill` selector and preserves `.skills-table-wrap` scrollTop. Add plain-language tooltips/cues for `Threat`, `Error`, and `Cap` on Play and Skills.
- **Quick-roll parity & dialog hygiene:**
  - Extend `skipRollDialogs` / remembered-choices parity to `rollKnowledge` (`skill-rolls.mjs:928`) alongside skills, saves, attributes, and weapons.
  - Document Shift-click's safe fallbacks: skills force `method: "roll"` and reopen once if gear status is missing (`skill-rolls.mjs:239, 339`); weapon attacks honor `quickAttackHasTarget` / `quickTargetChanged` (`remembered-choices.mjs:46, 139–179`), opening the dialog with a short reason when target count ≠ 1 or target changed.
  - Apply progressive disclosure to standard roll dialogs (hiding inapplicable conditional feats/rules), include a subtle `Shift`-click / `skipRollDialogs` cue, and put the remembered-choices breakdown (`"N choices carried over… [Reset]"`) in a closed-by-default `<details>`.
  - Re-clicking a roll or check-request button while an identical dialog for that actor is already open brings the existing dialog to front instead of spawning a duplicate.
- **Hotbar macros (`module/apps/hotbar.mjs`):** Name new skill macros `"<Actor>: <Skill>"` (matching weapon macros at `hotbar.mjs:94`, keeping drag-to-macro scope to skills + weapons and preserving existing macros on re-drag). In `rollFromMacro`, distinguish deleted/off-scene UUIDs (`"That character or item is no longer available on this scene."`) from ownership refusal (`!actor.isOwner`).

### 6.2 Action dice: boosts, separate rolls & reconciled open-card undo

- **Rail clarity (`templates/actor/agent-rail.hbs`):** Keep `Roll a separate die` under `More` on the rail with actual total cost (including Shaken surcharge) and inline cue `To improve a result, spend the die on its chat card.`, plus a compact **`Jump to last open roll`** link whenever the actor has an open boostable roll in the current story scene/session.
  - Keep `Roll a separate die` **enabled** for owners/GCs at 0 dice with cue `"0 left — warns before spending"` (routing through §9's advisory modal); disable with a reason only for non-eligible/read-only states.
- **Chat-card boosts & blind checks:**
  - Open check cards stay actionable across subsequent rolls until closed by a GC ruling, a story-scene change, or `Begin session`.
  - Chat-card **Boost** buttons display actual total die cost whenever Shaken or another surcharge increases the spend above 1 die, and stay **enabled** for owners/GCs when remaining dice are below cost (with a warning cue routing through §9's immediate advisory modal, matching `Roll a separate die`).
  - Secret and Passive (`blindroll`) checks hide totals and suppress both Boost and non-GM pre-roll class abilities (`Bright Idea`, `I Know What I'm Doing`, `10-Second Solution`, `skill-rolls.mjs:531, 537, 949`).
- **Reconciled owner undo (`module/documents/actor/roll-spends.mjs:96–210`):**
  - Stamp `storySceneId` on roll cards and spends. Allow an **actor owner** to undo their own action-die boost — or an accidental standalone `actionDie` roll — while the check/roll is still **open**: passing all existing `canVoidSpend(check, entry, rows) && !usedElsewhere(message)` guards (`attackResolution`, `damageApplicationStarted`, `betterLuckRefunded`, `opposed.outcome`, `criticalActivation`, `surchargeGroups`, `needsRollReview`), same `actor.usagePeriods.session`, and same `storySceneId`.
  - Route through `voidCardSpend`'s full atomic group/grant rollback path and log to `exceptionLog` if `dice` logging is enabled (§9).
  - **Foundry v14 `ChatMessage` author & multi-actor boundary:** Direct local undo requires `message.isAuthor` AND `actor.isOwner` for every actor in `group` + `check.actorUuid`. Otherwise, route via a **silent** `askGC` handler (no Allow-card spam) that re-validates the **full** open-state predicate GC-side (`canVoidSpend(check, entry, rows) && !usedElsewhere(message)`, same `actor.usagePeriods.session`, same `storySceneId`) plus `actor.testUserPermission(user, "OWNER")` for **every spending actor in `group`** (so a player undoing their own boost on another user's roll is validated against their own spending actor, and a roll's owner cannot silently void another player's spend), attributing the `exceptionLog` entry to the originating Owner (§9.3). If `!gcAvailable()`, refuse atomically *before* refunding dice with a clear message (`"Undo on another user's roll waits for a connected GC."`). Once closed (GC ruling, story-scene change, or prior session), voiding remains GC-only.

### 6.3 GC check requests & multi-agent shortcut safety

- **Check request cards (`module/apps/gc/request-check.mjs`):**
  - Key answer buttons on `requestId` + `actorUuid` (supporting synthetic token actors).
  - Notify owning players (`ui.notifications.info` + `noteAnnouncedCard`), surface unanswered recent requests on the Play dashboard (and a compact **Play-tab badge/dot** whenever a waiting Defense, check request, or conflict choice needs action while viewing Skills/Gear), honor `skipDialog(event)`, and integrate with `Alt+Enter`.
  - **Foundry v14 `Rolled` state (0 GC clicks, 0 relay, offline-safe):** Because the GC is `message.author` on request cards, players never mutate the request message. Instead, the player's resulting skill roll `ChatMessage` stamps `flags.spycraft2.checkRequestId` and `actorUuid`; `renderCheckRequest` + `createChatMessage` derive a non-interactive status line (`✓ Rolled by <Agent> — GC reads the result against the DC`) read-only from `game.messages`.
- **Multi-owned-agent `Alt+Enter` (`module/apps/keybindings.mjs:525, 574`):**
  - Enumerate **all** owned `agent` actors (fixing `myCharacter()`'s blind spot for pending stress/subdual/damage saves, and surfacing those saves on each agent's Play dashboard).
  - When 2+ owned agents have actionable cards or pending saves, open a lightweight keyboard-accessible **Choose action** confirmation dialog (listing competing owned actors + pending actions; `Enter` confirms selected, `Escape` cancels and restores focus). Revalidate message, actor, token, and permissions on confirm; never silently substitute a removed candidate.

---

## 7. Combat & dramatic conflicts

### 7.1 Combat on the native tracker and Play dashboard

Keep Foundry's native `Combat` / `CombatTracker`, canvas tokens, `templates/actor/play/dashboard.hbs`, and `module/apps/target-response.mjs`.

- **Combatant resolution order:** Standardize across sheet and keybindings: `this.token?.combatant` → active `game.combat.combatant` (if matching) → matching combatant in `game.combat` → fallback across `game.combats`. Match strictly on `tokenId` / `combatant.actor?.uuid === this.actor.uuid` (excluding unlinked combatants when `this.token` is unset, never falling back to raw `actorId`) so a base actor sheet or unlinked token sheet never binds to a sibling unlinked token of the same base actor.
- **Turn clarity & half-action recovery:** Group/de-emphasize niche tactical checks (`Check Numerical Advantage`) below core turn actions. Add a `2 half actions per turn` cue on the round tracker, visible half-action cost badges (`1 half`, `2 half`, `0 half`) on Play turn buttons, and a tooltip (`Click a spent pip to restore it`) on spent pips plus an inline cancel/undo for accidental `Total Defense` before turn end.
- **Shared 12-second End-turn guard:** Keyed by `[combatId, combatantId, round, turn, halfActionsLeft]` across both the sheet button and `Alt+E` (bypassing when `triggeredReadied` or `actorUnableToAct`). With remaining half actions, the first press relabels to `"Give up 1 half action & end turn"` / `"Give up {n} half actions & end turn"` (announcing arming and 12s expiry via `role="status"`, no animated countdown; showing a notification prompt for off-sheet `Alt+E`).
- **Stale-dialog state stamping:** Combat confirmation dialogs capture `[combatId, combatantId, round, turn, halfActionsLeft, actorUuid]` and verify `game.combats.get(combatId)?.started === true` on submit. On mismatch, hold the dialog open inline (`holdUntilValid`, `ui-style-guide.md §7.4`) with an explanation + `Close`.
- **Total Defense & Boost Defense:**
  - Label Total Defense as `+4 dodge bonus to Defense` (`agent-ux.mjs:440`), consuming 2 half actions (optionally with a 1-half move) until the start of the actor's next turn.
  - Relabel `agent-rail.hbs:102` from `"Defense"` to **`Boost Defense`** (eliminating collision with the Defense stat button at line 76). When `defenseBoostState` (`agent-ux.mjs:459–477`) is open before turn 0 advances, annotate it via a compact inline badge/tooltip (0px rail height growth at `1280×720`) stating cost (`1 action die`, or more if Shaken), effect (`add die roll to Defense for the round`), and window (`before anyone acts this round`); when dice are below cost, keep it enabled for owners/GCs with a warning cue routing through §9's immediate advisory modal.
- **Defense → Damage handoff (`module/apps/target-response.mjs`):**
  - Use non-color cues: `Pending: Check Defense (0 half actions, 0 dice)` vs `✓ Defense sent — waiting for attack resolution` (+ quiet `Send again` for reconnects without duplicating log entries).
  - Keep the existing `playerAnswerPending` handoff so GC `Alt+Enter` does not resolve over a connected player, and cover the subsequent damage-card handoff (`Apply damage` button, plus waiting indicator on Play if disconnected before applying).
- **Canvas targeting & initiative (`actor-sheet.mjs:3215`):**
  - On untargeted attacks in a tracked fight, show a 1-line Foundry tip in the dialog (`Tip: hover a token on the map and press T to target it, or roll untargeted`) without blocking narrated play. Add a **"Find my token"** pan affordance on the Play header portrait when a token exists on the viewed scene.
  - Replace `this.actor.rollInitiative({ createCombatants: true })` with `combat.rollInitiative([combatant.id])` on the resolved combatant (explicitly disambiguating if a base actor has multiple tokens in combat). If an active combat is running on the actor's scene and the actor is not yet in it, test combatant-creation permission on a candidate `Combatant` bound to `{ actorId, tokenId, sceneId }` and `{ parent: combat }` (e.g., `new Combatant.implementation({ actorId, tokenId, sceneId }, { parent: combat }).canUserModify(game.user, "create")`) and create the combatant when permitted, else post a narrated roll without mutating the tracker (same as when no active combat runs on the scene).
- **Combat end independence:** Ending combat posts a summary card, expires temporary defense, closes unresolved combat prompts, preserves spent dice, and leaves the active mission, story scene, and map untouched.

### 7.2 Dramatic conflicts

Reuse `module/apps/gc/conflicts.mjs` and `module/apps/conflict-choice.mjs`.

- **All conflict types linked:** Extend `conflictSetup` (`conflicts.mjs`) with optional participant actor pickers for **all** conflict types (not just `chase`) so `actorUuid` is available for non-chase conflicts, with a clean fallback when a conflict runs unlinked by name only.
- **Single Play surface & wire-level privacy split:** Split dramatic conflict state into a **GC-browser-only** store and a **player-readable** shared record. Tested on Foundry v14 (build 14.371) with separate GC and player clients: the server sends every world document and world setting to every connected client whatever its ownership, so a `JournalEntry` with `ownership.default = NONE`, a GC-whispered `ChatMessage` and a `User` flag all reach a player's browser (ownership hides them in the interface only). No world document can therefore hold a secret. The unrevealed `predator.strategy`, `prey.strategy` and current-round `instinct` are kept in a `scope: "client"` setting (`conflictSecrets`) in the browser of the GC who recorded them; the `conflicts` world setting carries the record with those fields empty plus a `sealed` marker naming that GC, and another GC reads the picks from them through a user-targeted query (`spycraft2.conflictSecrets`). When both Strategies are in, the record is written whole, as they are announced in chat at that moment anyway. Limits: the picks are filed per world in that browser's storage, so a GC should not share a browser profile with a player; the picks do not follow a GC to another browser, and if the holding GC is offline another GC is told that choosing starts the round's choices again; ratings and feats are GC bookkeeping, not secrets, and stay in the shared record. While a dramatic conflict is active for an owned agent, render one compact read-only strip in `dashboard.hbs` above `.quick-actions` (re-rendered on the conflict state update hook; hidden otherwise).
  - **Player-readable whitelisted fields only:** `type`, `name`, `round`, `lead`, `step`, `winner`, side names, participant `actorUuid`s (`predator.actorUuid` / `prey.actorUuid`), and non-secret boolean submission indicators (`predatorStrategySubmitted` / `preyStrategySubmitted`) so the Play strip matches owned agents and preserves `Strategy sent` across re-renders and reconnects without exposing any secret strategy.
  - Include a 1-line novice cue explaining `Lead` and simultaneous hidden Strategy selection, and when `type === "seduction"`, display the safety guardrail (`Consenting adults only; dice never decide consent`).
- **Strategy query lifecycle:** Keep `conflict-choice.mjs` (`player.query(STRATEGY_QUERY)`) live while open. If the player dismissed the prompt while `step === "strategies"` is still open for their side, the Play strip's button sends a re-request to the GC (`askGC`) to re-open the prompt. Once submitted, the strip updates to `Strategy sent` (removing the button) and returns focus to Play.

---

## 8. Multi-session return, downtime, XP settling & advancement

### 8.1 Session vs mission boundaries

- **Reopening changes nothing:** Closing and rejoining Foundry mid-turn, mid-boost, or mid-conflict preserves all state intact.
- **Begin session (GC):** Owns action-die refresh (checked by default, optional preserve) and closes prior-session roll cards to player boost/undo. Leaves active mission, story scene, map, pending requests, combat turn, and injury clocks untouched.
- **Start mission (GC):** Owns liquidation rolls, mission-boundary downtime recovery (`downtimeFrom`: `1 + elapsed full months` for assigned agents, `elapsed full months` for off-team agents, UTC month-end clamping), Threat Level dice bonus, and `periodKey` (`gc-console.md` §4.2, §6.5). **Does not clear issued gear** (`Return issued` stays an explicit Gear-tab action).
- **Dossier downtime & season summary:** Surface active Season / `yearInForce()` and `downtimeFrom` healing status on the **Dossier** tab (Look-up tier), keeping Burned/Liquidation stamps on the rail. Players use `game-clock.mjs` for timers and native Journal/sheet fields for notes.

### 8.2 XP settling & differential corrections

- **Always GC-authorized (`report-card.mjs`, `approvals.mjs:16`):** Mission XP settling is always GC-authorized (`askGC("missionSettle", ...)`). `ownerApprovals` does **not** delegate mission XP settling. When no GC is connected, display `"Settling XP waits for the GC"`.
- **Chat-independent sheet cue & player-readable projection:**
  - Because `Mission summary` (`page.type === "mission"`) is strictly GC-only and never replicates to player clients (§5.1, §10 Gate #1), maintain a GM-written, player-readable keyed map on the actor (`flags.spycraft2.pendingMissionReports.<keyId>` using dot-safe/opaque key encoding, storing `{ journalId, periodKey, missionName, status: "pending" | "settled" | "waived" }`) updated whenever the GC publishes, waives (`Won't settle`), invalidates (Resumed/Made Planned), or settles a mission report — including 0-XP / 0-standing settlements — and cleared/invalidated strictly by `journalId` if the mission `JournalEntry` or `Mission summary` page is deleted (or missing when `askGC("missionSettle", ...)` runs), so late settling across multiple missions never overwrites an earlier pending report or strands players with an un-settleable XP chip. Restrict all mutations (including whole-map deletion/replacement) of `pendingMissionReports` to GM in `SpycraftActor#_preUpdate` and strip it in `SpycraftActor#_preCreate` (§9.3).
  - Render a compact clickable chip inline in `.rail-id .summary` whenever any entry in `pendingMissionReports` has `status === "pending"` (supporting sequential settling when multiple missions are pending; excluding waived, settled, or invalidated reports; never showing a reopened or ambiguous record as confirmed, and never inferring debt from a low total).
  - Clicking `[Settle <Agent>'s XP]` on the report card **or** the sheet chip invokes the same shared `askGC("missionSettle", ...)` helper using `periodKey` (independent of chat scroll/flush), and switches both controls to a disabled **`Requested — waiting for GC…`** state (with timeout/reset on decline or GC disconnect) until `updateActor` (including the `pendingMissionReports.<keyId>` status transition on 0-XP / 0-standing settlements) or the `askGC("missionSettle", ...)` response confirms — immediately refreshing into the `Level up` CTA when `xp >= xpNext` between missions.
- **Differential GC corrections (`settle.mjs:62–99`):** Revising a mission award (`baseXpOverride` or row overrides) updates the pending preview for unsettled agents and surfaces a 1-click **`Resettle`** delta (`next - old`) via `settleLate(journalId, actorId, { resettle })` for already-settled agents — never mutating settled actors silently, leaving `settleWaived` untouched, preserving already-taken levels, and noting if XP falls below the current level's threshold. Mixed-affiliation teams track standing in each agent's own currency (`netWorth` vs `reputation`).

### 8.3 Unified, resumable advancement

- **Accurate `advancement.mjs` / `progression.mjs` rules:**
  - Align `levelUpReady` (`actor-sheet.mjs:2163–2164`) with `advancementPlan(...)`: between-mission timing, between-mission 1–2 level cap (`effects.betweenMissionLevels`), Career Level 20 cap, Expert class entry (`level >= 5`, prerequisites, 10-level max), `Drained` GC-only restriction, and `I Can Swim` deferred skill deadline (`progression.mjs:465`). Surface `purchaseFeatChoice` (`progression.mjs:372`, respecting `missionXPReview.needsReview`) in the between-mission advancement area.
  - When `advancementPlan` says timing waits for between missions, show a quiet indicator explaining why instead of a primary button. While in active combat, suppress the primary rail cue so it does not compete with turn controls.
  - **Hard invariants vs advisory overrides:** Career Level 20 cap, class-table level caps (e.g., Expert class 10-level max where no higher progression rows exist), and `Drained` GM-only advancement (`progression.mjs:411`) remain hard system/campaign invariants. Off-window timing (mid-mission, active combat from Edit, missing snapshot, below XP threshold, between-mission level cap) and Expert class prerequisites route through the `level` **advisory exception modal** (§9) for authorized users rather than a dead-end refusal.
- **Novice-friendly entry & one post-success handoff:**
  - Clicking `Level up` on an existing agent offers **`Continue as <Current Class> (Level N+1)`** (selecting `<Current Class>` from the most recent progression entry, and omitting/disabling it when that class has reached its hard class-table level cap) as the primary 1-click choice alongside **`Browse classes (multiclass)`**.
  - All 3 entry routes (Rail `Level up`, `Add level in class` at `agent-classes.hbs:75`, and class drag-drop at `_onDropItem:3068`) share one post-success handoff: switch to Edit mode and focus the first open setup step / pending vitality control (covering skill points, feats, interests, `orderedClassChoices`, and deferred `I Can Swim` skill points).
- **Resumable vitality (`progression.mjs:436–440, 520, 608`):**
  - Rebuild `Career Level N saved · vitality still needed for level N [Resume advancement]` on sheet open **only when `level > 1` (`progression.mjs:435`) and all 4 guards hold**: `!entry.vitality && !entry.vitalityHistoryId && cls?.system.vitalityDie && campaignVitalityDie(...) === null` (respecting campaign fixed vitality dice and `retainedVitality` on remove/re-add).
  - `Resume advancement` opens only the pending vitality control and rechecks saved state on activation so a stale button or co-owner can never roll vitality twice. `Escape`/Cancel preserves the banner and returns focus to `Resume advancement`. Committed gains become the editor's new calculated defaults while preserving deliberate manual skill overrides.

---

## 9. Advisory rule exceptions & configurable GC logging

Unifies Wave 2's verified exception contract (`docs/design/onboarding/exceptions.mjs`, archived under `archive/531-wave2-prototypes`; see §11) with Foundry v14's permission model and `module/approvals.mjs`.

### 9.1 Authority, trigger timing & modal anatomy

- **Permissions always win:** Only `actor.isOwner` or `game.user.isGM` may edit an actor or proceed past a rule warning. `OBSERVER` and unassigned users remain strictly read-only.
- **Trigger timing (zero modal fatigue):**
  - **Edit mode (batched via per-field baseline):** Applies to scalar `submitOnChange` actor fields. Auto-save continues normally (with `options.spycraft2.editBatch = true` so repeated Edit writes by the same author — Owner or GM — keep the baseline intact) while recording opaque/dot-encoded entries in `flags.spycraft2.pendingExceptionBaseline.<keyId>` (`{ fieldPath, baselineValue, category, userId, userName, role, at }`, first Edit write only; legitimate non-Edit Play mutations and confirmed Play-mode manual `dice`/`xp` edits atomically fold/flush any active prior Edit conflict and clear the entry). Inline warnings, the **`Unconfirmed rule overrides · Review`** chip, the **`Done`** modal, and **`Revert to standard`** scope strictly to entries with an active rule conflict (silently clearing already-reverted or standard-valid entries). Clicking **`Done`** (Edit → Play) opens **one** batched review modal showing `Before (baseline) → After (current)` for active conflicts only. Actions: **`Back to Edit`** (stays in Edit keeping current values), **`Revert to standard`** (restores strictly the active conflicting fields to baseline and clears their entries), and **`Proceed (table override)`** (clears pending entries and logs unmuted categories). Closing/refreshing/combat-switching preserves pending entries with an **`Unconfirmed rule overrides · Review`** chip, surfaces them in the GC Console unread cue, and re-triggers on next **`Done`**.
  - **Immediate discrete commits (any mode):** All discrete embedded-item/loadout Gear overrides (`gear` Caliber drop, adding an over-Caliber item, increasing a pick-pool deficit, Burned/Lieutenant gear override, over-budget `Pack suggested`/`Saved` loadout, or manual edits to gear terms on embedded Item sheets — regardless of Play or Edit mode), discrete non-scalar `creation` overrides (adding embedded feat/class/talent/specialty items with missing prerequisites, over slot cap, or out-of-catalog), `level` off-window advance, Play-mode manual edits to `dice`/`xp` or out-of-bounds `vitality`/`wounds`/`standing`, 0-dice separate rolls, insufficient-dice rail **`Boost Defense`**, and **insufficient-dice chat-card Boosts** (e.g., 0 dice left, or 1 die left with a Shaken surcharge) do **not** write until **`Proceed (table override)`** is clicked; **`Cancel (keep standard rule)`** / `Escape` leaves the document untouched, reverts the DOM input, and restores focus. (Owner undo of an open boost or standalone action die in §6.2 logs directly to `exceptionLog` if `dice` logging is enabled without an extra override modal.)
- **Modal anatomy (`ui-style-guide.md §7.4, §9.1`):** 560px width with sticky footer. Lists each triggered item as `Field: Before → After` (true arrows), a 1-sentence standard-rule explanation, and plain log status (`Noted in the GC's rule-override log` or `Not logged`).
  - Initial focus lands on the scrollable review region (`role="region"`, `tabindex="0"`). Plain `Enter` while focused on the review region must **not** submit `Proceed`. `Proceed` rechecks permission and actor identity before committing/clearing baseline and logging unmuted categories.

### 9.2 Exception categories & GC world settings

Register per-category GC-only world settings (all **enabled by default**):

| Setting key (category) | Covers |
| --- | --- |
| `dice` (Action dice) | Manual edits to current dice, max dice, or die size; spending below 0 dice; owner undo of an open boost or standalone action die. *Invariant:* changing max dice never refills or removes current dice. |
| `xp` (Experience points) | Direct manual XP edits outside GC mission settling. |
| `level` (Career Level) | Manual level edits or advancement outside `advancementPlan` timing (active mission, active combat, below XP threshold, non-sequential jump, missing snapshot). |
| `creation` (Character creation) | Out-of-catalog class/talent/specialty; base attributes outside 8–18 or over point-buy budget; level-1 skill ranks out of bounds or over budget. (Deduplicated against last applied state.) |
| `override` (Manual overrides) | Overriding calculated Defense, speed, saves, combat/attack/skill totals, or setting vitality/wounds/standing out of bounds. |
| `gear` (Mission gear & possessions) | Pick-pool deficit increase, over-Caliber mission item, lowering mission Caliber or sheet pick allowances below carried gear, Burned/Lieutenant gear override, or manual edits to gear terms. |

- **Suppression scope:** Disabling logging for a category suppresses **future log entries only**. Past log entries remain intact, and the warning modal **always** continues to appear.

### 9.3 Exception log storage, tamper protection & visibility

- **Keyed-map storage & offline-GC Owner writes:** Store append-only entries as a **keyed object map** on `flags.spycraft2.exceptionLog.<entryId>` (never an array, so Foundry's `mergeObject` merges concurrent appends safely), with shape `{ actorUuid, actorName, userId, userName, role: "GC" | "Owner", at, category, label, before, after, reason }`. Writing in the same `actor.update` lets an authorized `Owner` record confirmed overrides even when no GC is connected (non-GM users cannot write `scope: "world"` settings in Foundry v14).
- **Tamper protection & synthetic token isolation:**
  - In `SpycraftActor#_preUpdate`, allow non-GM owners to add *only new* `<entryId>` keys under `flags.spycraft2.exceptionLog`; reject edits/deletions of existing keys, deletion/forced-replacement operators (`-=exceptionLog`, `==exceptionLog`, `-=spycraft2`, `==spycraft2`, `-=flags`, `==flags`), `null` overwrites, and `options.recursive === false`.
  - For `flags.spycraft2.pendingExceptionBaseline`, when `!user.isGM` adds a new `<keyId>` entry, stamp `userId`, `userName`, `role`, `at`, and the pre-update `baselineValue` (read from `this` on `SpycraftActor`, or from the resolved synthetic actor `this.syntheticActor` / `this.actor` in `ActorDelta`/`TokenDocument` hooks) inside `_preUpdate` so non-GM clients cannot spoof `role: "GC"` or a matching baseline. Block non-GM owners from modifying existing entries or deleting/replacing the whole map (`-=pendingExceptionBaseline`, `==pendingExceptionBaseline`, `null`, `options.recursive === false`), except: (1) an atomic **cross-author `editBatch === true` flush-and-rebaseline** when `user.id !== entry.userId` (flushing any active conflict `baselineValue → pre-edit value` to `exceptionLog` if unmuted and replacing `<keyId>` with a fresh baseline at the pre-edit value for the new author), or (2) clearing an entry when (a) `preValue === baselineValue` (already reverted before the update) **or** an explicit revert (`options.spycraft2.editBatch === true` or `Revert to standard`) sets the post-update value to `baselineValue` (never allowing non-Edit Play actions landing on `baselineValue` to clear silently), (b) a matching `exceptionLog` entry is appended in the same update, (c) logging for that entry's category is currently disabled in world settings, or (d) for state/constraint-validated categories only (`creation`, `override`, `gear` — explicitly excluding manual-delta `dice`, `xp`, and manual `level` edits where only `(a)` restores standard validity), the field violates neither a field-level constraint nor any actor-level aggregate budget constraint that depends on it.
  - On non-`editBatch` GM updates to a tracked field, relative/additive updates (`options.spycraft2.relativeUpdate === true` for `missionSettle`, GM damage/healing, and GM-relayed `voidCardSpend`) take precedence and **always flush** (`baselineValue → pre-GM value`, preserving the stored entry's verified `userId`/`userName`/`role` if unmuted) whenever the entry has an active conflict before clearing — even if `postValue === baselineValue`; otherwise `_preUpdate` **clears without logging** when `options.spycraft2.absoluteReset === true` (`Begin session` dice reset) or a direct manual GM edit reverts to `baselineValue`, and **flushes** active conflicts before clearing on other non-reverting GM edits (while `options.spycraft2.editBatch === true` by the same GM author preserves the baseline across Edit-mode auto-saves, and cross-author `editBatch === true` performs the atomic flush-and-rebaseline above).
  - For `!user.isGM` updates appending to `exceptionLog`, construct flushed entries directly inside `_preUpdate` (binding the stored `pendingExceptionBaseline.<keyId>` entry's verified `userId`/`userName`/`role` strictly to that specific flushed entry across both clear-and-flush and cross-author `editBatch: true` flush-and-rebaseline), while stamping the active `user` on any separate fresh non-baseline `exceptionLog` entry in the same update (and GM-relayed handlers like §6.2 silent `askGC` owner boost undo record the originating Owner's attribution).
  - Restrict all mutations of `flags.spycraft2.pendingMissionReports` (including `-=pendingMissionReports`, `==pendingMissionReports`, `null`, and `options.recursive === false`) to GM in `_preUpdate`.
  - In `SpycraftActor#_preCreate`, strip `flags.spycraft2.exceptionLog`, `pendingExceptionBaseline`, `gearApprovalRequests`, and `pendingMissionReports` unconditionally unless `user.isGM && (options.keepId === true || options.spycraft2?.internalRestore === true)` (ensuring players with `ACTOR_CREATE`, GM sidebar duplicates, and compendium imports never inherit stale `actorUuid`/`itemId`/`periodKey` entries).
  - **Synthetic unlinked token (`ActorDelta`) isolation & `TokenDocument` / `ActorDelta` hooks:** Standardize one delta-scoped flag reader (`actor.isToken ? actor.token.delta.flags.spycraft2 : actor.flags.spycraft2`) used consistently by `Item#_preUpdate`, `SpycraftActor#_preUpdate`, and all sheet/UI/GC readers so unlinked tokens dragged onto a scene never inherit base-actor flags. Mirror all strip and tamper/baseline guard rules above in `TokenDocument#_preCreate` / `TokenDocument#_preUpdate` (guarding `delta.flags.spycraft2.*`) and `ActorDelta#_preUpdate` (guarding `changed.flags.spycraft2.*`) — reading `preValue`/`baselineValue` and evaluating field/aggregate constraints against the resolved synthetic actor (`this.syntheticActor` / `this.actor`, never sparse `delta.system`), and also rejecting whole-`delta` and `delta.flags` deletion or replacement (`-=delta`, `==delta`, `delta: null`, `delta.-=flags`, `delta.==flags`) so duplicating/copy-pasting unlinked tokens or calling `token.update` / `delta.update` cannot leak stale entries or bypass guards. (Note: as with `approvalAudit`, Foundry v14 `_preUpdate` is a client-hook guard, not server-side enforcement.)
- **Visibility & surfaces:**
  - **GC:** Aggregated cross-actor view (world `game.actors` + unlinked scene tokens across `game.scenes` reading `token.delta.flags.spycraft2`, deduplicated by `[entry.actorUuid, entryId]`, newest-first, disambiguating same-name actors by `actorUuid`, filterable by `"Current agent only"` strictly on `actorUuid`, with GC-only prune/export) opened from GC Console's `> Game clock and Reference` fold (0px added to Play) and Foundry Settings, with a quiet unread-exception count/badge. Include active-conflict `pendingExceptionBaseline` entries (read via the same delta-scoped reader across `game.actors` and unlinked tokens in `game.scenes`) in a distinct **"Unconfirmed"** section so the unread badge always opens to matching items.
  - **Owner:** Read-only view of their own actor's history inside a closed-by-default `<details>` on the **Dossier** tab.
  - **Observer / Unassigned:** Hidden in the UI (note: because `characterDefaultOwnership` defaults to `OBSERVER`, Foundry replicates `actor.flags` to `OBSERVER` clients; this is UI-level hiding rather than true server-side isolation like GC-only `Mission summary` pages and private conflict strategies).

---

## 10. Implementation workstreams & acceptance checks

Each slice can be tracked as its own focused PR against `main`:

| Workstream | Scope & primary `main` files |
| --- | --- |
| **P1 · Advisory exceptions & logging** | Unified 6-category modal (batched on Edit `Done`, immediate on discrete commits), GC world settings, keyed-map `flags.spycraft2.exceptionLog` + `_preUpdate`/`_preCreate` guards, GC Console fold badge + Dossier read-only view (`module/approvals.mjs`, `module/documents/actor.mjs`, `module/settings.mjs`, `module/sheets/actor-sheet.mjs`). |
| **P2 · Join, setup & recovery** | First-join auto-open / Chat orientation card (`character-ownership.mjs`), single-instance multi-agent `Alt+C` chooser (`keybindings.mjs`), `OBSERVER` read-only banner, 16 starting plans + `@container (max-width: 720px)` setup cue + per-field `Restore` (`agent-ux.mjs`, `actor-sheet.mjs`), interrupted-edit resume, field-level `save-feedback.mjs` Review. |
| **P3 · Mission readiness & Gear** | Active Caliber/`caliberRoseInScene` header, permitted Briefing link (`journal.sheet.render` + live hooks), `<summary><h3>` fix, all 8 pick pools + `E/S/V/W` vs `G/T/V/R` CHA flex + Reserves handoff, inline-previewed `Pack suggested`, `Saved` loadouts, 1-step Gear undo, progressive `gear-acquisition.mjs`, non-blocking Possession approval + `approvals.mjs` revocation (`agent-gear.hbs`, `gear-acquisition.mjs`, `gear-approval.mjs`, `approvals.mjs`). |
| **P4 · Play, Chat & Shortcuts** | Auto-focus Chat on roll, `All skills` + `Restore previous filters` + active-filter chip, `rollKnowledge` quick-roll parity, skill macro naming + missing-UUID fix (`hotbar.mjs`), `request-check.mjs` notification/Play line/derived `Rolled` state, multi-agent `Alt+Enter` chooser (`keybindings.mjs`), owner undo on open boosts & separate dice via `voidCardSpend` + silent `askGC` (`roll-spends.mjs`). |
| **P5 · Combat & Conflicts** | Standardized combatant scoping, half-action cost badges + pip recovery, shared 12s End-turn guard, stale-dialog state stamping, `Boost Defense` relabel & round-start cue, sent vs pending Defense + Damage handoff (`target-response.mjs`), `combat.rollInitiative([combatant.id])`, targeting tip + pan-to-token, non-chase `actorUuid` + whitelisted Play conflict strip + Strategy re-request (`conflicts.mjs`, `conflict-choice.mjs`). |
| **P6 · Settling, Downtime & Advancement** | Sheet-level pending XP chip + `"Requested — waiting for GC…"` state (`report-card.mjs`), `settleLate({ resettle })` differential corrections, `Continue as <Class>` primary Level-up, aligned `levelUpReady` + off-window §9 exception (`advancement.mjs`), unified 3-route level-up handoff + 4-part resumable vitality banner (`progression.mjs`), Dossier downtime/season summary. |

### Delivered

- **P1 · Advisory exceptions & logging** — storage, guards, settings and the two log views in #581; the prompt itself wired to the agent sheet afterwards (#531, `t3/531-wire-override-prompt`) and checked in live Foundry v14 with separate GC, owner and observer clients.
  - Edit saves follow attribute base scores, attribute and sheet Misc modifiers, action dice and XP; `Done` reviews what still differs from the standard rule in one dialog, and the **`Unconfirmed rule overrides · Review`** chip stands in Edit and Play until it is answered.
  - In Play, a vitality or wounds value typed above its maximum asks before it is written.
  - The attribute base box accepts 1–30 so a score outside 8–18 reaches the review instead of being discarded.
  - Level-1 skill ranks, and the discrete prompts that belong to P3 (gear), P4 (dice spends and undo) and P6 (off-window level), are not part of this slice.
- **P2 · Join, setup & recovery** — #584.

### Live Foundry acceptance gates (required before closing #531)

All #531 council scores to date were simulated reviews. Implementation PRs must verify in **live Foundry v14** across separate GC and Player clients:

1. **Permissions & privacy:** Owner vs Observer vs Unassigned actor access; live Journal page revocation hiding Briefing immediately; `Mission summary` and private GC conflict Strategies never reaching player clients; `exceptionLog` tamper guard.
2. **Click budgets, layout & keyboard:** Verify 0/1/2-click paths, non-scrolling Play rail at `1280×720`, GC Console Play height budget, keyboard-only navigation (`Tab`, `Escape`, `Alt+C`, `Alt+E`, `Alt+Enter`), visible focus, light and dark themes, and `@container (max-width: 720px)` narrow sheets without horizontal overflow.
3. **Concurrency, offline GC & reconnect:** Overlapping `submitOnChange` saves, multi-agent hotbar/chat/save interleaving, offline-GC Possession requests & cross-card undo refusals, reconnect with pending Defense/XP requests, and co-owner stale `Resume advancement` protection.
4. **No regressions:** `npm test`, `npm run lint`, `npm run format:check`, and `npm run check:copy` pass cleanly.

---

## 11. Wave 1 archive & disposition log

The Wave 1 standalone offline prototypes (Rounds 1–28 on local branch `codex/player-experience-council`, commits `0953d946` through `50155a75`) are **archived and retired**. They are preserved in git history under tag `archive/531-wave1` (`50155a75`) for historical provenance only and **must not** be merged into `main` or revived as implementation targets.

- **Archived directories (retired):**
  - `docs/design/player-experience/` (`0953d946`) — first-skill standalone trial
  - `docs/design/agent-builder/` (`56fdccec`) — standalone 11-step builder app
  - `docs/design/mission-readiness/` (`5b23c814`..`50155a75`) — standalone Campaign Home, Fast Play, Ballroom combat board, parallel chat, and local award ledger
- **Superseded Wave 2 offline rehearsals:** `docs/design/onboarding/` (`697ec473`, `b25afd9e`, tagged `archive/531-wave2-prototypes` at `b25afd9e`) — its verified contracts for Creation, Exceptions, Logging, and Mission Readiness & Gear are folded into §§4, 5, and 9 above.
- **What was scraped into this spec:** Zero-gate Play, identity-preserving plan templates, `All skills` + `Restore previous filters`, 12-second End-turn guard, stale-dialog state stamping, sent vs pending Defense states, Discord-voice + Foundry-truth click budgets, differential GC award corrections, UTC month-end downtime recovery math, resumable vitality advancement, and Wave 2's 6-category advisory exception + configurable logging + Gear/loadout/possession contracts.
- **What was retired:** Campaign Home, JSON profile handoff, standalone Agent Builder, parallel chat feed, custom dice engine, 3-zone Ballroom combat board, separate Fast Play shell, practice supply shop, open opposing conflict strategies, local award ledger, and second player calendar.
