# Architecture

A short map of the code for someone about to change it. The README's Layout table says what each folder holds;
this page says how the folders depend on each other and where a new ability goes.

## Layers

From the bottom up. A layer may import from the layers below it.

| Layer | Folder | What belongs here | May not |
| --- | --- | --- | --- |
| Rules | `module/rules/` | Pure functions over plain data: the engine, plans for each ability, generated tables | Import from any other layer, open a dialog, post chat, show a notice |
| Data | `module/data/` | Data models and the shapes of stored records | Import apps or sheets |
| Services | `module/services/` | Machinery with no interface: resource transactions and locks, usage periods, GC dice, chat lookups, sheet refresh | Import documents or sheets |
| Documents | `module/documents/` | The Actor and Item classes; Actor methods are split by workflow in `actor/` | Import sheets |
| Rolls | `module/rolls/` | The roll pipeline's contributor index, chat buttons and dialog layouts | Import sheets |
| Apps | `module/apps/` | One file per ability or action (dialog, chat buttons, the steps that spend and record a use), the GC Console, browser, clock | |
| Sheets | `module/sheets/` | ApplicationV2 sheets and their helpers | |

Some imports still point upward (documents and rolls into apps). `tools/test-module-graph.mjs` counts them per pair
of layers and fails if a count grows, so the direction can only improve. Lower a limit there when you remove one.

## How an agent's numbers are derived

`computeAgent` in `module/rules/engine.mjs` runs fifteen steps in order over one `state` object. Each step function
starts by naming what it reads from earlier steps and ends by handing on what later steps need. Feat prerequisites
can depend on derived numbers, so the last step runs the whole pass again until the set of qualifying feats settles.

`tools/test-engine-golden.mjs` fingerprints every derived property of the sample agents. Run it before and after a
change to the engine: a refactor must leave it green, and a rules change should move only the properties you meant
to move. Rewrite the fingerprints with `UPDATE_GOLDEN=1 node --test tools/test-engine-golden.mjs`.

For measuring and locating slow paths across the rules engine, sheets, hook cascades, browser rendering and local
Foundry v14 scenarios, see [the performance benchmarking plan](performance-benchmarking.md).

## Adding an ability or action

1. **Rules.** Put the plan (what it costs, when it applies, what it changes) in a module under `module/rules/`,
   with a test. No Foundry calls here.
2. **Workflow.** Add `module/apps/<ability>.mjs` for the dialog, the chat card and the steps that spend the use.
   - A limited-use ability goes through `useLimitedAbility`. Inside its callback, stop a step with `refuseStep()`
     or `decline()` (both return `null`, which hands the use back). Never `return ui.notifications.warn(...)`;
     lint rejects it.
   - An option dialog is a `formDialog({ title, intro, fields })` from `module/apps/dialog-kit.mjs`.
   - A final attack with a per-round or per-combat counter can use `limitedFinalAttack` in
     `module/apps/final-attack.mjs`.
   - Changes to counters, dice or damage run inside a resource transaction (`module/services/transactions.mjs`).
3. **Roll pipeline.** If the ability adds a term to a roll, register a contributor and import the module from
   `module/rolls/index.mjs`, which is the one list of feature modules.
4. **Sheet action.** Add the action name to the right list in `module/sheets/actor-sheet.mjs`: `actorMethods(...)`
   for a method on the Actor, `actorWorkflows({...})` for a function that takes the actor.
5. **Button.** Add the `<button data-action="…">` to the template. `tools/test-templates.mjs` fails if a template
   button has no registered action. A feat's button on the Feats tab comes from the table in
   `module/sheets/feat-actions.mjs`, keyed by the feat's rule name.
6. **Text.** User-visible text in JavaScript uses the `loc` tag; run `npm run strings` afterwards. Follow
   `docs/ui-style-guide.md` for wording and layout, and `AGENTS.md` for what may not be copied from the rulebook.

## Rules of thumb

- Decide behaviour from ids and rule names (`ruleName(item)`, `check.id`), never from a displayed name: display
  names are translated in place when a language loads, and a player can rename an item on its sheet. Every
  compendium item carries its rule name in `flags.spycraft2.ruleName`; when you hand an item to the rules as plain
  data, build the row with `ruleItem(item)` or copy `ruleName(item)` into it, so the rules can still find it.
- Read a setting that may not be registered yet with `readSetting(key, fallback)` from `module/settings.mjs`, and
  pass the setting's registered default as the fallback.
- After a world-wide change, reset every affected actor and redraw with `renderOpenSheet(actor)`; skip the redraw of
  a closed sheet, never the reset.
- Rich text written by users is wrapped in `.sc2-prose` so the sheet's heading and table styles do not apply to it.
- Layout tests load the stylesheets with `systemCss()` from `tools/lib/system-css.mjs`, the same set and order a
  world loads.

## Stored records worth knowing

- **`item.system.acquiredAtLevel`** (feats, and other items taken at a level): the career level the item was taken at.
  It decides which level's prerequisites apply and which skill pairs a feat links. `0` means the level was never
  recorded, and the engine treats it as level 1 (`engine.mjs`, `acquiredAtLevel || 1`).
- **`system.progression[n].expertEntry`**: the expert class's prerequisite result as it stood when the character
  entered the class (`{ ok, unmet }`). The engine trusts it over a fresh check, so a later drop in a score does not
  undo an entry that was legal. With no stored result the current level is checked, and the warning says the entry is
  unknown.
- **Action dice and the result cap** (p.88): `resolveSkillResult` in `module/rules/checks.mjs` caps the die result
  first and then adds the action dice, so a boost always raises a capped result. There is no setting for the other
  reading.
- **Records kept on chat messages.** Several one-off states live only on the card that made them: an attack's
  resolution and the damage-applied marks, earned opportunities such as a counter-Trip or a critical Trip's final
  attack, "once per trigger" guards (B-187) and the pending GC relay asks. Clearing the chat log discards them: an
  earned opportunity is lost, a guard can be used again, and Undo notes for those cards stop working. Actor and
  mission records (resources, XP, the mission record, usage periods) are not affected.

## Architectural decisions

- **Keep soft `RecordField` validation for dynamic workflow records rather than hard `SchemaField` rejection** (W10, `#246`).
  Every Actor and Item data model already has zero untyped `ObjectField`s (enforced by `tools/test-record-shapes.mjs`
  and verified against Foundry v14 by `npm run check:schemas`). Dynamic workflow records use `RecordField`
  (`module/data/record-field.mjs`) backed by `RECORD_SHAPES` (`module/data/record-shapes.mjs`), which logs mismatches
  once per session in production without invalidating historical actors on world load, and supports strict developer
  validation via `CONFIG.debug.spycraft2Records = true`. Any future tightening of an individual record into a strict
  `SchemaField` must be paired with `migrateData` and tested one record at a time against an isolated played-world
  snapshot.
- **No sheet redraws itself after a usage-period or damage-track reset** (W16, `#247`).
  Advancing a scene, mission or round writes only the `spycraft2.usagePeriods` world setting. Its `onChange`
  (`refreshUsagePeriodActors()` in `module/services/periods.mjs`) runs on every client, resets each actor's derived
  data and redraws the sheets already open through `renderOpenSheet` (`module/services/refresh.mjs`), which skips
  closed sheets without building one. The sheet's own Reset buttons therefore leave the redraw to that change, and
  resetting an NPC's damage track leaves it to the actor update. `tools/test-refresh.mjs` checks both.
- **Roll dialogs are drawn from `.hbs` templates, with rule modules' pieces placed in slots** (HBS-05 part 3, `#248`).
  Sacha chose on 2026-12-09 to move the roll dialogs to templates. A dialog's own fields live in
  `templates/rolls/<dialog>-options.hbs`, compiled once at init (`module/rolls/dialog-templates.mjs`), and its base
  contributor registers a `layout` that renders the template. Rule modules still add pieces through `rollPipeline`
  `dialog` contributors with an `at` position; the template prints them with `{{sc2slot from to}}`, so no rule module
  edits a shared template. Node tests compile the same files (`tools/lib/setup-roll-dialogs.mjs`, loaded by
  `npm test`). Every roll dialog is templated: save, Knowledge, damage, follow-up, attack, ranged attack and skill.
- **Keep explicit theme selectors and unlayered CSS rather than `light-dark()` or `@layer`** (C5, C7, `#245`).
  `styles/tokens.css` defines light tokens on the system roots and dark overrides via explicit `.theme-dark` /
  `.theme-light` selectors so mixed-theme Foundry setups (such as a dark UI hosting a light popped-out chat log, or
  nested `.theme-light .theme-dark` cards, tooltips and movement labels) follow the nearest themed surface. Although
  Foundry sets `color-scheme` on `.themed.theme-dark`/`.themed.theme-light` and `.application`, bare nested theme
  classes and standalone surfaces do not guarantee a matching `color-scheme`, making `light-dark()` fragile in
  mixed-theme setups with no user-visible benefit. Likewise, Foundry v14 core CSS already declares ordered layers
  (`reset, variables, elements, blocks, applications, compatibility, layouts, system, modules, exceptions`), with
  `system` after normal core layers; moving Spycraft's rules into `@layer system` would still place them below
  `modules`, `exceptions`, and any unlayered third-party module or custom styles in the cascade, risking override
  regressions across `.application`, `.window-content` and `.chat-message` with no user-visible gain.
- **Per-actor item locks remain the default (`spycraft2.lockMode = "items"`)** (JS-04 part 3, W1, `#244`).
  `module/rules/gm-locks.mjs` offers `"gm"` (GC-arbitrated in-memory locking via `CONFIG.queries`) as an opt-in world
  setting, but `"items"` stays the default because the arbitrated `lockTable` lives in one client's memory. When no
  active GM is connected, `gmLockingActive()` is `false` and transactions fall back immediately to per-actor document
  locks (`requestLock()` also returns immediately). However, when a connected active GM stops responding or answers
  slowly, callers wait up to `QUERY_TIMEOUT_MS` before falling back (followed by shorter `PROBE_TIMEOUT_MS` probes
  during `UNREACHABLE_MEMORY_MS`), leaving a window where a slow GC response can race with a fallback document lock.
  In addition, because each client holds its own in-memory table, split-state risk arises if the same active GM is
  signed in across multiple browsers or active-GM authority changes mid-action. Per-actor item locks persist on the
  character document, work without an active GM, avoid separate client lock tables, and are covered by
  `registerLockRecovery`.
- **Agent sheet tabs sit at the 28px compact floor** (CSS-14 half, `#249`).
  The five top-level agent tabs (Play, Skills, Gear, Abilities, Dossier) use `--sc2-control-compact` (28px) with 13px
  (`--sc2-text-s`) text, and the tab bar has no padding of its own (`styles/sheet-agent.css`), so the bar returns about
  10px to the tab body. 28px is the style guide's floor for in-row controls (5.5) and above the 24px WCAG 2.2 AA
  minimum, so the B-089 target sizes hold. Other sheets keep the shared 40px tabs in `styles/components.css`.
  `tools/tests/agent-ux.spec.mjs` checks the height stays from 28px to under 31px and the text at 13px.
