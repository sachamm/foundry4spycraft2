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
| B-046 | Dramatic Conflicts | Remaining: private Strategy choice on a player's client, the other Advantage effects, chained pairs and crashes. Setup now supports Back with retained entries; changing a rating source resets its suggested ratings. Strategy choices have short option names, live details and specific requirement/consequence confirmation; ratings and opposed checks are grouped by side. |
| B-156 | Internal vocabulary: recorded and receipt | The word actual is gone from every user-facing string (742 strings reworded on 2026-11-28) and is now banned by the lint. Recorded (454) and receipt (132) stay as ratchets: each often tells the player which roll or card is meant, so they need reading one surface at a time, not a blind pass. |
| B-158 | Long strings | 395 strings over 160 characters and 49 over 300 remain; both counts are ratchets in tools/test-style-lints.mjs. Shorten them when their dialog is next reworked (see B-202). |
| B-044 | GC dialog titles and select labels | The checks that can be automated are now lints (B-215): banned terms and developer words fail the build, and long strings cannot grow in number. Shortening the existing select options and settling one title pattern is a wording pass over about 30 GC dialogs that should be read on screen; do it with B-248's live pass. |
| B-089 | Click targets | Section bars, row icons, pips and the clock badge meet their sizes; what is left is rows that mix 36px and 44px buttons. Evening those out changes the height of every sheet row, so it wants a look at the sheets in Foundry, with B-143's compact Play width. |
| B-104 | Attestation-length checkbox labels | The boxes that only said the GC agreed or that a step is legal now (213, marked `data-sc2-agreed`) are no longer shown: they stay in the form ticked, and the chat logs one line saying what was done, by whom and for which character (`module/apps/table-agreements.mjs`); the agreement wording is kept on the message's flags, not shown. Left: the player's own declarations ("I spend one half action…"), which Trust the table still ticks, and the hidden agreement inputs themselves, which the rule modules still check; removing those plumbing checks changes what each roll records, so do it family by family with B-201. |
| B-165 | Section heading styled four times; tabs styled twice; agent name rules | Repeated selectors from three design passes still stack (section headings, tabs, the agent name). Merging them is a cascade change that can shift any sheet by a pixel; do it with a before-and-after screenshot run in Foundry, one component per pull request, as the code council asked. |
| B-186 | Advanced Grapple map assistance | Core Grapple is complete. Remaining: crowds of mixed Size, joining and forced movement beyond the implemented map assistance. The GC reviews unsupported combinations by hand. |
| B-188 | GC corrections for finalized NPC Defense decisions | Defense boosts and DC boosts execute with recovery and Undo. Finalized NPC Defense currently uses Undo plus a fresh roll. Remaining: a correction tool that preserves the original paid roll history. |
| B-191 | Rules not modelled | Team checks, Joint Action, conveyance bull rush, Trip, Feint and player-funded Terminal Situations are implemented. Contagious diseases now pass between characters by GC-declared contact or qualifying inhalation, with primary incubation, resumable private history and Undo. Directed checks now give eligible observers timed, once-only synergy or Brain Trust benefits from a secret tutor roll, with critical duration, private delivery, Resume and Undo. Remaining: paid directed-check error penalties (p.92), spreading fire or gas, and weapons as gadget Housings. Table 5.6's Size change to armor-piercing is applied from its own row. |
| B-200 | No code throws Refusal | About 2,400 throw sites would each need a judgement on whether the message is a refusal meant for the user or a fault. No bug is traced to it today. Do it one module at a time when a catch block next hides a real fault. |
| B-201 | resolveSkillCheck takes about 150 options | A large refactor of the most-tested function, with no change a player would see. Remaining: split one family at a time, behind the existing golden tests. |
| B-202 | Dialogs built as single-line HTML strings | Mechanical and large. This pass moved every input dialog onto one Cancel, a named main button and focus return through the themed wrapper, which was the user-facing part. The string-built bodies are reworked when each dialog is next touched. |
| B-203 | Final-attack workflow not unified | Nine abilities still use their own final-attack path, each with its own passing tests. Moving one is a careful change to a paid, once-only workflow; do one ability per pull request. |
| B-207 | Actor mixins mix persistence, rollback and dialog HTML | Remaining: separate persistence, rollback and dialog construction while preserving existing behavior. |
| B-209 | Layering: documents and rolls import from apps | The import counts are capped by tools/test-module-graph.mjs so they cannot grow. Lowering them means moving dialogs out of documents and rolls, which is B-207's work. |
| B-212 | Template duplication and hidden edit markup | Eleven separate template clean-ups, each a medium change with layout risk. None changes what a player sees. Take one when its template is next opened. |

## Remaining architectural reviews

These reviews were reopened with the other parked work and remain unfinished at closeout.

| Item | Sources | Current constraints |
| --- | --- | --- |
| GC-arbitrated lock as the default | JS-04 part 3, W1 | The arbitrated table lives in one client. Reason kept in the build notes. |
| Token roots with `light-dark()`; `@layer` | C5, C7 | Invisible to users and fragile in mixed-theme setups. |
| Strict data-model schemas | W10 | A stricter schema can invalidate actors on load. Use `migrateData`, one record at a time, on an isolated world snapshot. |
| Removing the re-render after a usage-period reset | W16 | That render is what refreshes the counters. |
| Roll dialogs as `.hbs` templates | HBS-05 part 3 | Rule modules assemble those dialogs field by field. |
| Shrinking the agent tabs | CSS-14 (half) | Any reduction must preserve the target sizes covered by B-089. |

## Manual release acceptance

Physical tablet behavior and a screen reader's spoken/Braille output require human
acceptance on those devices. Broader multi-GC play and vehicle/conflict strategy,
advantage, damage and mounted-weapon combinations remain playtest coverage, with
no identified failing case. Archived native checks cover their stated workflows.

## Remaining design follow-ups

Existing behavior and remaining alternatives are recorded here.

| Question | Positions | Suggested |
| --- | --- | --- |
| Group initiative | One prominent control, or both modes side by side | Both while NPCs still need a roll, with counts; collapse to a status line after |
| Fast attacks against confirmation | Novice wants review before damage; expert wants Shift-click kept | Keep the fast path for one stable target and show what it assumed; review for target changes, batches and corrections |
| Placing an NPC and recording it for XP | One step, or two | Two decisions; offer "Record for XP" right after placing |
