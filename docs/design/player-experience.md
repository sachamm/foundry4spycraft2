# Player Experience: the Foundry-first design (plan v3)

This is the consolidated design specification for the Spycraft 2.0 player experience in Foundry VTT v14 (tracking issue #531). It covers the full player journey from joining a world through character creation, mission readiness and gear, everyday play, combat and dramatic conflicts, multi-session return, downtime, XP settlement, and advancement.

It builds directly on:

- [docs/ui-style-guide.md](../ui-style-guide.md) (visual, interaction, accessibility, and vocabulary standards);
- [docs/design/gc-console.md](gc-console.md) (GC Console v18, including Sacha's three principles in §19);
- Issue #531 Round 29 (Foundry-first audit), Sacha's post-Round-29 advisory rule-exception policy, and Wave 2's verified existing-sheet patterns (Rounds 30–37).

Reusable interaction findings and edge cases from the Wave 1 standalone prototypes (Rounds 1–28) have been scraped into this document; Wave 1 itself is retired and archived (see §11). Page numbers refer to the printed Spycraft 2.0 rulebook; all examples are original.

---

## 0. Decisions in brief

1. **Foundry owns documents and surfaces; Spycraft owns rules.** Actors, Items, JournalEntries, Scenes, ChatMessages, Combat, Hotbar, and Permissions stay native Foundry. New Spycraft UI is added only where a rule requires it or a measured obstacle blocks invoking an existing action.
2. **One agent sheet, Play and Edit modes.** Creation, editing, gear, play, and advancement all happen on `SpycraftAgentSheet`. No separate Campaign Home, Agent Builder app, Fast Play shell, parallel chat feed, or second combat board.
3. **Discord for voice, Foundry for truth, no AI at the table.** Verbal narration never has to be transcribed to unlock a roll. Both prepared and improvised (narrated) missions use the same mission record and the same sheet.
4. **Advisory rule exceptions with configurable GC logging.** For an authorized user (`actor.isOwner` or `game.user.isGM`), rule conflicts warn with a Before/After preview and allow deliberate `Proceed` rather than imposing a hard veto. Confirmed exceptions are logged by default, with per-category GC world settings to suppress future log entries without hiding warnings. Foundry permissions remain strictly enforced.
5. **Fewest clicks, zero dead ends.** Common loops stay within 0–2 clicks from the open Play sheet. Interruptions (combat, disconnects, overlapping saves, stale skill filters, multi-agent ambiguity) always offer a clear path back without losing work or acting on the wrong character.

---

## 1. Principles

Ranked. When two conflict, the higher one wins (aligned with [ui-style-guide.md](../ui-style-guide.md) §2 and [gc-console.md](gc-console.md) §19):

1. **The table can override the rules; Foundry still enforces permissions.** Rules compute defaults and warn on conflicts. An Owner or GC can deliberately proceed past a rule warning; an Observer or unassigned user can never mutate an actor or setting.
2. **Narrated play works beside prepared play.** Starting a mission requires no map, briefing handout, or checklist. Prepared handouts, Caliber limits, and structured combat enhance play without gating it.
3. **Fewest clicks on the core loop.** From an open Play sheet: starting play takes 0 clicks; rolling a visible skill takes 1 click; reading a shared briefing takes 1 click; opening Gear and packing suggested gear takes 2 clicks; settling XP from the report card takes 2 clicks.
4. **Resolve on the map and in chat.** Keep sheets for reading state and initiating a character's actions; resolve targets on the canvas and boosts, defenses, rulings, and settlements on their chat cards.
5. **Whose action, what it costs, where it went.** Every control and shortcut makes clear which actor acts, what resource or half-action it spends, and where the result appears. Nothing silently spends a scarce resource or substitutes a different actor.
6. **Novice clarity, expert speed — one model.** Design the default path for a first-time Foundry and Spycraft player; give experienced players Shift-click, `skipRollDialogs`, hotbar macros, and keyboard shortcuts (`Alt+C`, `Alt+E`, `Alt+Enter`) to reach the same actions faster.

---

## 2. Foundry-first boundary & vocabulary

Use the glossary in [ui-style-guide.md](../ui-style-guide.md) §4 and [gc-console.md](gc-console.md) §2 (`mission`, `story scene`, `map`, `Intel Phase`, `season`, `filed`). Never say "scene" alone for a story scene or "campaign" for a season.

| Journey stage | Native Foundry owns | Existing Spycraft on `main` | New / updated Spycraft work (#531) | Retired Wave 1 concept (archived) |
| --- | --- | --- | --- | --- |
| Join & ownership | Actors directory, User Configuration, Ownership levels | `character-ownership.mjs`, `keybindings.mjs` (`Alt+C`) | Temporary owned-agent chooser on multi-agent `Alt+C`; first-session orientation copy | Standalone Campaign Home, Resume launcher |
| Creation & editing | Actor document, Compendium import, embedded Items | `SpycraftAgentSheet` (Play/Edit), `agent-ux.mjs` (`Next setup step`), `save-feedback.mjs` | Optional 16 starting plans on sheet; direct overrides + per-field `Restore`; interrupted-edit resume; field-specific save failure `Review`; advisory exception modal | Separate 11-step Agent Builder app, JSON profile handoff, separate manual editor dialog |
| Briefing & Gear | `JournalEntry` + page permissions, owned `Item`s | `agent-gear.hbs`, `gear-acquisition.mjs`, `gear-approval.mjs`, GC v18 page ownership | Active mission Caliber & swap cue on Gear tab; permitted Briefing link; Charisma flex picks, `Pack suggested`, issued-only `Saved` loadouts, 1-step Gear undo, GPS grant term integrity, progressive Request dialog | Practice shop, second inventory store, required readiness checklist |
| Play & Chat | `ChatMessage`, `Roll`, Hotbar, Keybindings | `dashboard.hbs`, `agent-rail.hbs`, `remembered-choices.mjs`, `request-check.mjs`, `hotbar.mjs` | `All skills` + `Restore previous filters`; clear separate-die cost/boost hint; fix skill macro names; `request-check.mjs` quick-roll + `Alt+Enter` + Rolled state; multi-agent card safety; owner undo on open boosts | Parallel chat feed, custom dice formula engine, separate Fast Play shell |
| Combat & Conflicts | `Combat`, `CombatTracker`, Canvas tokens | `target-response.mjs`, `dashboard.hbs` half-actions, `conflicts.mjs`, `conflict-choice.mjs` | 12-second double-click End-turn guard; stale-dialog state stamping; sent vs pending Defense states; round-start Boost Defense cue; lightweight player conflict status banner + seduction safety note | Custom 3-zone Ballroom combat board, second turn order, open opposing conflict strategies |
| Multi-session, Settlement & Advancement | World persistence, `JournalEntry` mission records | `game-clock.mjs`, `report-card.mjs`, `progression.mjs`, `advancement.mjs`, `downtimeFrom` | Sheet-level pending XP / between-mission cue; unified 3-route level-up handoff + resumable vitality banner; `levelUpReady` aligned with `advancementPlan` + off-window advisory exception; player downtime/season summary | Local award ledger, "Review as", second player calendar, single-slot injury/project tracker |

---

## 3. Joining the table & actor ownership

### 3.1 Entry paths

- **Assigned or sole owned agent:** Open from the Actors directory or press `Alt+C` (`mySheet` in `module/apps/keybindings.mjs`). Opens directly on the sheet (Play mode for ready/prebuilt agents, Edit mode for level-0 or unfinished builds). No Campaign Home, role picker, or readiness gate.
- **No owned agent:** Reuse `actorDirectoryHelp` (`module/apps/character-ownership.mjs`). If the user has `ACTOR_CREATE`, show how to create an Agent; otherwise prompt them to ask the GC to assign one via `New agent for a player` or ownership settings. An `OBSERVER` sheet is read-only and never treated as ownership.
- **Multiple owned agents without `user.character`:** Today `myCharacter()` (`module/apps/keybindings.mjs:1065–1076`) returns `null` and shows a dead-end User Configuration notice. Replace that dead end with a temporary, keyboard-accessible **Choose agent** dialog listing only actors where `actor.isOwner` (name + portrait).
  - Selecting an agent rechecks `actor.isOwner` at activation and opens that sheet for the current action only.
  - Never silently overwrite `game.user.character` (persistent assignment stays in Foundry's User Configuration).
  - Canceling (`Escape` / Cancel) closes the dialog and restores focus.

### 3.2 First-session briefing copy

In adventure/starter player journals (e.g., Operation Glass Wake), place three short orientation lines ahead of optional advice:

1. Open **Actors** and choose your agent (or ask the GC to assign one).
2. Describe what you try; when asked for a check, open **Play**, pick a skill or **All skills**, and read the result in chat.
3. Returning after a disconnect? Check **Play** for any waiting **Check Defense** prompt.

---

## 4. Character creation, onboarding & editing

All creation and editing stay on `SpycraftAgentSheet` in Edit mode (`module/sheets/actor-sheet.mjs`, `module/sheets/agent-ux.mjs`).

### 4.1 Zero-gate entry and optional starting plans

- **Direct entry:** A player may start with a prebuilt/compendium agent (`module/sample-agents.mjs`), a blank agent, or a partially completed build. **Save & play** is always available even when setup choices remain incomplete.
- **Optional 16 starting plans (across 12 base classes):** Offered inside Edit mode as a starting template picker, not a separate wizard.
  - Applying a plan populates class, origin, attributes, skills, training, and feats using the system's existing calculation engine.
  - **Identity preservation:** Borrowing a plan preserves `name`, `codename`, bio, contacts, subplots, physical details, portrait, current action dice, XP, level, kit, wealth, reputation, net worth, and affiliation.
  - Prompt for confirmation only when the draft already has non-identity edits or a previously applied plan.
  - Ensure level-1 Intelligence edits dynamically recalculate the level-1 skill point budget (clear cached `startingIntelligenceModifier` / `progression[0].intelligenceModifier` during level-1 recomputation) and deduplicate `_id` when cloning repeatable feats with distinct choices.
- **Setup guide (`Next setup step`):** Keep `buildSetupGuide` and `buildCreationTrack` (`module/sheets/agent-ux.mjs`).
  - Jumping to a skill field clears `.skill-search`, unchecks `.trained-filter`, opens enclosing `<details>`, focuses, scrolls to center, and selects input text.
  - Show Base → Final labels on derived values and support feat prerequisites, slot checks, and editable follow-up choices (e.g., Talented).
  - On narrow viewports (`<= 850px`), surface the setup cue and remaining count above the main body so it is visible without scrolling past the rail.
  - Experienced players can ignore or skip setup steps at any time.

### 4.2 Direct edits, overrides & per-field restore

- Every calculated value on the sheet can be overridden directly by an authorized user (`Owner` or `GC`) alongside its calculated base.
- Each overridden field exposes a per-field **Restore** action that returns only that field to its calculated value without wiping other deliberate overrides.
- Out-of-rule edits (e.g., attribute outside 8–18, over point-buy budget, over level-1 skill ranks, manual override of derived combat/defense/save totals, negative vitality/wounds/standing) trigger the **advisory exception warning** (§9) rather than blocking the save.

### 4.3 Interruption & save recovery

- **Combat interrupts Edit mode:** Existing combat auto-switch (`actor-sheet.mjs:1692–1701`) opens Play once per combat. Remember the interrupted Edit tab/field in sheet instance state (not durable storage). When the player returns to Edit mode, offer a quiet **Resume \<Section\>** link (e.g., `Resume Skills`), revalidating actor, section, and field before focusing. Never steal focus during a turn.
- **Overlapping save failures (`module/sheets/save-feedback.mjs`):** Replace the generic `"Not saved — edit again to retry"` badge with `"Some changes didn't save · Review"`.
  - Track failed submissions by actor, revision, and affected field keys.
  - A later successful save of a *different* field must not clear an earlier unresolved failure; a newer saved value on the *same* field supersedes it.
  - **Review** lists only known unresolved fields (with attempted vs current values when both are safe to show) and links to the field or section. No automatic replay and no durable browser-storage drafts.

---

## 5. Mission readiness, briefing & gear

Grounded in [gc-console.md](gc-console.md) §4.1, §4.9, §6.6, §6.7, §19.2 and Wave 2's verified Gear slice (`docs/design/onboarding/mission-gear.md`, archived under `archive/531-wave2-prototypes`; see §11).

### 5.1 Briefing & mission context

- **One mission, narrated or prepared:** The GC's active mission record is authoritative. Neither a map, a briefing handout, nor a player acknowledgment is required to start playing.
- **Permitted Briefing shortcut:** When the active mission journal has at least one page where the current user holds `OBSERVER` (or higher) permission via `JournalEntryPage#testUserPermission`, surface a 1-click **Briefing** link on the Play/Gear header to open that page.
  - Recheck page-level permission on render and on activation; invalidate on page, mission, ownership, or user changes.
  - When unshared or narrated-only, hide the button and never leak a private title, hidden count, or `Mission summary` content.
- **Active Caliber visibility on the Gear tab:** Today `templates/actor/agent-gear.hbs` only shows `CurrentMissionCaliber` inside a collapsed planning fold after `allocateMissionReserves` runs. Surface the active mission's name, current **Caliber**, and any **"Caliber rose — gear swap allowed"** status directly at the top of the Gear tab whenever a mission is active.

### 5.2 Gear allowances, Charisma flex & loadouts

- **Click targets (from open Play sheet):**
  - Play with current kit: **0 clicks**, 0 GC actions.
  - Open Gear → **Pack suggested**: **2 clicks**, 0 GC actions.
  - Gear → **Saved** → pack a compatible loadout: **2 clicks**, 0 GC actions.
  - Play → use a pinned item: **1 click**, 0 GC actions.
  - Request personal GPS: **1 click** (+1 optional GC decision; never blocks play).
- **Unified actor item list:** Mission-issued items, personal possessions, and pinned Play shortcuts all live on the actor's native `items` collection — no second inventory store.
- **Pick pools & Charisma flex:** Display the five pick pools (`CHA`, `E`, `G`, `T`, `R`). Personal items cost 0 picks; issued items spend their pick even if over Caliber. `CHA` flexes to cover deficits in `E` (freelance affiliation) or `G`/`T`/`R` (faction affiliation) in deterministic pool order so reordering items never creates spurious warnings.
- **Pack suggested:** Greedily selects catalog items `<= mission Caliber` not already carried that do not worsen any pool's remaining deficit, previewing exact pick costs before packing.
- **Saved loadouts:**
  - **Save loadout** stores **issued items only** (case-insensitive unique names).
  - **Pack loadout** merges only missing items and preserves any already-carried edited or personal versions (`Kept as edited`).
  - **Return issued** removes only non-personal issued items, leaving personal gear and notes intact.
- **1-step Gear undo:** Retain a single-level descriptive undo action (e.g., `Undo packing 3 items`) across tab switches until the next gear mutation; undoing restores the previous issued list while preserving pin toggles made afterward.
- **Progressive Request dialog (`module/apps/gear-acquisition.mjs`):** Hide Political feat, Source, Origin resource, and Agency Site fields in `rollGearAcquisition` unless the agent actually possesses those features, keeping the standard Request check concise.

### 5.3 Caliber drops & Personal GPS approval

- **Lowering Caliber or pick allowances:** When the GC lowers mission Caliber (or an owner lowers sheet pick allowances) below carried gear, check **all affected roster actors**, warn with each actor's affected items and pick impact, and **keep carried items intact** on `Proceed` (never silently strip items).
- **Personal GPS grant workflow (`module/apps/gear-approval.mjs`):**
  - States: `none` → `pending` (player `Request` / `Withdraw`) → `approved` or `denied` (GC `Approve` / `Decline` / `Reopen decision` with confirmation). Also respects existing `ownerApprovals` delegation when enabled.
  - When `approved` and the agent already carries an issued GPS, offer **Make personal** with an exact pick-refund preview (e.g., `refund 1 Electronics pick (0 → 1 left)`), converting the item in place.
  - **Grant term integrity:** A GC grant is bound to the approved item's terms (name, cost, Caliber, pick). Manually editing those terms clears the `GC approved` badge so approval never transfers silently to altered terms.

---

## 6. Everyday play, Fast Play & chat

Everything in Play runs on `templates/actor/play/dashboard.hbs`, `templates/actor/agent-rail.hbs`, and native Foundry `ChatMessage` cards — no separate Fast Play shell or duplicate chat log.

### 6.1 Skills, filters & 1-click rolling

- **Trained and pinned skills + `All skills`:** Keep the Play tab's trained/pinned skill list and add an **All skills** button beside the heading (visible with zero, one, or many entries).
  - Clicking **All skills** switches to the Skills tab, snapshots prior `{ search, trainedOnly }` filters, clears both so untrained/unpinned skills are immediately visible, and focuses **Find a skill**.
  - Offer a 1-click **Restore previous filters** control when prior filters were displaced; ordinary visits to the Skills tab preserve filters as today (`agent-ux.mjs:645–673`).
  - Neither navigating nor searching ever rolls a die. Pinning a skill preserves list scroll position and returns focus to the pin toggle.
- **1-click rolls & `skipRollDialogs`:** Honor the existing `skipRollDialogs` client setting (`module/apps/remembered-choices.mjs:119–134`) and `Shift`-click inversion across skills, saves, attributes, and weapons. Add a subtle, non-intrusive hint on roll dialogs so players discover `Shift`-click and the quick-roll preference.
- **Remembered choices disclosure:** Keep `"N choices carried over from your last roll. [Reset]"` (`remembered-choices.mjs:93–110`) and allow expanding the count into readable choice names and values. `Reset` never rolls.
- **Skill hotbar macros (`module/apps/hotbar.mjs`):** Fix skill macro creation (`hotbar.mjs:36, 68`) to name new macros `"<Actor>: <Skill>"` (matching weapon macros at `hotbar.mjs:94`) instead of `link.textContent.trim()` (which currently bakes live modifiers and error ranges into the macro name). Leave existing user macros intact.

### 6.2 Action dice: boosts, separate rolls & open-card undo

- **Rail clarity (`templates/actor/agent-rail.hbs`):** Keep `Roll a separate die` under `More` on the rail, labeled with its actual cost (`Costs 1 action die`, or alternative pool/extra cost from the same eligibility rules) and the inline cue: `To improve a result, spend the die on its chat card.`
  - Never add a second boost path on the sheet.
  - When no eligible pool can pay, show the reason (and if an authorized user chooses to force a spend below 0, route through §9's advisory exception modal).
- **Chat card boost lifecycle:**
  - Open check cards stay actionable across subsequent rolls until closed by a GC ruling, a story-scene change, or a new session (`Begin session`).
  - Secret and Passive checks hide totals and suppress Boost on the player's card.
  - **Reconciled spend-undo policy (`module/documents/actor/roll-spends.mjs`):** Today `voidCardSpend` is strictly GM-only (`roll-spends.mjs:128`) even though owners can freely edit their action die count on the rail (`actor-sheet.mjs:1494`). Reconcile this by allowing an **actor owner** to undo their own action-die boost on an **open check** (same story scene, same session, before a GC ruling or finalization), recording an exception/audit note if `dice` logging is enabled (§9). Undoing a boost on the owner's own check card (`message.isAuthor`) updates the card directly; undoing a boost spent on another user's card routes through GC relay (`askGC`) because Foundry v14 restricts `ChatMessage` updates to authors and GMs. Once closed (GC ruling, story-scene change, or prior session), voiding remains GC-only.

### 6.3 GC check requests & multi-agent shortcut safety

- **Check request cards (`module/apps/gc/request-check.mjs`):**
  - Link each answer button to both `requestId` and `actorId` (never match by skill name alone).
  - Honor `skipDialog(event)` (Shift-click / `skipRollDialogs`) on the request button.
  - Mark the button with a `Rolled` state once answered by that actor, and integrate pending owned check requests with `Alt+Enter` (`keybindings.mjs`).
- **Multi-owned-agent shortcut guard (`module/apps/keybindings.mjs`):** When `Alt+Enter` or a card shortcut has actionable cards for **more than one** owned actor (ambiguous target), focus and announce the proposed actor and action for confirmation rather than firing blindly. Revalidate message, actor, token, and permissions on confirm; a deleted or changed candidate never silently substitutes another.

---

## 7. Combat & dramatic conflicts

### 7.1 Combat on the native tracker and Play dashboard

Keep Foundry's native `Combat` / `CombatTracker`, canvas tokens, `templates/actor/play/dashboard.hbs`, and `module/apps/target-response.mjs`.

- **Half-action budget & accidental End-turn guard:** Keep the `2` half-action pips and own-turn action gating. If a player clicks **End turn** (`Alt+E`) while unused half actions remain, require a second click within **12 seconds** (relabeled `"Give up N & end turn"`) instead of popping a modal or ending the turn accidentally.
- **Stale-dialog state stamping:** Combat confirmation dialogs capture a turn-state stamp (`[combatId, round, turn, halfActionsLeft, actorId]`). If the combat state changes before confirmation (e.g., GC advances turn or spends an action), refuse the stale submit cleanly with an explanation instead of double-spending.
- **Total Defense & Boost Defense:**
  - Total Defense consumes 2 half actions, optionally includes a 1-half move, and grants `+4` Defense until the start of the actor's next turn (noting expiration on next turn start).
  - Surface a brief round-start cue when `defenseBoostState` (`agent-ux.mjs:459–477`) is still open before the first combatant acts, so players do not miss the p.62 timing window.
- **Defense prompts (`module/apps/target-response.mjs`):**
  - Distinguish **Pending** (`Check Defense`) from **Sent** (`Defense sent`) on both Play's `waitingDefenses` list and the attack card.
  - Off-turn Defense checks cost 0 half actions and 0 dice, reflect active Total Defense, and can be safely re-sent after a reconnect without duplicating log entries.
  - When a player is connected and owns the target, keep the existing handoff (`playerAnswerPending`) so GC `Alt+Enter` does not resolve over them.
- **Narrated vs tracked initiative:** A narrated initiative check posts a normal roll card without mutating the Combat tracker. Tracked initiative must target the specific combatant/token (never blindly invoking `Actor.rollInitiative` across multiple tokens of a base actor).
- **Combat end independence:** Ending combat posts a summary card, expires temporary combat defense, closes unresolved combat prompts, preserves spent action dice, and leaves the active mission, story scene, and map untouched.

### 7.2 Dramatic conflicts

Reuse `module/apps/gc/conflicts.mjs` and `module/apps/conflict-choice.mjs`.

- **Privacy boundary:** Keep GC/opponent Strategies, Advantages, and table rulings private — never expose opposing selections on the player sheet.
- **Player status visibility:** While a dramatic conflict is active for an owned agent, show a compact read-only conflict strip on Play (or linked chat status card) displaying conflict type, current round, visible Lead, and a direct button to reopen the player's own pending Strategy choice (`conflict-choice.mjs`) if dismissed or missed.
- **Consent guardrail:** When a dramatic conflict's type is `seduction`, include a brief, clear table-safety note (`Consenting adults only; dice never decide consent`).

---

## 8. Multi-session return, downtime, settlement & advancement

### 8.1 Session vs mission boundaries

- **Reopening changes nothing:** Closing and rejoining Foundry mid-turn, mid-boost, or mid-conflict preserves all actor, chat, and combat state intact.
- **Begin session (GC):** Owns action-die refresh (checked by default, optional preserve) and marks prior-session roll cards as closed to player boost/undo. Leaves active mission, story scene, map, pending requests, combat turn, and injury clocks intact.
- **Start mission (GC):** Owns mission-boundary downtime recovery (`downtimeFrom`: `1 + elapsed full months` for assigned agents, `elapsed full months` for off-team agents, using UTC month-end clamping) and clears issued gear while preserving personal possessions and notes.
- **Player downtime & season visibility:** Surface active Season / historical year (`yearInForce()`), current `downtimeFrom` healing status, and Liquidation/Burned state in the existing dossier/rail so players have campaign context without adding a second calendar app. Players continue using `game-clock.mjs` for personal/character timers and native Journal/sheet fields for downtime notes.

### 8.2 XP settlement & corrections

- **Authoritative settlement (`report-card.mjs`, #488):** Keep `module/apps/gc/missions/console/wrapup/report-card.mjs` as the settlement path (`[Settle <Agent>'s XP]` → `askGC("missionSettle", ...)`). The player view never independently pays out a mission report.
- **Sheet-level pending XP cue:** Because chat cards scroll away between sessions, show a compact status line near XP on the agent sheet whenever the actor has a confirmed or pending unsettled mission report (matching the actor's mission period; never showing a reopened or ambiguous record as confirmed, and never inferring debt from a low total). Link directly to the report card or settle action; if no GC is online, explain that settlement waits for the GC (or uses delegated approval if enabled).
- **Differential GC award corrections:** When the GC revises an award, update the pending amount if unsettled, or apply only the delta (`next - old`) if already settled — preserving any levels already taken and noting if XP is now below the current level's threshold without stripping levels. Mixed-affiliation teams track standing in each agent's own currency (`netWorth` vs `reputation`).

### 8.3 Unified, resumable advancement

- **Align `levelUpReady` with `advancementPlan`:** Today `actor-sheet.mjs:2163–2164` shows the primary `Level up` button whenever `xp >= xpNext` even during an Active mission, causing a surprise refusal after opening the Class browser.
  - When `advancementPlan` says timing waits for between missions, show a quiet indicator explaining why instead of a primary button.
  - If an authorized user deliberately initiates advancement outside normal timing (e.g., mid-mission, during active combat, missing snapshot, or below XP threshold), route through the **advisory exception warning** (§9) rather than a dead-end refusal.
- **One post-success handoff for all 3 entry routes:** Rail `Level up` (Class browser), `Add level in class` (`agent-classes.hbs:75`), and dragging a class item onto the sheet (`_onDropItem:3068`) must share one post-success route: switch to Edit mode and open the setup checklist for newly earned skill points, feats, interests, and vitality.
- **Resumable vitality & draft state (`progression.mjs:425–444`):** Because `addClassLevel` writes the new Career Level before prompting for vitality, an interruption leaves the level saved with vitality pending.
  - Rebuild a resumable banner from saved progression on sheet open: `Career Level N saved · vitality still needed for level N [Resume advancement]`.
  - `Resume advancement` opens only the pending vitality control and rechecks saved state on activation so a stale button or second co-owner can **never** roll vitality twice or add a second level.
  - Cancellation *before* the level is saved shows no success; committed gains become the editor's new calculated defaults while preserving deliberate manual skill overrides.
  - While in active combat, keep the primary `Level up` rail cue suppressed so it does not compete with turn controls; if an authorized user still initiates advancement from Edit mode during combat, route it through the `level` advisory warning (§9).

---

## 9. Advisory rule exceptions & configurable GC logging

Unifies Wave 2's verified exception contract (`docs/design/onboarding/exceptions.mjs`, archived under `archive/531-wave2-prototypes`; see §11) with Foundry's permission model and existing `module/approvals.mjs` (`flags.spycraft2.approvalAudit`).

### 9.1 Authority invariant

- **Permissions always win:** Only `actor.isOwner` or `game.user.isGM` may edit an actor or proceed past a rule warning. `OBSERVER` and unassigned users remain strictly read-only.
- **Warnings always show:** For authorized users, rule conflicts never hard-block; they present a warning dialog with `Cancel` (keeps draft intact) and `Proceed` (rechecks permission and actor identity, commits, and logs unmuted categories).

### 9.2 Exception categories & GC world settings

Register per-category GC-only world settings (all **enabled by default**):

| Setting key (category) | Covers |
| --- | --- |
| `dice` (Action dice) | Manual edits to current dice, max dice, or die size; boosting below 0 dice; owner undo of an open card boost. *Invariant:* changing max dice never refills or removes current dice. |
| `xp` (Experience points) | Direct manual XP edits outside mission settlement. |
| `level` (Career Level) | Manual level edits or advancement outside normal `advancementPlan` timing (active mission, below XP threshold, non-sequential jump, missing snapshot). |
| `creation` (Character creation) | Out-of-catalog class/talent/specialty; base attributes outside 8–18 or over point-buy budget; level-1 skill ranks out of bounds or over budget. (Deduplicated against last applied state.) |
| `override` (Manual overrides) | Overriding calculated Defense, speed, saves, combat/attack/skill totals, or setting vitality/wounds/standing out of bounds. |
| `gear` (Mission gear & possessions) | Pick-pool deficit increase, over-Caliber mission item, lowering mission Caliber or sheet pick allowances below carried gear, or manual edits to gear terms. |

- **Suppression scope:** Disabling logging for a category suppresses **future log entries only**. Past log entries remain intact, and the warning dialog **always** continues to appear (displaying whether each triggered item `"Will appear in exception log"` or `"Excluded from exception log"`).

### 9.3 Exception log storage, tamper protection & visibility

- **Storage & Owner write path:** Store append-only entries on the actor's own flag (`flags.spycraft2.exceptionLog`, mirroring `flags.spycraft2.approvalAudit` in `module/approvals.mjs:63–142`) with shape `{ actorId, actorName, userId, userName, role: "GC" | "Owner", at, category, label, before, after, reason }`. Writing in the same `actor.update` lets an authorized `Owner` record confirmed exceptions even when no GC is connected (non-GM users cannot write `scope: "world"` settings in Foundry v14).
- **Tamper protection:** Mirror `module/approvals.mjs:122–130` in `preUpdateActor` so non-GM owners can only append new entries via the exception commit path and cannot edit or delete existing log entries.
- **Visibility & surfaces:** GCs inspect an aggregated cross-actor exception log (newest-first, disambiguating same-name actors by stable `actorId`, filterable by `"Current agent only"` strictly on `actorId`) from the GC Console / settings log view. An actor's `Owner` may view (read-only) their own actor's exception history inside a closed-by-default Look-up disclosure on the sheet; `OBSERVER` and unassigned users see no exception log.
- **Keyboard review focus:** Initial warning modal focus lands on the scrollable review region (`role="region"`, `tabindex="0"`) so keyboard and screen-reader users inspect all items before pressing `Proceed` or `Cancel`.

---

## 10. Implementation workstreams & acceptance checks

Each slice can be tracked as its own focused PR against `main` without blocking the others:

| Workstream | Scope & primary `main` files |
| --- | --- |
| **P1 · Advisory exceptions & logging** | Unified 6-category warning/Proceed modal, GC world settings, actor-ID-filtered log (`module/approvals.mjs`, `module/settings.mjs`, `module/sheets/actor-sheet.mjs`). |
| **P2 · Join, setup & recovery** | Multi-agent `Alt+C` chooser (`keybindings.mjs`), 16 starting plans + identity preservation + per-field `Restore` (`agent-ux.mjs`, `actor-sheet.mjs`), interrupted-edit resume, field-level `save-feedback.mjs` Review. |
| **P3 · Mission readiness & Gear** | Active mission Caliber/swap header & permitted Briefing link (`agent-gear.hbs`), Charisma flex picks, `Pack suggested`, issued-only `Saved` loadouts, 1-step Gear undo, progressive `gear-acquisition.mjs`, GPS grant term integrity & pick-refund conversion (`gear-approval.mjs`). |
| **P4 · Play, Chat & Shortcuts** | `All skills` + `Restore previous filters` (`dashboard.hbs`, `agent-ux.mjs`), rail separate-die cost/boost hint (`agent-rail.hbs`), skill macro naming fix (`hotbar.mjs`), `request-check.mjs` quick-roll/`Alt+Enter`/Rolled state, multi-agent `Alt+Enter` confirmation (`keybindings.mjs`), owner undo on open boosts (`roll-spends.mjs`). |
| **P5 · Combat & Conflicts** | 12s double-click End-turn guard, stale-dialog state stamping, sent vs pending Defense states (`target-response.mjs`), round-start Boost Defense cue, player dramatic conflict status strip & seduction safety note (`conflicts.mjs`, `conflict-choice.mjs`). |
| **P6 · Settlement, Downtime & Advancement** | Sheet-level pending XP cue (`report-card.mjs`, `agent-classes.hbs`), aligned `levelUpReady` + off-window advisory exception (`advancement.mjs`, `actor-sheet.mjs`), unified 3-route level-up handoff & resumable vitality banner (`progression.mjs`), player downtime/season summary. |

### Live Foundry acceptance gates (required before closing #531)

All #531 council scores to date (Rounds 1–37) were simulated reviews of single-tab offline HTML rehearsals. Implementation PRs must verify in **live Foundry v14** across separate GC and Player clients:

1. **Permissions & privacy:** Owner vs Observer vs Unassigned actor access; Journal page permission revocation hiding Briefing immediately; private GC conflict Strategies never reaching player clients.
2. **Click budgets & keyboard/mobile:** Verify 0/1/2-click core paths, keyboard-only navigation (`Tab`, `Escape`, `Alt+C`, `Alt+E`, `Alt+Enter`), visible focus, light and dark themes, and `1280×720` / `1366×768` + narrow sheet widths without horizontal overflow.
3. **Concurrency & reconnect:** Overlapping saves, multi-agent hotbar/chat interleaving, reconnect with pending Defense/GPS requests, and co-owner stale `Resume advancement` protection.
4. **No regressions:** `npm test`, `npm run lint`, `npm run format:check`, and `npm run check:copy` pass cleanly.

---

## 11. Wave 1 archive & disposition log

The Wave 1 standalone offline prototypes (Rounds 1–28 on local branch `codex/player-experience-council`, commits `0953d946` through `50155a75`) are **archived and retired**. They are preserved in git history under tag `archive/531-wave1` (`50155a75`) for historical provenance only and **must not** be merged into `main` or revived as implementation targets.

- **Archived directories (retired):**
  - `docs/design/player-experience/` (`0953d946`) — first-skill standalone trial
  - `docs/design/agent-builder/` (`56fdccec`) — standalone 11-step builder app
  - `docs/design/mission-readiness/` (`5b23c814`..`50155a75`) — standalone Campaign Home, Fast Play, Ballroom combat board, parallel chat, and local award ledger
- **Superseded Wave 2 offline rehearsals:** `docs/design/onboarding/` (`697ec473`, `b25afd9e`, tagged `archive/531-wave2-prototypes` at `b25afd9e`) — its verified contracts for Creation, Exceptions, Logging, and Mission Readiness & Gear are fully captured in §§4, 5, and 9 above.
- **What was scraped into this spec:** Zero-gate Play, identity-preserving plan templates, `All skills` + `Restore previous filters`, 12-second End-turn guard, stale-dialog state stamping, sent vs pending Defense states, Discord-voice + Foundry-truth click budgets, differential GC award corrections, UTC month-end downtime recovery math, resumable vitality advancement, and Wave 2's 6-category advisory exception + configurable logging + Gear/loadout/GPS contracts.
- **What was retired:** Campaign Home, JSON profile handoff, standalone Agent Builder, parallel chat feed, custom dice engine, 3-zone Ballroom combat board, separate Fast Play shell, practice supply shop, open opposing conflict strategies, local award ledger, and second player calendar.
