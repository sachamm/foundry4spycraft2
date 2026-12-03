# Backlog

One list of everything still to do. It was consolidated on 2026-11-24 from every review and to-do note that existed
then, and it replaces the audit tables that used to be section 10 of the [UI style guide](ui-style-guide.md) and the
old `docs/remaining-work.md`. Add new work here; delete a row when it lands.

## How to read it

- **Priority.** P0: the system gives a wrong result, loses data or pays twice. P1: major friction or a misleading
  screen in a common action. P2: polish, consistency and hygiene.
- **Effort.** S: hours. M: a day or two. L: several days, or it touches stored data.
- **Evidence.** `live`: seen in a running Foundry 14.370 world on 2026-11-24. `code`: read from the code, not seen
  running. `earlier`: from an earlier review and re-checked against the code on 2026-11-24. Anything marked
  *GC to confirm* is a rules question that needs the book; page numbers are printed pages.
- **Sources.** The ids point at the report that has the detail, the steps and the file names:

| Prefix | Report |
| --- | --- |
| `DES-`, `NGC-`, `XGC-`, `UX-` | GC-side live council, 2026-11-24: designer, novice GC, expert GC, UI/UX expert |
| `CX-D`, `CX-N`, `CX-E`, `CX-U` | Parallel ChatGPT Codex council, 2026-11-24 (rendered from the layout harness and read from code; no Foundry server) |
| `CM-`, `CC-`, `CU-` | Second GC-side code council, 2026-11-24: mission and NPCs, combat, console and undo |
| `CX2-D`, `CX2-N`, `CX2-E`, `CX2-U` | Second ChatGPT Codex council, 2026-11-24 (same method as the first) |
| `NG2-`, `XG2-`, `DS2-`, `UX2-` | Second GC-side live council, 2026-11-25, on test build 0.8.0.3: novice GC, expert GC, designer, UI/UX expert |
| `LR-` | Live review, 2026-11-22, row number in its summary |
| `SGI-` | The five inputs to the style guide, 2026-11-23 (`expert-gc`, `novice-gc`, `novice-player`, `rules-expert`, `seasoned-player`) |
| `JS-`, `HBS-`, `CSS-`, `WEB-`, `R-`, `J`, `H`, `C`, `W` + number | Code council, 2026-11-23 (the single letters are findings carried from the first code council) |
| `SG-` | A row of the style guide's former section 10 audit, with its old id (`SG-G2` was `G2`) |
| `RW-` | The old `remaining-work.md` (now [archive/build-notes-2026-11.md](archive/build-notes-2026-11.md)), by line |
| `DS6-`, `NP6-`, `FV6-`, `UX6-`, `XG6-`, `XP6-`, `D6-`, `N6-`, `E6-`, `G6-`, `U6-` (and the same with 7) | Live UI/UX council rounds 6 and 7, 2026-11-28 (`council-live-2026-11-28/round-6/`, `round-7/`), and its ChatGPT shadow council (the single-letter ids) |
| `DS26-`, `NP26-`, `FV26-`, `UX26-`, `XG26-`, `XP26-` (and the same with 27), `D26-` to `U27-` | Live UI/UX council rounds 26 and 27, 2026-11-29 and 2026-11-30 (`council-live-2026-11-28/round-26/`, `round-27/`), and its ChatGPT shadow council (the single-letter ids). The loop stopped after round 27 with the live mean at 93.0 and the shadow council at 89.2 |
| `DS28-`, `NP28-`, `FV28-`, `UX28-`, `XG28-`, `XP28-`, `D28-` to `U28-` | Live UI/UX council round 28, 2026-11-30 (`council-live-2026-11-28/round-28/`), and its ChatGPT shadow council |
| `DS29-`, `NP29-`, `FV29-`, `UX29-`, `XG29-`, `XP29-`, `D29-` to `U29-` | Live UI/UX council round 29, 2026-12-01 (`council-live-2026-11-28/round-29/`), and its ChatGPT shadow council |
| `DS30-`, `NP30-`, `FV30-`, `UX30-`, `XG30-`, `XP30-`, `D30-` to `U30-` | Live UI/UX council round 30, 2026-12-01 (`council-live-2026-11-28/round-30/`), and its ChatGPT shadow council |
| `DS31-`, `NP31-`, `FV31-`, `UX31-`, `XG31-`, `XP31-`, `D31-` to `U31-` | Live UI/UX council round 31, 2026-12-01 (`council-live-2026-11-28/round-31/`), and its ChatGPT shadow council |
| `DS32-`, `NP32-`, `FV32-`, `UX32-`, `XG32-`, `XP32-`, `D32-` to `U32-` | Live UI/UX council round 32, 2026-12-01 (`council-live-2026-11-28/round-32/`), and its ChatGPT shadow council |
| `DS33-`, `NP33-`, `FV33-`, `UX33-`, `XG33-`, `XP33-`, `D33-` to `U33-` | Live UI/UX council round 33, 2026-12-01 (`council-live-2026-11-28/round-33/`), and its ChatGPT shadow council |

The reports are kept outside the repository, in the project's `reviews/` folder (`council-ui-2026-11-27/`, `council-gc-2026-11-24/`, `council-gc-2026-11-24b/`,
`live-2026-11-22/`, `styleguide-2026-11-23/`, `council-2026-11-23/`, `council-2026-11/`).

## Where it stands

A second pass the same day went back through the 43 parked rows: six became Done (B-050, B-258, B-261, B-265, B-266, B-269), one Dropped (B-213), and B-191 and B-156 were partly built. The rest stay parked because they need a design from Sacha, a running world, artwork, or a measurement; each note says which.

On 2026-11-28 every row was worked through: checked against the code, then built, dropped or parked. The tables
below are empty and take new work. What happened to each old row is in
[Closed on 2026-11-28, with notes](#closed-on-2026-11-28-with-notes). A row marked Parked there is still a true
statement about the system and says what would reopen it; bring one back into a table when its time comes. What is
owed now is the [live checks](#live-checks-owed) and the [open decisions](#decisions-the-reviewers-left-open).

## P0: wrong results, lost data, double payment

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

## P1: running the game

### Rules-reference tooltips

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |
| B-409 | Add verified printed Spycraft 2.0 rulebook page references to tooltips wherever they help players or the GC look up a rule (including skills, feats, class abilities, combat actions, conditions and gear rules). Use consistent p./pp. formatting; omit references for purely interface-related help and do not guess page numbers. Keep tooltip summaries original. | Sacha, 2026-12-02 | M | request |

### Combat from the console

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |
| B-322 | An unconscious NPC's turn is offered as normal: two half actions, and Alt+1 opens its attack. Mark it as unable to act and offer to skip | XG26-04 | S | live |
| B-323 | The sheet's damage reduction line and the reduction applied disagree, and the receipt gives no figures; show one source with the feat's or temporary share | XG26-03 | S | live |
| B-324 | A jam or dropped weapon from a critical miss is text only: the weapon stays usable and its row shows nothing | XG16-07, XP25-08 | M | live |
| B-325 | Cover Fire accepts a target in melee (p.356), lists allies, and rolls the player's Will save on the GC's client | XG21-06, XG19-04, XG17-04 | M | live |
| B-327 | The core tracker's Next Turn skips the unresolved-attack check the Console's button makes | FV26-06 | S | code |
| B-328 | Alt+Enter: the GC cannot reach a player's waiting card on an NPC's turn, a declined critical is offered again in place of Roll damage, and the second press can take an older card over the newest waiting save | UX26-03, UX26-04, XG27-03 | S | live |
| B-329 | A player's damage card has no one-press Apply after a critical or a cover review, and a bare "Not done." follows a save that applied | XG25-03, XG26-08, XG25-02 | S | live |
| B-330 | The fatigued Count loss each round (p.326) is not queued, though wound loss is | XP27-08 | S | live |
| B-331 | After a miss is boosted to meet the Defense, the card keeps the miss line and its margin, and the error banner returns after a recorded decline | XP27-09 | S | live |
| B-332 | A token move in combat spends no half action | NP9-03 | M | live |
| B-333 | Inferred misses on standalone damage cards should use the combat recorded on the roll cards; the CQB distance prefill should measure the current token | N26-01, E26-01, E27-01 | S | code |
| B-271 | Firing into or out of melee (p.328) is never applied, even when the map line says adjacent | XG6-05 | M | live |
| B-272 | Called Shot armor grade is the player's pick and nothing checks it against the target's armor | XG6-01 | S | live |
| B-273 | Count shifts with no GC online are not queued: the Called Shot button says why and waits, a timed-out request is declined silently, and a button from an earlier round is offered again and refuses instead of naming the expired trigger | XP6-03, XP7-02, XG5-03, N8-02, G8-03 | S | live |
| B-274 | Boost Defense refuses after its dialog closes; the check needs a documents-to-apps import the module graph forbids, so it wants a validate option routed through an existing import | earlier pass notes | S | code |
| B-275 | An NPC's critical miss defaults the payer to GC dice, while players pay to activate an opponent's error (p.62); the cost field shows 1 after Jam | XG6-06 | S | live |
| B-276 | Aim is not cleared when an action pip is given back, and Quick Attack does not re-check it | E6-01 | S | code |
| B-277 | Autofire, Burst and Strafe sit under Fire action while Attack action still reads Single-Shot | XP6-04 | S | live |
| B-278 | Fight-start GC dice set-up takes token ownership as attendance | G6-01 | S | code |
| B-281 | A player's request to the GC loses its waiting state after a reload; a repeat Resolve stacks a second Cover struck dialog on the GC | FV1-10, FV7-02 | S | live |
| B-282 | A Trained Only weapon is offered untrained; Roll does nothing and the line cites the wrong page | XP7-05 | S | live |
| B-286 | The surplus-feat step lands on Browse feats rather than the feat to remove | UX8-03 | S | live |
| B-287 | A player's token drag or arrow move can be dropped with no GC online and no message | NP8-07 | M | live |
| B-288 | A GC or player who joins after a card is posted gets no waiting-card notice | DS8-05 | S | live |
| B-289 | An Enter scheduled from a select still presses Roll after Cancel closes the dialog | U8-02 | S | code |
| B-290 | Aim always uses the first equipped weapon; Aim per weapon row, and the attack dialog should preselect the aimed target | XP8-04, XP7-09 | M | live |
| B-291 | Spending an action die after Resolve turns the card back to unresolved instead of resolving it again | NP8-05 | S | live |
| B-292 | The rail's DR summary leaves out ranged and hurled DR; Players present has no tooltip | XG8-05, XG8-09 | XS | live |
| B-294 | A burst at a target behind cover: the shot label stays at shot 1, Count the shots asks for Defense again, and Damage the cover first refuses until every shot is rolled | XG9-06, XP9-03 | M | live |
| B-295 | When a readied action goes off, the Console stays on the acting combatant instead of the readied one | XG9-07 | S | live |
| B-296 | A feat taken before its prerequisite keeps its blocking error after the skill reaches the rank | XP9-05 | S | code |
| B-297 | A gear item with no pick marked still lets Gear show done and Ready to play light | XP9-06, NP2-07 | S | live |
| B-298 | Stepper tiles change height as badges come and go, moving the tabs under the pointer | DS9-04 | XS | live |
| B-299 | A batch damage apply relayed to the GC reports one outcome; partial and failed targets need their own | G9-02 | M | code |
| B-300 | The level-up class browser focuses search and no longer lists the owned class first | XG6-16 | S | live |
| B-304 | Electrical and other typed damage on a standard NPC rolls no Damage save | XG10-06 | M | live |
| B-306 | Players have no Delay or Ready on the sheet; both live only in the GC Console | FV10-05 | M | live |
| B-307 | A failed Cover Fire save records no –4 and offers no final-attack step; both are only text on the card | XG17-04 | M | live |
| B-309 | The Console's per-card Apply button gives no amount or toast, and moves the fixed buttons down a row | DS17-02, DS17-07 | S | live |
| B-310 | An NPC with Autofire Basics pays a full action for Cover Fire from the Console, with no half-action question | XG16-01 | S | live |
| B-312 | A player's hit with no GC online leaves an NPC flat-footed, with nothing queued for when a GC joins | XP18-01 | S | live |
| B-313 | The Cover Fire card gives the GC no button for the opponent's Will save, and the Console shows no pending save | XP18-03 | S | live |
| B-314 | Cover Fire checks range against the attack's first target, offers the shooter's allies, and keeps opponents already in melee | E19-01, XG19-04, XP19-03 | M | live |
| B-315 | The Console's next-step line says no card waits while the newest card's main step is Activate critical miss | FV19-04 | S | live |
| B-316 | Map nameplates carry no token number, so "Guard #2" in a list cannot be matched to a token on the map | UX19-04 | S | live |
| B-317 | The critical-miss dialog preselects the GC as payer and shows the critical-hit damage box on a miss | FV18-06, XG18-04 | S | live |
| B-318 | A player's damage card offers no one-press Apply when the attack's target is out of their sight, even with a GC online; the damage report would also need to stop naming that target | XG19-06 | M | live |
| B-319 | Autofire with one counted hit offers damage cards for every shot, none with Apply, and the cover step refuses until all are rolled | XP20-01 | M | live |
| B-320 | A player's critical activation goes through on the player's own GC-agreement tick instead of a request to the GC | XG20-01, XG19-02 | M | live |
| B-321 | The mob dialog previews pairings for members beyond Reach and offers a filled Roll that rolls nothing | DS20-04 | S | live |
| B-284 | Focus return after dialogs is in place (focus-return.mjs); a deleted row should hand focus to the next row, and a wealth box loses focus after an arrow key | UX1-27, UX5-04, UX6-08 | S | live |
| B-285 | Check Defense never says hit or miss against the roll, and shows the rules at length | UX1-24, UX7-11 | S | live |

### Console structure and stability

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

### Safety: confirm, undo, feedback

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

### Dialogs opened from the console

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

### Mission and campaign

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

### NPCs

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

### Chat cards the GC works

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

### Accessibility and input

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

## P1: player side, carried from earlier reviews

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |
| B-413 | Audit the Gear browser and compendia for missing Common Items (player reports that Flashlight cannot be found). Ensure all identifiable Common Items from the rules and existing NPC/sample-agent common-item catalogues are available to PCs as searchable, selectable gear records. Consolidate duplicates, preserve period availability and source references, support ordinary custom Common Items where the rules permit, and verify that selecting them consumes the Common Item allowance rather than a Caliber I–V pick or Personal Possession. Add catalogue completeness and acquisition regression tests. | Sacha, 2026-12-02 | M | player report |
| B-414 | Add an explicit Common Items option to the Gear browser's Caliber filter, alongside the existing options. It must show Common Items only (not every Caliber 0 or unclassified record), work with search, category and era filters, and allow the user to clear the selection. Test filtering and acquisition, including Flashlight. | Sacha, 2026-12-02 | S | request |
| B-412 | Imported skill focuses can count toward the pick total without appearing selected in Training: an imported `Northern America (incl. Greenland)` does not match the canonical `Northern America (including Greenland)`, so Cultures shows 2/2 with only Western Europe checked. Normalize known aliases consistently on import, derivation and selection; deduplicate canonical names, preserve unknown entries for explicit review rather than silently charging or discarding them, and ensure pick totals, skill effects and checkboxes agree. Audit other focus groups for the same mismatch. Add regression tests covering this spelling variant, duplicates, unknown names and re-import. | Sacha, 2026-12-02 | M | code |
| B-411 | Audit every limited-use ability (class abilities, origin abilities, feats, NPC abilities and other limited-use benefits) against its rulebook usage limits and ensure each has a persistent record of uses, an accessible way to spend or manually record and correct a use, and replenishment at the correct trigger (round, scene, session, mission, day, or other rule-specific condition). Reuse the shared use-counter and usage-period machinery; automatically record successful automated uses and reset on authoritative period changes where possible, and provide manual controls for table-adjudicated uses or resets. Respect shared pools, variable limits, character-specific conditions and non-replenishing uses; show remaining uses and reset conditions, prevent double spending/resetting, preserve state across reloads, and test use, undo/correction and reset behavior for PC and NPC owners as applicable. This is a functional coverage audit, distinct from B-146's parked counter-format cleanup. | Sacha, 2026-12-02 | L | request |
| B-410 | Add a GC-configurable world setting to let PC owners tick approval checkboxes on their own characters and items (including Possession approval), without requiring the GC to click. Audit other GC-only approval checkboxes for the same treatment where appropriate; enforce the setting in both UI and document validation, record who approved, and keep existing GC-only behavior when disabled. Do not grant GC privileges or access to unowned documents. Distinguish this from Trust the table (dialog declarations) and automatic relay approval. | Sacha, 2026-12-02 | M | request |
| B-334 | A feat with a choice (a weapon focus) is not asked when added, accepts a proficiency the agent lacks, and its setup step points behind the open browser | NP27-01, NP27-02 | S | live |
| B-335 | The critical hit dialog shows the critical-miss section and presets for the wrong target kind, does not state the die cost, and is offered at 0 dice | NP27-06, XP26-04, XP26-07 | M | live |
| B-336 | The sheet gives no cue for Roll Initiative, an attack on the agent or damage taken; the Roll button and card face do not show the net modifier or the Defense faced | NP27-04, NP22-09, NP24-04, NP20-07 | M | live |
| B-337 | Unmarked gear still reads Ready to play, while a marked Possession waiting on GC approval reads as a build warning the player cannot clear | XP27-01, XP23-02 | M | live |
| B-338 | Outcomes are not spoken: attack totals with hit or miss, damage, prone, Ready to play, your turn and a waiting Defense on join, browser result counts | UX22-03, UX22-05, UX21-05, UX21-01, UX26-09, UX27-08 | S | live |
| B-339 | Alt+C does nothing from number and text boxes; keys typed before a browser's search box mounts are lost; focus waits a second after Add or Esc | UX11-01, UX25-01, UX25-07, XG26-12 | S | live |
| B-340 | Attribute overspend, rank caps and range refusals are silent: no `aria-invalid`, no spoken line | UX15-02, UX1-08, UX25-10 | S | live |
| B-341 | Focus falls to the page body or an older card after an NPC attack, Roll damage, Defense Close, a cover confirm, and the Ready and skill dialogs | UX24-02, UX19-10, UX25-06, XP24-07, XP26-10 | S | live |
| B-342 | The feat browser's Qualified only filter answers "Nothing matches." when it hides the match; weapon search ignores the category; "not paid" lands on the wrong proficiency row | XP24-09, XP23-03, XP27-04, XG27-09 | S | live |
| B-343 | The player's strip has no Ready or Delay and does not say the GC sets them | XP27-07 | S | live |
| B-279 | Feat browser's Add stays live with every slot full; the overspend step should focus the newest feat's remove button | NP5-04 | S | live |
| B-280 | Hover help can be left over a dialog after a redraw; it needs a fix seen to hold live | UX5-08, NP6-09, XP5-05 | S | live |

## P2: polish

### GC surfaces

| ID | Item | Sources | Effort |
| --- | --- | --- | --- |
| B-344 | The popped-out Console scrolls in two nested boxes, so its sticky turn bar leaves view; it opens over the hostile tokens | DS27-02, DS27-06, DS25-09 | S |
| B-345 | Console controls use native `disabled` with reasons in tooltips only; the readied trigger text is tooltip-only | UX27-02, UX27-03, FV24-06 | S |
| B-346 | The Defense and Cover struck dialogs name no attacker or target; the Defense result's parts do not add up to the figure shown, and Defense has no breakdown tooltip | FV20-10, FV20-04, DS27-08, XP26-05 | S |

### Agent sheet, builder and browser

| ID | Item | Sources | Effort |
| --- | --- | --- | --- |
| B-347 | In Play the rail scrolls once a condition and subdual damage show (711 px needed in 634 at 1366x768); condition stamps have no tooltip | DS27-03, DS27-13, NP27-10 | S |
| B-348 | The Skills table is 580 px in a 548 px panel, so the Cap column is cut, and 200 px of prose sit above it | DS27-04 | S |
| B-349 | Names: the level button "1", fields named by single letters, a roll button named "+2", headings that include their buttons, and descriptions that repeat the name | UX27 names row, UX26-10, UX26-11, XP27-03 | S |
| B-350 | Browsers of different kinds open at the same spot and hide each other; Browse kits opens on All; the fortes box does not split commas; a browser stays open when its last slot fills | UX26-05, UX26-12, UX26-06, NP26-02, NP25-02 | S |
| B-351 | Threat banner on an NPC that cannot use it; damage cards 437 to 495 px tall with the primary last; a settled cover damage card still reads as rolled with live controls | DS26-07, DS26-09, DS27-07, DS27-09 | S |
| B-353 | The red condition stamps in the rail (nauseated, crouched, prone and so on) cannot be cleared from the sheet. Make each stamp a button that removes that condition, with the condition named in its label and a chat or undo line like other sheet changes | Sacha, 2026-12-01 | S |
| B-354 | The card shortcut passes over a player's request to the GC, is swallowed straight after Enter while a dialog closes, and is blocked by an open result dialog | XG28-04, XG26-05, XG29-04, XG28-09 | S |
| B-355 | After a critical miss is activated the card face, the weapon and the next attack say nothing of the chosen effect, and the Count loss is not queued; the GC can spend a player's die on it with no word to the player | XP28-03, XP29-03, XP29-04 | M |
| B-356 | Finish is refused on a card that hit the cover; a mob attack opens the cover question before the player's Defense check and a stale answer moves the turn on | UX28-04, XG28-05, XG28-06 | S |
| B-357 | Escape closes the critical question silently; a hit still shows the critical-miss fold | XG27-07, FV29-05 | S |
| B-359 | A turn that comes up again after a used readied action reads Your turn with 0 actions; Next turn has no second-press guard on an untouched player turn | FV28-05, UX28-08 | S |
| B-360 | A refusal on the Athletics Climb dialog closes it; dialogs open with focus on submit rather than the first empty required field; tooltips stay on top of dialogs; Tab leaves a Yes/No dialog | FV28-10, UX28-05, NP28-04, XG28-12 | S |
| B-361 | Next step sticks on a class skill left at 0; browser rows change height under the pointer; contact and wealth wording; Versatility offers a skill the talent already grants | NP28-05, NP28-06, NP28-07, NP28-08, UX28-03 | S |
| B-362 | Set condition closes the sheet's disclosures and moves focus to a strip button; a bruise-only ruling tells the player nothing; a melee Resolve says nothing of reach | DS28-03, XP28-04, XG28-07 | S |
| B-363 | Electrical damage: the failed save card applies the knockout but leaves nausea and the Count loss to a sheet button | XG28-08 | S |
| B-364 | Gear not marked as a Possession, pick or purchase still passes as Ready to play; a player has no button to ask the GC to approve a Possession | XP27-01, N29-01 | S |
| B-366 | Game terms is only on the GC Console; Next setup step can focus a control under an open browser; a full browser stays open | NP29-05, NP29-01, NP26-02 | S |
| B-367 | The Charisma gear-pick penalty is seven one-letter boxes reached only from a warning; build tables tab row by row | DS29-17, DS29-18, DS29-16, XP29-06 | S |
| B-368 | A mob's second roll waits behind the first member's cover question; a Console Delay that passes nobody says nothing; the dead are still offered as targets | XG29-03, FV29-04, XG26-04 | S |
| B-369 | Player against player with Defense hidden: Resolve can ignore the Defense check the target sent; nothing warns that resolving a hidden miss ends boosting | E29-01, N29-02 | M |
| B-370 | An error attack card is 756 px tall with a sentence as its stamp; the ammunition step lands on the weapon name | DS29-05, XP29-05 | S |
| B-371 | A critical miss an opponent pays for: the GC spends a player's die with no question, notice or name on the card | UX30-03, DS30-03, NP30-03, XP29-03 | S |
| B-372 | A mob's shot asks the GC about cover and the player for Defense at once, and the later answer is dropped silently; a settled quick NPC attack still prompts for Defense | XG30-04, DS30-04 | M |
| B-373 | A readied action that triggered leaves its owner an empty second turn that round | XG30-01, FV28-05 | S |
| B-374 | The critical dialog shows the base cost, not the cost after the target's role | FV30-04 | S |
| B-375 | Shortcut order: the GC's second press can pass over a player's waiting Apply or a timed request; two damage cards from one burst are walked newest first; a save in both chat views | UX30-05, XP30-06, XP30-04, XG30-02, N30-01 | S |
| B-376 | The hand-set note sits in closed Details, names no map value and is missing when the GC's client writes the resolution; a target that moves during Resolve can be marked as set by hand | UX30-04, DS30-02, XG30-03, XP30-05, NP30-06, G30-02 | S |
| B-377 | One spoken line for a Defense check reaching the GC and for an attack settled against a player's character; other players see no outcome word on a teammate's card | UX30-07, XG30-06, DS30-06 | S |
| B-378 | A settled save is applied in a second step on the sheet; a secret save is not tied to its card until the GC rolls it from the tile; an unrelated card update can hide the line for an action with no card | XG30-05, FV33-01, U30-01 | S |
| B-379 | Defeated and unconscious characters still count for the melee penalty and target lists; an unconscious agent's attack dialog opens before the refusal; the out-of-reach refusal is silent | NP30-04, XG30-08, UX30-06, XP30-08 | S |
| B-380 | A player's Apply reads as applying though it sends a request, and the GC gets two filled buttons for it; the feat browser forgets the slot's tree; Derived has no tick; Contacts step focuses Add instead of adding a row | DS30-05, UX30-09, DS30-10, DS30-11, UX30-11 | S |
| B-381 | Attribute table Tab order passes through Misc; "1 reminders"; tile badges cut at 1366 px; Bonus −2 from Lifestyle is unexplained; a second Enter in the Origins browser is lost | NP30-08, NP30-09, UX30-10, NP30-10, XG30-11 | S |
| B-382 | A checked cover bonus is rebuilt from the grade on the way to the GC's cover review, which can turn a hit into a cover strike | G31-01 | M |
| B-383 | Declining an NPC's threat by keyboard loops: the shortcut reopens Activate, and the give-up question focuses Back | XG31-01 | S |
| B-384 | Begin combat can offer the GC dice set-up although the session's pool exists, with a different head count | XP31-03 | S |
| B-385 | A GC's critical miss tells the attacker nothing and the weapon shows no dud state; a triggered readied action is dropped by Next turn without a word; the console refuses Alt+1 on an unowned agent's turn | XP31-04, XG31-04, XG31-03, XP27-06 | S |
| B-386 | The record stress or subdual dialog opens on the source reference with the amount below the fold; attack and cover-save dialogs exceed 1366x768 | DS31-03, DS27-08 | M |
| B-387 | Gear tab tables scroll sideways in their column; step-tile chips are cut; feat browser rows change height and the tree filter stays on the slot's tree for another source | DS31-10, DS31-11, DS31-12, XP31-01 | S |
| B-388 | A feat's weapon choice is made in the full item editor with every proficiency listed; unmarked gear passes as Ready and a no-wealth class is told to raise Possessions | NP31-03, NP31-02, XP31-02 | S |
| B-389 | A triggered readied action selects the token and darkens the GC's map; "Damage the cover first" names a character; the "granted forte" step focuses the wrong list | DS31-06, DS31-07, UX31-02 | S |
| B-391 | A knockout lasting one round ends at the round change, before its character's turn is lost | XG32-02 | S |
| B-392 | An NPC's error gives the target's player no critical-miss control; a paid critical is dropped when damage reduction stops the damage; a dudded weapon is not flagged | XP32-04, XP32-05, XP31-04 | S |
| B-393 | The save step goes by several names across tile, card and dialogs; the confirm dialog offers both outcomes but accepts one | DS32-02, DS33-13, XG33-08 | S |
| B-394 | Typed keys are lost while the origins, classes or Add level browser opens | XG26-14, XG30-11 | S |
| B-395 | An NPC error card opens its Details and is 681 px tall; the Incoming attack result dialog blocks the shortcut; Remove weapon uses the core Yes or No wording | DS32-03, DS32-04, DS32-06 | S |
| B-396 | Focus steps for Profession and Extra focuses land in the wrong list; a readied action triggering gives its player no toast; an unconscious agent's strip offers every action | UX32-01, UX32-03, XP32-06, NP32-03 | S |
| B-397 | Weapon search by a kind word returns a whole category; Add gear makes a blank row silently; Remove contact shows outside Edit | NP32-06, NP32-08, NP32-07 | S |
| B-398 | The GC's shortcut does not reach Roll save or Apply save for an agent the GC runs; a declined threat has no keyboard path; the GC's own off-turn mob cards need two presses | FV33-04, XG32-01, XG31-01, XG30-02 | S |
| B-399 | Applied damage that makes a save due gives the player no cue; the melee attack dialog has no map line; Special circumstances counts defaults nobody set; allies are listed before opponents | UX33-03, XG33-01, DS33-15 | S |
| B-400 | A feat's or weapon's required choice lands on the item name and needs the whole item sheet; the feat browser stays on a filled slot and lists every feat at no picks left | DS33-02, XP33-01, DS33-01, NP31-03, XP32-07 | M |
| B-401 | With a Charisma loss on one gear pick the Next-step panel goes while a build warning remains, and the Gear tile reads done | XP33-02 | S |
| B-402 | Damage waiting on a target that has since died keeps its step and the End-turn warning, and a paid critical on it is lost without a word; a critical miss paid by an agent tells the payer nothing | XP30-04, XG33-04 | S |
| B-403 | Ready, its trigger and Delay are told to the GC only; the Delay dialog's lowest Count gives no reason (p.356) | XP29-07, XP30-08, XG33-05 | S |
| B-404 | An Aim tick stays after the shot it served; Aim needs a marked token where Attack picks one; the turn strip keeps its count after the turn ended | NP33-02, NP33-04, DS33-14 | S |
| B-405 | Rail meter splits its figure from its threshold over two lines; the Next step button changes height and alignment with its text; a step jump leaves its control on the bottom edge; focus after a removal can be scrolled out of view | DS33-08, DS33-06, DS33-07, DS33-03 | S |
| B-406 | The player's Defense dialog leads with the bare figure when map cover raises it and offers attacker options a player cannot know; the subdual receipt does not say DR counted double | DS33-11, XP33-04 | S |
| B-407 | A damage line on one character's sheet names the other party; the console's nested scroll areas can push Next turn off screen; undone save cards stay unmarked | DS33-10, XG33-06, XG32-04 | S |
| B-408 | Many dialogs still check their entry only after they close, so a refusal drops what was chosen (the Request or Gear check now holds open; the rest want a `validate`); text boxes the rules need are not all marked `required`, and required boxes were marked only where the rule refuses outright, not where one option needs them | Sacha 2026-12-01 | M |

### Strings

| ID | Item | Sources | Effort |
| --- | --- | --- | --- |

### Visual system

| ID | Item | Sources | Effort |
| --- | --- | --- | --- |

### Docs

| ID | Item | Sources | Effort |
| --- | --- | --- | --- |

## Rules gaps and steps still left to the GC

These rows distinguish completed rules paths from remaining GC decisions or future assistance. Consult the cited
page before changing an adjudication, and show each rules change clearly on its card.

| ID | Item | Sources | Effort |
| --- | --- | --- | --- |

## Code health (code council, 2026-11-23)

Do these when touching the area. The council's conditions still apply: equality tests first, one family per PR.

| ID | Item | Sources | Effort |
| --- | --- | --- | --- |
| FV1-09 | About 45 update patches still write `-=` keys, which Foundry 14 warns about and v16 drops. Undo and `recordReplacementPatch` now use `deletionEntry` / `replacementEntry` in `rules/record-patch.mjs`; move the rest onto them, one file family at a time. | Foundry-expert council, 2026-11-28 | M |

## Live checks owed

Short passes in a running world. Delete a line when it has been seen working, or move it up if it fails.

- Bonus breakdown tooltips in a running world: hover an attribute, a save, a skill and a weapon's Attack button on
  an agent and an NPC, then the result on an attack, skill, save and damage card; check the lines add up to the
  figure shown, that the tooltip does not cover the button being pressed, and that a player sees no parts on an
  NPC's card. (B-255)
- Built from the parked rows on 2026-11-28, none seen in a running world yet: Joint Action from the console's
  Initiative tools (the tracker's order for the one round, and back afterwards); Mission drafts (keep, load, delete);
  the Triumph button on an attack card with opponents targeted; the contained-space and covering-body fields on the
  blast dialog; injury healing moving on at Start mission; a team check from Ask for a skill check; Decline the
  critical hit under Bloodbath and its Undo. (B-191, B-050, B-266, B-265, B-258, B-263)
- The console keeps its scroll position across a redraw when it is docked in a live sidebar. (B-030)
- Council of 2026-11-28, layout pass: as a player with the chat log hidden, attack and check that "Your card is
  waiting for you" appears once per step and not when the Chat tab is open or the log reloads; Alt+E and Alt+C as a
  player; the GC Console with Combat first in the docked sidebar and the window; the Play tab's Your turn at
  1366x768. (NP1-21, UX1-25, DC1-03, DC1-04)
- Dialogs after the 2026-11-28 pass: Cancel on the attack and apply-damage dialogs, focus back on the opener after
  closing, the main button's name, and the Spend dice cost line. (B-248, B-042)
- Undo of a GC boost on an NPC's card, the GC ruling from a card's right-click menu, and Show the card on an Undo
  note. (B-037, B-246)
- The five from the old to-do file: the clock hidden when "Show the clock to players" is off; First Aid on another
  player's agent from the medic's own client; the save dialog from the player's button; a blast across a wall and its
  outline; a player without "Query users" getting a clear message. (RW-404 to RW-408)
- Never seen in Foundry: the combat sweep's new sheet links and dialogs, a hazard save card's "Apply this save's
  result" for each kind, the Anticipate box, the ready-made critical effects, each new chat button of the main-loop
  work, the reload line on agent and NPC sheets, the shot fields on the weapon sheet, the grapple benefit dialog, the
  stress and subdual fields on a special NPC's sheet. (RW-290, RW-349)
- The last localisation pass with a runtime translation. (RW-173)
- From the 2026-11-22 live review, not decidable from code: critical retry until damage is applied (13d); "Confirm
  result" after a confirmed result (13e); feat source default in the browser (24c); the minimised NPC title (39c);
  a wall-blocked drag showing a valid ruler (41); the page error when the GM saves a colour scheme.
- From the code council: UX-02, UX-03, J8, header buttons (CSS-01).
- From this council: a real player client for request approval; GC threat activation; Threat Level packages; agent XP
  settlement after a mission; canvas drag and the token HUD; light theme (the test world forces dark); Begin session,
  Next scene and End mission in a one-GC world, since four GCs shared this one.
- Still untested live in any review: vehicles, chases with vehicles, social and intrusion subsystems, more than one GC
  by design, touch devices, a screen reader, Foundry's mobile layout.

## Closed on 2026-11-28, with notes

Every row that left the tables above in the 2026-11-28 pass, and why. "Done" rows landed in code, "Dropped" rows
were judged not worth doing, and "Parked" rows are still true but wait for the reason given.

| ID | Was | Outcome | Notes |
| --- | --- | --- | --- |
| B-222 | Undo and old cards | Done | Undo of damage applied from a card made before marks were keyed now takes that target's newest record off the card's old array (through the GC for a player), so the card can be applied again. |
| B-237 | Next scene has no way back | Done | Next scene leaves an Undo note. It returns the scene period to the scene before, which brings back that scene's uses, dramatic state and standard NPCs' damage, and takes the scene off the mission's count. It refuses once a later scene has begun, or once anything (damage, a use, a paid ability) has been recorded for a character in the new scene, because that replaced the earlier record. It is for a Next scene pressed by mistake. |
| B-025 | Fluid initiative | Done | The event dialog shows a line saying whether the chosen event moves the Count now or at the round's end, each combatant's pending sum with what the ±10 limit leaves of it, and a Corrections entry that takes back a recorded event (with Undo). Events were already grouped, fields shown per event, Press cleared when paid, and the tool offered only in a started fight. Also restored: Counts given up to Delay use up the same ±10 limit (p.324), which the 2026-11-27 merge had dropped from the end-of-round pass. |
| B-026 | Half actions | Done | Each spent pip now says on hover what marked it (Attack, Reload, Total Defense, Disarm, the GC Console, Mob attack, or a click). A sheet action taken with too little of the turn left warns before it opens, not after. The strip's hint already lists which actions are counted, and a click on the last spent pip takes a mark back, which serves as the undo; skill checks and movement stay uncounted on purpose, since their cost varies by check. |
| B-028 | The Gear tab's second attack button | Done | A ranged weapon's ordinary attack dialog now has a folded "Light, fog, mounts and bracing" section holding every field the older ranged dialog had and the attack dialog lacked, read by the same rules. The Gear tab's Measured attack button is gone; `rollRangedAttack` stays for macros. Also fixed in the old dialog: a rule's piece could land inside the ambient light list. Not seen live. |
| B-029 | Dramatic scene | Done | One button, "Make this scene dramatic…", opens a dialog that offers the scripted (free) and paid (4 GC dice) ways together, lists each opponent whose Count will double with its before and after, lets the GC untick any, doubles on OK and whispers what began to the GC. The status strip already shows the dramatic state. This follows the suggested answer to the open question on automating dramatic initiative. |
| B-241 | Mob attack posts one card per member | Dropped | One card for a whole mob's attacks would take Resolve, damage and Undo away from the single attacks, which each need their own card. The group already asks once, attacks in one pass and posts one summary of who attacked whom (same reasoning as B-270, closed in PR 90). |
| B-242 | Tracker and turn details | Done | While a combatant holds a readied action, the console shows "Readied action triggered: (name)" under the order, on anyone's turn, with the trigger in its tooltip and an Undo note. The tracker's right-click menu now uses the console's names for spending and giving back actions. |
| B-034 | Tooltips | Done | Each console button has a written one-line tip on what it changes; a generated tooltip that repeats or abbreviates a button's visible words is no longer added (sheet-wide); tooltips close on press and on console redraw. |
| B-031 | Prep, Play and Wrap-up views exist; finish the tidy-up inside them | Done | Each section has one primary button and the explainer paragraph is gone. The live council of 2026-11-28 (DC1-03) found Combat still below the views, the first-session note and the search during a fight, and a disabled Roll NPC Initiative as the primary: Combat now leads whenever a combat exists, and the primary skips a disabled step. |
| B-030 | The console redraws whole on every action | Dropped | Scroll, focus, search text and open lists already survive a redraw, so a partial redraw would buy nothing a GC can see for a large rewrite. The live scroll check moved to Live checks owed. |
| B-035 | The console and the chat log share one sidebar slot | Done | Already on main: the console opens in its own window by default, beside the chat log, with a labelled button in the sidebar copy and a remembered place. This pass: the window opens 480 wide, not 720, since its single column used the extra width for nothing. A two-column layout was dropped: the sticky turn bar and the long sections do not split cleanly. |
| B-244 | First-session list, live pass | Done | A view choice made outside a fight now belongs to its mission, so it no longer comes back in the next mission's planning or wrap-up. A search that finds nothing on the current view names the view that holds the tool. Seeing both in a live console stays under Live checks owed. |
| B-245 | Pickers, the rest | Done | A sidebar actor is no longer listed beside its own unlinked token copies in the target lists (Apply damage, Resolve attack); the rest of the row was already on main. |
| B-037 | Undo for a GC boost on a card, and an outcome override | Done | A GC boost on an NPC's card now leaves an Undo note: while the roll is unsettled and not boosted again, Undo returns the die to the pool and the card to its earlier total. The GC can also record a ruling on any roll card from its right-click menu in the chat log (counts as a success or a failure, with a reason); it is shown on the card and is a record only, so settled damage is corrected by hand. |
| B-246 | Undo notes, live pass | Done | An Undo note for a step that changed a card has a Show the card button that scrolls to it and outlines it; once undone, the note's own line is struck through; the quiet button's outline takes the action colour (was 1.48:1). The save card a damage step caused was already closed on undo. Left as is: the note's wording of raw damage and of a since-renamed actor. |
| B-236 | Undo still lives on its own whispered note instead of on the card that | Dropped | Moving Undo onto the card that made the change would mean every card searching the chat log for its notes. The note now links to its card instead (see B-246). |
| B-040 | Dialog sizing and focus ring | Done | Dialog text boxes and lists take the 36px control height; a main button still carrying the stock Confirm now takes its dialog's title, in every system dialog. Already on main: kit dialogs are 560px wide and the system's own focus ring applies in dialogs. |
| B-043 | Pickers list the whole world, not the scene | Done | Already on main (see B-245): target and spend pickers start on the fight in view, skip other scenes' fights, number shared names and, from this pass, leave out a sidebar actor whose token copies are listed. |
| B-042 | Spend dice does not state the cost before Confirm | Done | The Spend dice dialog opens with one line on what the GC's dice are for and shows, before the button is pressed, the cost, the pool before and after, the die rolled and what the rules attach to the spend; the line follows every change to the entry. Splitting the list into daily and rare uses was dropped: one list with page numbers is quicker to scan than two. |
| B-045 | Disposition | Done | Already on main: each target shows its current grade, fields appear only for the chosen action, refusals show inside the dialog and Set a grade is the GC's override. This pass: the dialog opens on Shift by grades, so its default action changes something. |
| B-046 | Dramatic Conflicts | Parked | Each step's dialog is already titled with the conflict, the side and the step; this pass names each step's main button (Lock in this Strategy, Compare the results, Apply these Advantages). The larger redesign (Back, per-side field groups, private Strategy choice on a player's client, the other Advantage effects, chained pairs and crashes) is a feature of its own: it needs a design Sacha agrees to and a live chase to test against. |
| B-215 | The CI lints of style guide 11.2 (banned terms, glued numbers, fragmen | Done | Written as tools/test-style-lints.mjs and run by npm test. Hard rules (count nought): banned terms, glued numbers, hyphen ranges, developer words, template anchors, authored title attributes, name branches, text under 13px. Ratchets that may fall but not rise: fragment keys, receipt, actual, recorded, first person, strings over 160 and over 300 characters, literal colours. Fixing the hits found 17 glued numbers, 3 uses of a banned term, 2 of RAW and 5 authored titles. |
| B-155 | About 156 strings start or end with a separator or bracket (fragment k | Parked | 159 fragment strings remain. The count is now a ratchet in tools/test-style-lints.mjs, so it cannot grow; reword them when their surface is touched and lower the cap. |
| B-156 | Internal vocabulary: "actual" (487), "recorded" (335), "receipt" (111) | Parked | The word actual is gone from every user-facing string (742 strings reworded on 2026-11-28) and is now banned by the lint. Recorded (454) and receipt (132) stay as ratchets: each often tells the player which roll or card is meant, so they need reading one surface at a time, not a blind pass. |
| B-157 | First person in labels: 71 strings start "I ", 27 contain "I am" | Parked | 90 first-person strings remain, most of them player declarations the guide allows. The count is a ratchet in tools/test-style-lints.mjs. |
| B-158 | 46 strings over 300 characters, 335 over 160 | Parked | 400 strings over 160 characters and 50 over 300 remain; both counts are ratchets in tools/test-style-lints.mjs. Shorten them when their dialog is next reworked (see B-202). |
| B-044 | Select options are sentences in narrow selects; dialog titles follow four patterns; int… | Parked | The checks that can be automated are now lints (B-215): banned terms and developer words fail the build, and long strings cannot grow in number. Shortening the existing select options and settling one title pattern is a wording pass over about 30 GC dialogs that should be read on screen; do it with B-248's live pass. |
| B-248 | Dialogs, live pass | Done | Every system option dialog now has a Cancel button that answers like closing it; a stock Confirm takes the dialog's title; closing a dialog hands the keyboard back to the control that opened it and takes down any tooltip left up; inputs are 36px and kit dialogs 560px wide. Wording of titles and options is parked with B-044. A look at these in a live world is under Live checks owed. |
| B-054 | One wrap-up view | Done | Already on main: a Wrap-up view with the end steps in order, each beside its current figure (XP earned, infractions, standing paid). This pass adds the count of objectives still open, said first. Left as is: an infraction and a complication take effect when recorded, which matches how they are awarded at the table, and both can be undone. |
| B-050 | One mission record per world, with no drafts or archive | Done | Mission drafts on the console's mission card: keep the plan on screen under a name, load a kept plan while no run is under way or waiting to be settled, or delete one. A draft holds the plan (Caliber, team, objectives, antagonists, complications) and none of a run's results. Import from a file was left out; reopen if wanted. |
| B-249 | Start again and the GC's dice, live check | Done | The rule is in code and tested (the GC's dice come with each session; Start mission and Start again leave the pool alone). Seeing it in a live world moved to Live checks owed. |
| B-056 | Season campaign qualities, the rest | Done | The Campaign qualities section now lists the season's qualities and this mission's separately, tags each mission quality as scripted or bought in play, and has a Table settings button that opens the system's settings. |
| B-061 | Add NPC to scene: finish the picker | Done | The picker now shows each world NPC's XP reward beside its kind (a compendium entry has none until imported; the Threat Level is the mission's and is the same for all). Token bars came with B-062. |
| B-062 | NPC prototype tokens get no defaults | Done | An NPC made by hand gets a hostile token whose name the GC sees on hover; a special NPC's token is also linked and shows vitality and wounds bars to the GC. A standard NPC stays unlinked and has no bar: its damage is a count of failed saves, not a pool, so there is nothing a bar could track. Imports and companions keep their own token settings. Whether a default token shows on a pale map is under Live checks owed. |
| B-064 | Importing a template, live check | Done | The import path is in code and tested; confirming that the header Import button goes through it moved to Live checks owed. |
| B-231 | Unlinked NPC tokens and their pools, live check | Done | In code and tested; the check on an old unlinked NPC promoted to special moved to Live checks owed. |
| B-230 | Add NPC to scene on a hex grid | Done | Copies are moved onto the hexes as they are laid out, so two never share a hex and a squad comes out at full size. A look on a hex scene is under Live checks owed. |
| B-251 | Add NPC to scene, the rest: an unlinked token's rename shows two names | Done | An unlinked copy's own actor now carries the token's name from the moment it is placed, and takes a new name when its token is renamed on the map, so the tracker, the sheet and the chat cards agree. |
| B-068 | Standard NPC damage | Done | The Damage save dialog opens with the damage empty, shows the DC the new injury will be rolled against with its sum, and says that it expects damage after Damage Reduction while Apply damage on a card subtracts it itself. The sheet and console now call the old figure the DC before a new hit. The track and the roll button already sit together under the weapons. |
| B-065 | NPC builder: finish the first-run path | Done | Each statistic in the builder now shows what its chosen grade is worth at the NPC's Threat Level (for example +6, or 45 vitality, 19 wounds). Already on main: the builder comes first in Edit under a pinned strip of results, and its switch says what it does. Dropped: a template-or-scratch first step, since Add NPC to scene and the compendium Import already are the template path. |
| B-076 | Check Defense opens a 27-field expert dialog | Done | The Check Defense dialog now opens on one line giving the character's Defense as the sheet stands, with a named main button; the cover block is folded away unless the map already measured cover. The remaining tick boxes stay visible because each one changes the number. |
| B-077 | Card header never says "who → whom" | Done | An attack card's first line now names its target once one is declared or the attack is settled. Damage cards already show the arithmetic (damage less damage reduction, and what is left); naming each source of the reduction on the card was left out, since the target's sheet lists them. |
| B-078 | Finished cards keep live buttons | Done | Already on main: a resolved card shows no outcome buttons, Finish is a quiet button placed after the main one, Roll damage goes once every hit has its damage card, and a GC boost rewrites the card's total and marks together. Collapsing a finished card to one line was dropped: the card is the record the table scrolls back to. Confirm result after a confirmed result stays under Live checks owed. |
| B-080 | Critical activation, the rest | Done | Choosing who pays for an error now ticks the opponent and line-of-sight boxes, which can be unticked; they also start ticked whenever the card holds only an error. A button for players on an NPC's error card was left out: the GC activates it from the card and picks the paying agent, which keeps the spend in one place. |
| B-252 | Chat cards, live pass: the Damage save card has no success or failure  | Done | An attack card's line now says Hit or Missed, as its stamp does. Already on main: Roll damage goes once damage is rolled, Finish is placed after the main button, and no card says listed below any more. Not changed: a standard NPC's Damage save is a plain roll message with its result in words; chat notifications over the map are Foundry's own and stop when the chat tab is in view or the console is in its window (the default). The remaining look-and-feel points are under Live checks owed. |
| B-085 | Scroll containers clip the focus ring | Done | Roll-option dialogs, the scrolling box most dialogs use, now keep 6px of padding on every side, so the focus ring (3px wide, 3px out) is no longer cut off at the edges. The console body already had the room. |
| B-086 | Keyboard order on the NPC sheet | Done | Checked: the NPC sheet and builder stylesheets use no order, no reversed direction and no explicit grid placement beyond one full-width row, so the keyboard follows the markup as the screen does. |
| B-253 | Card buttons' accessible names do not contain their visible labels; se | Done | A card button's accessible name now always contains the words on its face, and a button with no fuller wording gets neither a second name nor a tooltip repeating it; section headings no longer get a generated description; the view switcher has a hover state, an underline on the chosen view and the 36px control height; the console's controls take the system's offset focus ring. Focus after Undo and after closing a dialog is under Live checks owed. |
| B-089 | Click targets | Parked | Section bars, row icons, pips and the clock badge meet their sizes; what is left is rows that mix 36px and 44px buttons. Evening those out changes the height of every sheet row, so it wants a look at the sheets in Foundry, with B-143's compact Play width. |
| B-092 | At 200% zoom the console works but a sheet buries it | Parked | At 200% zoom Foundry lays its own windows over the sidebar; a sheet covering the console is Foundry's window stacking, and the console now opens as a movable window by default. Nothing to change in the system without a live look at what a GC at 200% needs. |
| B-101 | Feat activations are keyed by item name in templates and appear only o | Done | Already on main: feat buttons are declared in data (module/sheets/feat-actions.mjs) and no template branches on an item's name, which is now a lint. This pass also shows those buttons on the Play tab under Abilities in play, each with its feat's name as the tooltip. |
| B-102 | Attribute checks never open a dialog; saves open one only for Reflex o | Done | A click on an attribute check or a save now opens a small dialog with the modifier the GC set (it joins the total and the card's breakdown); Shift-click rolls at once, as for skills and attacks. Saves rolled for the player by a hazard or a damage event still ask only when the save has a choice. Not added: a visibility choice, since Foundry's own roll-mode selector above the chat box already sets it, and an Initiative dialog, since Initiative is rolled from the tracker or the console for the whole fight. |
| B-104 | Attestation-length checkbox labels | Parked | The boxes that only said the GC agreed or that a step is legal now (213, marked `data-sc2-agreed`) are no longer shown: they stay in the form ticked, and the chat logs one line saying what was done, by whom and for which character (`module/apps/table-agreements.mjs`); the agreement wording is kept on the message's flags, not shown. Left: the player's own declarations ("I spend one half action…"), which Trust the table still ticks, and the hidden agreement inputs themselves, which the rule modules still check; removing those plumbing checks changes what each roll records, so do it family by family with B-201. |
| B-110 | `?` explanations for game terms on the console and NPC sheet, from one | Done | A shared list of game terms (module/apps/glossary.mjs), each explained in one line in the system's own words: opened from Game terms in the console's Reference section, and shown as the tooltip on Threat Level, Caliber and Standing in the mission facts. Sheets can read a term from the same list. A ? in each header linking to the docs was dropped: the docs live on GitHub, not in the world. |
| B-111 | Level-up as one guided path: after the vitality die, chain skill point | Done | Adding a level in a class the agent already has now turns the sheet to Edit with the To do list open, which lists what the level leaves to choose (skill points, a feat, class choices), each a button that goes to its step. Choosing feats inline on the row instead of from the browser was left out: the browser is where prerequisites are checked and explained. |
| B-124 | `game.spycraft2.gc` functions open dialogs and take no arguments; GC t | Done | Any console button that needs no row or combatant can be dragged to the hotbar, where it becomes a macro that runs game.spycraft2.gc.run with the tool's name; the same call works in a hand-written macro. Functions that take arguments already do (spend, recordFluidEvent, the NPC tools). The token HUD and token right-click were left alone: the console's acting block and the tracker's menu already hold those steps. |
| B-120 | Console: icons on buttons follow no rule; vague or mismatched labels.  | Done | Already on main: console buttons are text only (the one icon is Open in a window), so there is no icon rule left to break; this pass wrote a one-line tip for each button (B-034). |
| B-121 | Mission facts were measured stacking as full-width tiles (564px). `.gc | Done | The mission facts are an auto-fill grid in the stylesheet; confirming they no longer stack in a live console moved to Live checks owed. |
| B-122 | Raw `COMBAT.RollAll` / `COMBAT.RollNPC` tooltips on the tracker: proba | Dropped | The raw COMBAT.RollAll and COMBAT.RollNPC keys are Foundry core's tracker buttons, not the system's. If they still show in a live world it is a core translation gap; noted under Live checks owed. |
| B-129 | Settings: related combat and approval choices sit among long hints; li | Done | The Campaign qualities section has a Table settings button that opens the system's settings (see B-056). Shortening the setting hints themselves falls under the string-length ratchet. |
| B-130 | Reduced motion and theme: measured oddities whose source was not found | Dropped | The review measured oddities in reduced motion and theme but found no source and gave no steps to reproduce. Nothing to fix until one is seen again; light theme is under Live checks owed. |
| B-142 | Wounds help does not name the bands; thresholds on the Play reference  | Done | The stress and subdual thresholds on the Play reference grid now explain themselves on hover. Already on main: the round pips' hint says what two half actions buy, and the wounds help says when damage reaches wounds and what 0 means. Wound bands are not a rule this system tracks, so there is nothing to name. |
| B-140 | Stepper and sheet tabs are two navigations; steps may open browsers in | Parked | Whether the creation stepper and the sheet tabs read as two navigations, and whether each step opens its browser the same way, has to be judged on screen; listed under Live checks owed. |
| B-143 | Sheets cover the map: the agent sheet opens 860 wide; no compact Play  | Parked | A compact Play width and a tablet layout are a sheet redesign that has to be drawn and tried in Foundry; nothing in the tests can stand in for it. The console already opens narrower (480px). |
| B-144 | Prone sits four actions deep; the Play tab's button count needs a reco | Done | Drop prone (Stand up while prone) is among the Your turn buttons. The live council of 2026-11-28 (DC1-04) found the strip below the fold at 1366x768, after the attributes, weapons and skills, and with no Attack: it now sits under the round tracker with Attack for the weapon in hand, and the resolution guide closes the tab. The Play tab's parts hold 107 buttons in all, most inside closed groups; the recount is recorded here and trimming them belongs with B-143. |
| B-146 | One format for limited uses everywhere: combat groups, the round count | Parked | The shared use counter draws most limited uses; the eight hand-written sentences each say something the counter cannot (a condition on the use). Folding them in means a richer counter format, best done when the Feats tab is next reworked. |
| B-149 | All compendium tiles share one banner | Parked | A banner per compendium is artwork, not code: docs/compendium-icons.md says how the tiles are made. Needs images Sacha chooses or commissions. |
| B-161 | The formula hint under Bonuses shows to every owner (not found in the  | Dropped | No formula hint under Bonuses exists in the templates any more (checked 2026-11-28), and the labels named in the row are already words. |
| B-162 | English literals in context builders; hard-coded English in attributes | Done | Fixed the English literals found in the GC dialogs (Spend dice, Disposition, conflict Strategies). New ones are caught as they are written only by review; text localised at load time (migration labels) was left, since a migration runs once and its label is seen by the GC who ran it. |
| B-254 | Words a new GC cannot place ("Caliber", "faced", "standing", "usage pe | Done | The words a new GC could not place now have a one-line meaning in Game terms and on the mission facts (B-110); a generated tooltip that repeats its label is no longer added anywhere (B-034, B-253). The status strip's wording was left as it is. |
| B-139 | Browser rows about 61px; preview empty until a pick; the browser stays | Parked | The browser's row height, empty preview and redraw-on-click are one piece of work on module/apps/browser.mjs that needs to be seen with a full compendium loaded; nothing here is wrong, only slower and taller than it could be. |
| B-166 | Literal colours and stale fallbacks outside tokens; two token vocabula | Done | The first design pass's colour names (teal, bad, paper, brass) are replaced by the role tokens in every stylesheet and removed from tokens.css; a lint keeps them out. Literal colours outside the tokens are capped at the 16 that remain, and text under 13px is a hard lint. The font sizes in three units were left: each is a token reference or an em tied to its parent. |
| B-167 | Agent breakpoints measure the window, not the pane; nested scroll area | Done | Already on main: the agent sheet's breakpoints are container queries on the pane. Roll-option dialogs are a single scrolling box with room for the focus ring (B-085). |
| B-165 | Section heading styled four times; tabs styled twice; agent name rules | Parked | Repeated selectors from three design passes still stack (section headings, tabs, the agent name). Merging them is a cascade change that can shift any sheet by a pixel; do it with a before-and-after screenshot run in Foundry, one component per pull request, as the code council asked. |
| B-255 | Breakdown tooltips, the rest | Done | The NPC builder now shows what each graded statistic is worth beside its grade (B-065), which covers the graded tiles. Still without a parts list, and left so: skill error range, the vehicle sheet's figures, initiative cards (Foundry posts those itself) and the extra dice on a damage card. The live check of the tooltips that exist stays under Live checks owed. |
| B-263 | Bloodbath (p.406): free critical, every effect free, no refusal | Done | Row lost in the 2026-11-27 merge, and the Bloodbath handling was lost with it (the quality did nothing). Restored in criticalPlan: under Bloodbath an agent's or special character's critical hit has its one die included, a dearer effect pays the difference, a standard NPC pays as usual, and a Triumph's included critical is the same die. The card has a button to decline the critical hit for 1 action die (the GC's die for a special NPC). Sacha confirmed on 2026-11-28 that a dearer effect pays the difference. |
| B-264 | Cakewalk (p.406) | Done | Row lost in the 2026-11-27 merge. Already in code: module/apps/cakewalk.mjs. |
| B-192 | Unchosen roll of a choose-twice check not attached to the message | Done | Row lost in the 2026-11-27 merge. The unchosen roll of a choose-twice check is attached to the message (rolls.mjs, alternativeRolls). A second delivery roll is its own card. |
| B-269 | Animals (p.445): combat action list not checked | Done | An animal below Intelligence 5 is refused a Burst and a Pummel (p.445). The other listed actions have no button an NPC presses, so nothing else can be checked. |
| B-258 | Table of Ouch healing time not rolled or counted down (pp.142, 332) | Done | Starting a mission rolls each open injury's healing time once (shown in chat), moves it on by one mission and marks it healed at 0, under one Undo note; a Surgery takes 2 off the rolled time (pp.142, 332). A month of downtime is still marked by hand with Healed. |
| B-261 | Historical (p.407): dated item not taken as a gadget pick | Done | An item the campaign year has not reached is paid for with a Gadget pick while Historical is in force: the sheet warns about any other pick, the item's pick list offers Gadget, and the per-mission Caliber exceptions read it as a gadget (p.407). Weapons as gadget Housings stay under B-191. |
| B-265 | Blast in a confined space (p.343) | Done | The blast dialog takes the increments a space cuts off and rolls 2d6 for each, once, for everyone inside; it also takes the Constitution of a character covering the blast, which comes off before it spreads (p.343). Blockbuster turns the extra damage off (p.406). The GC still decides how many increments are cut off. |
| B-266 | Triumph (p.331): effect on witnesses is a card note | Done | A GC button on an attack Triumph's card rolls stress damage for the targeted opponents: 2d10 for a standard one, 1d10 once per session for a special one, under one Undo note, and reminds the GC of the Morale checks (p.331). Who saw it is still the GC's pick. A skill Triumph's change to disposition stays a card note. |
| B-180 | Campaign qualities: remaining paths (pp.406–408) | Parked | A running status row, not one task. Everything it lists as executing is in code. What remains is by design the GC's call (whether the source of a scene effect succeeded; how much of a long task a timing change covers) or waits on the gear model (reserve and NPC gear Caliber). Bloodbath was found lost in a merge and restored under B-263. New gaps get their own small row. |
| B-183 | Falling: interrupted and historical cases | Parked | Falling is settled end to end. Token movement and the action a fall costs stay table actions by design; no interrupted or historical case is known to fail, so nothing is left to schedule. |
| B-186 | Advanced Grapple map assistance | Parked | Core Grapple is complete. The remainder (crowds of mixed Size, positions, joining, forced movement) needs token positions the system does not read; the GC reviews these by hand. Animal permissions outside Grapple are under B-269. |
| B-187 | Audit of once-per-trigger workflows and partial Undo | Parked | An open-ended audit. Every once-per-trigger path the reviews named now keeps its claim through reload, deletion and Undo. No failing case is on record; a new one gets its own row with the steps. |
| B-188 | GC corrections for finalized NPC Defense decisions | Parked | Defense boosts and DC boosts execute with recovery and Undo. Correcting an already finalized NPC Defense decision is rare and is done today with Undo plus a fresh roll; a correction tool waits for a table that needs it. |
| B-189 | Audit of remaining NPC feats and class abilities | Parked | A running audit of NPC feats and class abilities. Shared numeric support, special damage types, conditions and stress saves execute. What remains is ability-by-ability coverage with no ranked list; each gap found in play gets its own row. |
| B-190 | Cover-value and skill-distance map assistance | Parked | By design: blast geometry, numeric cover and contained blasts are GC decisions, because the system does not read walls or positions. Map assistance is a feature for after the first campaign. |
| B-191 | Rules not modelled | Parked | Built on 2026-11-28: team checks (Ask for a skill check names who rolls for the team, highest or lowest bonus, p.91) and Joint Action (a console tool puts the leader and those included on one Count for the next round, p.358). Already in code: conveyance bull rush, Trip and Feint. Still run by hand, each a feature of its own: directed checks (needs a timed bonus on those who watched), a player's die spend in a Terminal Situation, spreading fire or gas, contagion between characters, weapons as gadget Housings. Table 5.6's Size change to armor-piercing is applied from the table's own row. |
| B-193 | Source-to-data audit of classes, origins, feats and gear | Parked | The data audit reached 9.9 of 10 for assisted core play. The remainder is maintenance: footnotes on unusual origins, feats and gear, and imported histories, fixed as they are met. |
| B-194 | Companions and Origin-only creation: imported histories | Parked | Companions and Origin-only creation execute with reload and Undo. Imported classless histories are reviewed case by case; none is waiting. |
| B-195 | Drained: contagion, advancement and held benefits | Parked | Drained executes for PCs and NPCs with recovery and Undo. Still by hand: passing it on by contagion (not modelled, B-191), gaining a level while Drained, and reviewing items or timed benefits held at the time. |
| B-200 | No code throws Refusal | Parked | About 2,400 throw sites would each need a judgement on whether the message is a refusal meant for the user or a fault. No bug is traced to it today. Do it one module at a time when a catch block next hides a real fault. |
| B-201 | resolveSkillCheck takes about 150 options | Parked | A large refactor of the most-tested function, with no change a player would see. Not before the first campaign; split one family at a time, behind the existing golden tests. |
| B-202 | Dialogs built as single-line HTML strings | Parked | Mechanical and large. This pass moved every input dialog onto one Cancel, a named main button and focus return through the themed wrapper, which was the user-facing part. The string-built bodies are reworked when each dialog is next touched. |
| B-203 | Final-attack workflow not unified | Parked | Nine abilities still use their own final-attack path, each with its own passing tests. Moving one is a careful change to a paid, once-only workflow; do one ability per pull request. |
| B-204 | Action-die spend makes about 10 round trips | Parked | Needs a measurement inside Foundry first, which a cloud session cannot take. Reopen with timings from a live table if a spend feels slow. |
| B-205 | Chat-log scans with no index | Parked | No slowness is reported, and an index would have to be kept correct through deletes and Undo. Reopen with a measurement on a long chat log. |
| B-206 | Helper copies and no innerHTML lint | Done | A new tools/test-code-health.mjs caps innerHTML assignments at the 4 that exist. The helper copies (esc, whole, say, post) are one-line aliases; merging them is churn across 100 files with no behaviour change, so they stay. |
| B-207 | Actor mixins mix persistence, rollback and dialog HTML | Parked | A large restructuring of the actor mixins with no visible change. Not before the first campaign. |
| B-208 | Derived data recomputed too often | Parked | A performance row with no measurement. Reopen with a profile from a world of table size; the reset on mission change is what keeps sheets correct today. |
| B-209 | Layering: documents and rolls import from apps | Parked | The import counts are capped by tools/test-module-graph.mjs so they cannot grow. Lowering them means moving dialogs out of documents and rolls, which is B-207's work. |
| B-211 | Settings registered with no key list | Done | tools/test-code-health.mjs now holds the one list of all 43 settings with the file that owns each, and fails when a setting is added, moved or registered twice without the list. Keying by display name and unmarked test-only exports stay as they are: no fault is traced to either. |
| B-212 | Template duplication and hidden edit markup | Parked | Eleven separate template clean-ups, each a medium change with layout risk. None changes what a player sees. Take one when its template is next opened. |
| B-213 | Templates outside the formatter | Dropped | Tried on 2026-11-28: the formatter cannot read 42 of the 49 templates, because they put Handlebars blocks inside attribute values and use Foundry partials. Formatting them would mean rewriting each template first, for no change a player sees. |
| B-214 | Tests and tooling | Done | The 28 unused-variable warnings are cleared and the lint now allows none. One of them was a leftover Hybrid currency helper already replaced by the campaign policy. Still open by choice: a shared Foundry stub for the test files, a test inside Foundry, checkJs and a chat-card helper are each their own project. |

## Parked, with the reason

| Item | Sources | Why |
| --- | --- | --- |
| One `_prepareContext` per sheet part; Play tab as several parts | WEB-05, H2 | The gain does not follow, since a document update renders every part. Reopen with a measurement on a level-10 agent. |
| GC-arbitrated lock as the default | JS-04 part 3, W1 | The arbitrated table lives in one client. Reason kept in the build notes. |
| Token roots with `light-dark()`; `@layer` | C5, C7 | Invisible to users and fragile in mixed-theme setups. |
| GM relay trusting a client-supplied user id | W2 | Nothing more can be done until core passes the sender to the query handler. |
| Strict data-model schemas | W10 | A stricter schema can invalidate actors on load. Reopen with `migrateData`, one record at a time, on a copy of a live world. |
| Removing the re-render after a usage-period reset | W16 | That render is what refreshes the counters. |
| Roll dialogs as `.hbs` templates | HBS-05 part 3 | Rule modules assemble those dialogs field by field. |
| Shrinking the agent tabs | CSS-14 (half) | Declined; only the too-small targets are in B-089. |

## The 2026-11-27 merge, compared

On 2026-11-28 the code was compared with main as it stood before that merge (commit 75b2b1b), three ways: every export that main had, every helper that lost its callers, and main's own 414 test files run against today's code. The merge kept main's features and replaced many implementations with the reviewed line's versions. Real losses were Bloodbath and the Delay line (both restored) and eight backlog rows (re-recorded, since closed). Of main's 4,119 old tests, 169 fail today, each because a workflow was deliberately reworked or a ruling changed, not because a feature is gone.

Left over: about 24 helpers, mostly in `module/rules/campaign-rules.mjs` and `module/rules/damage-types.mjs`, have no caller outside their own tests now that the reviewed line's versions do their job (five with no test were deleted on 2026-11-28). They are harmless; delete each with its test when that file is next touched.

## Decisions the reviewers left open

These need Sacha's call before the matching work starts.

| Question | Positions | Suggested |
| --- | --- | --- |
| Prep and Play as views of one console, or separate windows | Designer, novice and UX want visible Prepare, Play and Wrap-up; the expert wants one stable console with fast access to everything | One console with a view switch and action-level search; expert shortcuts untouched |
| Group initiative | One prominent control, or both modes side by side | Both while NPCs still need a roll, with counts; collapse to a status line after |
| Fast attacks against confirmation | Novice wants review before damage; expert wants Shift-click kept | Keep the fast path for one stable target and show what it assumed; review for target changes, batches and corrections |
| Placing an NPC and recording it for XP | One step, or two | Two decisions; offer "Record for XP" right after placing |
| Mission history | Several stored missions, or export and import of one | Stored drafts and completed snapshots (B-050); it changes stored data, so plan a migration |
