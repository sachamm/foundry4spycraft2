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

**Consolidated 2026-12-02:** overlapping open reports now share a work item. All original backlog IDs and review sources are retained; use the first ID when referring to a merged item. Mixed reports keep their distinct requirements in the matching workflow, with cross-references from any remaining row. Merging a report does not mean it is fixed. Historical closed/parked notes, live checks and open decisions below are unchanged.

**Integration, 2026-12-03:** the completed backlog fixes are integrated with the upstream 0.9.0 release. New requests B-409 through B-414 remain open: rulebook tooltip references, optional owner approval, limited-use ability coverage, imported focus normalization and the two Common Items browser tasks. Previously completed rows stay removed.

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

A second pass the same day went back through the 43 parked rows: six became Done (B-050, B-258, B-261, B-265, B-266, B-269), one Dropped (B-213), and B-191 and B-156 were partly built. The rest stay parked because they need a design from Sacha, a running world, artwork, or a measurement; each note says which.

On 2026-11-28 every then-open row was worked through: checked against the code, then built, dropped or parked.
Later reviews repopulated the open tables below. What happened to each old row is in
[Closed on 2026-11-28, with notes](#closed-on-2026-11-28-with-notes). A row marked Parked there is still a true
statement about the system and says what would reopen it; bring one back into a table when its time comes. What is
owed now includes the new B-409 through B-414 requests below, the [live checks](#live-checks-owed) and the
[open decisions](#decisions-the-reviewers-left-open).

**Latest validation, 2026-12-03:** 4,994 Node cases and 349 browser checks passed. Engine fixtures, pack/data checks,
native schemas, package replacement/restoration and RollTables passed. ESLint and formatting passed; Stylelint kept
its existing 32 warnings with no errors. The rulebook copy scan found no matching prose runs. The new upstream requests
B-409 through B-414 remain open below. Unreproduced and unspecified old findings are identified below;
physical-device and spoken screen-reader acceptance remain manual release checks.

## P0: wrong results, lost data, double payment

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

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

## P1: running the game

### Rules-reference tooltips

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |
| B-409 | Add verified printed Spycraft 2.0 rulebook page references to tooltips wherever they help players or the GC look up a rule (including skills, feats, class abilities, combat actions, conditions and gear rules). Use consistent p./pp. formatting; omit references for purely interface-related help and do not guess page numbers. Keep tooltip summaries original. | Sacha, 2026-12-02 | M | request |

### Combat from the console

| ID | Item | Sources | Effort | Evidence |
| --- | --- | --- | --- | --- |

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

## P2: polish

### GC surfaces

| ID | Item | Sources | Effort |
| --- | --- | --- | --- |

### Agent sheet, builder and browser

| ID | Item | Sources | Effort |
| --- | --- | --- | --- |

B-392 follows p.332: fully stopped hits lose their accompanying effects, including critical effects. The dialog now
explains the bruising default, names Keep critical as a GC override and points to the paid activation's Undo.
Its receipt records which rule or override applied. Native checks verified cancellation without damage, the default
bruise with zero automatic failed saves, and the override with two. All retained the original two-die paid activation.

B-407's save-card Undo and Console scrolling were fixed above (B-344). Its remaining label report was not reproducible:
two simultaneous native agent sheets kept their own damage-button names, card actor/weapon UUIDs and pending stress
meters; damage changed the intended target's health. Bravo's damage did not borrow Alpha's attack. Code, Git/PR history
and the connected project history supplied no more specific line. The old label report is closed as unreproduced,
not as an additional code fix; reopen with the actual line and steps if it recurs. Sources: DS33-10, XG33-06, XG32-04.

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

### Manual release acceptance

Physical tablet behavior and a screen reader's spoken/Braille output require human acceptance on those devices.
Broader multi-GC play and vehicle/conflict strategy, advantage, damage and mounted-weapon combinations also remain
playtest coverage, not identified failing cases. The native checks above cover their stated workflows only.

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
| Unidentified legacy code-council check | J8 | Only this identifier survived the consolidation in `98bd0130`; no requirement or reproduction exists in tracked history, the workspace reports or connected project history. Nothing testable can be inferred. Reopen with the original finding or an observable failure. |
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
