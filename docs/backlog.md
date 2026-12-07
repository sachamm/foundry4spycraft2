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
| B-158 | Long strings | None is over 300 characters any more (a hard lint since 2026-12-07). 388 strings over 160 characters remain as a ratchet in tools/test-style-lints.mjs; shorten them when their dialog is next reworked (see B-202). |
| B-044 | GC dialog titles and select labels | The checks that can be automated are now lints (B-215): banned terms and developer words fail the build, and long strings cannot grow in number. Shortening the existing select options and settling one title pattern is a wording pass over about 30 GC dialogs that should be read on screen; do it with B-248's live pass. |
| B-104 | Attestation-length checkbox labels | The boxes that only said the GC agreed or that a step is legal now (213, marked `data-sc2-agreed`) are no longer shown: they stay in the form ticked, and the chat logs one line saying what was done, by whom and for which character (`module/apps/table-agreements.mjs`); the agreement wording is kept on the message's flags, not shown. Left: the player's own declarations ("I spend one half action…"), which Trust the table still ticks, and the hidden agreement inputs themselves, which the rule modules still check; removing those plumbing checks changes what each roll records, so do it family by family with B-201. |
| B-186 | Advanced Grapple map assistance | Core Grapple is complete. Remaining: crowds of mixed Size, joining and forced movement beyond the implemented map assistance. The GC reviews unsupported combinations by hand. |
| B-188 | GC corrections for finalized NPC Defense decisions | Defense boosts and DC boosts execute with recovery and Undo. A pending decision can now be corrected after dice were paid ("Correct the NPC's Defense and keep the paid dice"): the dice stay as rolled and each correction (old value, new value, who, why) is kept on the review and on the final `gcPostHitDefense` record. Finalized NPC Defense still uses Undo plus a fresh roll. Remaining: reopening a finalized decision as pending without losing its paid dice, which has to undo the hit settlement first. |
| B-200 | No code throws Refusal | The harm it caused is fixed: the 56 catch blocks that showed every error as a rule refusal now use `refuseOrThrow` / `refuseStepOrThrow` (module/error-notices.mjs), which rethrow a TypeError or other fault so it reaches the error notice and the console. Plain `Error` still counts as a refusal (`isRefusal`); moving the ~2,400 throw sites to `Refusal` stays a module-at-a-time change. |
| B-201 | resolveSkillCheck takes about 150 options | A large refactor of the most-tested function, with no change a player would see. Done so far: the campaign error family (`campaignSkillError` in `module/rules/campaign-skills.mjs`) and the focus family (`module/rules/skill-focus.mjs`). Remaining: split the other families one at a time, behind the existing golden tests; most other inputs already go through their own `*Plan` helpers. |
| B-202 | Dialogs built as single-line HTML strings | Mechanical and large. This pass moved every input dialog onto one Cancel, a named main button and focus return through the themed wrapper, which was the user-facing part. The string-built bodies are reworked when each dialog is next touched, with `formDialog` / `fieldMarkup` from `module/apps/dialog-kit.mjs`. A ratchet in tools/test-code-health.mjs counts source lines over 400 characters that build dialog HTML (273 after Reach, Still Standing and save cover were rebuilt) so the number can only fall. |
| B-203 | Final-attack workflow not unified | `limitedFinalAttack` now takes an async `changed`, a receipt built from the reserved use and further uses taken alongside (a per-round allowance), and Contempt and Darting Weapon run on it (2026-12-07). Still on their own path, each with its own passing tests: combat actions, Feint bonus, Side Stance, miss tricks (which also reserve the triggering miss card), Striking Stance (a lease), Trip and the attack roll's own two-weapon path. Moving one is a careful change to a paid, once-only workflow; do one ability per pull request. |
| B-207 | Actor mixins mix persistence, rollback and dialog HTML | The 41 mixin methods that only handed the actor to an app workflow now live in `module/apps/actor-actions.mjs`, which adds them to SpycraftActor from the app layer. Remaining: the mixin methods that build their own `systemDialog` forms (Master Thief, improvised items and the like) and then persist with rollback; split each into a dialog in apps and a persistence step in the document. |
| B-209 | Layering: documents and rolls import from apps | The import counts are capped by tools/test-module-graph.mjs so they cannot grow. rolls -> apps fell from 60 to 8 once the app-layer roll contributors moved to `module/apps/roll-contributors.mjs`, which the entry point imports first in the old order. documents -> apps fell from 62 to 49 with B-207's first step. Left: those 49 and the last 8 rolls -> apps, which means moving dialog construction out of the actor mixins (B-207). |
| B-212 | Template duplication and hidden edit markup | Done on 2026-12-07: the acquisition block shared by gear, weapon and armor sheets is one partial (`templates/item/parts/acquisition.hbs`) with its selects built by `selectOptions`; the number helper is prefixed (`sc2signed`); selectors no longer pass through `loc` (now a lint); `enrichHTML` has one caller (`module/sheets/enrich.mjs`). Left: play mode rendering all edit markup, duplicated review notices, the search box shared by tool lists and the GC Console (disclosure memory is now one helper, `module/apps/disclosure-memory.mjs`, for every sheet), and the app-wide decoration pass. Short fixed option lists use the `sc2options` helper; no template hand-writes `selected` on an option any more. Take one when its template is next opened; `tools/ui-lab/css-regression.mjs` shows whether a sheet changed. |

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

None open. The three settled on 2026-12-07 are recorded on issues #250, #251 and #252.
