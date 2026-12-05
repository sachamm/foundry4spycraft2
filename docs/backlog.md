# Backlog

One list of everything still to do. It was consolidated on 2026-11-24 from every review and to-do note that existed
then, and it replaces the audit tables that used to be section 10 of the [UI style guide](ui-style-guide.md) and the
old `docs/remaining-work.md`. Add new work here; delete a row when it lands.

## Current status

B-409–B-414 are complete, committed, merged and pushed to main (`7d6c8aea`,
2026-12-03). No open implementation rows remain from those requests. Their details,
completed historical rows and native verification notes are in
[the completed-work archive](archive/backlog-completed-2026-12-03.md).

Latest validation: 5,033 Node cases, 350 browser checks and 988 engine fixture
checks passed, together with pack/data checks, native schemas, ESLint, formatting
and the rulebook copy scan. Stylelint has 32 existing warnings and no errors.

The findings below remain unfinished or await a decision. They are retained with
their original IDs and reopening conditions. Source keys and report locations are
listed in [the archive](archive/backlog-completed-2026-12-03.md#how-to-read-it).

## Open findings from the December 2 worktree comparison

Compared `codex/complete-todo-dec02` at `fafdf9ab`, including its uncommitted weapon
prototype, with main at `4206ea85` on 2026-12-03. Main already implements the earlier
condition clearing, native deletions, Windows path fix and player Ready/Delay work.
The following gaps still need work. The old branch history, original working files
and comparison reproductions are preserved in the local project archive before
retiring that worktree; adapt useful changes to main's current item-based weapon
state rather than introducing the prototype's separate actor flags.

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |
| B-415 | P0 | Preserve the remaining turn-advance safeguards from `2bae3d74`: `fluidCombatClass.nextTurn` allows two concurrent calls to enter the core advance, and `nextTurnAllowed` accepts an earlier skip warning after a new unresolved attack card arrives during the same turn. Hold a core advance pending and call again; separately, warn on attack card A, append card B and press again. Allow one in-flight advance and require a fresh warning for the changed waiting step, retaining main's triggered-Ready handling and checked Console path. |
| B-416 | P1 | Complete the action-eligibility checks from `ec857048` and `0c3ed1a2`. Main's `actorOutOfFight` omits stunned and dazed, so their Console blocks still offer actions; `readyCombatant` opens its dialog for an unconscious combatant. Check attack entry points, Ready, Delay, readied triggers and turn notices consistently against conditions that prohibit those actions. Keep this separate from whether a character threatens an adjacent opponent; do not broaden melee rules without checking them. |
| B-417 | P1 | Finish the weapon prototype's missing surfaces using `weaponErrorState`: the Gear tab has no weapon-state stamp or recovery button, Console weapon buttons show no state, and the turn strip can prefer a jammed equipped weapon over a usable one. The direct `rollRangedAttack` route also opens a dialog before checking the weapon state and dispatches Cover/Suppressive Fire before `rollAttack` can refuse it. Show recovery where the affected weapon appears and validate eligibility before opening or dispatching a ranged action. |
| B-418 | P0 | Preserve the weapon prototype's write and rollback safeguards in `syncRollErrorEffect`. A missing original weapon returns normally for an activated jam; a weapon update that commits and then rejects leaves the jam saved while reporting failure. Verify the original weapon and owner, recognize a committed lost response, and guard rollback against a newer weapon state or Aim. Retain main's refusal to overwrite an independent error and its existing payment/Undo behavior; add failure-path tests against the current item fields. |

## Open findings from the live UI/UX council, round 34

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-34/` (seats `DS34-`, `NP34-`, `FV34-`, `UX34-`,
`XG34-`, `XP34-`, and the ChatGPT shadow council `D34-` to `U34-`). Earlier council ids are listed in the archive.

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |
| B-419 | P1 | A failed stress save applied on the acting character's own turn lowers its Count and re-sorts an un-acted combatant above the turn pointer, which then loses its turn; the save's line does not state the Count change (FV34-01) |
| B-420 | P1 | A GC Resolve dialog opened before a player's shot struck cover can still settle it while the cover request waits; a stale Resolve can write threat range and target role before it refuses; two quick GC presses can answer one request twice (XG34-02, E34-01, G34-01) |
| B-421 | P2 | Unconscious opponents are left off attack target lists, so a finishing shot is logged as unrecorded; list them after standing opponents, marked (XG34-04) |
| B-422 | P2 | After declining a threat or critical miss, the card shortcut reopens the activate dialog and the card shows Working; the mob dialog's move-past box does not move the turn (XG31-01, XG34-06, XG34-05) |
| B-423 | P2 | After Ready to play the sheet stays in edit mode and hides the turn strip; the approval step does not send its request or confirm it; Wealth entries lose scroll and focus on Tab (NP34-01, NP34-02, NP34-03, UX34-05) |
| B-424 | P2 | Focus lands on chat cards off screen after Resolve, the cover review and closing dialogs; browsers reopened behind the sheet keep the keyboard; Escape in an item sheet field does nothing (UX32-05, UX24-02, XP34-12, UX34-03) |
| B-425 | P2 | The Charisma-loss step focuses a gear column with no picks and the warning does not link to the field; the feat browser closes with a slot open; feat and ammunition choices need the whole item sheet (UX34-01, UX34-02, XP34-14, XP34-13, DS33-02, XP33-01) |
| B-426 | P3 | Numbers that disagree: autofire button -4 against a -6 roll; console damage total before DR; "Allow it?" after it was allowed; "Critical hit" printed twice; "(s)" plurals (XP34-06, XP34-11, XP26-09) |
| B-427 | P3 | The target's player is not told the damage taken, what is left or a save owed; cover held is told to nobody; Delay, an NPC's Ready and a lapsed Ready stay whispered to the GC (UX34-08, UX33-03, XP29-07, XP30-08) |
| B-428 | P3 | Layout: Gear and Skills tables wider than their column; Next step button height and alignment change with its text; stress figure split from its threshold; GC Console pinned left at 1600x900 (DS31-10, DS27-04, DS33-06, DS33-08, DS33-12) |
| B-429 | P3 | The shortcut's damage fallback reads each chat view separately; the critical card stays locked when Roll damage throws; Ask GC to activate a critical gives no confirmation and names the wrong actor in its record (G34-02, XP34-01, XP34-07) |

## Open findings from the live UI/UX council, round 35

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-35/` (seats `DS35-` to `XP35-`, ChatGPT `D35-` to `U35-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |
| B-430 | P1 | A reeling character shows no status on the banner, tracker or Defense; check against pp.342 and 356 whether a reeling character who has not acted is flat-footed, and have Check Defense read it (XP35-01) |
| B-431 | P2 | A declined critical miss leaves its card on Working and keeps it in the shortcut queue; a jammed weapon still opens its ranged dialog (XG34-06, XG31-01, E35-01, B-417) |
| B-432 | P2 | The Wealth table loses scroll and focus on Tab and a point lands in the wrong column; weapons above the Caliber allowance are not marked in the browser and the overspend does not name Caliber (NP35-01, NP34-03, NP35-03) |
| B-433 | P2 | The Defense record names the attacker, not the defending character; the public Defense line with no GC online is spoken by the attacker (NP35-06, UX35-05, XG35-03) |
| B-434 | P3 | The Defense and attack dialogs offer feat options the character does not have; enemies are not listed nearest first; Remove weapon sits inside a closed fold; the Uzi name button is squeezed beside Attack (NP34-06, NP35-11, NP26-08, NP35-04, XP35-02) |
| B-435 | P3 | Spoken cues: the attack line does not say error or threat; the Error tooltip is not reachable by keyboard; with no GC online the Defense outcome is not spoken; arrow keys do not move through browser results (UX35-02, UX35-03, UX35-04, UX35-09, D35-01) |
| B-436 | P3 | The player's boost dialog offers the opponents-declined box and then refuses; the GC's activation dialog says you pay when the player pays; Check Defense does not tick attacker adjacent from the map (XP35-03, XP35-06, XP35-05) |
| B-437 | P3 | Delayed focus repair can pull focus back from a second sheet the user chose (U35-01, B-424) |

## Open findings from the live UI/UX council, round 36

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-36/` (seats `DS36-` to `XP36-`, ChatGPT `D36-` to `U36-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |
| B-438 | P1 | Undoing a Delay whose Count has already passed makes that character current again, and Next turn gives the others a second turn; restore the Count only, or warn (XG36-04, G4-01) |
| B-439 | P2 | Typed text is lost when two GC updates redraw the sheet in a row, and the header keeps "Unsaved changes" afterwards; the Wealth table loses focus and scroll on save (FV25-03, FV36-03, NP35-01, DS36-02, DS36-03, XP36-02) |
| B-440 | P2 | Focus can land on an off-screen chat card or move on another client's redraw; delayed focus moves still fire after a dialog opens (UX32-05, UX36-04, UX31-11) |
| B-441 | P2 | The attack preview does not name the range penalty; NPC firearm dialogs focus range before target, and a typed range beats the map (NP36-03, XG36-06) |
| B-442 | P3 | The console says "already acted" with a half action left; Begin combat offers to roll for NPCs who already have a Count; "Start Combat" and "Begin combat" are two names for one step (XP34-08, DS36-15, DS36-16) |
| B-443 | P3 | Generated tooltips and descriptions repeat the label or run a select's options together; the movement distance is described as range (DS36-07, UX36-05, UX36-06) |
| B-444 | P3 | Aim needs a token hover; give it a keyboard target list (UX36-03) |
| B-445 | P3 | Resource locks log a SocketError for an existing lock id in the GM console during an ordinary apply (FV36-04) |
| B-446 | P3 | Wording: "1 action dice" left in other notices; one naming rule for a character across notices, dialogs and cards; a plain-language flat-footed and DR line (FV35-05, NP35-05, NP36-05) |

## Open findings from the live UI/UX council, round 37

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-37/` (seats `DS37-` to `XP37-`, ChatGPT `D37-` to `U37-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |
| B-447 | P2 | Roll the cover save inside the cover review dialog instead of sending the GC back to the card (DS37-01, XG35-04) |
| B-448 | P2 | Mob advance waiting for members lives on one GC client; keep the round and member ids on the combat so a reload or a second GC keeps it (G37-01, B-422) |
| B-449 | P2 | The card shortcut keeps a defender's presence from when the card was drawn, and a second press can revisit a step through the plain fallback; use one attempt check on every route (G37-03, G37-04) |
| B-450 | P2 | Withdraw accepts a 0 or 1 ft. route beside a threatening opponent; ask whether the route clears the first square (N37-01) |
| B-451 | P3 | After damage is applied the card headline still reads as damage to apply; a notice toast can cover Next turn; the Burst and Autofire dialog keeps a stale Roll label after a mode change; the first Check Defense line ignores a None cover choice (DS37-05, DS37-04, XP37-04, XP37-09) |
| B-452 | P3 | The Gear step names no Caliber when it refuses a weapon; the item editor opens behind the sheet; a redrawn tooltip suppression can carry to the next row's identical control (NP37-01, NP37-02, D37-01, U37-02) |

## Open findings from the live UI/UX council, round 38

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-38/` (seats `DS38-` to `XP38-`, ChatGPT `D38-` to `U38-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |
| B-453 | P1 | A player's late Initiative must get its owed turn live: confirm the flag written with the roll reaches the lead GC and the turn order does not shift the current combatant on re-sort (DS38-01, UX38-02, FV38-05) |
| B-455 | P2 | The Wealth table: each commit drops focus off-screen and scrolls to the top of Gear; Next step returns to Lifestyle (UX38-01, NP38-01, DS36-02) |
| B-456 | P2 | Called Shot's own Count penalty goes to the GC as a request and is lost when it lapses; apply it directly or offer Re-send (XP38-03) |
| B-457 | P2 | While the acting NPC waits on a Defense, unrelated older damage is applied first; with chat hidden, the "pick a button" notice leaves chat hidden (U38-01, D38-01) |
| B-458 | P2 | An electrical hit on a standard NPC posts two saves from one d20 and the stress save overwrites the damage track (XG38-03) |
| B-459 | P3 | Mob members stay flat-footed after the group attack until passed (XG38-04); the reeling NPC panel says "already acted" (XG38-07) |
| B-460 | P3 | With too many proficiencies, the earliest pick in list order is dropped, not the newest tick (XP38-01); the Initiative reminder whisper has no Roll button (XP38-05) |
| B-461 | P3 | The damage headline and Console show damage before reduction (DS38-06) |
| B-462 | P3 | Small accessibility items: forte fields cut off values, the preview name runs together, Begin combat's label overflows, the contact rank select is named "rank", the Defense result has no description, Esc does not close the item sheet (UX38-06 to UX38-11) |

## Open findings from the live UI/UX council, round 39

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-39/` (seats `DS39-` to `XP39-`, ChatGPT `D39-` to `U39-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |
| B-463 | P1 | Tooltips: one rule to hide them on any redraw, removed anchor, scroll or new window; a filtered browser's + button kept another row's tooltip (DS39-01, DS36-01, NP38-08, XP37-06) |
| B-464 | P2 | Toasts cover the control they name (Next turn, the setup track, the Console); place them away from it (DS37-04, XP33-05) |
| B-465 | P2 | A Possession above the Caliber allowance is refused as "No Wealth is available"; warn on add and default the browser's Caliber filter (NP39-01); Remove weapon sits in a closed fold (NP39-02); the Charisma penalty can take a pick from an empty category (NP39-03) |
| B-466 | P2 | A player's attack off their turn rolls and spends ammunition with only a tooltip warning, and the card does not tell the GC (XP39-02) |
| B-467 | P2 | The Begin combat dialog defaults to Roll for NPCs when all have rolled and its label overflows (DS39-04, DS36-15, XP38-02); Delay at Count 4 says below 5 (XG39-06, FV39-05) |
| B-468 | P3 | The GC activating an absent player's critical spends their last action die without asking (XG39-05); the critical option says "you pay" when the agent pays (FV39-03) |
| B-469 | P3 | The Defense dialog total does not update for a cover choice (XP39-04); the autofire dialog's Roll shows +0 until the mode is set (XP39-03) |
| B-470 | P3 | Approvals: a queue in the GC Console instead of the item editor (DS39-03) |
| B-471 | P2 | The GC's Alt+Enter during an NPC turn needs two presses per player card and the second can roll the player's own damage; go to the oldest GC step in one press, never a player's roll (XP40-05, XP40-06) |
| B-472 | P2 | Count changes queued for a GC expire when the round ends with no GC connected, and the note tells the GC to ask the GC (XP40-04) |
| B-473 | P3 | The skills table's Pts column moves with the filter (XP40-02); the GC reads "Request its approval" on the setup step (XP40-03); CQB Basics note reads like a second +1 (XP40-07) |
| B-474 | P2 | GC rulings (critical, cover struck) open as dialogs unasked; the default cover step reads "Cover: Cover"; one naming rule for the apply button before and after a reload (FV39-03, FV39-07, FV40-05, FV37-07) |
| B-475 | P2 | The Defense dialog opens with the cover rules unfolded when the map has measured cover (DS40-05); after a Possession request the sheet still offers the request and the GC's approval shows no allowance (DS40-03, DS40-08); Done opens the play view partway down (DS40-04) |
| B-476 | P2 | Speak the state after a fix ("6 left") and when picks are done (UX40-05); one flat-footed line at the fight's start instead of six, one sentence per field error (UX40-03, UX40-04) |
| B-477 | P3 | Alt+B after a mid-fight reload can take the same token's earlier-round card (E39-01); a mob turn's Alt+Enter goes to the newest member's card first, and the mob dialog does not move the turn past the group (XG40-04, XG40-05) |
| B-478 | P2 | Focus after the GC's cover dialog lands on the Console's Next turn mid-turn (DS41-03); the Console's Next ends an unacted PC turn in one press while the tracker asks twice (DS41-04, XG41-04, XP34-08) |
| B-479 | P2 | The Defense figure shown to the player can change before the GC resolves (flat-footed state at roll time) (NP41-02); the public Defense line names the wrong side (NP39-12) |
| B-480 | P3 | With the lead GC gone, End turn on a late turn can loop back to the late roller (N41-02); after End combat Alt+B can still offer a boost on that fight's cards (XG41-02) |
| B-481 | P3 | Player-paid critical miss takes the GC three steps (XP41-04); the setup step names only one open feat slot (XP41-01); the Undo note after DR reads wrongly (XP41-03) |
| B-482 | P2 | Setup: the sheet stays in Edit mode after setup ends (NP42-02); a Finish-only card is named as needing a choice (NP42-03); the cover step has four names (DS42-06); Style Over Caliber is unclear (NP42-04) |
| B-483 | P2 | Reeling should keep flat-footed at turn start (p.344, XP42-02); a readied Attack shows dimmed (XP42-03); a cover-only hit still offers to count shots (XP42-10); proficiency order (XP42-06) |
| B-484 | P2 | Damage results are not spoken to screen readers (UX42-02, UX42-04, UX42-09); the GC's Alt+Enter can open an older optional critical-miss dialog (UX42-03) |
| B-485 | P2 | Cancel on "Cover struck" or an agent's critical dialog does not stick: the next Alt+Enter reopens it (XG42-02); a player's Alt+Enter after checking Defense says nothing (XG42-04); the Console's "has not acted" prompt skips NPCs and owed turns (XG41-04, DS41-04) |
| B-486 | P3 | One pending-step model for the card, startup cue and keys; shortcuts bound to the viewed fight; relay decline identity per request (ChatGPT round 42 top fixes 1 to 3) |
| B-487 | P2 | A player's Resolve that fails with no GC connected leaves the card uncounted: the Console and the GC's Alt+Enter say nothing waits, stale "No GC" notes stay, and the first cover confirmation is refused (DS43-07, DS43-08); the Console shows no line for a card waiting on the GC (DS43-13) |
| B-488 | P2 | Focus falls to the page body after the movement result, Defense result, dice-pool set-up and cover review, or lands on off-screen chat cards (DS43-12, DS43-14, DS43-16, UX B-440 family); closing an unrelated GC dialog soon after focusing Next turn can land on Next turn (U43-01) |
| B-489 | P2 | Cancel on the GC's agent critical-activation dialog reopens on the next Alt+Enter (XG42-02); after an arrow-key change in a select the first Enter does nothing (UX43-03); the "Cover struck" dialog opens unprompted (UX43-06) |
| B-490 | P3 | The gear step moves a weapon into Wealth Possessions where its Caliber can never fit, and the fix text says to raise Possessions (NP43-02); the over-pick message does not name the skill (XP43-04); contact and feat-slot counts read unclearly (NP43-04, NP43-05) |
| B-491 | P3 | A stun-gun hit's receipt adds an unexplained stress line (XG43-02, p.335); the critical-miss dialog defaults to None while the critical-hit one defaults to the 1-die effect (XG43-03); the GC confirms a player's own critical-miss payment twice (FV43-06); start-of-fight flat-footed text floats over hidden NPCs on a player's canvas (FV43-05) |

## Parked findings from the 2026-11-28 review

Bring a finding back into an implementation table when its stated condition is met.
B-411 completed functional use coverage; B-146 still concerns counter presentation.

| ID | Item | Notes |
| --- | --- | --- |
| B-046 | Dramatic Conflicts | Each step's dialog is already titled with the conflict, the side and the step; this pass names each step's main button (Lock in this Strategy, Compare the results, Apply these Advantages). The larger redesign (Back, per-side field groups, private Strategy choice on a player's client, the other Advantage effects, chained pairs and crashes) is a feature of its own: it needs a design Sacha agrees to and a live chase to test against. |
| B-155 | About 156 strings start or end with a separator or bracket (fragment k | 159 fragment strings remain. The count is now a ratchet in tools/test-style-lints.mjs, so it cannot grow; reword them when their surface is touched and lower the cap. |
| B-156 | Internal vocabulary: "actual" (487), "recorded" (335), "receipt" (111) | The word actual is gone from every user-facing string (742 strings reworded on 2026-11-28) and is now banned by the lint. Recorded (454) and receipt (132) stay as ratchets: each often tells the player which roll or card is meant, so they need reading one surface at a time, not a blind pass. |
| B-157 | First person in labels: 71 strings start "I ", 27 contain "I am" | 90 first-person strings remain, most of them player declarations the guide allows. The count is a ratchet in tools/test-style-lints.mjs. |
| B-158 | 46 strings over 300 characters, 335 over 160 | 400 strings over 160 characters and 50 over 300 remain; both counts are ratchets in tools/test-style-lints.mjs. Shorten them when their dialog is next reworked (see B-202). |
| B-044 | Select options are sentences in narrow selects; dialog titles follow four patterns; int… | The checks that can be automated are now lints (B-215): banned terms and developer words fail the build, and long strings cannot grow in number. Shortening the existing select options and settling one title pattern is a wording pass over about 30 GC dialogs that should be read on screen; do it with B-248's live pass. |
| B-089 | Click targets | Section bars, row icons, pips and the clock badge meet their sizes; what is left is rows that mix 36px and 44px buttons. Evening those out changes the height of every sheet row, so it wants a look at the sheets in Foundry, with B-143's compact Play width. |
| B-092 | At 200% zoom the console works but a sheet buries it | At 200% zoom Foundry lays its own windows over the sidebar; a sheet covering the console is Foundry's window stacking, and the console now opens as a movable window by default. Nothing to change in the system without a live look at what a GC at 200% needs. |
| B-104 | Attestation-length checkbox labels | The boxes that only said the GC agreed or that a step is legal now (213, marked `data-sc2-agreed`) are no longer shown: they stay in the form ticked, and the chat logs one line saying what was done, by whom and for which character (`module/apps/table-agreements.mjs`); the agreement wording is kept on the message's flags, not shown. Left: the player's own declarations ("I spend one half action…"), which Trust the table still ticks, and the hidden agreement inputs themselves, which the rule modules still check; removing those plumbing checks changes what each roll records, so do it family by family with B-201. |
| B-140 | Stepper and sheet tabs are two navigations; steps may open browsers in | Whether the creation stepper and the sheet tabs read as two navigations, and whether each step opens its browser the same way, has to be judged on screen; listed under Live checks owed. |
| B-143 | Sheets cover the map: the agent sheet opens 860 wide; no compact Play  | A compact Play width and a tablet layout are a sheet redesign that has to be drawn and tried in Foundry; nothing in the tests can stand in for it. The console already opens narrower (480px). |
| B-146 | One format for limited uses everywhere: combat groups, the round count | The shared use counter draws most limited uses; the eight hand-written sentences each say something the counter cannot (a condition on the use). Folding them in means a richer counter format, best done when the Feats tab is next reworked. |
| B-149 | All compendium tiles share one banner | A banner per compendium is artwork, not code: docs/compendium-icons.md says how the tiles are made. Needs images Sacha chooses or commissions. |
| B-139 | Browser rows about 61px; preview empty until a pick; the browser stays | The browser's row height, empty preview and redraw-on-click are one piece of work on module/apps/browser.mjs that needs to be seen with a full compendium loaded; nothing here is wrong, only slower and taller than it could be. |
| B-165 | Section heading styled four times; tabs styled twice; agent name rules | Repeated selectors from three design passes still stack (section headings, tabs, the agent name). Merging them is a cascade change that can shift any sheet by a pixel; do it with a before-and-after screenshot run in Foundry, one component per pull request, as the code council asked. |
| B-180 | Campaign qualities: remaining paths (pp.406–408) | A running status row, not one task. Everything it lists as executing is in code. What remains is by design the GC's call (whether the source of a scene effect succeeded; how much of a long task a timing change covers) or waits on the gear model (reserve and NPC gear Caliber). Bloodbath was found lost in a merge and restored under B-263. New gaps get their own small row. |
| B-183 | Falling: interrupted and historical cases | Falling is settled end to end. Token movement and the action a fall costs stay table actions by design; no interrupted or historical case is known to fail, so nothing is left to schedule. |
| B-186 | Advanced Grapple map assistance | Core Grapple is complete. The remainder (crowds of mixed Size, positions, joining, forced movement) needs token positions the system does not read; the GC reviews these by hand. Animal permissions outside Grapple are under B-269. |
| B-187 | Audit of once-per-trigger workflows and partial Undo | An open-ended audit. Every once-per-trigger path the reviews named now keeps its claim through reload, deletion and Undo. No failing case is on record; a new one gets its own row with the steps. |
| B-188 | GC corrections for finalized NPC Defense decisions | Defense boosts and DC boosts execute with recovery and Undo. Correcting an already finalized NPC Defense decision is rare and is done today with Undo plus a fresh roll; a correction tool waits for a table that needs it. |
| B-189 | Audit of remaining NPC feats and class abilities | A running audit of NPC feats and class abilities. Shared numeric support, special damage types, conditions and stress saves execute. What remains is ability-by-ability coverage with no ranked list; each gap found in play gets its own row. |
| B-190 | Cover-value and skill-distance map assistance | By design: blast geometry, numeric cover and contained blasts are GC decisions, because the system does not read walls or positions. Map assistance is a feature for after the first campaign. |
| B-191 | Rules not modelled | Built on 2026-11-28: team checks (Ask for a skill check names who rolls for the team, highest or lowest bonus, p.91) and Joint Action (a console tool puts the leader and those included on one Count for the next round, p.358). Already in code: conveyance bull rush, Trip and Feint. Still run by hand, each a feature of its own: directed checks (needs a timed bonus on those who watched), a player's die spend in a Terminal Situation, spreading fire or gas, contagion between characters, weapons as gadget Housings. Table 5.6's Size change to armor-piercing is applied from the table's own row. |
| B-193 | Source-to-data audit of classes, origins, feats and gear | The data audit reached 9.9 of 10 for assisted core play. The remainder is maintenance: footnotes on unusual origins, feats and gear, and imported histories, fixed as they are met. |
| B-194 | Companions and Origin-only creation: imported histories | Companions and Origin-only creation execute with reload and Undo. Imported classless histories are reviewed case by case; none is waiting. |
| B-195 | Drained: contagion, advancement and held benefits | Drained executes for PCs and NPCs with recovery and Undo. Still by hand: passing it on by contagion (not modelled, B-191), gaining a level while Drained, and reviewing items or timed benefits held at the time. |
| B-200 | No code throws Refusal | About 2,400 throw sites would each need a judgement on whether the message is a refusal meant for the user or a fault. No bug is traced to it today. Do it one module at a time when a catch block next hides a real fault. |
| B-201 | resolveSkillCheck takes about 150 options | A large refactor of the most-tested function, with no change a player would see. Not before the first campaign; split one family at a time, behind the existing golden tests. |
| B-202 | Dialogs built as single-line HTML strings | Mechanical and large. This pass moved every input dialog onto one Cancel, a named main button and focus return through the themed wrapper, which was the user-facing part. The string-built bodies are reworked when each dialog is next touched. |
| B-203 | Final-attack workflow not unified | Nine abilities still use their own final-attack path, each with its own passing tests. Moving one is a careful change to a paid, once-only workflow; do one ability per pull request. |
| B-204 | Action-die spend makes about 10 round trips | Needs a measurement inside Foundry first, which a cloud session cannot take. Reopen with timings from a live table if a spend feels slow. |
| B-205 | Chat-log scans with no index | No slowness is reported, and an index would have to be kept correct through deletes and Undo. Reopen with a measurement on a long chat log. |
| B-207 | Actor mixins mix persistence, rollback and dialog HTML | A large restructuring of the actor mixins with no visible change. Not before the first campaign. |
| B-208 | Derived data recomputed too often | A performance row with no measurement. Reopen with a profile from a world of table size; the reset on mission change is what keeps sheets correct today. |
| B-209 | Layering: documents and rolls import from apps | The import counts are capped by tools/test-module-graph.mjs so they cannot grow. Lowering them means moving dialogs out of documents and rolls, which is B-207's work. |
| B-212 | Template duplication and hidden edit markup | Eleven separate template clean-ups, each a medium change with layout risk. None changes what a player sees. Take one when its template is next opened. |

## Other parked findings

| Item | Sources | Why |
| --- | --- | --- |
| Unidentified legacy code-council check | J8 | Only this identifier survived the consolidation in `98bd0130`; no requirement or reproduction exists in tracked history, the workspace reports or connected project history. Nothing testable can be inferred. Reopen with the original finding or an observable failure. |
| One `_prepareContext` per sheet part; Play tab as several parts | WEB-05, H2 | The gain does not follow, since a document update renders every part. Reopen with a measurement on a level-10 agent. |
| GC-arbitrated lock as the default | JS-04 part 3, W1 | The arbitrated table lives in one client. Reason kept in the build notes. |
| Token roots with `light-dark()`; `@layer` | C5, C7 | Invisible to users and fragile in mixed-theme setups. |
| GM relay trusting a client-supplied user id | W2 | Nothing more can be done until core passes the sender to the query handler. |
| Strict data-model schemas | W10 | A stricter schema can invalidate actors on load. Reopen with `migrateData`, one record at a time, on a copy of a live world. |
| Removing the re-render after a usage-period reset | W16 | That render is what refreshes the counters. |
| Roll dialogs as `.hbs` templates | HBS-05 part 3 | Rule modules assemble those dialogs field by field. |
| Shrinking the agent tabs | CSS-14 (half) | Declined; only the too-small targets are in B-089. |

## Maintenance when touching existing code

Left over: about 24 helpers, mostly in `module/rules/campaign-rules.mjs` and `module/rules/damage-types.mjs`, have no caller outside their own tests now that the reviewed line's versions do their job (five with no test were deleted on 2026-11-28). They are harmless; delete each with its test when that file is next touched.

## Manual release acceptance

Physical tablet behavior and a screen reader's spoken/Braille output require human
acceptance on those devices. Broader multi-GC play and vehicle/conflict strategy,
advantage, damage and mounted-weapon combinations remain playtest coverage, with
no identified failing case. Archived native checks cover their stated workflows.

## Decisions the reviewers left open

These need Sacha's call before the matching work starts.

| Question | Positions | Suggested |
| --- | --- | --- |
| Prep and Play as views of one console, or separate windows | Designer, novice and UX want visible Prepare, Play and Wrap-up; the expert wants one stable console with fast access to everything | One console with a view switch and action-level search; expert shortcuts untouched |
| Group initiative | One prominent control, or both modes side by side | Both while NPCs still need a roll, with counts; collapse to a status line after |
| Fast attacks against confirmation | Novice wants review before damage; expert wants Shift-click kept | Keep the fast path for one stable target and show what it assumed; review for target changes, batches and corrections |
| Placing an NPC and recording it for XP | One step, or two | Two decisions; offer "Record for XP" right after placing |
