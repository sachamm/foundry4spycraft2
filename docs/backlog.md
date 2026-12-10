# Backlog

<!-- github-backlog-index -->
GitHub issues now track ownership and execution status. The [linked issue index](../.github/BACKLOG_ISSUES.md) maps these original entries to their issues, including any work owned by a related repository. Original scope, completion evidence and generated inventories are preserved below; use the linked issue before creating another task.
<!-- /github-backlog-index -->

One list of everything still to do. It was consolidated on 2026-11-24 from every review and to-do note that existed
then, and it replaces the audit tables that used to be section 10 of the [UI style guide](ui-style-guide.md) and the
old `docs/remaining-work.md`. Add new work here; delete a row when it lands.

## Current status

Completed implementation through [PR 222](https://github.com/sachamm/foundry4spycraft2/pull/222)
is committed, pushed and merged to main (2026-12-05). Completed findings and native
verification evidence are in [the completed-work archive](archive/backlog-completed-2026-12-03.md).
Empty historical finding tables have been removed; unfinished work remains below.

Latest validation: 5,196 Node cases, 393 browser checks, 988 engine fixture checks
and 13 pack checks passed, together with native Foundry schemas, ESLint, formatting
and the rulebook copy scan. Stylelint retains 32 existing warnings and no errors.

Original IDs and report locations are retained in
[the archive](archive/backlog-completed-2026-12-03.md#how-to-read-it).

## Reopened findings from the 2026-11-28 review

Reopened on 2026-12-05 at Sacha's request; the earlier conditions below are review context, not deferrals.
The completed audit results and native measurements are in [the archive](archive/backlog-completed-2026-12-03.md#reopened-audits-reviewed-on-2026-12-05).

| ID | Item | Notes |
| --- | --- | --- |
| B-044 | GC dialog titles and select labels | The checks that can be automated are now lints (B-215): banned terms and developer words fail the build, and long strings cannot grow in number. All GC dialog titles follow the verb / subject-colon pattern (page and table references moved into purpose lines), and verbose GC `<select>` options across `module/apps/gc/` now use short names with `data-detail` rendered under the select via `wireSelectDetails` (`module/apps/dialog-theme.mjs`). Remaining: live on-screen Foundry review of the GC dialogs. |
| B-186 | Advanced Grapple map assistance | Core Grapple and joining are complete. A mixed-Size group now takes the limit the GC sets (1 to 7 helpers), as Sacha ruled on 2026-12-09; each Size row still allows only its own limit. Grapple forced movement now happens on the scene (2026-12-09, #234): a card button lights the legal squares and the user drags the token there or clicks one (a throw is a click). The opening winner steps into the opponent's square, Move takes a 5-ft. step or (all pinned) a Standard Move with the opponents following, Throw lands the opponent in an unoccupied adjacent square, and Escape moves the freed participant up to Speed; walls, occupied squares, scene edges and Speed are checked, and a player's move of a token they do not own goes to the GC. Remaining: joining an existing grapple and Grapple Second Opponent still move by hand, and after an escape the other participants leave the square by hand in Initiative order. |
| B-200 | No code throws Refusal | The harm it caused is fixed: the 56 catch blocks that showed every error as a rule refusal now use `refuseOrThrow` / `refuseStepOrThrow` (module/error-notices.mjs), which rethrow a TypeError or other fault so it reaches the error notice and the console. All 1,707 rule refusals across 247 files in `module/rules/` now throw `Refusal` (keeping 4 API-contract/system-fault plain `Error` constructions in `action-budget.mjs`, `map.mjs` and `condition-status.mjs`); 1,780 plain `Error(` constructions (`throw new Error(`, `throw Error(`, `new Error(`) remain across `module/apps/`, `module/documents/`, `module/services/` and other non-rules modules (1,784 total across `module/` and `spycraft2.mjs`), ratcheted in `tools/test-code-health.mjs`. Plain `Error` still counts as a refusal (`isRefusal`) until the remaining modules migrate. |

## Manual release acceptance

Closed as accepted on 2026-12-10 by Sacha's decision ([#253](https://github.com/sachamm/foundry4spycraft2/issues/253)).
Physical tablet behaviour, screen reader speech and Braille output, multi-GC play and
the vehicle, conflict, advantage, damage and mounted-weapon combinations are no longer
a release gate: none has a known failing case. Problems found in play are reported as
ordinary bugs. Archived native checks still cover their stated workflows.

## Remaining design follow-ups

None open. The three settled on 2026-12-07 are recorded on issues #250, #251 and #252.

## Open findings from the 2026-12-10 council (scores out of 10)

Ten rounds with five seats (UI/UX expert, expert GC, novice GC, expert player, novice player) on live
servers, fixed in PRs 366 to 376 under [#365](https://github.com/sachamm/foundry4spycraft2/issues/365).
Round means: 9.0, 9.2, 9.3, 9.2, 9.3, 9.2, 9.2, 9.3, 9.3, 9.3. Round 10 by seat: 9.0, 9.5, 9.3, 9.4, 9.3.
Each seat's round 10 report lists every earlier finding with its status; the reports are in the project
files under `reviews/council-10-2026-12-10/round-N/`. The round 10 fixes (PR 376) have not been seen live.
The rows below group what is still open, most valuable first. Source ids are the seats' own.

| ID | Item | Notes |
| --- | --- | --- |
| B-494 | Owner rulings owed | Three findings change rules or table practice and wait for Sacha: a one-press "cover stops it" on the cover review (rest of NG1-01); players lowering map cover without the GC (XG4-02); skill checks spending a half action (NP4-01). |
| B-495 | Spent actions and turn state | No line in the attack dialog when the acting character has no actions left (NG1-04); End turn looks filled while a half action remains (NP2-11, NP1-29); no Play-tab line for moving or for "not in this fight" (NP1-20, NP2-05). |
| B-496 | Resolve in fewer presses | Resolve in one press when target and cover are known, and drop the separate Defense result window (XP1-23, XP1-24, UX2-02, UX2-07, XG2-05, XG3-11); a GC toast when a Defense comes back; a standing "Check Defense" line for the player until answered (NP2-06). |
| B-497 | Focus after card steps | Cancelling "Activate threat…" returns focus to it instead of Roll damage (XG10-02); focus falls to the page body while waiting for the GC and after the Defense result (NP10-02, NP7-02, XP7-01); a refused Record on the cover review does not focus the missing item (XG9-01 b); focus after End combat (XG4-06, NG2-11). |
| B-498 | Console reach | Alt+G puts the search below the visible pane on a prepared fight, and "Clear search" shows beside an empty field (UX4-02, UX4-09, XG9-02); search misses "library" and "condition" (XG2-07); Add objective opens on the sample list (XG4-09, NG2-06). |
| B-499 | Cover wording | Defense shown on a cover card differs before and after review (NG9-01); the Review cover dialogs carry opaque labels (UX10-03); the declined review card does not name the decline (XP10-02); the request card omits the player's cover change (NG1-16); a hint under the cover save bonus (NG1-01 d; the hint cites the rulebook page and does not restate the rule). |
| B-500 | Skill dialog | Remember the gear answer and focus per agent and skill for the scene, and open the dialog when a quick roll is refused (XP6-02, XP9-04, XP9-05); hide the grapple and gear folds for checks that do not use them and show the applied error range (UX3-05, UX4-07, UX5-03, XP5-01). |
| B-501 | Play sheet length and order | Play tab is far taller than the pane (XP1-31); attributes below weapons, one-line skill rows, Escape closes the sheet from its buttons (XP3-05, XP1-27); remaining round 1 sheet items (UX1-10, UX1-12, UX1-18). |
| B-502 | New-player explanations | One plain line per class (NP1-01); labelled weapon preview and tooltips on Prof., Forte and Cost (NP1-02, NP1-06, NP2-01); gear source asked at Add time (NP1-03); rare and GC-only fields on Dossier (NP1-12); an "Asked" state on both card copies and the action-die cost on both critical buttons (NP7-01, NP6-02, NP1-26). |
| B-503 | GC labels and NPC handling | Waiting wording differs between console and card, and "Roll for" is not offered for every absent player (UX3-08, UX4-06, NG7-02); code name with real name on cards and rows (XG2-10, NG2-09); rounds on timed conditions (XG1-08); a placed NPC's bar shows 0 / 0 and the GC cannot pick its square (XG1-05, XG1-16); NPCs pre-ticked at End combat (XG6-02); critical miss marked after Resolve on a natural 1 (XG3-07). |
| B-504 | Target suggestion | With no adjacent hostile the attack dialog opens on "No target on the map" even when one hostile is clearly nearest (XP3-08). |
| B-505 | Unscored observations | Edit mission pre-ticks two of three sample agents for Threat Level (NG1-24); End combat gives no warning about damage still waiting (seen while running the rounds, no seat id). |
| B-506 | Review notes carried from PRs 370 to 376 | Edit-mode Tab order differs from visual order for the rail tail; the keep-in-view repeat can override the user's own scrolling for 5 seconds; the console focus keeper's checklist selector ignores disabled buttons and position; short rail captions exist only for English Initiative and Fortitude; the roll-send detector assumes `data-action="ok"` and can stay armed after a refused send; several tests read source text instead of behaviour. |
