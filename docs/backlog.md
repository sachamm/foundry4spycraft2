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

Completed and dropped items are removed after checking the current implementation and relevant tests. History
belongs in commits and the changelog. Keep only unfinished work here: active defects below, [live checks](#live-checks-owed)
that have not been performed, and [deferred work](#deferred-work) with its dependency. A partially fixed row names
only what remains.

## P0: wrong results, lost data, double payment

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

## P1: running the game

### Combat from the console

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |
| B-323 | The sheet's damage reduction line and the reduction applied disagree, and the receipt gives no figures; show one source with the feat's or temporary share | XG26-03 | S | live |
| B-324 | A jam or dropped weapon from a critical miss is text only: the weapon stays usable and its row shows nothing | XG16-07, XP25-08 | M | live |
| B-325 | Cover Fire accepts a target in melee (p.356), lists allies, and rolls the player's Will save on the GC's client | XG21-06, XG19-04, XG17-04 | M | live |
| B-328 | Alt+Enter: the GC cannot reach a player's waiting card on an NPC's turn, a declined critical is offered again in place of Roll damage, and the second press can take an older card over the newest waiting save | UX26-03, UX26-04, XG27-03 | S | live |
| B-329 | A player's damage card has no one-press Apply after a critical or a cover review, and a bare "Not done." follows a save that applied | XG25-03, XG26-08, XG25-02 | S | live |
| B-330 | The fatigued Count loss each round (p.326) is not queued, though wound loss is | XP27-08 | S | live |
| B-331 | After a miss is boosted to meet the Defense, the card keeps the miss line and its margin, and the error banner returns after a recorded decline | XP27-09 | S | live |
| B-332 | A token move in combat spends no half action | NP9-03 | M | live |
| B-333 | Inferred misses on standalone damage cards should use the combat recorded on the roll cards; the CQB distance prefill should measure the current token | N26-01, E26-01, E27-01 | S | code |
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
| B-307 | A failed Cover Fire save records no –4 and offers no final-attack step; both are only text on the card | XG17-04 | M | live |
| B-309 | The Console's per-card Apply button gives no amount or toast, and moves the fixed buttons down a row | DS17-02, DS17-07 | S | live |
| B-310 | An NPC with Autofire Basics pays a full action for Cover Fire from the Console, with no half-action question | XG16-01 | S | live |
| B-312 | A player's hit with no GC online leaves an NPC flat-footed, with nothing queued for when a GC joins | XP18-01 | S | live |
| B-313 | The Cover Fire card gives the GC no button for the opponent's Will save, and the Console shows no pending save | XP18-03 | S | live |
| B-314 | Cover Fire checks range against the attack's first target, offers the shooter's allies, and keeps opponents already in melee | E19-01, XG19-04, XP19-03 | M | live |
| B-315 | The Console's next-step line says no card waits while the newest card's main step is Activate critical miss | FV19-04 | S | live |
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
| B-334 | A feat with a choice (a weapon focus) is not asked when added, accepts a proficiency the agent lacks, and its setup step points behind the open browser | NP27-01, NP27-02 | S | live |
| B-335 | The critical hit dialog shows the critical-miss section and presets for the wrong target kind, does not state the die cost, and is offered at 0 dice | NP27-06, XP26-04, XP26-07 | M | live |
| B-336 | The sheet gives no cue for Roll Initiative, an attack on the agent or damage taken; the Roll button and card face do not show the net modifier or the Defense faced | NP27-04, NP22-09, NP24-04, NP20-07 | M | live |
| B-337 | Unmarked gear still reads Ready to play, while a marked Possession waiting on GC approval reads as a build warning the player cannot clear | XP27-01, XP23-02 | M | live |
| B-338 | Outcomes are not spoken: attack totals with hit or miss, damage, prone, Ready to play, your turn and a waiting Defense on join, browser result counts | UX22-03, UX22-05, UX21-05, UX21-01, UX26-09, UX27-08 | S | live |
| B-339 | Alt+C does nothing from number and text boxes; keys typed before a browser's search box mounts are lost; focus waits a second after Add or Esc | UX11-01, UX25-01, UX25-07, XG26-12 | S | live |
| B-340 | Attribute overspend, rank caps and range refusals are silent: no `aria-invalid`, no spoken line | UX15-02, UX1-08, UX25-10 | S | live |
| B-341 | Focus falls to the page body or an older card after an NPC attack, Roll damage, Defense Close, a cover confirm, and the Ready and skill dialogs | UX24-02, UX19-10, UX25-06, XP24-07, XP26-10 | S | live |
| B-342 | The feat browser's Qualified only filter answers "Nothing matches." when it hides the match; weapon search ignores the category; "not paid" lands on the wrong proficiency row | XP24-09, XP23-03, XP27-04, XG27-09 | S | live |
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
| B-354 | The card shortcut passes over a player's request to the GC, is swallowed straight after Enter while a dialog closes, and is blocked by an open result dialog | XG28-04, XG26-05, XG29-04, XG28-09 | S |
| B-355 | After a critical miss is activated the card face, the weapon and the next attack say nothing of the chosen effect, and the Count loss is not queued; the GC can spend a player's die on it with no word to the player | XP28-03, XP29-03, XP29-04 | M |
| B-356 | Finish is refused on a card that hit the cover; a mob attack opens the cover question before the player's Defense check and a stale answer moves the turn on | UX28-04, XG28-05, XG28-06 | S |
| B-357 | Escape closes the critical question silently; a hit still shows the critical-miss fold | XG27-07, FV29-05 | S |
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
| B-379 | The out-of-reach refusal is silent; surface its reason before an attack is posted | XP30-08 | S | live |
| B-380 | A player's Apply reads as applying though it sends a request, and the GC gets two filled buttons for it; the feat browser forgets the slot's tree; Derived has no tick; Contacts step focuses Add instead of adding a row | DS30-05, UX30-09, DS30-10, DS30-11, UX30-11 | S |
| B-381 | Attribute table Tab order passes through Misc; "1 reminders"; tile badges cut at 1366 px; Bonus −2 from Lifestyle is unexplained; a second Enter in the Origins browser is lost | NP30-08, NP30-09, UX30-10, NP30-10, XG30-11 | S |
| B-382 | A checked cover bonus is rebuilt from the grade on the way to the GC's cover review, which can turn a hit into a cover strike | G31-01 | M |
| B-383 | Declining an NPC's threat by keyboard loops: the shortcut reopens Activate, and the give-up question focuses Back | XG31-01 | S |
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
| B-396 | Focus steps for Profession and Extra focuses land in the wrong list | UX32-01, UX32-03 | S |
| B-397 | Weapon search by a kind word returns a whole category; Add gear makes a blank row silently; Remove contact shows outside Edit | NP32-06, NP32-08, NP32-07 | S |
| B-398 | The GC's shortcut does not reach Roll save or Apply save for an agent the GC runs; a declined threat has no keyboard path; the GC's own off-turn mob cards need two presses | FV33-04, XG32-01, XG31-01, XG30-02 | S |
| B-399 | Applied damage that makes a save due gives the player no cue; the melee attack dialog has no map line; Special circumstances counts defaults nobody set; allies are listed before opponents | UX33-03, XG33-01, DS33-15 | S |
| B-400 | A feat's or weapon's required choice lands on the item name and needs the whole item sheet; the feat browser stays on a filled slot and lists every feat at no picks left | DS33-02, XP33-01, DS33-01, NP31-03, XP32-07 | M |
| B-401 | With a Charisma loss on one gear pick the Next-step panel goes while a build warning remains, and the Gear tile reads done | XP33-02 | S |
| B-402 | Damage waiting on a target that has since died keeps its step and the End-turn warning, and a paid critical on it is lost without a word; a critical miss paid by an agent tells the payer nothing | XP30-04, XG33-04 | S |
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

## Deferred work

These are unfinished, with the reason they are deferred. They are not completed items. Reopen concrete work
when its dependency is available; do not retain general audits with no known failing case.

| ID | Remaining work and dependency |
| --- | --- |
| B-046 | Design the Dramatic Conflicts revision (Back, per-side fields, private player Strategy, remaining Advantages, chained pairs and crashes) and verify it in a live chase. |
| B-155 | Replace fragment strings with complete translatable labels when touching their surfaces; lower the style-lint ratchet after each family. |
| B-156 | Review remaining user-facing uses of recorded and receipt one surface at a time; replace internal vocabulary without losing which card or roll is meant. |
| B-157 | Review first-person labels, retaining legitimate player declarations and rewriting labels that are not declarations. |
| B-158 | Shorten long hints when reworking each dialog; retain the string-length ratchets. |
| B-044 | Shorten existing select options and use consistent dialog titles; review the resulting GC dialogs on screen. |
| B-089 | Standardize mixed 36px and 44px controls without losing usable row density; verify the resulting sheets in Foundry. |
| B-092 | Observe a GC using the console at 200% zoom before deciding whether the system can improve Foundry window stacking. |
| B-104 | If removing hidden agreement inputs, preserve each roll's agreement evidence and the rule checks; change one family at a time with B-201. |
| B-140 | Check whether the creation stepper and sheet tabs duplicate navigation, and whether each step opens its browser consistently, in a running world. |
| B-143 | Design and try a compact Play width and tablet sheet layout in Foundry. |
| B-146 | Extend the shared use counter to express conditional uses before replacing the remaining bespoke ability sentences. |
| B-149 | Choose or commission distinct compendium banners; follow docs/compendium-icons.md. |
| B-139 | Review browser row density, initial preview and redraw behavior with a full compendium loaded. |
| B-165 | Consolidate repeated heading, tab and agent-name selectors one component at a time, comparing before-and-after Foundry screenshots. |
| B-186 | Design map assistance for mixed-Size grapple crowds, joining, positions and forced movement; these remain GC decisions. |
| B-188 | Add a finalized NPC Defense correction tool if live play demonstrates a need beyond Undo and a fresh roll. |
| B-190 | Consider further map assistance for blast geometry and numeric cover after the first campaign; GC rulings remain authoritative. |
| B-191 | Unmodeled features: directed-check bonuses for observers, player die spending in a Terminal Situation, spreading fire or gas, contagion, and weapons as gadget Housings. Each needs its own design and rules review. |
| B-195 | Review gaining levels while Drained and items or timed benefits held during the drain. Contagion depends on B-191. |
| B-200 | Distinguish user refusals from faults when a module's catch handling is next changed; do not sweep all throw sites without a concrete failure. |
| B-201 | Split resolveSkillCheck by option family behind the golden tests after the first campaign. |
| B-202 | Replace string-built dialog bodies when their workflow is next reworked. |
| B-203 | Unify remaining final-attack workflows one ability at a time, preserving paid claims, once-only guards and Undo. |
| B-204 | Measure action-die spend latency in a running world before optimizing its document round trips. |
| B-205 | Measure a long chat log before adding an index; any index must remain correct through deletion and Undo. |
| B-207 | Separate persistence, rollback and dialog construction in actor mixins after the first campaign. |
| B-208 | Profile derived-data recomputation in a world of table size before changing refresh behavior. |
| B-209 | Lower upward import counts as dialogs move out of documents and rolls; coordinate with B-207. |
| B-212 | Clean up duplicated template markup one template at a time while preserving rendered layout. |

## Parked, with the reason

| Item | Sources | Why |
| --- | --- | --- |
| GM relay trusting a client-supplied user id | W2 | Nothing more can be done until core passes the sender to the query handler. |
| Strict data-model schemas | W10 | A stricter schema can invalidate actors on load. Reopen with `migrateData`, one record at a time, on a copy of a live world. |

## Deferred cleanup

When next touching campaign-rules.mjs or damage-types.mjs, remove helpers and their tests that have no production
caller, checking that the current workflow covers the behavior. Confirm callers again before deleting anything.
