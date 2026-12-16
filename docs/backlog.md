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
and the rulebook copy scan. Stylelint now enforces zero warnings ([#529](https://github.com/sachamm/foundry4spycraft2/issues/529)).

Original IDs and report locations are retained in
[the archive](archive/backlog-completed-2026-12-03.md#how-to-read-it).

## Reopened findings from the 2026-11-28 review

Reopened on 2026-12-05 at Sacha's request; the earlier conditions below are review context, not deferrals.
The completed audit results and native measurements are in [the archive](archive/backlog-completed-2026-12-03.md#reopened-audits-reviewed-on-2026-12-05).

| ID | Item | Notes |
| --- | --- | --- |
| B-044 | GC dialog titles and select labels | The checks that can be automated are now lints (B-215): banned terms and developer words fail the build, and long strings cannot grow in number. All GC dialog titles follow the verb / subject-colon pattern (page and table references moved into purpose lines), and verbose GC `<select>` options across `module/apps/gc/` now use short names with `data-detail` rendered under the select via `wireSelectDetails` (`module/apps/dialog-theme.mjs`). Remaining: live on-screen Foundry review of the GC dialogs. |
| B-186 | Advanced Grapple map assistance | Core Grapple and joining are complete. A mixed-Size group now takes the limit the GC sets (1 to 7 helpers), as Sacha ruled on 2026-12-09; each Size row still allows only its own limit. Grapple forced movement now happens on the scene (2026-12-09, #234): a card button lights the legal squares and the user drags the token there or clicks one (a throw is a click). The opening winner steps into the opponent's square, Move takes a 5-ft. step or (all pinned) a Standard Move with the opponents following, Throw lands the opponent in an unoccupied adjacent square, and Escape moves the freed participant up to Speed; walls, occupied squares, scene edges and Speed are checked, and a player's move of a token they do not own goes to the GC. On 2026-12-14 (#234), the settlement dialog added a full-action join without a roll. Grapple Second Opponent offers the move before the new check. After the last hold ends, the GC identifies the holder or leader who stays and confirms Initiative order for the other visible participants. Each leaves for an open adjacent square or waits until one opens. The GC still adjudicates membership, hidden participants and unusual footprints. |
| B-200 | No code throws Refusal | The harm it caused is fixed: the 56 catch blocks that showed every error as a rule refusal now use `refuseOrThrow` / `refuseStepOrThrow` (module/error-notices.mjs), which rethrow a TypeError or other fault so it reaches the error notice and the console. All 1,707 rule refusals across 247 files in `module/rules/` now throw `Refusal` (keeping 4 API-contract/system-fault plain `Error` constructions in `action-budget.mjs`, `map.mjs` and `condition-status.mjs`); in December 2026 (PRs 423 to 430) every user-facing refusal written as `throw Error(loc…)` in the rest of `module/` throws `Refusal` too, while faults (broken installs, migration and schema defects, lock and call-order contracts, failed or unconfirmed saves, impossible values, corrupt chains, unknown dispatcher actions and wrapped failures) stay plain `Error`, and a test in `tools/test-code-health.mjs` pins them: every `throw Error(loc…)` left outside `module/rules/` must be on its list of 130 fault messages. 270 plain `Error(` constructions remain across `module/` and `spycraft2.mjs`, ratcheted in the same file; besides the pinned faults they include refusals that pass a reason variable (for example `throw new Error(blocked)` in `fortunate.mjs`, `throw new Error(source.reason)` in `gear-acquisition.mjs`) and `new Error(` objects built for a rollback or a list of failures. Next: sort those by hand, then stop `isRefusal` counting a plain `Error`, which is the only step that changes behaviour (a fault then reaches the error notice instead of a refusal toast) and wants a live check. |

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
Row B-494 (three owner rulings) is done: Sacha ruled on 2026-12-10 and the three choices were built.

All rows are done (the last, B-496 to B-503, in December 2026 PRs referencing #365; XG3-07 was dropped because an attack's error needs a miss, p.329). Nothing from this council is open.
