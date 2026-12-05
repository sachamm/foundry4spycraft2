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

## Findings from the current completion pass

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |
| B-493 | P2 | A background missing-ActiveEffect error toast appeared during native Count cleanup. Reproduced by starting an isolated combat, advancing to round 5 and reviewing saved rage/Intense Stance benefits while automatic status and mirror effects update. The numeric workflow, Undo and expiry pass; identify and eliminate the conflicting effect writes without hiding unrelated errors. |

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

## Open findings from the live UI/UX council, round 34

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-34/` (seats `DS34-`, `NP34-`, `FV34-`, `UX34-`,
`XG34-`, `XP34-`, and the ChatGPT shadow council `D34-` to `U34-`). Earlier council ids are listed in the archive.

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |

## Open findings from the live UI/UX council, round 35

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-35/` (seats `DS35-` to `XP35-`, ChatGPT `D35-` to `U35-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |

## Open findings from the live UI/UX council, round 36

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-36/` (seats `DS36-` to `XP36-`, ChatGPT `D36-` to `U36-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |

## Open findings from the live UI/UX council, round 37

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-37/` (seats `DS37-` to `XP37-`, ChatGPT `D37-` to `U37-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |

## Open findings from the live UI/UX council, round 38

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-38/` (seats `DS38-` to `XP38-`, ChatGPT `D38-` to `U38-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |

## Open findings from the live UI/UX council, round 39

Reports in `/mnt/project-files/reviews/council-live-2026-11-28/round-39/` (seats `DS39-` to `XP39-`, ChatGPT `D39-` to `U39-`).

| ID | Priority | Remaining work and reproduction |
| --- | --- | --- |

## Reopened findings from the 2026-11-28 review

Reopened on 2026-12-05 at Sacha's request; the earlier conditions below are review context, not deferrals.
The completed audit results and native measurements are in [the archive](archive/backlog-completed-2026-12-03.md#reopened-audits-reviewed-on-2026-12-05).

| ID | Item | Notes |
| --- | --- | --- |
| B-046 | Dramatic Conflicts | Remaining: private Strategy choice on a player's client, the other Advantage effects, chained pairs and crashes. Setup now supports Back with retained entries; changing a rating source resets its suggested ratings. Strategy choices have short option names, live details and specific requirement/consequence confirmation; ratings and opposed checks are grouped by side. |
| B-156 | Internal vocabulary: "actual" (487), "recorded" (335), "receipt" (111) | The word actual is gone from every user-facing string (742 strings reworded on 2026-11-28) and is now banned by the lint. Recorded (454) and receipt (132) stay as ratchets: each often tells the player which roll or card is meant, so they need reading one surface at a time, not a blind pass. |
| B-158 | Long strings | 395 strings over 160 characters and 49 over 300 remain; both counts are ratchets in tools/test-style-lints.mjs. Shorten them when their dialog is next reworked (see B-202). |
| B-044 | Select options are sentences in narrow selects; dialog titles follow four patterns; int… | The checks that can be automated are now lints (B-215): banned terms and developer words fail the build, and long strings cannot grow in number. Shortening the existing select options and settling one title pattern is a wording pass over about 30 GC dialogs that should be read on screen; do it with B-248's live pass. |
| B-089 | Click targets | Section bars, row icons, pips and the clock badge meet their sizes; what is left is rows that mix 36px and 44px buttons. Evening those out changes the height of every sheet row, so it wants a look at the sheets in Foundry, with B-143's compact Play width. |
| B-104 | Attestation-length checkbox labels | The boxes that only said the GC agreed or that a step is legal now (213, marked `data-sc2-agreed`) are no longer shown: they stay in the form ticked, and the chat logs one line saying what was done, by whom and for which character (`module/apps/table-agreements.mjs`); the agreement wording is kept on the message's flags, not shown. Left: the player's own declarations ("I spend one half action…"), which Trust the table still ticks, and the hidden agreement inputs themselves, which the rule modules still check; removing those plumbing checks changes what each roll records, so do it family by family with B-201. |
| B-165 | Section heading styled four times; tabs styled twice; agent name rules | Repeated selectors from three design passes still stack (section headings, tabs, the agent name). Merging them is a cascade change that can shift any sheet by a pixel; do it with a before-and-after screenshot run in Foundry, one component per pull request, as the code council asked. |
| B-186 | Advanced Grapple map assistance | Core Grapple is complete. The remainder (crowds of mixed Size, positions, joining, forced movement) needs token positions the system does not read; the GC reviews these by hand. Animal permissions outside Grapple are under B-269. |
| B-188 | GC corrections for finalized NPC Defense decisions | Defense boosts and DC boosts execute with recovery and Undo. Correcting an already finalized NPC Defense decision is rare and is done today with Undo plus a fresh roll; a correction tool waits for a table that needs it. |
| B-191 | Rules not modelled | Team checks, Joint Action, conveyance bull rush, Trip, Feint and player-funded Terminal Situations are implemented. Contagious diseases now pass between characters by GC-declared contact or qualifying inhalation, with primary incubation, resumable private history and Undo. Remaining: directed checks (timed benefits for eligible observers, p.92), spreading fire or gas, and weapons as gadget Housings. Table 5.6's Size change to armor-piercing is applied from its own row. |
| B-195 | Drained: remaining timed ability histories | GC-reviewed Add Level preserves the permanent career and requires retained-benefit review. Native actor/item effects, Mental Leap, Berserker attribute bonuses and Intense Stance bonuses have explicit keep/suspend choices. Original clocks, costs and consequences survive; Undo restores eligibility. An existing rage remains endable after its feat is lost. Remaining: audit and explicit handling of other timed ability histories. No catalog contagion currently applies Drained. |
| B-200 | No code throws Refusal | About 2,400 throw sites would each need a judgement on whether the message is a refusal meant for the user or a fault. No bug is traced to it today. Do it one module at a time when a catch block next hides a real fault. |
| B-201 | resolveSkillCheck takes about 150 options | A large refactor of the most-tested function, with no change a player would see. Not before the first campaign; split one family at a time, behind the existing golden tests. |
| B-202 | Dialogs built as single-line HTML strings | Mechanical and large. This pass moved every input dialog onto one Cancel, a named main button and focus return through the themed wrapper, which was the user-facing part. The string-built bodies are reworked when each dialog is next touched. |
| B-203 | Final-attack workflow not unified | Nine abilities still use their own final-attack path, each with its own passing tests. Moving one is a careful change to a paid, once-only workflow; do one ability per pull request. |
| B-207 | Actor mixins mix persistence, rollback and dialog HTML | A large restructuring of the actor mixins with no visible change. Not before the first campaign. |
| B-209 | Layering: documents and rolls import from apps | The import counts are capped by tools/test-module-graph.mjs so they cannot grow. Lowering them means moving dialogs out of documents and rolls, which is B-207's work. |
| B-212 | Template duplication and hidden edit markup | Eleven separate template clean-ups, each a medium change with layout risk. None changes what a player sees. Take one when its template is next opened. |

## Other parked findings

| Item | Sources | Why |
| --- | --- | --- |
| GC-arbitrated lock as the default | JS-04 part 3, W1 | The arbitrated table lives in one client. Reason kept in the build notes. |
| Token roots with `light-dark()`; `@layer` | C5, C7 | Invisible to users and fragile in mixed-theme setups. |
| Strict data-model schemas | W10 | A stricter schema can invalidate actors on load. Reopen with `migrateData`, one record at a time, on a copy of a live world. |
| Removing the re-render after a usage-period reset | W16 | That render is what refreshes the counters. |
| Roll dialogs as `.hbs` templates | HBS-05 part 3 | Rule modules assemble those dialogs field by field. |
| Shrinking the agent tabs | CSS-14 (half) | Declined; only the too-small targets are in B-089. |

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
