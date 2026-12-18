# Completed backlog history

This archive holds completed or withdrawn work and its verification evidence. Current
unfinished work lives in [GitHub issues](https://github.com/sachamm/foundry4spycraft2/issues). Earlier observations describe
their test date; later follow-ups below supersede them.

## Backlog closeout, 2026-12-17

All remaining rows from the 2026-11-28 review and the 2026-12-10 council were completed and their GitHub issues closed:

| ID | Item | Notes |
| --- | --- | --- |
| B-044 | GC dialog titles and select labels ([#230](https://github.com/sachamm/foundry4spycraft2/issues/230)) | The checks that can be automated are now lints (B-215): banned terms and developer words fail the build, and long strings cannot grow in number. All GC dialog titles follow the verb / subject-colon pattern (page and table references moved into purpose lines), and verbose GC `<select>` options across `module/apps/gc/` now use short names with `data-detail` rendered under the select via `wireSelectDetails` (`module/apps/dialog-theme.mjs`). Code scope merged in PRs #290, #314 and #315; live on-screen Foundry read-through of the GC dialogs stays an optional manual check. |
| B-186 | Advanced Grapple map assistance ([#234](https://github.com/sachamm/foundry4spycraft2/issues/234)) | Core Grapple and joining are complete. A mixed-Size group takes the limit the GC sets (1 to 7 helpers), as Sacha ruled on 2026-12-09 (PR #317); each Size row still allows only its own limit. Grapple forced movement happens on the scene (PR #328, #462, #469): a card button lights the legal squares and the user drags the token there or clicks one (a throw is a click). Opening win steps into the opponent's square, Move takes a 5-ft. step or (all pinned) a Standard Move with opponents following, Throw lands the opponent in an unoccupied adjacent square, and Escape moves the freed participant up to Speed; walls, occupied squares, scene edges and Speed are checked, and a player's move of a token they do not own goes to the GC. The settlement dialog supports a full-action join without a roll, Grapple Second Opponent offers the move before the new check, and after the last hold ends the GC confirms Initiative order for visible participants leaving for open adjacent squares. Verified in disposable Foundry 14.371; the GC still adjudicates membership, hidden participants and unusual footprints. |
| B-200 | No code throws Refusal ([#237](https://github.com/sachamm/foundry4spycraft2/issues/237)) | The 56 catch blocks that showed every error as a rule refusal now use `refuseOrThrow` / `refuseStepOrThrow` (`module/error-notices.mjs`), rethrowing faults to the error notice and console. All 1,707 rule refusals across 247 files in `module/rules/` throw `Refusal` (keeping 4 API-contract/system-fault plain `Error` constructions in `action-budget.mjs`, `map.mjs` and `condition-status.mjs`); in December 2026 (PRs #423 to #430) every user-facing refusal written as `throw Error(loc…)` in the rest of `module/` moved to `Refusal` too, while 130 pinned fault messages and the remaining 270 plain `Error(` constructions across `module/` and `spycraft2.mjs` are ratcheted in `tools/test-code-health.mjs`. Any future step to stop `isRefusal` counting plain `Error` will be tracked as a separate issue. |

### 2026-12-10 council ([#365](https://github.com/sachamm/foundry4spycraft2/issues/365))

Ten rounds with five seats (UI/UX expert, expert GC, novice GC, expert player, novice player) on live servers, fixed in PRs #366 to #376 under [#365](https://github.com/sachamm/foundry4spycraft2/issues/365). Round means: 9.0, 9.2, 9.3, 9.2, 9.3, 9.2, 9.2, 9.3, 9.3, 9.3. Round 10 by seat: 9.0, 9.5, 9.3, 9.4, 9.3. Each seat's round 10 report is in `reviews/council-10-2026-12-10/round-N/`. Row B-494 (three owner rulings) was built after Sacha's 2026-12-10 rulings, and B-496 to B-503 landed in December 2026 PRs referencing #365 (XG3-07 was dropped because an attack's error needs a miss, p.329). Nothing from this council remains open.

## Backlog closeout, 2026-12-05

At Sacha's request to wrap up, completed implementation through PR 222 was merged.
The backlog now reports 5,196 Node cases, 393 browser checks, 988 engine fixture
checks and 13 pack checks, with native schemas and the other required checks.
The native schema run covered 80 NPC template/package systems, 38 sample
actor/companion systems, 20 native package replacement/restoration cases, 36
RollTables and 638 TableResults.

Empty December 2 comparison and council rounds 34–39 tables were removed. The
implemented single-console Prep/Play/Wrap-up view choice was removed from open
design follow-ups. Remaining implementation and architectural reviews were kept,
with obsolete reopening/approval wording removed. Paid directed-check error
penalties, spreading hazards and gadget housings remain unfinished under B-191.
Physical tablet and spoken/Braille acceptance remain manual release checks.

## Directed teaching success benefits (B-191), 2026-12-05

The GC Console's Directed check tool selects an owned agent, a named check and
an exact task. Teaching uses the ordinary skill options with tenfold time and a
forced secret GC roll. The preparation form retains invalid entries, requires the
teaching-time declaration and uses the canonical check focus. Resolved success
lets the GC confirm eligible observers with at least four fewer ranks, who watched
throughout without taking other actions.

Each observer receives a private GC-authored grant. Ordinary teaching supplies
+2 synergy through the normal stacking rules; Brain Trust offers the tutor's
original skill bonus or the ordinary synergy. Positive benefits apply to one
matching task/check/focus. They retain the original completion time and scene;
critical success extends both limits. Original timing survives interrupted delivery,
Resume, consumption and recovery. A permanent delivery marker prevents a second
grant after Undo. Spent grants stay spent, including across replacement checks;
unposted errors and Cancel return only the reserved benefit. The GC tool also
reviews interrupted reservations without resetting their expiry.

The new rule terms stay in the rule layer. Application contributors load from
the system entry point, keeping the upward-import ceilings unchanged; the registry
check covers both explicit entry points and keeps contributor order deterministic.

All 5,196 Node cases, 393 browser checks, 988 engine fixtures, ESLint, formatting
and copy scan passed; final shared-field and validation changes passed focused
checks again. Native Foundry at 1280×720 passed the public GC tool's normal roll
options, secret roll, tenfold timing, incomplete-entry retention, Cancel, an exact
+2 on the observer's public roll, one-time consumption and duplicate application.
A separate native Undo removed the grant, preserved its delivery marker and
prevented replay. No page errors occurred. Paid error penalties remain in B-191.

## Drained ability-history audit completed (B-195), 2026-12-05

Snake Strike's saved next-hit die now has an explicit GC keep/suspend choice for
each weapon/opponent declaration. The choice includes a used declaration because
Undo may make it available again during the original round. Suspension changes
neither that history nor its weapon, opponent, consumption evidence or expiry.
The review names the original weapon and opponent; missing documents keep a
fallback label without deleting the declaration.

The remaining stored ability histories were reviewed against the agent schema
and their contribution paths. Dueling Basics, active stances, Stone Cold and
Flawless Identity already read current qualified feats. No Fear checks the current
class source and original Count/session; Fortunes of War uses the current grade
and its original Count/session; Eagle Eye requires the retained core class and
original scene. Equilibrium and Tribesman modifiers use current retained feats
and level. Temporary feats already participate in the explicit retained-build
selection and their original period check. Ordinary Defense boosts, Total Defense,
Fight Defensively and Refresh retain their paid/basic-action histories. Posted
attack outcomes and condition penalties remain historical outcomes. Physical
items and summoned NPC groups keep their own histories and expiry; Drained does
not delete those documents.

Together with the preceding changes, native actor/item effects, Mental Leap,
Berserker, Intense Stance, Combat Expertise, Superior Cover, Darting-family and
two-weapon grants, temporary dice and Snake Strike have explicit treatment where
saved benefits outlive their initiating source. Owned advancement remains saved;
GC-reviewed Add Level and retained-build invalidation preserve the Drained view.
No current contagion applies Drained automatically.

Two new Snake Strike cases cover independent choices, spent evidence, targets,
weapon, recovery and original expiry. Native Foundry at 1280×720 showed a named
GC choice, suppressed the die, restored it with Undo, kept a used die consumed,
and preserved the original round expiry and declaration, with no page errors.
All 5,179 Node cases, 988 engine fixtures, ESLint, formatting and copy scan passed.
B-195 is removed from the open backlog.

## Drained two-weapon final attacks (B-195), 2026-12-05

Saved two-weapon final attacks have an explicit GC keep/suspend choice. Suspension
blocks the public attack API and available allowance while preserving original
weapons, penalties, used attacks and expiry. A changed decision during the roll
returns an unposted reserved use. The Play sheet explains suspension and hides
the attack control. Recovery restores only the unspent allowance. The current
Both Guns Blazing qualification still determines its penalty waiver; an unresolved
mixed-weapon scope still requires review.

All 5,177 Node cases, 35 focused browser checks, 988 engine fixtures, ESLint,
formatting and copy scan passed. Native Foundry at 1280×720 retained a spent
attack, refused a suspended public attack, preserved the −4 penalty, showed the
explanation, restored only one unspent attack on Undo, and retained expiry and
original history with no page errors.

## Drained Darting-family final attacks (B-195), 2026-12-05

The GC can keep or suspend the final attacks granted by Darting/Flashing Weapon,
Follow-Up Shot/Hail of Fire and Two-Hit Combo/Warrior's Grace. Suspension keeps
the original attack/skill penalty, declaration, use count and Initiative Count
expiry. The public final-attack API refuses before asking for a target or reserving
a use. Its roll-boundary validation also catches a changed decision and returns
an unposted reserved use. The Play sheet explains the suspension and hides the
attack control. Recovery restores only the original unspent allowance.

New rules cases cover all three families and a decision changed during a roll.
The full-Play browser case confirms visibility. Native Foundry at 1280×720 retained
a previously spent attack, blocked the public API, kept the −4 penalty, showed
the explanation, restored only the one unspent attack on Undo, and retained the
original expiry and history with no page errors. All 34 focused browser checks,
988 engine fixtures, ESLint and the copy scan passed.

## Drained Superior Cover review (B-195), 2026-12-05

Superior Cover joins the GC's explicit keep/suspend review. Suspension removes
only its DR contribution. Physical cover, the accepted −2 attack/skill penalty,
the original declaration identity and the original Initiative Count expiry remain.
Changing physical cover keeps the suspension attached to that declaration;
malformed cover still requires review. Recovery cannot restart an expired benefit.
The Defense group explains the suspension even after its feat is lost.

Two new rules cases and a full-Play browser case cover these boundaries. The
native 1280×720 flow passed Cancel, numeric DR suppression, retained skill penalty,
sheet explanation, Undo and original expiry, with unchanged saved history and no
page errors. All 5,172 Node tests, 33 focused browser checks, 988 engine fixtures,
ESLint and the copy scan passed.

## Drained temporary bonus-die review (B-195), 2026-12-05

Current Master Plan, Strut, Adrenaline Junkie, Fortunate, Favored Gear and compulsory
skill-check dice join the explicit review. Suspension blocks their use for payment
and excludes them from possessed-die counts without changing balances, original
grant evidence or expiry. Spent grants are included because Undo may return their
dice before expiry. Each grant retains its own decision and recovery threshold.
Payments read the current Drained decision at their funding boundary.

Existing item/check restrictions, invalid-grant review and source ownership checks
still apply. Suspension does not hide malformed dice or a missing compulsory
check, and recovery cannot reactivate a grant after its scene, session or combat
has ended.

Eight new cases cover all six sources, independent choices, spent/refunded balances,
original expiry and malformed histories. In native Foundry at 1280×720, the public
spending API spent the original Strut die, the GC reviewed its empty balance under
Drained, and Undo of that earlier spend returned the die while keeping it
suspended. A new public spend performed no action and changed neither balance.
Undo of Drained restored the original die; ending only the QA combat then kept
it expired after restoration. The original grant remained unchanged and no page
errors occurred.

## Drained Combat Expertise review and status visibility (B-195), 2026-12-05

The GC can keep or suspend a saved Combat Expertise Defense bonus. Its original
attack/skill penalty and full-round window remain in force, and another declaration
cannot replace the tradeoff during that window. Undo or recovery before expiry
restores the original bonus; restoration after expiry restarts nothing. The
explanation appears in Defense, where it remains reachable without stance tools.

An ongoing Intense Stance also keeps its status group while holding, paying off
or suspended, even if the initiating feat and saved stance are absent. An expired
history alone does not leave an empty group. Browser checks render the full Play
template with its real visibility decisions to cover both cases.

The native 1280×720 Expertise flow passed Cancel, numeric bonus suppression,
retained −3 skill penalty, the full sheet label, Undo and original expiry, with
the saved tradeoff unchanged and no page errors. The instrumented rage/stance
flow passed again, including the full-sheet stance explanation, with no
missing-effect notices or page errors.

## Concurrent Count condition cleanup (B-493), 2026-12-05

Native instrumentation traced the missing-effect notification to two turn-start
callbacks deleting the same flat-footed Active Effect before either native
response arrived. Condition writes now run in order per actor and re-read the
current sources after the preceding write. The second request sees the condition
already cleared and performs no duplicate deletion. The same ordering protects
opposing requests and independent statuses held by one combined effect; a failed
write does not prevent a later retry. No notification filter was added.

Four regression cases use delayed native-style responses to reproduce duplicate
removal, opposing create/clear requests, combined-effect removals and retry after
failure. The original instrumented 1280×720 combat flow now passes without a
missing-effect notice or page error, including the Drained bonus, End/Cancel,
Undo and original-expiry checks.

## Drained timed combat bonuses (B-195), 2026-12-05

The review now includes a running Berserker rage's attribute bonus and an Intense
Stance's attack/damage bonus. Suppression leaves the rage, Enraged status, original
duration and declared holding round intact. An Intense Stance cannot restart
during a suspended payoff window. Recovery uses only the original remaining
window and cannot revive either expired benefit.

The sheet keeps an existing rage's End control when its feat is suspended, without
offering a fresh activation or an empty use counter. Losing the feat cannot make
calming down free: an active rage still requires the half action, while an expired
rage can end immediately and apply its aftermath. That dialog names its action,
validates the declared cost and preserves Cancel. The result uses the current
character name and correct singular/plural rounds and minutes.

Three new rule cases cover contribution-only suspension, retained holding costs,
restart refusal, recovery, expiry and the lost-feat ending cost. Two browser cases
cover the remaining End control and stance suspension after the initiating feat
is lost. The touched rage markup is split into readable lines; the long-line and
first-person ratchets both fall.

In the isolated Foundry combat at 1280×720, both bonuses were suppressed while
the rage and Enraged condition continued. The lost-feat End control required a
half action, Cancel kept the rage, and Undo restored both original bonuses. After
advancing only the QA combat beyond the saved windows, full restoration restarted
neither bonus and both original histories remained unchanged. The run reported
no page errors. The stale-review guard also correctly refused reviews overlapping
automatic Count/status updates; the final run waited for those updates to settle.
The same pass exposed a background missing-ActiveEffect notification, tracked
separately as B-493.

## Drained Mental Leap review (B-195), 2026-12-05

Active Mental Leaps join the explicit benefit choices in agent and NPC Drained
reviews. Each original activation can remain unchanged or lose its attribute
bonus until a chosen loss returns. Its saved use, duration, early ending and
subsequent exhaustion/unconsciousness remain intact. Recovery and Undo use the
original remaining time, and cannot restart an expired boost. The Play reference
shows a suspended boost and its time remaining, with the existing early-end
action still available. Changed Drained benefit decisions during a roll retain
the dice for GC review.

Five new rule cases cover independent decisions, partial restoration, preserved
costs and clocks, negative consequences, early ending and changed history. A roll
boundary case covers both native and timed decisions. The native 1280×720 agent
flow passed Cancel, missing-decision refusal, numeric bonus suppression, the
sheet label, Undo and full restoration without changing the original use. No
page errors occurred. Other timed ability histories remain under B-195.

## Drained native effect review (B-195), 2026-12-05

Agent and NPC Drained forms now list native actor and transferred item effects
that change numbers or statuses. The GC must explicitly keep each unchanged or
choose how many lost levels may remain before it resumes. Earlier suspensions
appear with their chosen threshold. The saved effect documents, timers, disabled
states and expiry are untouched; only their applicability is temporarily
suppressed. Partial recovery follows the selected threshold, and Undo removes
the associated suppression. An effect changed while a review is open invalidates
that review before it writes.

Seven focused cases cover actor/item decisions, agent/NPC recovery, expiry,
disabled effects, status-only effects, malformed imports and later applications.
The native agent form required both decisions, suppressed the corresponding
numeric modifiers, restored them through Undo, respected partial restoration,
kept an expired effect inactive and refused a concurrent edit. The NPC form
passed Cancel, suppression and restoration without changing its effect. Both
native clients reported no page errors. Two browser cases cover named choices,
keyboard correction and layout in light and dark themes at 1280×720.

Ability-specific timed histories remain under B-195; this pass does not treat
those histories as native Active Effects.

## Dialog actions above notifications (B-492), 2026-12-05

System dialogs now follow late notifications, form growth and viewport changes.
When a visible notice overlaps the dialog horizontally, the dialog moves up and
its maximum height leaves room for the notification stack. The body can scroll
while the footer remains reachable. Existing entries and focus are preserved;
the previous height limit returns when the notices leave. Observers disconnect
when the dialog closes or is removed.

Three browser regressions cover late notices, conditional growth, a 640×360
viewport, side notices and removal. In native Foundry at 1280×720, the corrected
transmission form kept its action above both the NPC-import notice and core
resolution warning. The complete transmission, interrupted Resume and Undo flow
passed again without page errors.

## Relay sender authentication (W2), 2026-12-05

Foundry 14 supplies the querying User in the handler's second argument. The relay
now resolves that sender from the world's users and requires the payload's user id
to match. Missing context, an unknown sender and another player's claimed identity
are refused before handlers run. A GC sender remains refused because GC actions run
locally.

In the isolated Foundry 14.370 world, Player A queried the GC while claiming the
GC's id; the context still identified Player A. With the fix installed, queries
claiming the GC or another player were refused without marking the card, while the
actual owner's query succeeded. Native cover and critical reviews still opened
only after the GC pressed Review, returned focus on Cancel and left three action
dice unchanged. Both client sessions reported no page errors.

The follow-up query audit also restricted network resource-lock acquisition to the
sender's owned actor scopes. A holder cannot borrow another user's token or release
that user's lock. The original holder can still release after ownership changes.
Abandoned-lock cleanup requires the querying user's ownership as well as the elected
writer and existing stale-bookkeeping checks. Native two-client checks refused
forged and unowned acquisition, allowed owned acquire/release, refused cleanup on
an unowned actor and cleared the owned actor's stale lock; the unowned lock remained
in place and neither client reported page errors.

## Contagious disease transmission, 2026-12-05

The GC can transmit a tracked contagious disease from an agent or NPC sheet.
Contact qualifies directly; inhalation requires at least ten rounds within 100 ft.
A recipient begins primary incubation with one dose. An existing infection gains
one dose without another onset roll or a reset of its incubation.

The original recipient, route, exposure time and onset dice are kept on a private
GC-authored card. Resume reads that journal, including after the carrier is cured;
player-editable actor fields cannot redirect it. An applied exposure is marked on
the recipient atomically with its hazards. Undo retains that consumed marker, so
resuming cannot apply the same exposure again. An unapplied event can be cancelled
with a reason. Recipient details never go on the carrier's player-readable flags.

Ten new regression cases cover thresholds, cancellation, immunity, concurrent
submissions, interrupted writes, lost responses, journal authorship and Undo.
Native Foundry verified the NPC-sheet control, cancelled and invalid forms without
dice, one onset roll, a fresh primary-phase recipient, private history and Undo
without repeat exposure. An injected target-write interruption also resumed the
original stored Foundry onset roll and applied one dose without new dice. The
native run reported no page errors.
The notification/footer overlap observed during this run is tracked as B-492.

## Reviewed advancement while Drained, 2026-12-05

The owning GC can approve Add Level while Drained. Advancement checks and class
limits use a temporary full-career calculation; the active projection and loss
history stay in place. Expert entry still uses the active career level and
prerequisites. Pending recovery, stale approvals and unreviewed retained benefits
block advancement. After the addition, the new retained build must be reviewed;
full restoration reconciles grants from the permanent career.

In native Foundry, Cancel kept the three-level career unchanged. Approval added
Career Level 4, preserved the one-level loss and required retained-benefit review.
Review completed without changing the old career rows, and full restoration
returned Level 4. The disposable actor and receipts were removed; no page errors
were reported.

## Drained retained-build invalidation, 2026-12-05

Reviewing a changed owned build now discards retained-level views saved against the
old build. Only the newly reviewed level keeps its choices, so later partial
recovery cannot retain a different option that now occupies an old array index.
An unchanged owned build keeps its other reviewed views. Regression coverage also
checks that reviewing an imported career gain retains the complete advancement
record, consumes one original recovery roll and restores the full new career.
Held-benefit handling remains open.

## Terminal Situation player funding, 2026-12-05

The GC spend dialog can charge an agent's ordinary action dice for a Terminal
Situation. It shows the payer and cost, applies Shaken surcharges, refuses combat
and Shaken IV, and keeps the existing GC ruling for the victim's outcome. A cost
that changes while the dialog is open requires another press after review. The
resource transaction rechecks the cost and ownership before payment; the result
names the payer and leaves an Undo note.

Native Foundry at 1280×720 showed 3 → 2 for an ordinary spend and 3 → 1 for Shaken
II. Cancel preserved the balance; the changed surcharge required a second press.
Neither spend rolled dice or changed GC dice, and Undo restored three personal
dice. Both result and Undo paths completed with no page errors.

## Unused rule alternatives removed on 2026-12-05

The maintenance review removed seven unused campaign-rule helpers and eleven unused
damage exports, plus the two private helpers only those exports called. Production
imports and internal calls were checked before removal. The active campaign,
falling, independent acid-source and laser workflows remain in their existing
modules. Tests of those workflows remain; obsolete assertions for the removed
alternatives were deleted, and laser distance coverage now uses the production
weapon-damage planner. Legacy acid-record shape coverage remains explicit.

## Reopened audits reviewed on 2026-12-05

The parked findings were reopened at Sacha's request. These bounded reviews resolve
the old audit placeholders; concrete missing-rule and restructuring projects remain
in the backlog. [Native evidence](qa/native-reopened-audits-2026-12-05.json) records
the measurements and UI checks.

| Finding | Review and outcome |
| --- | --- |
| B-092 | At an 800×450 viewport, equivalent to the available space at 200% on 1600×900, the Console fits at 480×434 and raises above the sheet. Opening it now moves keyboard focus into tool search; an already focused Console control keeps its place. |
| B-140 | The native Skills setup step opens Skills and focuses a skill purchase; the Feats step opens Abilities and its browser search. Closing the browser returns focus to the sheet. The screenshot review confirms a progress checklist with a separate browsing surface. |
| B-157 | Reviewed all 89 counted strings in their source context. They are participant declarations, review attestations, nested grammatical parts or the ability name I Can Swim. These uses follow the guide's declaration exception. Corrected Home Turf's missing spaces around 1 mile; the number-spacing lint now catches that form. |
| B-180 | The campaign-quality row was a running status list. Supported campaign paths and gear restrictions have regression coverage; scene circumstances remain GC decisions. Concrete missing-rule work is tracked separately. |
| B-183 | Falling, elapsed time and fall-distance workflows retain recovery and historical validation coverage. No interrupted or historical defect was reproduced. |
| B-187 | Once-per-trigger and final-attack posting tests cover claim retention through reload, deletion, partial settlement and Undo. No additional failing trigger was identified. |
| B-189 | Reviewed the supported NPC numeric, condition, damage and save paths against their current tests. The old row supplied no additional ranked ability or failing case; missing-rule features remain separate implementation items. |
| B-190 | Map assistance already reads token boxes, grid/diagonal distance, elevation and walls. Attack/Defense dialogs use measured distance, adjacency and estimated wall cover, with GC review of circumstances. Current map tests and the native measured-attack checks cover this implementation. |
| B-193 | Raw classes, origins, feats, training, skills and gear checks, the engine fixtures and the local prose-copy scan pass. The old row named no remaining failing footnote or imported history; future concrete data defects belong in their own backlog rows. |
| B-194 | Companion and Origin-only creation retain their history, recovery and Undo tests. No imported classless history is waiting for review. |
| B-204 | A native one-die boost took 206.5ms with 13 document operations and spent exactly one die. The reservation/payment/Undo sequence preserves durability at that measured local time; this supplies the evidence the old row requested. |
| B-205 | Searching the last of 10,000 in-memory message-shaped records with core Collection.find took a 0.1ms median and 0.2ms maximum over 100 runs. The fixture measures lookup CPU cost; the actual QA world had seven messages. No lookup bottleneck was found. |
| B-208, WEB-05/H2 | In the 30-actor QA world, the level-10 actor prepared in a 3.4ms median (20 runs); sheet context took 3.5ms median and 13.3ms maximum (8 runs). These local measurements support the existing preparation/render structure. |

The profile used a disposable level-10 copy; its actor and messages were removed.
It measures localhost behavior. Network latency and physical device acceptance
remain properties of a real table's environment.

## B-409–B-414 completed

All six fixes were merged and pushed in `7d6c8aea` on 2026-12-03.

| Item | Change commits |
| --- | --- |
| B-409 | `2908913f`, `3a5addf4`, `a89951c0`: verified tooltip citations and browser coverage |
| B-410 | `70b5c226`, `9594bbf3`, `c209ca5c`: delegated owner approval, audit and native refresh/rendering |
| B-411 | `4095e932`: limited-use audit, persistent records, scoped/shared limits, corrections and replenishment |
| B-412 | `ec9d9f6f` and the native creation follow-up in `70b5c226`: canonical focus names and explicit unknown-entry review |
| B-413 | `d16ddae5`: complete, deduplicated Common Item catalogue and PC allowance accounting |
| B-414 | `8001250d`: explicit Common Item classification/filter and acquisition |

Validation: 5,033 Node cases, 350 browser checks, 988 engine fixture checks and 13
pack checks passed. Native schemas, package replacement/restoration, sample actors
and 36 RollTables (638 results) passed. ESLint and formatting passed; Stylelint
retained 32 existing warnings and no errors. The local copy scan found no matching
prose runs. Native Foundry 14.370 checks covered focus import and checkbox agreement,
owner approval in two clients, its default-off and revoked states, audit authorship,
NPC restrictions, Common Item filtering/acquisition, citations on skills,
feats, class abilities, conditions, combat actions and gear, and counter use,
correction, exhaustion, campaign-day replenishment and persistence after reload.
See [the limited-use audit](../limited-use-audit.md) and
[approval controls](../approval-controls.md) for the behavior and coverage.

The completed request details were:

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |
| B-409 | Add verified printed Spycraft 2.0 rulebook page references to tooltips wherever they help players or the GC look up a rule (including skills, feats, class abilities, combat actions, conditions and gear rules). Use consistent p./pp. formatting; omit references for purely interface-related help and do not guess page numbers. Keep tooltip summaries original. | Sacha, 2026-12-02 | M | request |
| B-413 | Audit the Gear browser and compendia for missing Common Items (player reports that Flashlight cannot be found). Ensure all identifiable Common Items from the rules and existing NPC/sample-agent common-item catalogues are available to PCs as searchable, selectable gear records. Consolidate duplicates, preserve period availability and source references, support ordinary custom Common Items where the rules permit, and verify that selecting them consumes the Common Item allowance rather than a Caliber I–V pick or Personal Possession. Add catalogue completeness and acquisition regression tests. | Sacha, 2026-12-02 | M | player report |
| B-414 | Add an explicit Common Items option to the Gear browser's Caliber filter, alongside the existing options. It must show Common Items only (not every Caliber 0 or unclassified record), work with search, category and era filters, and allow the user to clear the selection. Test filtering and acquisition, including Flashlight. | Sacha, 2026-12-02 | S | request |
| B-412 | Imported skill focuses can count toward the pick total without appearing selected in Training: an imported `Northern America (incl. Greenland)` does not match the canonical `Northern America (including Greenland)`, so Cultures shows 2/2 with only Western Europe checked. Normalize known aliases consistently on import, derivation and selection; deduplicate canonical names, preserve unknown entries for explicit review rather than silently charging or discarding them, and ensure pick totals, skill effects and checkboxes agree. Audit other focus groups for the same mismatch. Add regression tests covering this spelling variant, duplicates, unknown names and re-import. | Sacha, 2026-12-02 | M | code |
| B-411 | Audit every limited-use ability (class abilities, origin abilities, feats, NPC abilities and other limited-use benefits) against its rulebook usage limits and ensure each has a persistent record of uses, an accessible way to spend or manually record and correct a use, and replenishment at the correct trigger (round, scene, session, mission, day, or other rule-specific condition). Reuse the shared use-counter and usage-period machinery; automatically record successful automated uses and reset on authoritative period changes where possible, and provide manual controls for table-adjudicated uses or resets. Respect shared pools, variable limits, character-specific conditions and non-replenishing uses; show remaining uses and reset conditions, prevent double spending/resetting, preserve state across reloads, and test use, undo/correction and reset behavior for PC and NPC owners as applicable. This is a functional coverage audit, distinct from B-146's parked counter-format cleanup. | Sacha, 2026-12-02 | L | request |
| B-410 | Add a GC-configurable world setting to let PC owners tick approval checkboxes on their own characters and items (including Possession approval), without requiring the GC to click. Audit other GC-only approval checkboxes for the same treatment where appropriate; enforce the setting in both UI and document validation, record who approved, and keep existing GC-only behavior when disabled. Do not grant GC privileges or access to unowned documents. Distinguish this from Trust the table (dialog declarations) and automatic relay approval. | Sacha, 2026-12-02 | M | request |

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
| `RW-` | The old `remaining-work.md` (now [archive/build-notes-2026-11.md](build-notes-2026-11.md)), by line |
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


## Earlier native verification

**Native checks, 2026-12-03:** an isolated Foundry 14.370 world passed schema/package preparation and first-load sample imports.
The native token ruler rendered the green/yellow Speed boundary and positioned distance/action labels. Native keyboard/dragging
movement methods shared one allowance, charged a second half action when crossing Speed, and left free/forced movement uncharged.
A separate owning player client moved and recorded the action with no GC connected (B-287). A one-round knockout remained through
the round boundary and ended when its originating Count returned (B-391). A failed electrical Fortitude save applied nausea
and knockout together and queued its Count loss in the native world (B-304/B-363). Boost Defense and Athletics/Climb kept
invalid entries open with an inline reason; a conditional required field took initial focus and Tab stayed inside its
native dialog (B-274/B-360/B-408/B-280). A cover request survived a separate player client reload; repeated Resolve on
both clients kept one GC question, and cancelling it updated both clients (B-281). The owning player readied an action from
the sheet; the Console trigger kept token selection, displayed the held half action and notified that player. Alt+1 opened
the readied agent's attack; spending its held action resumed the interrupted combatant without another charge
(B-295/B-306/B-343/B-385; the token-selection part of B-389). At 1366×768 the native Console kept Next turn visible
while scrolling beyond Combat, its outer wrapper could not scroll, and an unavailable action remained keyboard reachable
with its reason shown and its handler blocked (B-344/B-345). With Fatigued and stress/subdual meters visible, the Play
rail fit its 634 px native viewport. The Skills table was 542 px inside its 548 px pane with 76 px above it, so B-348 was
already fixed. Next setup kept a 72 px height across short and long choices; meters keep each total/threshold together
and setup jumps center the field (B-347/B-348/B-405). Other live checks below remain outstanding.

Native error and damage cards measured 290 px and 316 px with the main action first. Error Details stayed closed, NPC weapon removal offered Remove weapon / Keep weapon, and cancelling a critical explained that no dice were spent (B-351/B-357/B-395; the error-card part of B-370). Frozen cover damage now shows the amount reaching the target and offers no roll-changing controls.

Native setup navigation focused Profession, extra focuses, the new granted-forte field, a contact row and the ammunition configuration choice (B-396/B-370; navigation parts of B-380/B-389). Setup brings its sheet in front of browsers, flexible focus lists accept commas, and Derived shows completion when Class is available.

Critical dialogs restrict ready-made effects to the recorded target kind and show their final adjusted price, including target role and Shaken/Jinx where applicable. Native activation displayed 3 dice for a base-1 effect against a +2 role. An empty ordinary pool disables paid activation with a reason while preserving free effects and eligible bonus dice (B-335/B-374). The full Node suite passed 4,966 tests after the setup and compact-card changes.

A native owning player requested a critical from a separate client. Only the GC received its effect/payment dialog; duplicate requests stayed on one question. Cancellation preserved the pool, while GC approval spent exactly one die and updated the player card. Direct player self-approval is refused, and the request records the deciding GC (B-320).

Native Burst and Autofire damage advanced from hit 1 to hit 2, offered Apply, then offered no further damage. Cover review accepted the two counted original rolls rather than every fired shot, retained the checked +2 bonus for grade-3 cover, settled one target hit and allowed Finish. The earlier multi-shot report is no longer reproducible (B-294/B-319); numeric cover bonuses now survive review, damage ledgers and NPC Defense adjustments (part of B-356/B-372/B-382).

Quick/mob attacks now wait for an owning player's checked Defense and leave interactive cover review on the card. A native two-client check posted two attacks without a cover prompt, coalesced repeated Defense clicks, visibly refused a late answer and resolved the valid answer against its checked 11. Mob advancement waits on unresolved cards and rejects changed turns. Default Resolve also reuses checked Defense for a hidden opponent, with a warning that a hidden miss ends boosting (B-356/B-372/B-382/B-369).

Hand-set values now remain on the card face, including the selected cover and map comparison, for GC-authored and relayed resolutions. The opening map value and an explicit edit marker prevent later movement from creating a false hand-set note. Browser verification also showed a teammate's public Hit word and map comparison outside closed Details (B-376; the public-outcome part of B-338).

A persistent polite live region now announces current attack totals/outcomes, damage, Initiative Count, conditions, resource changes and newly due saves. Turn/Ready notices, waiting-card catch-up, browser result counts and Ready to play transitions use the same region. GC-only checked-Defense delivery and settled attacks are deduplicated; secret cards stay silent for players. Native two-client verification confirmed hit, vitality and Prone announcements and a live region surviving a complete sheet redraw (B-338/B-377; cue parts of B-336/B-399).

Attack dialogs now preview the net modifier in both the action button and a spoken status line. Native verification changed −1 to +2 after a +3 circumstance and cancelled without rolling. Attack cards show the net modifier and public Defense; hidden Defense stays hidden. Melee dialogs measure an already-selected token and show Reach or an explicit unavailable-map line. Unchanged defaults no longer count as configured circumstances, and known opponents precede allies (B-336/B-399).

Builder tables now Tab down their primary columns before Misc, with normal exits and reverse navigation. Native checks confirmed Strength to Dexterity, Game terms opening from the agent sheet, and direct navigation to full category labels in a controlled Charisma-loss fixture. Reminder counts use the singular correctly; compact overspend badges retain full accessible explanations, and Lifestyle appearance explains its four affected skills (B-366/B-367/B-381; naming parts of B-349).

Unclassified physical gear now blocks Gear completion; pending Possessions instead name the GC approval step. Charisma pick losses remain setup errors, and classes without Wealth receive a permitted-source remedy. Native two-client verification refused player self-approval, preserved pending gear on cancellation, approved selected items, and restored pending state with Undo. Fresh requests replace old item proofs, including after deleted test items. Add gear opened its selected name field and announced the new item; Remove contact remained hidden in Play (B-297/B-337/B-364/B-401/B-388/B-397).

Feat Add and setup reminders now ask for the required feat or ammunition choice directly; cancelling keeps the reminder. Native Add offered only paid/granted Weapon Focus proficiencies, focused the choice and closed the browser after Save. Exhausted picks disappear under Qualified only, whose empty state explains the hidden matches; the full list disables Add with its reason. Bonus-slot navigation preserves its tree, changing sources resets the tree, and overspend navigation points to the newest feat’s Remove control. Unpaid proficiency reminders identify their exact checkbox; pistol/revolver search respects the recorded kind. All 4,983 Node tests and 341 browser tests passed (B-334/B-279/B-286/B-400/B-342/B-380; tree-filter part of B-387).

Dialogs now share one focus-return handler, recording pointer openers even when Foundry does not focus their buttons. It restores replacement controls on the same card or row and stops repairing after the user moves on. Native cancellation returned to the skill, damage-card and active NPC Attack openers; contact removal focused the following row, and Wealth arrow keys kept their field. Item deletion chooses the adjacent visible row. Attribute overspending, purchase-time rank limits and rejected ranges mark affected controls and announce their reasons; corrected fields clear those markings. Focused checks passed 33 Node and 34 browser tests (B-284/B-341/B-340).

Builder headings now name their section without its buttons, and previews omit a repeated introductory title while retaining the description. Browsers stagger within the viewport; Browse kits starts on kits. Repeated Next skills visits another eligible purchase field without forcing a rank into a class skill left at zero. Versatility excludes Talent-granted class skills, and Contact picks and Wealth allocation counters state what they count. Native Gear tables fit their 542 px pane, badges stayed within their tiles, and browser hover/selection preserved row heights. All 346 browser tests passed; the full Node run exposed one incomplete DOM fixture, repaired and rechecked with 64 affected tests (B-349/B-350/B-361/B-387).

Damage entry now focuses its amount first. Sheet redraws preserve unnamed disclosures and their summary focus; the native Set condition workflow retained both after Foundry focused its content wrapper. Bruise-only critical adjudication explicitly reports its effect on the paid critical, and melee Resolve shows Reach or an unavailable-map explanation. Cover contact names the character as the protected target rather than the cover. Native Attack, Resolve, cover-contact, cover-save and player Defense dialogs fit 1366×768. Player Defense leads with its attack-specific total including mapped cover and offers attacker-source controls only for readable candidates. Focused verification passed 164 Node tests and the affected browser checks (B-362/B-386/B-389/B-406).

Damage saves now use Roll save, Confirm save and Apply save consistently for their successive steps. A recorded DC offers only its valid confirmation outcome; the completed card applies the result directly and refreshes on ledger changes. Native verification confirmed and applied a save entirely from its card, then bound a separate owning player’s secret save on both clients before handing it to the GC. Unrelated card updates cannot suppress an action’s standalone agreement note. The Console’s cover step also distinguishes the cover name from the protected target. Pipeline registration/order, graph and focused save tests pass; all 348 browser tests passed (B-378/B-393; Console wording follow-up for B-389).

Dead or destroyed targets now clear stale damage/attack steps and End-turn warnings. Cards refresh when death changes, preserve paid-critical history, and visibly explain that no dice were returned. Unconscious and dying characters remain valid damage targets. Native verification and 258 focused Node tests passed; all 348 browser tests passed (B-402).

All remaining update deletions now use `deletionEntry`, migrated in resource/service, character-document, gear/class-app and combat/clock families. Legacy fallback results remain equal; the 4,989-test Node suite passed after the document migration, followed by 247 gear/class tests and 242 combat/clock tests. An AST guard prevents new deprecated update keys, and native Foundry verified whole-counter and nested-field deletion without changing unrelated values (FV1-09).

NPC Damage saves and applied hazard saves now link their Undo notes to their original result cards. Undo visibly marks those cards while retaining the original roll and consumed hazard outcome. Damage-application recovery also retains the save link. Native Foundry verified NPC restoration, hazard restoration and refusal to replay a consumed hazard; 250 focused Node tests passed. B-407 retains only its sheet-line reproduction question.

Native follow-up verified Mission draft keep/load/delete, team-check roll buttons, docked Console scroll retention (350 px before and after), and Joint Action ordering for its one round and restoration afterward. Native UI verified eight agent/NPC tooltip controls and four card kinds, NPC breakdown privacy on a player client, saved light themes, the hidden player clock, Alt+C and the minimized NPC title. This exposed missing NPC save breakdowns and missing graded-NPC Play save buttons; both are now provided with prepared totals and appropriate base labels. Focused tests passed 33 checks (B-255/B-030/B-050/B-191/B-258 and related live checks).

The native one-GC lifecycle now verifies Start mission advancing an injury once, Begin session creating the correct GC pool, Next scene and End mission counting the played scenes, and the character-sheet XP settlement recording 100 XP while refusing a repeat. The GC spend dialog also showed its cost before cancellation. All 348 browser tests passed with the NPC save controls.

Native card verification covered GC boost Undo restoring both the result and pool, Show the card outlining its source, and the actual right-click GC ruling menu retaining its reason. Blast containment and covering-body fields retained entered values. Under Bloodbath, Decline spent one action die and its Undo restored both the die and the card decision (B-037/B-246/B-265/B-263).

Native two-client First Aid verified a medic treating another player's agent through GC Allow. The medic could not directly write the patient; healing and the card's patient mark were correct after approval. A player without Query users received the explicit permission remedy (RW-404–RW-408).

Native vehicle checks deployed catalog statistics, assigned a driver, tracked travel and refueling, and opened the control-check dialog. A chase between two vehicle actors completed a full round and consumed fuel. Seduction, infiltration and hacking each completed strategy selection, opposed results, advantages and the next round through native dialogs. Advanced combinations remain outside this smoke pass.

Native player controls verified Alt+E advancing an owned turn, including the idle-turn second-press safeguard. The own-turn controls fit 1366×768. With Chat hidden, a Resolve notice appeared once, a recorded hit produced one new Roll damage notice, and neither chat redraw nor opening Chat repeated the notices. Combat led both the docked and windowed Console (NP1-21/UX1-25/DC1-03/DC1-04).

Triumph now passed its native targeted-witness flow and exposed a nested Undo case: the outer action restored the NPC but had not linked its generated Damage save. `withUndo` now collects only newly created saves by this user for characters the step actually changed, including completed effects before a later failure. Native Triumph Undo restored the track and marked the original save. Focused tests passed 252 checks, including old-card, other-author and other-character exclusions (B-266; B-407 Undo follow-up).

Native cancellation checks verified Apply damage leaving health untouched and restoring focus to its card, plus Attack restoring focus to its sheet opener. The main controls used action names. A temporary runtime translation fixture appeared in the Apply button and recorded-result guidance, then was restored (B-248/RW-173).

The native NPC sheet package controls verified that changing Threat Level alone retained the current loadout, previewed and applied the suggested package, and then restored the fixed loadout. This complements the native schema check covering package replacement and restoration for all 20 core templates.

Native physical canvas checks verified a 40 ft. drag on a character with Speed 35: the ruler was green through 35 ft., yellow over the final 5 ft., and read 40 / 35 ft. and two move actions. Dropping charged two actions. The actual Token HUD selected Free / forced; a wall-blocked drag then retained a finite ruler, stopped at the wall, and charged no additional action. The normal movement test disabled the GC's unconstrained-movement override and restored the test world's preferences afterward (B-332; wall-ruler check 41).

B-392 follows p.332: fully stopped hits lose their accompanying effects, including critical effects. The dialog now
explains the bruising default, names Keep critical as a GC override and points to the paid activation's Undo.
Its receipt records which rule or override applied. Native checks verified cancellation without damage, the default
bruise with zero automatic failed saves, and the override with two. All retained the original two-die paid activation.

B-407's save-card Undo and Console scrolling were fixed above (B-344). Its remaining label report was not reproducible:
two simultaneous native agent sheets kept their own damage-button names, card actor/weapon UUIDs and pending stress
meters; damage changed the intended target's health. Bravo's damage did not borrow Alpha's attack. Code, Git/PR history
and the connected project history supplied no more specific line. The old label report is closed as unreproduced,
not as an additional code fix; reopen with the actual line and steps if it recurs. Sources: DS33-10, XG33-06, XG32-04.

- Native verification closed the old to-do checks: an owning player's Fortitude button opened its Save dialog and cancellation returned focus; a blast drew grid-aligned rings and defaulted the actor beyond a wall to blocked and unticked. (RW-404 to RW-408)
- Native combat-sweep links opened and cancelled contagion, fire, typed damage, survival, Anticipate, Stand Off,
  Tire, Coup de Grace, Ready cancellation and Grapple dialogs. Rest recovered vitality; opposed-card comparison
  confirmed the winner and loser. A damage report retained its Save button after cancellation, then posted its
  requested save with Apply on that card. An untargeted blast opened its manual-distance table. In two clients,
  a player never wrote an unowned target's health: GC refusal preserved it and GC approval applied the damage.
  These close the old combat-sweep/main-loop checks alongside the native checks recorded above.
  Native Apply-save checks consumed all 17 supported kinds, including
  contagion recovery, fire/acid tracking, cover-fire penalties, scarring, bang/flash, explosive saves, vacuum, typed injury,
  survival, Stand Off, Coup de Grace, Ready cancellation, massive damage and stress thresholds. Applied cards no longer
  offered Apply. The earned grapple benefit chooser opened and cancelled correctly. Native checks also opened the NPC Anticipate opponent/result dialog, reloaded
  firearms from both agent and NPC rows, saved the weapon's loaded-shot field with spare shots visible, and saved
  stress and subdual through a special NPC's fields. (RW-290, RW-349)
- Native critical checks cancelled and retried activation without spending, then approved one wounds preset with one
  charge. A ready-made firearm Dud charged the GC once and changed the weapon state. A confirmed attack offered no
  further Confirm result (13e). Critical activation stopped when linked damage was rolled: printed p.62 requires the
  decision before the roll, correcting the old review's "until damage is applied" wording (13d).
- Native incoming Defense showed Anticipate's opponent checkbox and added its recorded +3 dodge (13 to 16).
  The GC Console's four combat references posted encounter, deviation, gas and surface results. A browser with
  unused bonus-feat sources defaulted to Career/origin/other feat choice (24c).
- History resolves two carried references: UX-02 was consolidated into B-016 (combat/scene identity), fixed in
  `3b81e734`; UX-03 into B-040 (dialog controls, sizing and focus), fixed in `97137b56` and checked again in the native
  dialog passes above. These are duplicate checks. The unidentified J8 reference is parked below.
- The header-buttons check (CSS-01) found native 24×24 px controls. Spycraft headers now use the existing 36 px control
  token without changing header height. Native landscape touch opened the controls menu and closed the sheet;
  regression coverage and all 349 browser checks passed.
- Two native GC clients raced for one remaining GC die: exactly one payment callback ran and both clients converged
  on zero. A native 1366×1024 landscape touch client tapped Save/Cancel and Skills/Play, restored focus and kept the
  sheet/actions in its viewport. Phones are outside the style guide's supported scope (9.2), so the old phone-layout
  check is withdrawn. Chromium's native accessibility tree exposed the Save/damage names, h1/h2/h3 hierarchy and
  polite status announcement. This verifies the programmatic requirements, not spoken output from an assistive app.

## Closed findings from the 2026-11-28 review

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
| B-215 | The CI lints of style guide 11.2 (banned terms, glued numbers, fragmen | Done | Written as tools/test-style-lints.mjs and run by npm test. Hard rules (count nought): banned terms, glued numbers, hyphen ranges, developer words, template anchors, authored title attributes, name branches, text under 13px. Ratchets that may fall but not rise: fragment keys, receipt, actual, recorded, first person, strings over 160 and over 300 characters, literal colours. Fixing the hits found 17 glued numbers, 3 uses of a banned term, 2 of RAW and 5 authored titles. |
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
| B-101 | Feat activations are keyed by item name in templates and appear only o | Done | Already on main: feat buttons are declared in data (module/sheets/feat-actions.mjs) and no template branches on an item's name, which is now a lint. This pass also shows those buttons on the Play tab under Abilities in play, each with its feat's name as the tooltip. |
| B-102 | Attribute checks never open a dialog; saves open one only for Reflex o | Done | A click on an attribute check or a save now opens a small dialog with the modifier the GC set (it joins the total and the card's breakdown); Shift-click rolls at once, as for skills and attacks. Saves rolled for the player by a hazard or a damage event still ask only when the save has a choice. Not added: a visibility choice, since Foundry's own roll-mode selector above the chat box already sets it, and an Initiative dialog, since Initiative is rolled from the tracker or the console for the whole fight. |
| B-110 | `?` explanations for game terms on the console and NPC sheet, from one | Done | A shared list of game terms (module/apps/glossary.mjs), each explained in one line in the system's own words: opened from Game terms in the console's Reference section, and shown as the tooltip on Threat Level, Caliber and Standing in the mission facts. Sheets can read a term from the same list. A ? in each header linking to the docs was dropped: the docs live on GitHub, not in the world. |
| B-111 | Level-up as one guided path: after the vitality die, chain skill point | Done | Adding a level in a class the agent already has now turns the sheet to Edit with the To do list open, which lists what the level leaves to choose (skill points, a feat, class choices), each a button that goes to its step. Choosing feats inline on the row instead of from the browser was left out: the browser is where prerequisites are checked and explained. |
| B-124 | `game.spycraft2.gc` functions open dialogs and take no arguments; GC t | Done | Any console button that needs no row or combatant can be dragged to the hotbar, where it becomes a macro that runs game.spycraft2.gc.run with the tool's name; the same call works in a hand-written macro. Functions that take arguments already do (spend, recordFluidEvent, the NPC tools). The token HUD and token right-click were left alone: the console's acting block and the tracker's menu already hold those steps. |
| B-120 | Console: icons on buttons follow no rule; vague or mismatched labels.  | Done | Already on main: console buttons are text only (the one icon is Open in a window), so there is no icon rule left to break; this pass wrote a one-line tip for each button (B-034). |
| B-121 | Mission facts were measured stacking as full-width tiles (564px). `.gc | Done | The mission facts are an auto-fill grid in the stylesheet; confirming they no longer stack in a live console moved to Live checks owed. |
| B-122 | Raw `COMBAT.RollAll` / `COMBAT.RollNPC` tooltips on the tracker: proba | Dropped | The raw COMBAT.RollAll and COMBAT.RollNPC keys are Foundry core's tracker buttons, not the system's. If they still show in a live world it is a core translation gap; noted under Live checks owed. |
| B-129 | Settings: related combat and approval choices sit among long hints; li | Done | The Campaign qualities section has a Table settings button that opens the system's settings (see B-056). Shortening the setting hints themselves falls under the string-length ratchet. |
| B-130 | Reduced motion and theme: measured oddities whose source was not found | Dropped | The review measured oddities in reduced motion and theme but found no source and gave no steps to reproduce. Nothing to fix until one is seen again; light theme is under Live checks owed. |
| B-142 | Wounds help does not name the bands; thresholds on the Play reference  | Done | The stress and subdual thresholds on the Play reference grid now explain themselves on hover. Already on main: the round pips' hint says what two half actions buy, and the wounds help says when damage reaches wounds and what 0 means. Wound bands are not a rule this system tracks, so there is nothing to name. |
| B-144 | Prone sits four actions deep; the Play tab's button count needs a reco | Done | Drop prone (Stand up while prone) is among the Your turn buttons. The live council of 2026-11-28 (DC1-04) found the strip below the fold at 1366x768, after the attributes, weapons and skills, and with no Attack: it now sits under the round tracker with Attack for the weapon in hand, and the resolution guide closes the tab. The Play tab's parts hold 107 buttons in all, most inside closed groups; the recount is recorded here and trimming them belongs with B-143. |
| B-161 | The formula hint under Bonuses shows to every owner (not found in the  | Dropped | No formula hint under Bonuses exists in the templates any more (checked 2026-11-28), and the labels named in the row are already words. |
| B-162 | English literals in context builders; hard-coded English in attributes | Done | Fixed the English literals found in the GC dialogs (Spend dice, Disposition, conflict Strategies). New ones are caught as they are written only by review; text localised at load time (migration labels) was left, since a migration runs once and its label is seen by the GC who ran it. |
| B-254 | Words a new GC cannot place ("Caliber", "faced", "standing", "usage pe | Done | The words a new GC could not place now have a one-line meaning in Game terms and on the mission facts (B-110); a generated tooltip that repeats its label is no longer added anywhere (B-034, B-253). The status strip's wording was left as it is. |
| B-166 | Literal colours and stale fallbacks outside tokens; two token vocabula | Done | The first design pass's colour names (teal, bad, paper, brass) are replaced by the role tokens in every stylesheet and removed from tokens.css; a lint keeps them out. Literal colours outside the tokens are capped at the 16 that remain, and text under 13px is a hard lint. The font sizes in three units were left: each is a token reference or an em tied to its parent. |
| B-167 | Agent breakpoints measure the window, not the pane; nested scroll area | Done | Already on main: the agent sheet's breakpoints are container queries on the pane. Roll-option dialogs are a single scrolling box with room for the focus ring (B-085). |
| B-255 | Breakdown tooltips, the rest | Done | The NPC builder now shows what each graded statistic is worth beside its grade (B-065), which covers the graded tiles. Still without a parts list, and left so: skill error range, the vehicle sheet's figures, initiative cards (Foundry posts those itself) and the extra dice on a damage card. The live check of the tooltips that exist stays under Live checks owed. |
| B-263 | Bloodbath (p.406): free critical, every effect free, no refusal | Done | Row lost in the 2026-11-27 merge, and the Bloodbath handling was lost with it (the quality did nothing). Restored in criticalPlan: under Bloodbath an agent's or special character's critical hit has its one die included, a dearer effect pays the difference, a standard NPC pays as usual, and a Triumph's included critical is the same die. The card has a button to decline the critical hit for 1 action die (the GC's die for a special NPC). Sacha confirmed on 2026-11-28 that a dearer effect pays the difference. |
| B-264 | Cakewalk (p.406) | Done | Row lost in the 2026-11-27 merge. Already in code: module/apps/cakewalk.mjs. |
| B-192 | Unchosen roll of a choose-twice check not attached to the message | Done | Row lost in the 2026-11-27 merge. The unchosen roll of a choose-twice check is attached to the message (rolls.mjs, alternativeRolls). A second delivery roll is its own card. |
| B-269 | Animals (p.445): combat action list not checked | Done | An animal below Intelligence 5 is refused a Burst and a Pummel (p.445). The other listed actions have no button an NPC presses, so nothing else can be checked. |
| B-258 | Table of Ouch healing time not rolled or counted down (pp.142, 332) | Done | Starting a mission rolls each open injury's healing time once (shown in chat), moves it on by one mission and marks it healed at 0, under one Undo note; a Surgery takes 2 off the rolled time (pp.142, 332). A month of downtime is still marked by hand with Healed. |
| B-261 | Historical (p.407): dated item not taken as a gadget pick | Done | An item the campaign year has not reached is paid for with a Gadget pick while Historical is in force: the sheet warns about any other pick, the item's pick list offers Gadget, and the per-mission Caliber exceptions read it as a gadget (p.407). Weapons as gadget Housings stay under B-191. |
| B-265 | Blast in a confined space (p.343) | Done | The blast dialog takes the increments a space cuts off and rolls 2d6 for each, once, for everyone inside; it also takes the Constitution of a character covering the blast, which comes off before it spreads (p.343). Blockbuster turns the extra damage off (p.406). The GC still decides how many increments are cut off. |
| B-266 | Triumph (p.331): effect on witnesses is a card note | Done | A GC button on an attack Triumph's card rolls stress damage for the targeted opponents: 2d10 for a standard one, 1d10 once per session for a special one, under one Undo note, and reminds the GC of the Morale checks (p.331). Who saw it is still the GC's pick. A skill Triumph's change to disposition stays a card note. |
| B-206 | Helper copies and no innerHTML lint | Done | A new tools/test-code-health.mjs caps innerHTML assignments at the 4 that exist. The helper copies (esc, whole, say, post) are one-line aliases; merging them is churn across 100 files with no behaviour change, so they stay. |
| B-211 | Settings registered with no key list | Done | tools/test-code-health.mjs now holds the one list of all 43 settings with the file that owns each, and fails when a setting is added, moved or registered twice without the list. Keying by display name and unmarked test-only exports stay as they are: no fault is traced to either. |
| B-213 | Templates outside the formatter | Dropped | Tried on 2026-11-28: the formatter cannot read 42 of the 49 templates, because they put Handlebars blocks inside attribute values and use Foundry partials. Formatting them would mean rewriting each template first, for no change a player sees. |
| B-214 | Tests and tooling | Done | The 28 unused-variable warnings are cleared and the lint now allows none. One of them was a leftover Hybrid currency helper already replaced by the campaign policy. Still open by choice: a shared Foundry stub for the test files, a test inside Foundry, checkJs and a chat-card helper are each their own project. |

## The 2026-11-27 merge, compared

On 2026-11-28 the code was compared with main as it stood before that merge (commit 75b2b1b), three ways: every export that main had, every helper that lost its callers, and main's own 414 test files run against today's code. The merge kept main's features and replaced many implementations with the reviewed line's versions. Real losses were Bloodbath and the Delay line (both restored) and eight backlog rows (re-recorded, since closed). Of main's 4,119 old tests, 169 fail today, each because a workflow was deliberately reworked or a ruling changed, not because a feature is gone.

The Mission history proposal is also complete (B-050): stored drafts and completed
mission snapshots passed the native keep/load/delete and settlement checks.
