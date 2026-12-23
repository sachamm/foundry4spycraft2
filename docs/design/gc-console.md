# GC Console: the missions design (plan v18)

This is the plan the GC Console redesign is built from (tracking issue #474), followed by the Foundry 14 facts it
relies on. It is kept here for reviewers; the code under `module/apps/gc/missions/` cites its section numbers.
Everything it describes stays behind the hidden world setting `spycraft2.missionsNext` until the switch-over (#491).
Page numbers are the rulebook's printed ones; every example (operations, agents, villains) is invented.
Relative paths in the text (`../round-16/…`, `CHANGES-v16.md`, earlier versions) point into the design council's
working folder, which is not in the repository; `../verdict/FACTS.md` is the last part of this file.

## Plan: GC Console design, v18

Designer's spec for the Mission page rounds of the GC design council (briefs: `../../BRIEF.md` and `../BRIEF.md`;
changes from v16 in `../round-16/CHANGES.md`): the whole plan, with a view-only Mission summary page in each mission's
journal. Page numbers are the rulebook's printed ones; all examples (operations, agents, villains) are invented.
**v18 (2026-12-16, integration lead)** is v17 plus Sacha's three principles of 2026-12-16 (section 19), which rank
first in section 1 and win over anything else in this plan where the two differ.

**Owner's rulings (confirmed by Sacha, 2026-12-14):** no pausing; one mission in play at a time; flashbacks are story
scenes (4.8); **no wrong-mission recovery tool** (17). Start's full preview and deliberate confirm guard against a
wrong start (6.5); a wrong start is ended and filed like any mission, with no special case anywhere (4.2).

**Owner's principles (Sacha, 2026-12-16; section 19):** the GC can change everything, also off the rules; every
mission feature has a quick, narrated path beside the full one; fewest clicks for GCs and players, who play over
Discord with Foundry as the source of truth and no AI help.

### 0. Decisions in brief

1. **A mission is a JournalEntry** with its full record in `flags.spycraft2.mission`; its id and name are the
   journal's. Its first page, the view-only **Mission summary**, shows that record to GCs; once Filed it is the
   lasting record (4.9, 6.12).
2. **One record shape, one authority**: the `mission` setting holds the full record of the mission in play (or of
   the last filed, until the next Start) and is its authority, mirrored to its journal; every other mission's journal
   is its own authority.
3. **Four states** (Planned, Active, Ended, Filed); **four views** (Campaign, Prep, Play, Wrap-up); Combat unchanged.
4. **A story-scene plan**: one Intel Phase and two or more story scenes (p.423); maps link to story scenes; the Scenes
   directory gets badges and menu entries only. The console never says "scene" alone.
5. **Seasons are records**; **one write path** (named operations on the lead GC); **one migration step**; **one
   ownership rule** (4.1).
6. **Start previews, then acts, once** (Ctrl+Enter, ⌘+Enter or a click on "Start Paper Moon") and is never undone;
   a mistaken Start is ended and filed like any mission (4.2). **Won't settle** answers "who owes" for good (6.5).

### 1. What the GC needs

**Principles**, ranked after the style guide's (which win), and after section 19's three, which come first: 1.
**Foundry owns documents, the console owns the
rules**: maps stay in Scenes, notes in the Journal, NPCs in Actors; the console links, never copies. 2. **One mission
is in play; any number are planned.** 3. **The plan suggests, play decides**; play never rewrites the plan. 4.
**Nothing locks anyone out** (Sacha's ruling); every refusal names the way through. 5. **A step that cannot be fully
undone shows everything it will do and asks once** (style guide 8.2); removals leave an Undo note.

### 2. Words

| Term | Means | Never in our UI |
| --- | --- | --- |
| **mission** | A planned or played mission (pp.423–440) | adventure, module |
| **story scene** | A rules scene: scene uses, dramatic state, NPC damage clearing and XP follow it (pp.424, 440) | "scene" alone, "sc" |
| **map** | A Foundry Scene document | scene, battle map |
| **maps folder** | The Scene folder that holds a mission's maps | scene folder |
| **Intel Phase** | The briefing every mission has once (p.423) | prologue, scene 0 |
| **extra story scene** | One added in play that the plan did not have | unplanned scene |
| **in play** | The Active or Ended mission that Play and Wrap-up work on | current, loaded, slot |
| **counted** | A row pays for this story scene (an objective: once it is done) | — |
| **open** | An objective listed here and not yet done; pays only once Done | — |
| **season** | A run of linked missions sharing season qualities (pp.405, 425) | campaign |
| **filed** | Finished and kept for the record | archived, closed |
| **Mission summary** | The view-only page that shows a mission's record in its journal (4.9) | mission page, plan page |

"Story scene", "map", "season", "Caliber", "Threat Level" and "counted" get `SPYCRAFT.Glossary.*` entries and a `?`
on first appearance in a view and in New mission (style guide 4.7).

**Two forms of a story scene's name.** The **long form** ("Story scene 2: Docks at night") only as a heading (panel
title, editor title bar, "Ending:" lines, the summary's headings); **everywhere else** the **short form** "Docks at
night (2)", truncating the title first and keeping "(2)" ("Go to Cellar (3)"). The Intel Phase is "Intel Phase"; an
extra one "Extra: Back alley". **Exception**: directory badges carry code and number only ("CL 2", 4.5). A line naming
a mission before buttons truncates the name first; buttons never truncate, except a Start button's mission name (6.5,
16).

**Numbering.** Planned story scenes are numbered by plan position; the Intel Phase ("Intel") and extra ones ("CL
extra") have none, so nothing renumbers in play. Counts: "Story scenes (4) and Intel Phase", "2 of 4 played", "+1
extra". Reordering in Prep renumbers (announced).

### 3. Where things live

Records: each mission's journal flag, the `mission` setting for the one in play; pages in its journal (4.9); maps in
Scenes; NPCs in Actors; seasons in `seasons` (11.1). The console keeps its window (Alt+G) and sidebar tab.

### 4. Missions

#### 4.1 Storage: one shape, one authority

**One JournalEntry per mission**, in a journal folder flagged `missionsRoot` ("Missions", made on first use; found by
flag, and missions are found by their own flag wherever they sit).

| Mission | Authority | Other copy |
| --- | --- | --- |
| The one in the `mission` setting: Active, Ended, or the last Filed until the next Start | The setting | Its journal, a mirror |
| Every other mission | Its journal | none |

- **Start** is the only operation that writes a journal record into the setting (4.2). **Mirror** is the only path
  back (`mirrorOf: rev`): at the end of every transition and Next story scene, and 2 s after other writes, with
  `{render: false}` and never the name, so a journal is a full record at most 2 s behind.
- **The name** is `journal.name`; the record keeps a `name` copy for today's readers. The `rename` operation writes
  both; Foundry's own Rename (`updateJournalEntry` with a name) runs `rename` on the lead.
- **Readers.** The ~60 `getMission()` readers keep working (after File the setting holds the filed mission). Three
  that need one before the first Start call `missionForDefaults()`: the setting, else the first Planned mission.

**Pages and ownership: one rule.** *No page of a world mission journal inherits, and the entry's ownership is derived
from its pages.* A page is **shown to a user** when that user's level on it (their own key, else its default) is
`OBSERVER` or above; the entry gives each key (the default, each user named on a page) `OBSERVER` while a page is
shown to it, else `NONE` (a `LIMITED` entry is not listed in a player's Journal sidebar, 18). So it does not matter
how a page was shown: by "Show to players" (its default to `OBSERVER`, then shown) or by Foundry's own ownership
tools, for all or for one player. `ensureOwnership()`, part of `ensureMissionPages()` (4.9), applies it **at once** on
any ownership change of the entry or a page: a page's `INHERIT` key takes the entry's level for that key (a hand-added
page starts `NONE`, by a `preCreateJournalEntryPage` hook), then the entry is derived (no GC connected: at the next
load). It never lowers an ordinary page's level; the entry's own cannot be set by hand, so a hand change is set back
with "Paper Moon's pages are shown one at a time: Show to players, or a page's own ownership."

**Copies.** A `preCreateJournalEntry` hook (every user; a player may duplicate a shared entry) treats an incoming
mission flag as a copy unless `options.spycraft2?.keepRecord` (New mission, migration, "Make a new journal", and
console Duplicate, which runs `copyReset` itself). Pure `copyReset(record)` is a **whitelist**: it keeps plan fields
(story scenes without `played`, rows without results, team, Caliber, threat adjustment and override, date, own year,
season, code, published, notes, `dramaticOverride`, `mayTurnUp`, bundle, scripted qualities, GC-written
`scriptedEvents`) and rebuilds the rest from model defaults: Planned, `order` last (an exact copy: its source's place, below),
`mapsFolderId` cleared unless `keepFolder` (4.7), the code made unique ("SL2"). Results include a `scripted: false`
quality, `scriptedEvents` entries with `source: "liquidation"` (a Marked for Death event belongs to the Start that
rolled it, p.440), `plannedDate` and `copiedFrom`. A Node test classes every `MissionRecord` key as plan or result
and fails on an unclassified one; another files a mission with a marked agent and finds no liquidation event in its
copy.

**Compendiums.** A create into a compendium (`options.pack`) is left alone, so the pack copy keeps the whole record
and every page. An import back (`options.fromCompendium`, 18) of a **Filed** record whose `recordId` no world mission
has stays Filed, at its `playedOrder` or, that taken, placed by date as 11.3 places one; any other import is a copy
(`copyReset`), as all are if the hook cannot see the option.

**A copy's pages and links.** A copy carries its source's pages with their ids (`keepEmbeddedIds`, default true; phase
1's browser test asserts it), except the After-action notes page (4.9), all set to `NONE` with the entry. UUIDs
beginning `JournalEntry.<source id>.` in `handouts` and in page text are rewritten to the copy's id (`notesPageId` is
a page id and stays valid); `copiedFrom` records the source. Console Duplicate picks the id first and makes one call,
`JournalEntry.create(data, { keepId: true, spycraft2: { keepRecord: true } })`; a Foundry Duplicate is rewritten by
the lead on `createJournalEntry`: the copy hook reads the source from `_stats.duplicateSource` (a UUID; absent in the
hook: the world mission sharing the copy's ordinary page ids, 18) into `copiedFrom`; `handouts` go in the entry
update, page text in one `updateEmbeddedDocuments("JournalEntryPage", …)`. Macros elsewhere keep opening the source,
whose Prep banner offers the copy (6.3). Node test: every handout and notes link of a copy resolves inside it.

**Console Duplicate** copies a Planned or in-play mission as is. Of a **Filed** one it asks: "(o) Run it again now:
the season in force, undated, no own year, the last mission's team" (Mission details opens on the copy) / "( ) Exact
copy: its plan as it was, with its planned date". An exact copy takes `plannedDate` when Start re-dated the mission
(4.8), else `date`, and **its source's place in planned order** (before the first Planned mission with a higher
`order`); "Run it again now" goes last. The toast says which and where ("Salt Line (SL2): exact copy, 2nd planned").
Foundry's Duplicate copies as is. A `legacy` record (11.3) copies its name and team only, without its written page,
and says so. Node tests: a Filed own-year source, both choices; a re-dated source's exact copy keeps its planned date
and its place.

**Validation and cost.** `MissionRecord` is a `foundry.abstract.DataModel`, validated on the lead at write, never on
read (failing: `damaged: true`, 10). A setting write runs today's `refresh` **only when the rules digest changed** (a
hash without `storyScenes`, `rev` and the envelope).

#### 4.2 States, transitions and crashes

States, with chips in word plus colour (style guide 6.7): **Planned** (`PLANNED`, muted), **Active** (`ACTIVE`, action
colour; Threat Level fixed, mission usage period running), **Ended** (`ENDED`, warning colour; report, settlement and
standing pending), **Filed** (`FILED`, muted; done and kept).

| From | Action | To | What happens |
| --- | --- | --- | --- |
| — | New mission… | Planned | 6.2 |
| Planned | Start mission… | Active | Preview, then one confirmed operation (6.5). With another mission Active or Ended, Start holds one line and [Go to Wrap-up] |
| Active | End mission… | Ended | Today's dialog plus 6.9; then Wrap-up (5.2) |
| Ended | Resume mission | Active | Today's Resume (same usage period); also puts back the downtime anchors End wrote (`endAnchors`, compare-and-set) |
| Ended | File mission… | Filed | 6.10. The setting keeps the record until the next Start. |
| Filed, still in the setting | Undo file | Ended | Its Undo note, Wrap-up step 6, the Filed row menu or the Filed Prep banner |
| Planned, Filed not in the setting | Delete… | — | Soft: the journal moves to the flagged "Deleted missions" folder; Undo note or Restore (6.1) moves it back. Being in that folder is the deleted state (no flag), so moving it out by hand restores it. Emptying the folder is Foundry's own delete. Maps are never deleted. |

Delete of the setting's mission is refused until the next Start ("Cold Lantern still holds its Undo file."); dragged
into Deleted missions by hand, Prep offers "[Move it back]". A Filed record stays editable in Prep (banner, 6.3). No
Reopen (settled XP and standing live on the actors): a re-run is Duplicate, then Start.

**Start is not undone.** Start rolls dice in chat (p.440: once per start), and a seen roll cannot be taken back. So
the dialog is a **complete preview** (6.5) built by pure `startPlan(record, world)`, which the operation executes,
refusing if its digest changed (11.2). A Start pressed too early (before the players arrive) needs nothing: the
mission is in play, Prep still edits it ("Being played", 6.3), and Begin session starts the evening.

**The wrong mission started.** Prevention comes first: the preview names the mission, flags a pick that is not next or
moves the clock or season a long way (6.5), and the confirm is deliberate (5.1). A mission started anyway is a mission
that happened, and **nothing in the console treats it differently**: no state, default, dialog line or step depends on
how far an ended mission got. The help is two sentences, in the `?` of the Start footer and of the hold dialog (6.5)
and in `docs/gc-tools.md`: *"A wrong start still counts as a start: end that mission and file it like any other, then
start the one you meant. Start's Undo notes in chat take back its healing, liquidation count and starting dice; the
clock and season it moved are put right in the next Start dialog (where it offers "Set the clock back", choose it;
tick the season row if it is unticked) or by hand (Set the date… under Play's Game clock and Reference; Switch… in
Prep)."* An Undo note whose values changed since asks before it acts.

**Liquidation ruling (p.440; decided, 17).** A Start whose liquidation note was pressed does not count, so the next
Start rolls once, against the right target (4 + the missions in a row the agent has been targeted); a Marked for Death
event already rolled stays in that mission's record and never reaches a copy (4.1). A rolled **healing time** stands
when the healing note is pressed (p.332).

**Start effects** (the book's between-missions steps), previewed, applied on confirm:

- **Liquidation** (p.440): today's `rollLiquidations` for the team: a targeted agent's count rises by one and 1d20 is
  rolled against 4 + the count; at or under adds a Marked for Death event (p.399) to the new record; agents no longer
  targeted reset to 0. The roll is made on confirm.
- **Healing** (p.332): one increment before each mission and one per full month of downtime, **per agent** from
  `flags.spycraft2.downtimeFrom` (an in-world calendar day, compared at the day). Team agents heal 1 + whole months,
  others the months only (17 Q5). Start sets the team's anchor to the clock after its clock row and moves off-team
  anchors on by the months counted. End moves each team anchor that **still reads the date Start set** to the end date
  (compare-and-set, before and after kept in `endAnchors`), so an anchor a note put back is left alone. **An anchor
  never moves backwards** (Start and End write the later of anchor and clock; only Resume and the healing Undo note
  set an earlier value). An anchor **ahead of the clock** is shown, never a silent 0: "Tinker: downtime counted to 1
  Jan 1963, after the clock (Oct 1962). [ ] Count from the clock instead" (ticked: the clock's date, under the healing
  Undo note), and Agents shows a muted chip "downtime counted to Jan 1963". No anchor yet: "Rook: downtime not
  counted, no earlier mission end". An unrolled healing time is rolled on confirm (`withHealingTime`), once per
  injury. Injury names are the p.332 table's, as recorded on the actor.
- **Action dice**: with a session running, today's per-session adjustment (`adjustTeamDice`) gives the Threat Level
  bonus (p.61: one die per 2 full points above the team's **average** level). **GC dice**: pure `sizeGCDice(pool,
  caliber)` changes a pool sized for another Caliber (`gcActionDice.caliber`) by 2 per step (p.397), never below 0,
  keeping a cut-short loss in `gcActionDice.caliberShortfall` for the next rise; one update, so a repeat is a no-op.
- **Record**: Start writes `periodKey` (the new period), `playedOrder`, `startedAt`, the fixed Threat Level, the date
  (4.8; when its clock row re-dates the mission, the plan's date goes to `plannedDate`), `playedAt` (the clock, for an
  own-year mission or one whose season is played as a flashback; else null).

Both actor effects keep **today's two Undo notes** (liquidation; healing, off-team downtime included), built in
`undoEntry` shape restricted to the fields Start wrote (`liquidationMissions`, `criticalInjuryCare.<id>` except
`healingTotal`, `downtimeFrom`; restore = before, expect = after), never whole-actor diffs, so a note never touches the
dice or a rolled healing time. The session's starting-dice adjustment keeps today's own note (the dice and each
agent's adjusted mark). Start's whispered GC note lists the rolls, every before-value and the notes. Node test: a
Start rolls a healing time of 4; its note is pressed; the next Start rolls nothing and heals one increment.

##### Transitions and crashes

Each transition is one operation on the lead GC (11.2). It writes **the setting first**, with `pending: { op,
journalId, by, at, then, effects, failed }`, where `then` holds the remaining writes as absolute or converging values;
every non-idempotent step (a roll) comes **after** `pending` is written and records its result in the setting before
anything depends on it. A crash is repaired by **rolling forward**.

| Op | Order (after the refusable checks) |
| --- | --- |
| Start | 1. Setting ← current record, mirrored (with `periodKey` = the period running if it has none, so older records can settle late), plus `pending: { op: "start", journalId, beforePeriod: { mission, missionCareerLevels }, choices }`. 2. `startUsagePeriod("mission")` (not idempotent). 3. Setting ← the new record (Active, Threat Level fixed, `startedAt`, date, `plannedDate`, `playedAt`, `playedOrder`, `periodKey`), `pending.then` (clock, season, `sceneState`, map). 4. Do `then`. 5. **Evaluate** the Rolls without messages; store each agent's new count, care (`criticalInjuryCare.<id>`), `downtimeFrom`, event and before-values in `pending.effects`, in one write. 6. Per agent (a missing actor is skipped with a chat line): write count, care (merged, `surgeries` re-read) and anchor; write its Marked for Death event into the record (keyed by actor, as today) in the setting write that adds it to `effects.done`; post its stored Rolls. 7. Session dice; `sizeGCDice` (converges). 8. Post the field-scoped Undo notes and the GC note, each id noted in `pending.notes` as it is posted (a repair posts only those missing); mirror; clear `pending`. |
| End, Resume, Undo file | 1. Setting state and fields with `pending` (End: `endDate`, `qualitiesAtEnd`, and in `endAnchors` the before and after values of each team anchor that still reads Start's date; Resume clears both). 2. Do `then` (End: those anchors to the end date, compare-and-set; Resume: each anchor back where still End's value); mirror; clear `pending`. |
| File | 1. Setting `state: filed`, `names` (4.9), with `pending`. 2. The empty After-action notes page (found by its page flag, so never made twice; 4.9), folder moves, shown pages hidden when ticked (6.10). 3. Mirror; clear `pending`. |

**Lease, without wall clocks.** `pending.by` is the lead's user id; `pending.at` a lease renewed at each step, in
`game.time.serverTime` (v14 `GameTime`: server time since the world's launch, the same on every client). Stale when
`at > serverTime + 1000` (written before this launch) or `serverTime − at > 10000`. Nothing reads `Date.now()`.

**Reconciliation.** `reconcileMissions()` runs on the lead GC on `ready` (once `worldMigrating()` is false), when the
lead changes (`userConnected`; v14's `activeGM`), at the start of every operation that finds `pending` set, and when a
lease it waits on expires (one timer for `at + 10100 − serverTime` ms, cleared with `pending`). `pending.by` = itself
with no operation running means its own threw: repair at once. Another lead repairs only if `pending.by` is inactive
or the lease is stale. An old lead that loses `activeGM` finishes its operation (renewing the lease) and answers
further queries "lead moved". Node tests: relaunch with two GCs, one repair; a lead change mid-Start, one operation;
an abandoned lease repaired by the timer.

| Found | Repair |
| --- | --- |
| `pending.op` start, period still `beforePeriod` | Start the period, then go on from step 3. If `startUsagePeriod` refuses (its own review, or a character busy in another client's transaction), clear `pending` and notify: "Paper Moon did not start; nothing changed. [Start mission…]" |
| `pending.op` start, period moved | Go on from the first step not done: 3 if the setting still holds the previous record; else `then`; else step 5 if `effects` is absent; else the agents not in `effects.done` (their stored Rolls and events, never new ones); then dice, notes, mirror |
| Other `pending` | Do `then`, mirror, clear `pending` |
| Setting's `rev` ahead of its journal's `mirrorOf` | Mirror |
| Setting points at a missing journal | The lead makes the journal again under the same id, as a new mirror, and tells the GCs in chat (10); nothing is lost but its notes pages |
| Setting has content and no `missionId` (an older build or Glass Wake macro, 4.7) | Active or Ended: a new journal in that state (keepRecord), pointer written. Inactive: a new Planned journal; the setting is emptied |
| A journal says Active or Ended, the setting points elsewhere, no `pending` | GC notice "Cold Lantern says it is in play but is not. [File it] [Make it Planned]" |
| Mission summary missing, doubled or stray; ownership not as 4.1 derives it | `ensureMissionPages()` (4.9) |

**A step that keeps failing** records `pending.failed = { step, message, tries }`; after one failed retry: "Paper
Moon's start stopped at step 6 (Gannet: cannot write his injury care). [Try again] [Skip this agent] [Skip the
rest]" (Skip this agent: into `done`, with a chat line; Skip the rest: the idempotent steps, then clear `pending`).
**Apply here** (10) refuses `mission`-setting writes while `pending` is set ("A start is still being finished.
[Repair]"). Node tests per op: a failure after each write, then `reconcileMissions()`, equals an uninterrupted run
(one message per roll, one event); an agent deleted between steps 5 and 6; a field op during a Start.

#### 4.3 The story-scene plan and counts

`storyScenes` is an object keyed by id with a `sort` field (two GCs editing different story scenes write different
paths); fields in 11.1 (kinds pp.423, 424, 435; styles pp.424–426; events p.399; leads to pp.430–431).

**New mission creates the Intel Phase** as the first entry, with an empty "Briefing" page hidden from players.
Removing it is allowed (Undo note); Readiness then notes "No Intel Phase (p.423)".

**Plan and played record are separate.** Listings are the plan (a row may be listed in several story scenes); play
records each row's state in `played.rows` and changes no listing, except in the editor of the story scene being played.

**The count rule, in one sentence** (the `?` of "counted" and of All at stake): *a row pays once for each played
story scene in which it is counted; a bypassed complication pays half for that story scene* (pp.435, 440, 452).
Ordinary NPC types still pay once per mission when faced (p.441). *An objective pays only once it is Done; each
story scene it was open or done in multiplies it* (the engine pays `grade × 25 × story scenes` only when complete).

**Every row has one state per story scene**, a segmented choice (`role="radiogroup"`, one pressed, its word the state).
A click writes at once; arrow keys after a 400 ms pause or on blur (one `setRowState`, flushed before any dialog, 9);
focus stays on the row. The first state is the start state, so the GC usually presses nothing:

| Row listed by the story scene | States (start state first) | Counted in |
| --- | --- | --- |
| Objective not yet done | **Open** · Done · Not here | Open and Done add this story scene to its multiplier; it pays only if Done by End. Done: later story scenes start it at Not here. Accessible name and tooltip of Open: "Open: not done yet; this story scene adds to its XP if it is done by End". |
| Placed complication not yet overcome | **Counted** · Overcome · Bypassed · Not here | Counted, Overcome (full); Bypassed (half, p.435). Overcome: later ones start at Not here. |
| Full or promoted NPC | **Not faced** · Faced here | Faced here. Nothing carries over; it may turn up again. |
| Ordinary NPC type | **Not faced** · Faced (once per mission, as today) | — (pays once per mission). In a later story scene, a type faced earlier shows muted "Dock guard · faced in 2 (pays once)" with no choice and no tick; only the story scene that set it can clear `encountered`. Node test: listed in 2 and 3, faced in 2, nothing set in 3 = paid once. |

**A fight marks faced** (as today, `combat.mjs` l.1459, `add-npc.mjs` l.437): a listed NPC in a fight is set Faced
here or Faced; the end-of-fight offer for unlisted NPCs (`combat.mjs` ~2270) lists them there, set the same way.

Rows done or overcome earlier, and rows not listed here, appear only in All at stake (or muted) with **Count here**,
which sets the state here to Counted, Open or Faced here without listing. Mission-wide complications (qualities, gear
restrictions, time limit, exposure, the dramatic figure) keep today's row-wide "ignored" (half), in Wrap-up and End.

**Story-scene counts in the engine.** `missionCounts(record)`, pure, at the entry of `missionBaseXP`:

| Case | Count used |
| --- | --- |
| GC override set (`scenesOverride`) | The override; the row reads "2 story scenes (set by GC) [Clear]" |
| Listed, Planned mission | Planned story scenes listing it, except NPC listings marked "may turn up": "2 story scenes (planned)" |
| Listed, mission Active, Ended or Filed | Counted played story scenes where its state counts (1 each, 0.5 for Bypassed; the Intel Phase and uncounted transitions excluded), plus the one being played: "1 so far (2 planned)" |
| Listed by no story scene | Today's typed `scenes` (or a complication's `count`), default 1 |

A complication's XP is `xp × full + halfUp(xp) × half` (p.435). The engine keeps its floor of 1 for a done objective
and a faced antagonist; unreached story scenes earn nothing. A row listed while it has a typed `scenes` above 1 asks
once, inline: "Leave no trace: counted 2 (typed) → 1 (from the plan). [Keep 2]" (Keep sets the override). Node tests: alarm overcome in 2, bypassed in 4 = xp + halfUp(xp);
alarm listed in 2, Not here = 0; Kray listed in 2 and 4, faced only in 4 = 300; Kray in a fight in 4 = Faced here;
objective done in 2, listed in 4 = 1.

**"May turn up"** (a full NPC's listing): left out of the planned count, the per-story-scene figure and the 750
warning; in play an ordinary listing.

**Editing the story scene being played**: listing an objective or complication also sets it Open or Counted here (one
operation); an NPC is added Not faced; unlisting a counted row asks inline "Also stop counting it here? [Stop counting]
[Keep counting]". The editor says "Being played: changes here also change At stake."

**Dramatic-scene complication** (p.435: one scripted free, each beyond +100, none −50; ignored half). *Scripted* =
planned story scenes of kind dramatic (or `dramaticOverride`). Each ends **ran** (ticked at Start or Next story
scene), **bypassed** (half) or **did not come up** (End, 6.9). XP: none scripted, or none ran or was bypassed, −50;
else `ran ≥ 1 → 100 × (ran − 1) + 50 × bypassed`, `ran = 0 → 50 × max(0, bypassed − 1)`. Node table: 1 ran 0; 1 did
not come up −50; 1 bypassed 0; 2 ran +100; 1 ran + 1 bypassed +50; 3 bypassed +100. Engine field `dramaticOutcome: { ran, bypassed }`; absent, today's
rule (migrated XP unchanged). A dramatic scene prompted with GC dice (p.398) never changes it.

**XP per story scene** (Prep facts, editor), a guide, never a refusal: objectives grade × 25; full or promoted NPCs
300 (p.452); placed complications their XP; an NPC type in its first story scene (p.441); mission-wide ones spread
evenly; they add up to the planned base XP. Over 750 warns (hidden when published); aim about 500 (p.440).

#### 4.4 Missions and maps

- **Maps folder.** New mission offers "Make a maps folder" (ticked): a Scene folder named after the mission under one
  flagged `missionsRoot` ("Missions"); `mapsFolderId` is the only link; rename offers to rename it; past
  `CONST.FOLDER_MAX_DEPTH` it is made at the top level, said in the dialog.
- **Linking**: drop a map on a story-scene row, the editor's picker, or the map's directory menu. Unlisted maps in the
  folder show under "In its maps folder, not in a story scene" with Link. The picker ends with "Create a map in Paper
  Moon's maps folder…" ("No maps yet. Maps are Foundry Scenes." above it when there are none).
- **Shared maps** are linked from many missions; a season's default Intel Phase map is linked into each new mission of
  that season. A link is to a whole map; "On the map" counts the viewed level.
- **Filing**: File offers "Move its maps folder into Missions › Filed" (ticked). Maps in it that a Planned or in-play mission or a season's Intel map uses first move to
  "Missions › Shared maps" (flagged `sharedMaps`), each with its reason. A move past `FOLDER_MAX_DEPTH` is unticked
  with the reason.
- **Re-running a filed mission**: its Duplicate asks "[x] Move Cold Lantern's maps folder out of Filed for the copy
  (Cold Lantern keeps its map links)", ticked when no other non-filed mission owns it.

#### 4.5 Scenes directory

GC-only, added by hooks; the directory's behaviour is unchanged. Missions › (each maps folder, Shared maps, Filed).

- **Badges** (`renderSceneDirectory`, once per render, idempotent: our nodes carry one class, removed first): "CL 2",
  "Intel", "CL extra", "now" on the main map being played, the code alone for an unlisted map in a maps folder;
  in-play and Planned only; more than two collapse to "+2". Tooltip: "Cold Lantern: Cellar (3), dramatic" … "and 28
  filed missions".
- **Re-render** (GC clients): `ui.scenes.render()` when `storySceneId` or a mission's map links, code or state change.
- **Map menu** (`getSceneContextOptions`, fired for any app that builds a Scene menu): entries only when the app is
  `foundry.applications.sidebar.tabs.SceneDirectory`, never the navigation bar; the id comes from the entry element.
  "Link this map to a story scene…", "Unlink from Cold Lantern: Cellar (3)" (in play and Planned), "Missions using
  this map…" (filed included), and for the mission in play "Go to Cellar (3) here…" (Next story scene with it chosen;
  disabled in a fight, saying why).
- **Actor menu**: "Missions using this NPC". **Journal menu**: "Treat as a filed mission…" on an unflagged entry.
- **Drag and drop** onto a story-scene row: a map links, an NPC is listed, a page becomes its notes. A mission row on
  the hotbar makes a macro that opens Prep.

#### 4.6 Map activation during play

`updateScene` with `changes.active === true`, on GC clients: if a story scene of the mission in play lists the newly
active map and it is not the one being played, the panel's Map row (6.6) reads "This map is Cellar (3) [Go there]
[Not now]" in place of its text (nothing moves; Go there opens Next story scene). A map listed twice offers the next
unplayed one. Nothing shows during a fight.

#### 4.7 Reuse and import

| Need | How |
| --- | --- |
| Run a similar mission | Duplicate (4.1, 4.4), or New mission's "Copy from", which lists every mission. |
| Share between worlds | Foundry's Adventure document (journal, maps folder, NPCs; ids kept). An unknown season: Readiness "[Pick season]". `docs/gc-tools.md` gives the steps. |
| Published mission | A fixed Threat Level (`threatOverride`) and a "Published" tick that hides the per-story-scene warning and keeps `dramaticOverride`. |

**Adventure import** (`preImportAdventure(adventure, formData, toCreate, toUpdate)`): incoming mission journals get
`copyReset`; one already in the world moves from `toUpdate` to `toCreate` with a new id, so **an import never replaces
a mission record** (notice); maps and actors in `toUpdate` that the mission in play links are named first;
`keepFolder` is set when the maps folder comes along; incoming `missionsRoot` or `sharedMaps` flags are dropped when
the world has them. Phase 5's engine test proves it (fallback: an `updateJournalEntry` guard).

**Operation Glass Wake** (`tools/lib/glass-wake*.mjs`): the builder adds a flagged Planned journal; its macro becomes
"Open Glass Wake in Prep"; an older macro's record becomes a Planned journal by reconciliation (4.2).

#### 4.8 Seasons, dates and the year

**Seasons** (p.425; qualities pp.405–408) are records in the `seasons` setting: name, qualities, Historical year (with
Historical only: a fixed year, or "each mission's date"), "Played as a flashback" (fixed year only), default Intel
Phase map, notes, order. Every mission has one; every world has at least "Season 1" (made by migration with "each
mission's date", or on first open). New mission defaults to the season of the mission open in Prep, else the one in
force. **Played as a flashback** (a prequel season, p.407): its missions behave as own-year missions in the season's
year (clock stays, `playedAt` recorded, no re-date); Readiness offers the tick when a fixed-year season is behind the
clock (11.4).

- **Season in force** is `campaign.seasonId` with `campaign.qualities`; only Start's season row, Prep's Switch…
  and edits to that season change them. **Switch…** (Prep's header line and the Season row of Mission details, 6.2)
  opens a 560px confirm, "Switch the season in force: Season 1 → Vienna 1962-63", listing the qualities added and
  removed with their effect ("adds Fast Feats; XP from now uses Vienna's qualities; starting action dice follow at the
  next Apply starting-dice adjustments"). It does not move the clock. Confirm runs `setSeason` and leaves an Undo note
  (the previous `seasonId` and qualities); focus and Enter per 5.1. Prep XP of a Planned mission uses its own season's qualities (p.405); Prep of
  the mission in play uses those in force and, when its season is another, says "XP uses the qualities in force
  (Season 1), not Vienna 1962-63's. [Switch…]".
- **Lifecycle**: delete only a season no mission uses and not in force, else "Move its 4 missions to [season v]"
  first. Filed records keep the qualities in force at End (`qualitiesAtEnd`).

**Mission date**: year, month, day, hour (all optional; a year is required under Historical with "each mission's
date"). **Own year** (Mission details, optional, "for a mission set in the past or sent back in time", pp.407, 425):
the year the whole mission is set in.

**The year rule** (the `?` beside "Prices and gear" in Prep's header, the Start dialog and the strip tooltip):
*prices and gear follow the mission's year: its own year if it has one, else its season's Historical year; a season
set to "each mission's date" uses the mission's date.* Without Historical, money is never converted (p.407) and gear
dates use the same year. `missionYear(record)` implements it. `yearInForce()` = the own year of the flashback story
scene being played, else `missionYear` of the mission in play, else the season in force's fixed year, else the
clock's year, else none (no gear held back, as today). It moves at the next Start, not at New Year mid-operation.

**The date rule at Start**: *Start moves the clock forward to the mission's date and never back unless the GC asks.*
Pure `startDate(record, season, clock)`: its own date; else, undated, the season's fixed year (1 Jan) when the clock
has no date or is before that year; else the clock's date; else none. The Start dialog shows one row:

| Mission's date against the clock | Start's row |
| --- | --- |
| Own year set, or its season is played as a flashback | None. "A flashback mission: the clock stays at Sun 15 Mar 1964; prices and gear 1955." Records `playedAt` = the clock. |
| No date anywhere, clock has none | "No date: the clock stays unset; gear is not held back by year. [Set a date…]" |
| Clock has no date yet | "[x] Set the clock to Mon 1 Oct 1962, the mission's date" (or "…to 1 Jan 1968, Berlin 1968's year") |
| Ahead of the clock (dated, or the season's later year) | "[x] Set the clock forward: Sun 15 Mar 1964 → Mon 1 Jan 1968, 3 years 9 months 17 days" |
| Undated, season year not ahead | "Dated from the clock: Mar 1964" |
| Behind the clock | "(o) Re-date Salt Line to the clock: Oct 1963 → Jan 1964, 3 months later" (default) / "( ) Set the clock back: Jan 1964 → Oct 1963, 3 months". Re-dating keeps the plan's date in `plannedDate`. A year or more behind adds "If it is set in the past, give it its own year in Mission details." |
| Same at the precision given ("1963", clock 20 Nov 1963) | None |

**Dates and durations** use the real (proleptic Gregorian) calendar: pure `calendarDate()` helpers work from the
clock's year, month and day with `Date.UTC`, so weekdays and leap years are those of 1950–1989 whatever world calendar
is configured (Node test: Thu 15 Mar 1962, Sun 15 Mar 1964, Mon 1 Jan 1968). Durations are exact in years, months and
days, leaving out zeros, at the precision both dates have ("6 months 16 days"; "3 months" for Oct 1963 → Jan 1964;
healing counts **full** months). Unticking a
"Set the clock" row leaves the clock. Dates move `clock.epoch`, never world time, so timers keep their remaining time; End records `endDate` unless the mission has its own
year; rows show "Oct 1962", "Oct–Nov 1962" or "1955 (played Mar 1964)". Node tests: one per row, for a "dates" season
and a fixed-year season.

- `setCampaignYearSource(yearInForce)` replaces `() => clockYear()` (`game-clock.mjs` l.73); the item browser calls
  `campaignYear()`; Prep pickers of a Planned mission pass `missionYear`. `refreshForYear()` replaces
  `refreshMoneyForYear()`, compares the **year**, and runs from `refreshClock` and the onChange of `campaign`,
  `seasons`, `sceneState`, `mission`.
- Prep's header shows "· prices 1962" when `missionYear` differs from the date's year; the strip's tooltip names the
  year in force when it is not the clock's. **Flashback story scenes** (pp.425–426, owner's ruling): Next story scene
  leaves the clock alone; their own year applies while played.

#### 4.9 The Mission summary page

Every **world** mission journal holds one page of the system type `mission`, named "Mission summary": a **view-only
window onto the journal's record**, for GCs. Its `system` is empty; it stores nothing. Its sheet (6.12) and embed card
draw `missionRecordOf(page.parent)`, the one accessor: the `mission` setting when its `missionId` is this journal,
else the journal's flag.

**World journals only.** Every rule here, 4.1's ownership rule, their hooks and `ensureMissionPages()` return at once
for a journal with `inCompendium` set or not in `game.journal`. A compendium copy's summary draws the flag, never the
setting, with no button: "A compendium copy. Import this journal to plan it."

**Type and sheet ship together** (18): the type in `system.json`, an empty `TypeDataModel`, its label and icon, and
the sheet, registered for `types: ["mission"]` in `init`, never conditionally, because a page type with no registered
sheet breaks the whole journal window. Only the system makes the page (New mission, migration, "Treat as a filed
mission…", repair), at `ownership.default: NONE`, under **one fixed `_id`**, `sc2MissionSummry`, in every journal
(`keepId`). So a put-back page keeps its UUID and every link and embed to it, "has one" is a lookup, and two leads
cannot make two: the server refuses a second page with that id (phase 1 asserts it; if it does not,
`createJournalEntryPage` of type `mission` joins the triggers below).

**First, and named "Mission summary"** (why: `CHANGES-v16.md`): first in the contents list, so a link to the
**journal** lands on it; last in a `legacy` record, whose written page is the record (6.12). The console's links name
their page (6.1), so a shown Briefing is not pushed aside.

**As an object** it needs no dialog and can lose nothing, because it holds nothing. Each quoted notice is one
sentence, on the client of the user who acted (the hook's user id).

| Event | What happens |
| --- | --- |
| "Add page" | The type is not offered: our `JournalEntryPage` class (a mixin, as the repo's Combat is) overrides `createDialog` and takes `mission` out of the types, a caller's list included |
| A second one, or one in a journal that is no mission (the list's Duplicate, a drag from another journal, the API) | The model's `_preCreate` refuses: "Paper Moon already has its Mission summary; to copy the mission, use Duplicate on its Campaign row." or "A Mission summary stays in its mission's journal; to show a mission here, drag its summary into a page's text."; a drag's source is untouched |
| Deleted | Allowed; the lead at once puts it back with its id, name and place: "The Mission summary only shows Paper Moon's record, so it was put back; to remove the mission, use Delete… on its Campaign row." |
| Its ownership changed | Set back to `NONE` at once: "The Mission summary stays GC only; for players, use Show to players on the Briefing or a handout." |
| Renamed, reordered, linked, pinned to a map | Kept, by copies and a put-back too. A link dragged into text is labelled "Paper Moon (PM)" by our class's `_createDocumentLink` (not called by core: "Mission summary", 18); the label is then the GC's text, which a rename does not reach |
| Its entry duplicated or imported (compendium, Adventure, JSON) | It rides inside its parent and no page hook runs (core issue 5241): it draws whatever record the new parent has (none: "This journal is not a mission."), and the lead then leaves exactly one |
| Missing with no delete seen, or left out by core at load | The mission still lists (its record is the flag); the lead adds a page, with its default name and place |
| An older build without the type | Core hides the page and keeps its data (inferred): nothing is lost |

**`ensureMissionPages()`**, an idempotent step of `reconcileMissions()` (4.2), also runs on the lead on
`createJournalEntry`, on an `updateJournalEntry` that changes `pages` or `ownership` (imports included), on a
summary's delete and on any page's ownership change: each world mission journal ends with exactly one summary, the
page with the fixed id, at `NONE` (a `mission` page under another id is deleted, the fixed one taking its name and
place if missing), and with 4.1's ownership; one in a journal with no record is deleted. Its writes carry
`options.spycraft2.ensure`, which lifts only `_preCreate`'s "the system makes it", never "one per journal". Node test:
`missionPageRepairs()`.

**After-action: the Filed summary is the lasting record and reads from the record alone.** It leads with the outcome,
drawn at each render; File writes no text. `file` stores `names` in the record, `{ uuid: text }` for every document
the summary names (an agent with code name and level); later operations on a Filed record store them again for
documents still in the world. **One fallback line**, in every state: a missing agent, NPC, map or page reads as its
stored name, plain and muted, plus "(deleted)", or with none stored (not Filed yet, or gone before File) in 10's words
("agent deleted"). **Fixed** at End: `settlementFigures` and `qualitiesAtEnd`. "Base XP earned" is
`settlementFigures.baseXP`, "the figure settlements use", with a muted "(the record now gives 1,375)" when
`missionBaseXP(record, qualitiesAtEnd)` differs, so a season switch moves neither; with no `settlementFigures` (ended
by an older build) that sum shows, "from the record". **Follows a later edit of the Filed record**: all else in it.
**Read live from the actors**: only who has settled (a reward under `periodKey`); a deleted agent stays under Team, in
no settlement list, since that fact went with the actor. File also makes one empty, ordinary text page, "After-action
notes" (GC only, last, found by its page flag), for the GC's own account, and never writes it again.

### 5. The console frame

#### 5.1 Window, sizes and spacing

- **1366x768**: 480 x 752, left of the sidebar, top 8 (today's `consoleWindowPosition`); content 716px under the
  36px title bar, less 12px body padding: **704px usable**. **1920x1080**: 480 x 800, top 120, 752px usable; past
  720px wide Campaign and Prep use two columns; saved positions win. **Sidebar tab**: 300px, compact rows (6.11).
- **Spacing**: every top-level block of `.gc-console-body` gets `margin: 0 0 4px`; raised panels keep `padding: 6px
  8px` and a 1px border (+14px); rows inside a block stack with no gap. Prep's facts: `repeat(4, minmax(0, 1fr))`, one
  52px row.
- **Section actions** (style guide 6.9) sit in a banner-actions group **beside** the summary, after it in Tab order;
  pressing one opens the section, then acts. A template test checks every summary holds text only.
- **Dialogs, one rule**: every console dialog is 560px wide and at most the viewport less 16px tall; its body scrolls,
  its button row is a sticky footer. **Focus** starts on the first thing that needs the GC (an owed settlement or a
  choice with no default; optional ticks never take it), else the first field, else the filled button. **Enter**
  submits from any control except a button (which activates itself) and a textarea (style guide 9); Space toggles a
  tick. **Exception, Start** (not undone, so the confirm is deliberate): focus starts on the first owed Settle…, else
  on the identity region (the preview's first lines, 6.5), **never on the Start button**. Ctrl+Enter (or Meta: one
  platform-labelled string, "⌘+Enter" on macOS, used by the footer and the status line) or a click starts; so do Enter
  or Space on the button once the GC has Tabbed to it. A plain Enter elsewhere writes "Press Ctrl+Enter, or Start
  Paper Moon, to start." to a `role="status"` footer line; an Enter keydown begun before the dialog rendered is
  ignored.
- **How dialogs meet the house helpers** (`dialog-theme.mjs`). `focusWithinDialog` prefers `[data-sc2-first]`, then a
  missing required field, then the first input, once per element. So Start puts `data-sc2-first` on the first owed
  Settle…, else on the identity region (`tabindex="0"`, in the Tab trap); End on the first dramatic radio group with
  no default, else on its End mission button. **After a redraw** the dialog's own render handler sets the same focus
  (back to its link when Edit details… closes). Start sets `data-sc2-enter-select="true"` before render, so
  `enterFromSelect` does not wire its Enter-submits; a capture-phase `keydown` turns a plain Enter (not on a button,
  not `isComposing`) into the status line; the submit handler starts only when `event.submitter` is the Start button
  or the Ctrl/⌘+Enter flag is set. `test:layout` opens Start and End at their worst cases; a keyboard walk per dialog
  asserts where focus lands and what Enter does (Start: Enter on a tick, a select, the region, and after the last
  Won't settle; End: never on a tick).
- **Block heights**: strip 46; tab row 36; section summary (house rule) 44; row, button row or banner line
  (`--sc2-control`) 36; panel heading 28; Prep facts 52. Strip plus tabs: 46 + 4 + 36 + 4 = **90px** in every view. Sums are "blocks + 4px each"; `npm run test:layout` measures the built DOM at 480 x 752
  and 480 x 800 for every view, and for Prep with the guide and with a banner.

#### 5.2 Status strip and views

```
+------------------------------------------------------------+
| Cold Lantern  ACTIVE  Docks at night (2) · 1 of 4 played   |  46
| GC dice 7   Requests 1                                     |
+------------------------------------------------------------+
| [Campaign] [Prep] [*Play*] [Wrap-up]              [Find]   |  36
+------------------------------------------------------------+
```

- Line 1: mission, state chip, story scene (short form), `DRAMATIC` chip, played count; the title truncates first;
  full text in the tooltip. Line 2: GC dice, Round in a fight, Requests (hidden at 0), or "Last session: 6 days ago"
  on a new session day (8). Nothing in play: "No mission in play · next: Paper Moon" or "No missions yet". The mission
  name opens Prep; the story scene opens Play.
- Views are a tablist (style guide 6.3). **Find** (Ctrl+F inside the console) searches today's synonyms plus mission
  names and Campaign words; Esc closes it and returns focus.
- The console opens in Campaign with nothing in play, Play when Active, Wrap-up when Ended (`gcConsoleView` keeps the
  GC's choice). After Start: Play, focus on the filled button. After End: Wrap-up, Post XP report. After File: Campaign, focus on its filled Start, else the first Planned row,
  unless a Start is waiting (6.5).

#### 5.3 First mission guide

Today's first-session list becomes a six-step guide to **build and start** a first mission, shown only in Campaign
and Prep, and disappears once a first mission **is under way**: any mission has ended a story scene after its Intel
Phase (a `played` mark on a story scene that is not the Intel Phase). A Start pressed early keeps the guide in Prep,
step 6 "done" and steps 3 to 5 still offered. Closed: a summary and the next step.

```
| > First mission guide: 2 of 6 done                  [Close]|  44
|   Next: 3. Link a map            [Pick a map...]  [Skip]   |  36
```

Closed: 44 + 36 + 14 = 94px. Open (the default only in Campaign while there are no missions) it lists the six steps
with "done" or "next" in words, then "The GC quickstart explains each step. [Open quickstart]": 44 + 7 × 36 + 14 =
310px. Close is a section action (5.1). In Campaign the guide sits above Missions; in Prep, under the header and facts.

| Step | Done when (the guide's mission: the one open in Prep unless Filed, else the one in play, else the first Planned) | Button (secondary, focus goes to the target) |
| --- | --- | --- |
| 1. Create a mission | Any mission exists | New mission… |
| 2. Add two story scenes; make one dramatic | Two story scenes besides the Intel Phase | Add story scenes (focuses the quick-add field); the line adds "Make dramatic is in a row's menu" |
| 3. Link a map (optional) | A numbered story scene has a map, or Skip pressed | Pick a map… (editor of the first numbered story scene without one, at Maps) |
| 4. Add an objective to a story scene | A story scene lists an objective | Add an objective (story scene 1's editor at the objective field) |
| 5. Add an antagonist (place it if its story scene has a map) | A story scene lists an antagonist | Add antagonist…: the editor of the first numbered story scene with a map, else story scene 1, with the dialog open (6.4). Without a map the line adds "Place it once a map is linked." |
| 6. Start the mission at the table | A mission is in play (Active or Ended) | "Start Paper Moon…" for the guide's mission, opening its Start dialog; line "Press Start when your players sit down: it fixes the Threat Level and rolls for the team. Readiness: 2 notes; check them before the session." |

**One to-do list for a newcomer.** While nothing is in play and the next step is 2 to 5, Campaign and Prep have **no
filled button** (8) and Readiness stays closed ("Readiness: 2 more notes after the guide"); at step 6 Readiness opens
in Prep (6.3), so its notes are read during prep. Until any mission has started Play has no filled button. Close is
per user and frees the filled button (8) and Readiness; "Show the first mission guide" in More mission tools brings it
back. In a world holding a `legacy` record or a mission made from the old setting (11.3) Close starts pressed. A guide
button first opens the guide's mission in Prep. Until the first mission is filed, Play's "Game clock and Reference"
summary adds "and quickstart", with a first row "First session? [Open quickstart]".

### 6. Views and wireframes

**Section 19 changes 6.2, 6.3, 6.5, 6.6, 6.7, 6.9 and 6.10** (overrides, quick-add lines, one-click Next story
scene, End's report and File ticks); where a wireframe here differs, section 19 wins. Wireframes are the 480 x 752 window at 1366x768; the right column gives block heights in px (5.1); "+4" gaps are in
the sums. `[*Button*]` is the view's one filled button. `v` and `>` are open and closed summaries; a button after a
summary's text is a section action beside it (5.1).

#### 6.1 Campaign view

```
+------------------------------------------------------------+
| No mission in play · next: Paper Moon                      |  46
| GC dice 0                                                  |
| [*Campaign*] [Prep] [Play] [Wrap-up]              [Find]   |  36
+------------------------------------------------------------+
| v Missions (9)          season in force: Season 1          |  44
|   [*Start Paper Moon...*]   [ New mission... ]             |  36
|   [All seasons v] [All decades v] [Sort: Planned order v]  |  36
|   PLANNED  Paper Moon       Oct 1962  4 story scenes   [:] |  36
|   PLANNED  Salt Line        1963      2 notes          [:] |  36
|   PLANNED  Quiet Orchard    1983      no plan yet      [:] |  36
|   > Filed (6)       Cold Lantern: 2 to settle              |  44
| > Seasons (2)                                              |  44
| > Agents (13)          next team first                     |  44
| > Organizations (3)                                        |  44
+------------------------------------------------------------+
```

Height: 90 + (44 + 36 × 5 + 44) + 4 + 3 × (44 + 4) = 90 + 272 + 144 = 506px.

- **Fold**: Planned shows 7 rows, then "+N more" (6 with an in-play row or Deleted summary, 4 under the guide).
- **Rows**: state chip, name (ellipsis, full in tooltip; two rows with one name both show their codes, "Salt Line
  (SL2)"), date ("1955 (played Mar 1964)"), "2 of 4 played", "2
  notes" (Planned), "2 to settle" (Filed, owed by `periodKey`, waived agents excluded, 6.5), menu.
- **Groups**: in play, Planned (planned order), closed "Filed (6)" (played order), closed "Deleted (2)" with Restore.
  Undated old records carry an "undated" chip. The Filed group menu always has **Played order and dates…**: one
  dialog listing every legacy record (name, season, year, month, team ticks prefilled from the record page's names),
  in played order (11.3); drag or Alt+Up/Down reorders; "Order by the dates given" sorts by year and month (undated
  ones keep their place); Save renumbers the legacy block 1..N and shifts every later `playedOrder`, in one operation.
- **Sort**: Planned order (drag, Alt+Up/Down, "Move to top") or In-world date (one timeline, a muted line for gaps
  over a year, pages of 25). **Filters**: season and decade ("No missions match these filters. [Clear filters]").
- **Row menu**: Open in Prep, Start mission…, Duplicate, Open journal, Open maps folder, Undo file (while allowed),
  Delete… (refused for the setting's mission, 4.2). **Open journal** opens at the GC notes page, else the Briefing,
  else the summary; a Filed mission's at its summary.
- **Seasons**: a row per season (name, Historical year, qualities, "in force"), opening Edit season…; "New season…".
  **Agents** (today's Team list): code name and name, level, Reputation or Net Worth, burned or targeted chip (p.440),
  open injuries, missions played; the next team first. A downtime chip as 4.2 says. **Organizations**: unchanged.

**Empty state**: the guide, open, then "Missions (0)": "No missions yet. A mission holds one operation's plan: its
story scenes, maps, objectives and NPCs." [*New mission...*] (the guide's button is secondary): 672px.

During migration other GCs see "Missions are being moved into the Journal…"; on failure "Moving missions failed; see
the browser console. [Try again]" (lead only).

#### 6.2 New mission and Mission details

One dialog for both (title "New mission" or "Mission details"). Focus in Name; Enter creates and opens Prep.

```
+------------------- New mission ----------------------------+
| Name           [ Operation Paper Moon                  ]   |
| Code           [ PM ]  for map badges                      |
| Copy from      [ Blank mission                       v ]   |
| Season ?       [ Vienna 1962-63                      v ]   |
|                Groups linked missions; sets their qualities|
| In-world date  Year [1962]  Month [Oct v]  Day [  ]        |
| Caliber ?      [ II v ]  how much support the team gets    |
| Team           [x] Kestrel (Ruth Ambler) L5                |
|                [x] Gannet (Leo Varga) L5                   |
|                [x] Tinker (Sam Oduya) L4                   |
| Threat Level ? 3: career levels 5 + 5 + 4 = 14, divided    |
|                by 5, rounded up (p.423). [ Adjust... ]     |
| [x] Make a maps folder                                     |
|                                     [Cancel] [*Create*]    |
+------------------------------------------------------------+
```

- Team defaults to the last mission's; an agent with no player owner is unticked "(no player; tick to include)"; no
  agents: "No agents yet. Players make characters, then you tick them here." The code is made unique ("CL2").
- **Mission details** (header menu "Edit details…", or the Caliber or Threat Level fact) adds the maps folder picker,
  "Own year (flashback or time-travel mission)" (4.8), Threat Level adjustment and override, and "Published". By state:

| Field | Planned | Active or Ended (in play) | Filed |
| --- | --- | --- | --- |
| Name, code, date, own year | Edit | Edit | Edit (record only) |
| Season | Edit | Edit; line "The season in force does not change; use Switch… in Prep" | Edit (record only) |
| Team, Caliber | Edit | Edit; "Changes the mission in play: GC dice at the next Begin session and the settlement team follow it"; for Caliber, "To raise it under the rules (the GC gains 2 dice per step; the team may swap mission gear, p.398): [Raise the Caliber…]"; while the last planned story scene (or an extra one after it) is played, the Raise dialog adds "p.398: a Caliber rise is for any story scene but the last" (a note, not a refusal); lowering it adds "GC dice follow at the next Begin session or Start (p.397); reserves already set keep their Caliber as this mission's Request ceiling" | Edit; "Settled XP and paid standing stay as they are" |
| Threat Level | Adjust or override | Fixed at Start; "Recalculate Threat Level" as today | Shown |
| Published | Edit | Edit | Edit |

Nothing is locked (Sacha's ruling); the lines warn.

#### 6.3 Prep view

Prep shows one mission: the last one opened in Prep this session if it still exists, else the mission in play, else
the first Planned; with none: "No mission chosen. [Go to Campaign] [New mission…]". The header's name is a mission
picker (a combobox with type-ahead, grouped In play, Planned, Filed).

```
+------------------------------------------------------------+
| (strip and tabs, Prep selected)                            |  90
+------------------------------------------------------------+
| PLANNED [Paper Moon v] Oct 1962 [*Start Paper Moon...*] [:]|  36
| Caliber      Threat Level   Base XP       Per story scene  |  52
| II           3              1,375         344              |
| v Readiness: 2 notes                                       |  44
|   Story scene 4 has no objective.             [Fix]        |  36
|   No objective is critical (-50 XP).          [Fix]        |  36
| v Story scenes (4) and Intel Phase   [ Add story scene ]   |  44
|   Intel  Control's office  1 map  2 handouts         [:]   |  36
|   1  Embassy reception  1 map  2 objectives  1 NPC   [:]   |  36
|   2  The cipher room  dramatic  1 map  1 objective   [:]   |  36
|   3  Train to Linz        no map  1 objective        [:]   |  36
|   4  Border crossing   1 map  no objective  1 NPC    [:]   |  36
|   [ New story scene title...        ] [Add]                |  36
|   In its maps folder, not in a story scene: Old mill [Link]|  36
| > Objectives (4)                        375 XP             |  44
| > Antagonists (3)                       600 XP             |  44
| > Complications (2)                     400 XP             |  44
| > Notes and More mission tools                             |  44
+------------------------------------------------------------+
```

Height: 90 + 40 + 56 + (44 + 72 + 4) + (44 + 7 × 36 + 4) + 4 × 48 = 798px: Prep scrolls about 94px; the story-scene
list ends at 606px (642px with 3 notes, 632px under the closed guide, 704px at guide step 6 with 2 notes, 646px with a
banner line).

- **Header**: state, mission picker, date (plus "· prices 1962", 4.8), Start button (8), menu (Edit details…,
  Duplicate, Open journal, Undo file while allowed, Delete…). The Start button **names the mission** ("Start Paper
  Moon…", 6.5's truncation) and is filled only for the **first Planned mission in planned order**; on any other Planned
  one it is secondary, tooltip "Paper Moon is next in planned order"; with another mission in play, secondary ("Cold
  Lantern is still in play: wrap it up first").
- **Banner line**, at most one, above the header: "Cold Lantern is in play. [Back to Cold Lantern]" (a Planned mission
  while another is in play); "Ended: wrap-up in progress. [Go to Wrap-up]"; "Filed. Edits change the record only.
  [Undo file] [Go to Wrap-up]" (while still in the setting; Wrap-up holds any open steps, 6.10), or, after a later
  Start, "Gannet did not settle before Paper Moon started. [Settle Gannet late…] [Won't settle]" (6.5), or, for a
  Filed mission that has a Planned copy (`copiedFrom`), "Planned again as Salt Line (SL2). [Open the copy]"; "Being
  played: changes here also change At stake." (the mission in play); "Cold Lantern's journal is in Deleted missions.
  [Move it back]" (4.2; any deleted mission, opened from its summary, 6.12).
- **Facts**: Caliber and Threat Level open Mission details at their field; base XP and per story scene (tooltip
  "average; aim about 500, p.440") open today's XP breakdown.
- **Readiness** (11.4): open while it has notes, closed while the guide's next step is 2 to 5 (5.3); each `[Fix]` is named "Fix: " plus its
  note and opens the place that fixes it.
- **Story scenes**: plan order, `dramatic` and `now` tags; the row opens the editor; the title truncates first; Intel
  Phase shows "briefing empty" while it is. Alt+Up/Down or drag reorders. Row menu: Open, Make dramatic or standard,
  Move to top, Remove (Undo note).
- **Objectives, Antagonists, Complications**: today's sections; objectives gain Secondary (p.430) and "In: 1, 4".
  **Notes and More mission tools**: GC notes page, today's rare tools, "Show the first mission guide".

#### 6.4 Story scene editor and Add antagonist

560px dialog; focus in Title. **A live form**: every change is written when it is made, each as one operation (11.2).
There is no Save or Cancel, only Close (Esc).

- **Close and Esc commit first** (blur, operation awaited). **One editor per story scene per client**; a change made
  elsewhere never overwrites the field being typed in: "Changed by Ana: The cipher vault [Use it]".
- **Undo notes** only for removals a tick cannot put back (story scene, row, map link, handout, event).

```
+------------ Story scene 2: The cipher room ----------------+
| Title       [ The cipher room                       ]      |
| Kind        ( ) Standard  (o) Dramatic, scripted (p.435)   |
| Style       [ none v ]                                     |
| Maps        Embassy basement (main)       [View] [Remove]  |
|             [ Add a map... ]   or drop one here            |
| Objectives  [x] Photograph the cipher book, grade 3        |
|             [ ] Leave no trace, grade 2   (in 1, 4)        |
|             [ 3 Steal the plans !  (grade, name, !)  ]     |
|             [ Add objective... ]                           |
| Antagonists Dr. Anselm Kray, full special  [ ] may turn up |
|               to place [1]           [Place on map...]     |
|             Embassy guard, standard                        |
|               to place [4]           [Place on map...]     |
|             [ Add antagonist... ]   or drop an NPC         |
| Complications here  [x] Alarm grid (security)              |
| Events      Phone line cut (2 GC dice)    [Remove]         |
| Leads to    [ Train to Linz (3)  x ] [ + ]                 |
| Notes       [ Open notes page ]                            |
| This story scene: about 525 base XP (aim 500, most 750).   |
|------------------------------------------------------------|
|                                              [ Close ]     |
+------------------------------------------------------------+
```

- "(in 1, 4)" says where else an objective is listed. "may turn up": full and promoted NPCs only (4.3). The editor of
  the story scene being played shows "Being played: changes here also change At stake." under its title.
- **Place on map…** (the only placing path in Prep) minimises the editor, views the main map and opens Add NPC to map
  (today's `addNpcToScene`, renamed) with NPC, count and Hidden filled; the GC clicks a spot (Esc: the centre); the
  editor returns with focus on the row. No map linked: disabled, "Link a map first".
- The Intel Phase drops Kind and Objectives and adds **Briefing and handouts**, each with "Show to players" (4.1);
  flashback style adds "Own year" (4.8).

**Add antagonist** (560px), today's `addAntagonist` reworked, **places nothing** and lists the row in this story
scene: NPC (search world then compendiums, imported once on confirm; "Create an NPC…"), Name, Type with the kinds
line ("Standard: its XP once a mission. Special: four times its XP, once. Full special (built like an agent): 300 XP
each story scene it is faced in."), XP from the build (p.441), "[ ] Full special NPC (p.452)", To place [4], "[ ] Add
another", [Cancel] [*Add antagonist*]. Today's "Scenes … appears in" field is gone (4.3).

#### 6.5 Start mission and Begin session dialogs

The Start dialog is the **complete preview** (4.2): nothing is written until Start Paper Moon is pressed, and Start is
not undone. It opens with the **identity region**: which mission, date, Caliber, season and team, then any **Check**
lines, then owed settlements. A wrong choice shows before anything else.

```
+------------------- Start mission: Paper Moon --------------+
| Paper Moon (PM): Mon 1 Oct 1962, Caliber II [Edit details…]|
| Season Vienna 1962-63. Threat Level 3, fixed now.          |
| Team: Kestrel, Gannet, Tinker              [Edit details…] |
| Note: the season changes, Season 1 -> Vienna 1962-63.      |
| Cold Lantern (filed): Gannet and Tinker have not settled;  |
|   they can settle late with its figures.                   |
|   Gannet [Settle...] [Won't settle]                        |
|   Tinker [Settle...] [Won't settle]                        |
| [x] Season: switch to Vienna 1962-63 (Historical 1962;     |
|     adds Fast Feats)                                       |
| [x] Set the clock forward: Thu 15 Mar 1962 -> Mon 1 Oct    |
|     1962, 6 months 16 days. 2 timers still running.        |
| Prices and gear: 1962, the season's year (p.407) ?         |
| [x] Activate the first map: Control's office (Intel Phase) |
| Readiness: 2 notes                                         |
|   Story scene 4 has no objective.                          |
|   No objective is critical (-50 XP).        [Open in Prep] |
| Start will:                                                |
|   begin a new mission usage period (once-per-mission uses  |
|   come back);                                              |
|   roll for Gannet, targeted: 1d20, 6 or less (2nd mission  |
|   in a row, p.440);                                        |
|   heal Tinker's broken limb: 2 missions left -> healed (1  |
|   for the mission, 6 full months since Cold Lantern,       |
|   p.332);                                                  |
|   heal Rook's internal rupture (off the team): 6 full      |
|   months since he last played, 3 left -> healed (p.332);   |
|   GC dice 7, sized for Caliber III; Paper Moon is II:      |
|   7 -> 5 (p.397).                                          |
|------------------------------------------------------------|
| Start cannot be undone. Ctrl+Enter starts Paper Moon.   ?  |  footer
|                        [Cancel] [*Start Paper Moon*]       |
+------------------------------------------------------------+
```

- **Identity region** (focusable, read as one: "Paper Moon, PM: Monday 1 October 1962, Caliber II; season Vienna
  1962-63; Threat Level 3; team Kestrel, Gannet, Tinker"). Its variants:

| Mission | First line (the team line: "Team: none ticked: Threat Level 1, GC dice for 0 agents" when empty) |
| --- | --- |
| Dated | "Paper Moon (PM): Mon 1 Oct 1962, Caliber II" |
| Undated (a "Run it again" copy, say) | "Cold Lantern (CL2): undated, takes the clock's date, Mar 1964, Caliber II"; the unique code tells copies apart |
| Own year, or a flashback season | "Berlin 1956 (B56): 1956, a flashback; the clock stays at Sun 15 Mar 1964, Caliber II" |
| No date, clock has none | "Paper Moon (PM): no date, Caliber II" |

- **[Edit details…]** at the end of the Caliber line and the team line (accessible names "Edit details: Caliber",
  "Edit details: team") opens Mission details (6.2) at that field **on top of** the Start dialog, which stays open.
  Save redraws the preview from a fresh `startPlan` (new digest, 11.2); focus returns to the link either way.
- **Check lines** (pure `startChecks(plan)`, following the chosen clock radio and ticks live; information only, never
  a refusal; Node test per line), in two weights so the rare one stands out:
  - **Warnings** (warning colour and the warning icon, first, right under the identity region): not the first
    Planned in planned order, "Check: not the next planned mission; Paper Moon is next. [Start Paper Moon instead]"
    (closes this preview, opens Paper Moon's); the clock going back, "Check: the clock goes back 5 months 3 days."
  - **Notes** (muted, after the warnings): "Note: the season changes, Season 1 → Vienna 1962-63."; "Note: the clock
    jumps 3 years 9 months 17 days." (a year or more).
  An actor the preview names that changes while it is open is caught at confirm: the
  digest differs and the lines are redrawn (11.2).
- **Footer**: the warning line (warning colour) sits in the sticky footer. Its `?` (plain tooltip text): "Start as a
  whole cannot be undone. Check the mission, date, team and Caliber first. Started too early? Nothing to do: keep
  preparing it in Prep.", then the two wrong-start sentences of 4.2. "⌘+Enter starts Paper Moon" on macOS. Focus and
  keys: 5.1's Start exception.
- **The button names the mission**: "Start Paper Moon". Past the footer's room (about 40 characters) CSS clips the
  full name with an ellipsis; the accessible name keeps the full text (WCAG 2.5.3) and the tooltip and dialog title
  give it whole. No code fallback. Campaign's and Prep's Start buttons ("Start Paper Moon…") follow the same rule.
- **Another mission in play**: the dialog holds only "Salt Line is still in play. Wrap it up first, then Start Paper
  Moon." with the `?` of 4.2 and [Cancel] [*Go to Wrap-up*]. Go to Wrap-up keeps a **waiting Start** in client memory
  only: Wrap-up's header reads "Wrap up Salt Line · then Paper Moon [Forget]" and the File dialog's filled button
  reads "File and start Paper Moon"; after File the Start dialog opens. Resume, Forget, leaving Wrap-up for another
  view, or a reload clears it.
- **Owed settlements** of **every Filed mission** Campaign marks "to settle" (the same function), most recently played
  first, at most 3 missions then "+N more in Campaign", follow the Check lines in warning colour and take the focus
  (5.1); when the last is answered, focus goes to the identity region. **Who owes** is read live, by one rule for
  every Filed mission: a team agent with no reward under the record's `periodKey` (11.1), not waived; a deleted actor
  never owes. **Won't settle** (agent killed, retired or rewarded by hand) writes `settleWaived.<actorId>` with an
  Undo note. **Settling late** works any time from the
  filed mission's Prep banner (6.3; two or more open a 560px list) and Campaign row: today's prompt prefilled from the
  filed record, keyed to its `periodKey`, so Paper Moon's own settlement is not blocked (Node test: both succeed).
- **Season row** when the mission's season is not in force, naming what changes; a switch to an earlier season is
  unticked ("goes back to an earlier season"). **Clock row** per 4.8; **Prices and gear** per the year rule.
- **The first story scene in plan order is put in play** with its main map (none: "The Intel Phase has no map;
  players keep seeing Harbor warehouse."); a dramatic first one adds "[x] Run it dramatic, as planned (p.435)".
- **Readiness** lists up to 3 notes as lines, then "+N more"; [Open in Prep] closes the dialog.
- **"Start will"** names every effect of 4.2 in its order, each with its arithmetic (an anchor ahead of the clock with
  its tick); with a session running, also the Threat Level dice ("Threat Level 9, team average 6: 1 more action die
  each, p.61").
- **Worst case** (every row, 3 Check lines, 3 notes, 3 targeted agents, 3 injuries): about 34 lines (`test:layout`).
  Chat: today's start card (with "Clock: Thu 15 Mar 1962 → Mon 1 Oct 1962"), the rolls, the two Undo notes, the
  whispered GC note.

**Begin session** is today's dialog ("GC dice: 3 present + 2 x Caliber II = 7"), plus: a mission's first session
names the story scene in play; with no Active mission, "Caliber [ II v ] (Paper Moon, next)" is stored with the pool
(Start's `sizeGCDice` converges it); every Begin session stamps `gcActionDice.caliber` with the Caliber it used; no
Clock part while the clock has no date; a session already begun today (8) adds "A session began today at 14:02 with 4 agents present. If this is a new sitting, begin another." It writes
`startedAt` and the presser's UTC offset. Either order with Start.

#### 6.6 Play, between fights

```
+------------------------------------------------------------+
| (strip and tabs, Play selected)                            |  90
+------------------------------------------------------------+
| Story scene 2: Docks at night                    [Notes]   |  36
| Map: Harbor warehouse (viewing)  [Activate for players]    |  36
| On the map: 3 agents; Dock guard x4 (2 hidden)             |  36
| Not placed: The Notary              [Place on map...]      |  36
| At stake here ?                   [All at stake (6)]       |  28
|   Board the Margarethe     (Open)( Done )(Not here)        |  36
|   Dr. Kray, full        (Not faced)(Faced here)            |  36
|   Alarm grid (Counted)(Overcome)(Bypassed)(Not here)       |  36
| Events held here: Phone line cut          [Spend...]       |  36
|------------------------------------------------------------|
| [*Next story scene: Cellar (3)...*]                        |  36
| [ Ask for a check ] [ Directed check ] [ Add NPC to map ]  |  36
|------------------------------------------------------------|
| v Combat: none                    [ Start a fight... ]     |  44
| > GC action dice: 7    [ Spend dice... ] [Begin session...]| 44
| > Dramatic Conflicts: none                                 |  44
| > Game clock and Reference                                 |  44
+------------------------------------------------------------+
```

Height: 90 + panel (36 × 8 + 28 + 14 = 330) + 4 + buttons (36 + 4 + 36 = 76) + 4 + 4 × 48 = 90 + 334 + 80 + 192 =
**696px** of 704 (8px spare).

**Begin session's place**: in the main button row only while it is the filled button ("[*Begin session...*] [ Next
story scene: Cellar (3)... ]" on a new session day), else beside the dice summary; never both. Same heights.

**Ended** (Play while Ended): the first button row reads "Cold Lantern has ended. [*Go to Wrap-up*] [ Resume mission ]";
Next story scene and Alt+Shift+N refuse with that line; the panel is read-only, with "Ended: set another count with a
row's override in Wrap-up, or Resume to change story-scene states."

- **Row budget**: title, Map, On the map (tokens on the viewed map; names pan to them), then five flexible rows (Not
  placed, Events, the last-story-scene line, At stake ending "+N more").
- **At stake here**: listed rows and anything counted here, each with its state choice (4.3; 28px segments, 13px
  text; the name truncates, the choice never wraps; accessible name "Alarm grid, security: Counted. Choose Overcome,
  Bypassed or Not here"). Rows done or overcome earlier show muted with **Count here**:

```
|   Board the Margarethe · done in 1         [Count here]    |  36
```

  **All at stake (6)** (560px) lists every row with Count here and its state choice. Nothing listed: "Nothing listed
  here yet. [Choose what is at stake…]".
- **Events held here**: Spend… opens Spend dice with that event at its cost (p.399).
- **Last planned story scene**: a row reads "Last planned story scene. When the operation is over: [End mission…]";
  the filled button stays Next story scene (an extra one may follow).
- Tooltips: Next story scene "Stopping for tonight? Nothing to press."; End mission "When the operation is over, not
  at the end of a session."

**The Intel Phase in play**: title, Map, a row each for Briefing and handouts with [Show to players] ("Briefing
(empty) [Open]"; "+N more"), "Mission gear now: picks on agents' sheets, Caliber II." (tooltip: picks left per agent,
`system.gearPicks`, p.423) and "Campaign qualities may be added now: Spend dice (p.398)." Seven rows (266px) fit.

**Nothing in play**: a 40px line "No mission in play. Sessions, checks and fights still work. [Go to Campaign]", then
the check rows and summaries: 406px. Begin session follows the rule above.

#### 6.7 Next story scene dialog

560px. Opened by [Choose…] beside the filled button, the map menu or the map line; the filled button and Alt+Shift+N act at once with its defaults (19.2). Focus on the filled button; Enter
confirms (5.1).

```
+-------------------- Next story scene ----------------------+
| Ending: Story scene 2: Docks at night                      |
|  [x] Count it toward the mission (2 of 4 played after)     |
|  Counted in it ?                                           |
|   [x] Board the Margarethe (done)                          |
|   [x] Alarm grid (bypassed: half)                          |
|   [x] Find the manifest (open, not done yet) ?             |
|   [x] Dr. Kray (faced here: fought in rounds 1-3)          |
|   [x] Dock guard (faced: fought in round 1; pays once)     |
|   [ ] The Notary (listed, not faced)                       |
| Next:                                                      |
|  (o) Cellar (3), planned next, dramatic                    |
|  ( ) Rooftop escape (4)                                    |
|  ( ) An extra story scene                                  |
|  [x] Run it dramatic, as planned (p.435)                   |
|  [x] Activate its map for players: Cellar                  |
|  [ ] Move the clock on [ 1 hour v ]                        |
| What changes:                                              |
|  1. Abilities usable once per story scene come back.       |
|  2. Standard NPCs' damage clears: Dock guard 2, 3.         |
|  3. The dramatic state ends, if one was running.           |
|                       [Cancel] [*Go to Cellar (3)*]        |
+------------------------------------------------------------+
```

- **Counted in it** lists every row listed or counted here, ticked when its state counts; done rows first, then open
  objectives (`?`: pays only once Done). Ticks are **local until confirm**: unticking shows "(not here)" or "(not
  faced)"; re-ticking restores the opening state; Cancel keeps nothing. A type faced earlier is not listed (4.3).
  Unticking "Count it" ("a brief transition the table did not play out"; hidden for the Intel Phase) hides the list.
- **Choices**: the next planned story scene, the other unplayed ones, then "An extra story scene" (a title field).
  Skipping one: "Cellar (3) has not been played. It stays in the plan and earns nothing unless played." None left:
  "All planned story scenes are played. When the operation is over: [End mission…]".
- **Dramatic row**: for a planned dramatic one, "Run it dramatic, as planned" (ticked; unticked, the line gives each
  choice's base XP, as End does: "At End: bypassed 1,375, as planned; did not come up 1,325 (p.435)"); for any other, "Make it
  dramatic (4 GC dice, no XP, p.398)", today's spend.
- **Reminders** as lines: leaving the Intel Phase, "Mission gear: agents spend their picks on their sheets (Caliber
  II, p.423)"; after a Caliber rise this story scene, "Caliber rose to III: the team may swap mission gear" (p.398; "swap" is
  used only for this exchange).
- **Clock row** unticked by default; hidden for flashback style (4.8).
- One Undo note covers it all (period, counts, played mark, dramatic state, map, clock). Not offered during a fight
  (Alt+Shift+N says why).

#### 6.8 Play, in a fight

Unchanged from today (sticky turn bar with Next turn filled, acting block, closed Turn actions and Settle a trip…, the
order with End combat…); the story scene panel folds to the strip, whose line 2 adds the Round. Height 672px, 32px
spare; a sixth order row scrolls under the sticky turn bar. After End combat focus goes to the filled button.

#### 6.9 End mission dialog

Today's End mission dialog keeps its fields; the additions follow in this order:

```
+------------------- End mission: Cold Lantern --------------+
| (today's fields: summary, settlement note)                 |
| Ending: Story scene 4: Rooftop escape                      |
|  [x] Count it toward the mission (4 of 4 played after)     |
|   [x] Exfiltrate the courier (done)                        |
|   [ ] Dr. Kray (listed, not faced)                         |
| Scripted dramatic story scenes:                            |
|  Cellar (3) did not run dramatic:                          |
|   (o) Did not come up  ( ) Bypassed by the team (half)     |
|   Base XP: did not come up 1,325; bypassed 1,375 (p.435)   |
| Counts against the plan:                                   |
|  Dr. Kray: faced in 1 of 2 listed story scenes             |
| Mission-wide complications:                                |
|  [ ] Time limit ignored (half, p.435)                      |
| End date: Thu 15 Mar 1962 (the clock)                      |
|                            [Cancel] [*End mission*]        |
+------------------------------------------------------------+
```

- The closing story scene's list works as in Next story scene (6.7): local ticks, restored on re-tick, Cancel keeps
  nothing. Focus per 5.1.
- **Ending in the Intel Phase**: the Count it line and its list are hidden, as in 6.7, and `scenesPlayed` does not
  rise.
- **Counts against the plan** inform only; another figure is set with the row's override in Wrap-up ("2 story scenes
  (set by GC)").
- **End date** is left out for an own-year mission (4.8). Size and scrolling follow 5.1; `test:layout` opens the worst
  case (3 dramatic rows, 6 count lines). A planned story scene never played adds "Tram depot (5) was not played" under
  Counts against the plan, and the played count reads "4 of 5".

#### 6.10 Wrap-up

Wrap-up works on the setting's mission in any state: Active, Ended, or Filed until the next Start.

```
+------------------------------------------------------------+
| (strip and tabs, Wrap-up selected)                         |  90
+------------------------------------------------------------+
| Wrap up Cold Lantern                                       |  36
| Story scenes: 4 of 4 played, +1 extra                      |  36
| Objectives: 3 of 4 done; 1 critical not done               |  36
| 1. End mission                    done  [Resume mission]   |  36
| 2. [*Post XP report*]      1,325 base XP earned            |  36
| 3. Settle XP (Settle... here, or the player's own sheet)   |  36
|      Kestrel   settled                                     |  36
|      Gannet    not yet     [Settle...] [Won't settle]      |  36
|      Tinker    not yet     [Settle...] [Won't settle]      |  36
| 4. [ Record exposure... ]   1 infraction recorded          |  36
| 5. [ Award standing... ]    paid to 1 of 3                 |  36
| 6. [ File mission... ]      keeps the record               |  36
| > Objectives (4)                                           |  44
| > Antagonists (3)                                          |  44
| > Complications (2)        Time limit: counted             |  44
+------------------------------------------------------------+
```

Height: 90 + (12 × 36 + 14 = 446, +4) + 3 × 48 = 684px of 704. The three sections hold each row's override ("2 story
scenes (set by GC) [Clear]"); Complications also holds the mission-wide "ignored (half)" ticks (4.3).

- Steps are today's, numbered, each with its state; step 1 keeps Resume while Ended. **Filed** (still in the setting):
  header "Cold Lantern, filed"; open steps keep their buttons; step 6 reads "Filed [Undo file] [After-action notes]"
  (opens that page; absent once the GC has deleted it). After the next Start, or with nothing in the setting: "Nothing
  to wrap up. [Go to Campaign]".
- A waiting Start (6.5) changes only the header row's text ("Wrap up Cold Lantern · then Paper Moon [Forget]"; the
  name truncates first): no height change.

**File mission dialog** (560px):

```
+------------------ File mission: Cold Lantern --------------+
| Filing keeps the record, shown on its Mission summary, and |
| adds an empty After-action notes page for your own account.|
| Still open; Wrap-up keeps them until the next Start:       |
|   XP report not posted.             [Post XP report]       |
|   Standing paid to 1 of 3.          [Award standing...]    |
|   Gannet and Tinker have not settled; they can settle      |
|   here, or late with its figures after the next Start.     |
| [x] Move its maps folder into Missions > Filed             |
|     Control's office moves to Shared maps: Paper Moon uses |
|     it.                                                    |
|                              [Cancel] [*File mission*]     |
+------------------------------------------------------------+
```

Open steps show in warning colour with their buttons (the dialog redraws when a step's dialog closes); none blocks.
When a page is shown, "[ ] Hide its shown pages from players (Briefing, 1 handout)" follows (each page's default back
to `NONE`, the entry following by 4.1; a page given to one player by hand stays theirs).

#### 6.11 Sidebar tab (300px)

The same views at 300px: Find moves to the strip's second line; the four tabs share 280px (66px each, 13px text) with
full names; rows put facts on a second line (52px); At stake's choice goes under the row name, 12px text, 4px padding
(about 236 of 258px; `test:layout` 300 x 752); Prep's header puts the filled button on a second line, facts in two
columns. Linking is by pickers and directory menus.

#### 6.12 Mission summary page (in the journal window)

Prep's words in Prep's order, in the journal's page column (about 600px: 70 characters; dark theme). One sheet class
from `JournalEntryPageHandlebarsSheet`; core strips its root's classes, so the CSS hangs on
`.journal-entry-page.mission` and uses the console's tokens (state chip, `.sc2-field` tiles). **No input, tick, menu,
row-styled button or pencil** (`isEditable` is false in view mode). Agents, NPCs, notes pages and handouts are core
content links, map names plain text, `?` marks as in the console; an empty part says so ("No map"), a missing document
reads by 4.9's fallback line.

**Structure.** Under core's page title, the state line and status sentence are paragraphs; then headings as marked
below (`h2`; `h3`, a story scene's in its long form, 2; `includeTOC` false). Run-in labels are bold with a colon; an
objective is tagged critical or secondary. **Everything wraps, nothing truncates**: the button follows the status
sentence and drops below it when short of room; tiles are `repeat(auto-fit, minmax(120px, 1fr))`. Planned (story
scenes 1, 3 and 4 left out; a later mission reads "2nd of 3 planned."):

```
PLANNED  Paper Moon (PM) · Oct 1962 · Vienna 1962-63
Next to start (1st of 3 planned). Change the plan in the GC Console.
[ Open in Prep ]
Caliber ?          Threat Level ?      Base XP        Per story scene
II                 3 for now           1,375          344
Team: Kestrel, Gannet, Tinker          Readiness: 2 notes
h2 Story scenes (4) and Intel Phase ?
h3 Intel Phase
 Map: Control's office. Briefing (GC only), 2 handouts.
h3 Story scene 2: The cipher room · dramatic
 Map: Embassy basement. Notes: The cipher room. Objectives:
 Photograph the cipher book (grade 3, critical). Antagonists: Dr.
 Anselm Kray, full special; Embassy guard. Complications: Alarm grid
 (security).
Objectives (4) 375 XP · Antagonists (3) 600 XP · Complications (2)
400 XP.
Mission-wide: Time limit.
h2 Pages
Briefing, GC only · Station photo, shown to players · Dossier, shown
to Mara. Players never see this summary.
```

**Rows no story scene lists** follow the sums as up to four labelled lines, each only when it has rows: "Objectives
not in a story scene:", likewise Antagonists and Complications, and "Mission-wide:" (4.3's); once in play each carries
its result ("Leave no trace: not done"). With no story scene but the Intel Phase (new or migrated, 11.3): "No story
scenes yet. Add them in Prep.", then those lines.

**One button**, secondary (8) and outside any `<form>`: Open in Prep, Open Play (Active) or Go to Wrap-up (Ended);
none in a compendium. Accessible name "Open Paper Moon in Prep". It opens the console as Alt+G does, on this mission
and view, focus on the view's heading. At most one banner, in Prep's words (6.3), above the status sentence, the first
that applies: "In Deleted missions. Open in Prep to move it back.", "Planned again as …" (a link to the copy), "Copied
from …". The other states' tops; under each, the facts and story scenes run as above, tagged `played` or `now` once in
play (row states stay in Play; no Readiness line), with each row's result once Filed:

```
ACTIVE  Paper Moon (PM) · Oct 1962 · Vienna 1962-63
Being played: The cipher room (2), 1 of 4 played. The plan is changed
in Prep.  [ Open Play ]

ENDED  Paper Moon (PM) · Oct-Nov 1962 · Vienna 1962-63
Ended: wrap-up in progress. 4 of 4 played.  [ Go to Wrap-up ]

FILED  Cold Lantern (CL) · Mar 1962 · Season 1
Planned again as Cold Lantern (CL2).
Filed. Edits in Prep change the record only.  [ Open in Prep ]
h2 Outcome
 4 of 4 played, +1 extra. Ended Thu 15 Mar 1962.
 Objectives: 3 of 4 done; 1 critical not done. Dramatic: Cellar (3)
 did not come up.
 Exposure: Gannet, seen on camera (2 Reputation).
 Base XP earned: 1,325, the figure settlements use.
 Settled: Kestrel. To settle: Gannet. Won't settle: Tinker. Standing
 paid to 1 of 3.
 After-action notes (empty)

FILED  Glass Harbor · undated · Season 1  (older record)
Name and team only. Its written record: Glass Harbor. [ Open in Prep ]

PLANNED  Quiet Orchard (QO) · 1983 · Season 1  (damaged)
This record has missing parts; Prep can fill them in. What can be
read follows.  [ Open in Prep ]
```

Exposure lists each row (agent, label, penalty); a deleted agent reads "Tinker (deleted)" in the Team line; an empty
settlement list is left out; "After-action notes" links the page, "(empty)" while it is; "Glass Harbor" links the
legacy entry's first text page (none: "No written record.").

**Redraw: one list.** Mirror writes use `{render: false}`, so the sheet keeps a registry of open views
(`entry.sheet.getPageSheet(page)`) and embed cards (`system.onEmbed(element, { signal })`) and redraws them itself,
throttled to 250 ms, **on**: a change to any mission journal's flag or name, or one made, deleted or moved in or out
of Deleted missions; the `mission`, `sceneState`, `campaign` and `seasons` settings' onChange; and, full views only,
an update or delete of an agent on that team that changes a name, a level or the reward ledger. **Not on** wounds,
dice, tokens, fights, chat, the clock or any other actor; a card never follows an actor, so its names and "for now"
Threat Level wait for the next redraw. A redraw with unchanged HTML touches nothing. A changed one waits while a text
selection lies inside the view (a GC who leaves text selected reads the older page until `selectionchange`), then puts
focus back on the button or link that had it. If a frameless view cannot re-render in place (18), the same rules write
the template into the page's element.

**Who sees it.** The sheet and `toEmbed` test `game.user.isGM` themselves, since core's Show Players forces a page
open and links and embeds check nothing. A player force-shown the page, or reading an embed of it, gets one line and
nothing else, "This page is for the GC."; a link in text a player reads carries that text's label, and a click opens
the journal on the first page they may see, or core's refusal. The record is hidden, not secret: like today's
`mission` setting it reaches every client (inferred, 18).

**Embed card** (`@Embed`, drawn by `toEmbed`; GMs only, no button), three lines: the state line; "Team: Kestrel,
Gannet, Tinker · Caliber II · Threat Level 3"; then "4 story scenes and Intel Phase · 1,375 base XP planned", the
Active or Ended status sentence, or "4 of 4 played, +1 extra · 3 of 4 objectives done · 1,325 base XP" (the settled
figure). Its name links to the journal. To make one, drag the page into a text page and change `@UUID` to `@Embed`.

**Edit window** (the contents list's Edit): core's name, heading and category fields, "The plan is changed in the GC
Console." and the same button. **Printing**: core has none; Detach the journal window, then the browser's print (a
print stylesheet: no button, black on white), untested (18): the doc line ships only if phase 6 finds it works.

### 7. Flows, step by step

#### 7.1 First mission from nothing (novice, mouse)

1. Alt+G: Campaign, empty, guide open. **New mission…** (1).
2. Type the name, Tab ×4 to Year, 1962, Tab, Oct; leave Season, Caliber and team. Enter (1). Prep opens with the Intel
   Phase row; the guide shows step 2; no filled button yet.
3. Guide step 2, Add story scenes (1); type "Docks at night", Enter; "Cellar", Enter (2 lines). Cellar's row menu,
   Make dramatic (2).
4. Guide step 3, Pick a map… (1): story scene 1's editor at Maps; pick "Harbor warehouse" (1), or "Create a map in
   Paper Moon's maps folder…" in an empty world. Close (1).
5. Guide step 4 (1): the editor at the objective field: "3 Find the manifest !", Enter (1). Close (1).
6. Guide step 5, Add antagonist… (1): pick "Dock guard", To place 4, Add antagonist (2). Place on map… (1), click a
   spot (1). Close (1). Readiness opens: "The briefing is empty [Write it]" (1), type it, Close (1).
7. At the table, when the players sit down: **Start Paper Moon…** (now filled) (1). The preview's clock row reads "Set
   the clock to Mon 1 Oct 1962, the mission's date" in a new world (4.8); read it, click Start Paper Moon (1). Play
   opens on Begin session, filled: Enter (1), Enter (1).

About 25 presses plus typing; today the same mission without story scenes, maps or placed NPCs takes about 10.

#### 7.2 Session start (expert, keyboard)

Alt+G opens Play. On a new session day Begin session is the filled button in the main row: Enter, check the number
present, Enter. Focus moves to Next story scene (focus by step id, 9). A mission not yet started: Alt+G, Campaign
shows Start Paper Moon…; Enter opens the preview with focus on its first line; read it; Ctrl+Enter starts. A double
Enter cannot start anything.

#### 7.3 Changing story scene, wrap-up, flashbacks

- Between fights: the filled button or Alt+Shift+N, Enter (2); the dialog's list is a check. From the map: activate
  it, Go there, Enter (3).
- Wrap-up: End (2), Post XP report (1), Settle… per agent, Award standing (2), File (2). From Paper Moon's Start while
  Cold Lantern is Active: its row menu, Start mission… (2), Go to Wrap-up (1), End (2), File and start Paper Moon
  (2), Ctrl+Enter (1): 8 presses.
- Flashbacks and dates (4.8): a flashback story scene has no clock row and prices follow its year while played; a
  whole flashback mission takes its own year (11.4) and shows "1955 (played Mar 1964)"; a late start re-dates by
  default; a fixed-year season ahead of the clock (Berlin 1968, undated) sets the clock forward, and injuries heal 1 +
  45 full months.

### 8. One filled button per view

`primaryAction()` in `console-view.mjs`. The guide never adds a filled button (5.3). Rows are read top down; the first
that matches wins.

**A new session day** (no setting): no Begin session yet today, days turning at 6 a.m. in the UTC offset stored with
the last Begin session (6.5).

| View | State | Filled button |
| --- | --- | --- |
| any | fight running | Next turn |
| any | fight being set up | Roll NPC Initiative while an NPC has no Count, else Begin combat (as today) |
| Campaign, Prep | nothing in play, the guide shown (5.3), its next step 2 to 5 | none |
| Campaign | no missions | New mission… |
| Campaign | a mission in play | none |
| Campaign | nothing in play, a Planned mission exists | "Start Paper Moon…" (first Planned) |
| Prep | a Planned mission while another is in play | none (its Start secondary, 6.3) |
| Prep | the first Planned mission in planned order | "Start Paper Moon…" |
| Prep | another Planned mission | none (its Start secondary, 6.3) |
| Prep | the mission in play, a Filed one, or none chosen | none |
| Play | no mission has started (5.3) | none |
| Play | Ended (any day) | Go to Wrap-up |
| Play | new session day (Active or nothing in play) | Begin session… (main row, 6.6) |
| Play | Active, session current | Next story scene |
| Play | nothing in play, session current | none |
| Wrap-up | nothing in the setting | none |
| Wrap-up | Active | End mission… |
| Wrap-up | Ended or Filed, report not posted | Post XP report |
| Wrap-up | Ended or Filed, standing unpaid | Award standing… |
| Wrap-up | Ended, all done | File mission… (or "File and start Paper Moon") |
| Wrap-up | Filed, all done | none |

### 9. Keyboard and focus

- **Shortcuts**: every existing one keeps its key. Added, GC only, rebindable: **Alt+Shift+N** Next story scene; four
  view keys, unbound.
- **Lists** (missions, story scenes): `role="grid"`, roving tabindex, one Tab stop; Up/Down, Enter opens, Right to the
  menu cell, Shift+F10 menu, a letter jumps; Alt+Up/Down reorder, announced in a `role="status"` line.
- **State choices** in At stake: one Tab stop per row, Left/Right move and select (written after a 400 ms pause or
  blur, 4.3), announced "Alarm grid: Overcome". A waiting write is **flushed and awaited** before any dialog,
  operation, view switch or close.
- Quick-add: Enter adds and keeps focus.
- Every dialog: focus and Enter per 5.1, Esc cancels (the live editor commits, then closes), focus returns to the
  opener. **After a redraw** focus goes to the same `data-step`, else the filled button, else the same action, else
  the view's heading, set by the dialog's own render handler; the Start dialog's own rule is in 5.1.

### 10. States, errors, edge cases

- Journal of the setting's mission deleted (Foundry's own Delete, a script, a module): the directory deletes as it
  always does (style guide 7.11), the mission stays in the setting, and the lead GC's console makes the journal again
  at once under the same id (a new mirror), so reports to settle and the Mission summary keep working. Every GC gets a
  chat line: "Cold Lantern's journal was made again: the mission is in play. Its notes pages are gone. To delete the
  mission, end and file it first." A delete no console saw is put right by the next
  reconciliation. Moved into Deleted missions by hand: 4.2.
- Linked map or NPC deleted: "map deleted" or "NPC deleted" with Remove; recorded XP stays. Damaged record: "This
  record has missing parts. [Fill them in]" (model defaults).
- No plan: Play works as today; Next story scene offers only "An extra story scene". Out of order: allowed.
- **Queries are acknowledged at once.** Each op carries an id; the lead answers `queued` (or "busy: Paper Moon's
  start, step 5") and later sends the result by `spycraft2.missionOpResult`; the sender watches `rev` and `pending`,
  and if the lead is no longer `activeGM` with no result come, offers the "lead moved" resend once; a queued GC sees
  "Waiting for Ana's console (a start is running)". Only **no acknowledgement** within 5 s gives "The lead GC (Ana)
  did not answer. [Apply here] [Cancel]"; Apply here runs the operation locally with the same checks and whispers the
  lead; it refuses `mission`-setting writes while `pending` is set (4.2). Lead changes: 4.2.
- Clock with no date: 4.8. Unknown season after import: Readiness [Pick season]. Empty states: 6.1, 6.6, 6.10.

### 11. Data model and migration

#### 11.1 Record

`MissionRecord` in `flags.spycraft2.mission` and, for the setting's mission, in the `mission` setting. Today's record
plus the fields marked +; every key is classed plan or result for `copyReset` (4.1).

```
{
  schema: 7,  + model version
  state: "planned",  + planned | active | ended | filed (active/ended booleans kept, agreeing)
  damaged: false,                     +
  order: 8, playedOrder: null,  + planned order; played order = 1 + the highest of any record, at Start
  code: "PM", seasonId: "s1",         +
  date: { year: 1962, month: 10, day: null, hour: null },  + in-world date (Start may re-date, 4.8)
  endDate: null, ownYear: null,       +
  playedAt: null,  + clock at Start for an own-year mission or one in a season played as a
  +   flashback, else null (4.8); a result, so copyReset clears it
  periodKey: null,  + mission usage period at Start (settlement key)
  endAnchors: null,  + End's anchors { id: { before, after } }
  plannedDate: null,  + the plan's date when Start re-dated it (4.8); exact copies use it
  copiedFrom: null,  + source journal id of a copy (4.1)
  settleWaived: {},  + { actorId: true }: Won't settle (6.5)
  names: {},  + { uuid: text }, stored at File (4.9); a result
  published: false, mapsFolderId: null, keepFolder: false,  +
  storyScenes: { "k3": { sort, title, kind: "intel"|"standard"|"dramatic", style, ownYear,
                 maps: [sceneId], objectives: [key], antagonists: [{ key, place, mayTurnUp }],
                 complications: [key], events: [key], leadsTo: [id], handouts: [uuid], notesPageId,
                 played: null | { session, at, order, counted, ranDramatic,
                                  rows: { key: "open"|"counted"|"done"|"overcome"|"bypassed"|"faced"|"nothere"|"notfaced" } },
                 extra: false } },    +
  dramaticOverride: null,             +
  qualitiesAtEnd: null, legacy: false,  + qualitiesAtEnd: at End; Resume clears it
  mirrorOf: 0,  + journal only: the setting rev it mirrors
  // today's fields: name (copy of journal.name), active, ended, caliber, threatAdjust, threatOverride,
  // threatLevel, threatBase, teamLevels, threatAdjustApplied, team, objectives (+ secondary, + scenesOverride,
  // + doneIn), antagonists (+ scenesOverride), dramaticScenes, dramaticOutcome (+), security (+ overcomeIn),
  // gearRestrictions, exposure, bundle, bundleCommonItems, timeLimit, qualities, otherComplications
  // (+ overcomeIn), scriptedEvents, infractions, scenesPlayed, standingPaid, notes, recordId, startedAt,
  // settlementFigures, triumphMessageId, reportPosted
}
```

- **`mission` setting**: the record plus the envelope `missionId`, `rev` (bumped by every write) and `pending` (`{ op,
  journalId, by, at, beforePeriod?, choices?, then, effects?, notes?, failed? }`, 4.2; `at` in server time).
  `effects` (Start only) holds per agent the Roll JSON, new count, merged care, new anchor, any event, before-values
  and `posted`, while `pending` lives. Empty default before the first Start. onChange: console redraw, plus
  `refresh` when the rules digest changed (4.1).
- **`sceneState`** gains `storySceneId`; onChange redraws the console and, when `storySceneId` changed, the Scenes
  directory. **`campaign`** gains `seasonId`. **`seasons`** (new): `{ [id]: { name, qualities, historicalYear: number
  | "dates" | null, playedAsFlashback, introMapId, notes, sort } }`, onChange redraws the console and, if the season in force changed,
  runs `refresh`. **`gcActionDice`** keeps `startedAt` and `caliber` and gains `startedOffset` (8) and `caliberShortfall` (4.2).
  **Agents** gain `flags.spycraft2.downtimeFrom` (an in-world calendar day, as `endDate` is; absent until the first Start or End after
  migration, 4.2).
- **Settlement** accepts an explicit mission period key (default: the period running, as today) for the reward, its
  guard and the award ledger. A record with a `periodKey` is settled, and judged settled, only under that key (every
  caller passes it; `missionSettlementDefaults()` returns it), so a late and an ordinary settlement never book twice.
- **Derived counts**: row counts (4.3) and `dramaticScenes`/`dramaticOutcome` come from pure `missionCounts(record)`
  at the entry of `missionBaseXP`; nothing writes them. Faced and Faced here set the row's `encountered`, the engine's
  XP gate. Node test: XP of a record equals XP of its mirror.
- `scenesPlayed` stays the count of record: it rises when a counted story scene ends, at Next story scene or at End,
  and never for the Intel Phase (6.9); Set story scenes played still corrects it.

#### 11.2 One write path: named operations on the lead GC

Every mission write (any journal flag, `mission`, `sceneState`, `campaign`, `seasons`) is a **named operation**:
`missionOp(name, args, { digest })`. The registry maps each name to a pure function `(current, args) => changes` plus
the documents it writes (4.1). Examples: `addObjective`, `setRowState`, `setFaced`, `listInStoryScene`, `rename`,
`nextStoryScene`, `start`, `end`, `resume`, `waiveSettlement`, `file`, `undoFile`, `delete`, `restore`, `setSeason`,
`mirror`.

- **Writer inventory** (phase 1 moves all): ~42 in `apps/gc/mission.mjs`, `fixThreatLevel`, 6 in `apps/undo.mjs`, 2
  in `spend.mjs`, 1 in `console.mjs`, the 4 callers of `setSceneState`, the Glass Wake macro; a lint rule forbids
  writes outside the registry.
- The lead is `game.users.activeGM`; it runs operations one at a time against its latest documents, each starting
  with "if `pending`, reconcile first" (lease, 4.2). Other GCs send `{ name, args, digest }` by `User#query`
  (`CONFIG.queries["spycraft2.missionOp"]`, as `rules/gm-locks.mjs` does); the lead acknowledges at once and returns
  the result by `spycraft2.missionOpResult` (10); "lead moved" is resent once to the new lead.
- Field operations apply to the latest record (Node test: two concurrent `addObjective` keep both rows).
- **Dialog operations** carry a digest of the lines their dialog showed, made by the same pure function that wrote
  them: `startPlan` (Start, with `startChecks`), `nextStoryScenePlan`, `endPlan`, `filePlan`. Ticks
  that stay local until confirm are left out of the digest and sent as `choices`. The lead refuses only when a shown line changed while the
  dialog was open (a Caliber raise, a team tick, a row marked done), naming it: "Ana marked Find the manifest done
  while this was open. Look again, then confirm." (fresh lines). Writes that change no shown line never refuse.
- Automatic writes (reconciliation, migration, mirror) run only on the lead. Undo notes are whispered to all GCs;
  any GC may press them (today's rule). An Undo is itself an operation.

#### 11.3 Migration

One step in `migrations/index.mjs` (`SCHEMA_VERSION` 8 → 9), run by the lead GC in `migrateWorld`: a pure function
from (settings, journal index) to creations and updates, tested in Node. Each creation stores `source: { kind, key }`,
so a re-run skips what exists; `missionsMigration` (`done`/`failed`) drives the 6.1 messages.
Ids are worked out from the world and what each creation is for, and each is created alone with `keepId`, so a
second GC client that runs the step at the same time is refused by the server and makes no second copy (#636).

1. Create the Missions journal folder if none is flagged `missionsRoot`.
2. **Season 1** from `campaign.qualities`, Historical year "each mission's date" (a migrated date is filled from the
   clock, so nothing prices differently); set `campaign.seasonId`.
3. **The `mission` setting.** Active or Ended: a JournalEntry in that state (Season 1, the record as a mirror,
   keepRecord; its plan is one Intel Phase plus one extra story scene, "In play at the update", being played, so End
   counts it as today); `missionId` and `rev` written into the setting, every other key kept, so Undo notes and
   settlement still match; `playedOrder` = 1 + the highest legacy number; `playedAt`, `plannedDate` and `copiedFrom`
   null (legacy records have no own year). A planning record with content: a Planned JournalEntry; the setting is
   emptied.
4. **Drafts** (`missionDrafts`): each a Planned JournalEntry (Season 1) named `draft.name`, record from `draft.plan`.
5. **XP identical**: `dramaticOverride` = old `dramaticScenes`; rows keep typed `scenes` (nothing lists them). Prep
   offers "Count dramatic story scenes from the plan" once the plan has one. Test: `missionBaseXP` identical.
6. **Filed records**: each entry in a journal folder named "Mission records" (localized or English), or in any folder
   beneath it, gets `{ state: "filed", legacy: true, seasonId: Season 1, playedOrder }`, numbered by entry
   `_stats.createdTime`, then name, undated until dated in "Played order and dates…" (6.1), where the GC can reorder
   at any time. "Treat as a filed mission…" (Journal menu) **inserts** a record into the legacy block's current order
   without reordering the others: after the last legacy record dated no later than its date; undated, after the last
   undated record created no later than it, else first among the undated; then every `playedOrder` at or above its
   number rises by 1, in one operation (one `JournalEntry.updateDocuments` batch plus the setting). Node tests: three
   records created in one order and named in another; a hand order survives a late insert, dated and undated (with an
   undated block reordered by hand); numbers stay unique.
7. **Page ownership**, by 4.1's rule: every `INHERIT` key of a page takes its entry's level for that key, so each
   player, also one given a page alone, reads what they read before; then the entry is derived. 8. **Agents**: no
   `downtimeFrom`; the first Start or End sets the anchor (4.2). 9. `ensureMissionPages()` adds each Mission summary
   (4.9).

Then one GC notice: "Your mission, 3 drafts and 31 filed records are now in the Campaign view. [Open Campaign]";
records in other folders: "Treat as a filed mission…" (4.5). Nothing is deleted; `missionDrafts` stays readable for
one release. A downgrade finds the setting in today's shape plus envelope keys (the pages: 4.9).

#### 11.4 Readiness checks

Pure function `missionReadiness(record, season, world)`, tested in Node. Notes are in our words, each with a `fix`.
At most 3 show, then "+N more".

| Check | Rule |
| --- | --- |
| Name, team, Caliber | Start works without them: "No team ticked: Threat Level 1 and GC dice for 0 agents until you tick one" |
| One Intel Phase and at least 2 story scenes | p.423 |
| "The briefing is empty [Write it]" | — |
| Each story scene has 1 to 3 objectives | p.423; cut-scene, dream and montage styles exempt |
| At least one objective; "No objective is critical (−50 XP)" | p.430; today's rule |
| "No story scene is dramatic (−50 XP)" unless `dramaticOverride` is set | p.435 |
| Secondary objectives at most 20% of objective XP | p.430 |
| No story scene over 750 base XP ("may turn up" listings excluded) | p.440; hidden for a published mission |
| On average about 1 special and 1 standard NPC type per story scene | p.440 (note only) |
| Antagonists exist; linked maps exist; season exists in this world | — |
| Historical with "each mission's date" and no year on the mission | p.407 |
| No own year, and the date is a year or more behind the clock or before its season's fixed year (any season kind) | p.407: "Dated 1955, clock Mar 1964. A flashback? [Give it its own year: 1955] [Clear the date]" |
| Its season's fixed year is behind the clock, season not played as a flashback | "Berlin 1956's year is behind the clock (1968). [Play the season as a flashback]" (4.8) |
| Undated, its season's fixed year ahead of the clock | Note only: "Start will set the clock forward to 1968, Berlin 1968's year." |
| Team members burned or targeted | p.440 (informs; liquidation roll at Start) |

### 12. Undo and safety

Removals and reorders (moves within 5 s merge) leave an Undo note; ticks, state choices and field edits do not (6.4).
Delete is soft. Start is previewed and deliberate (5.1, 6.5) and keeps today's Undo notes (4.2). Won't settle and Next
story scene (6.7) have an Undo note; End has Resume; File has Undo file while in the setting.

### 13. Performance

No canvas or per-frame hooks. `refresh` only on a rules-digest change; mirrors debounced 2 s, `{render: false}`; no
validation on read; badges once per render; Filed and Deleted rows render when opened, date sort in pages of 25; the
panel redraws on token changes on the viewed map, throttled to 250 ms; `refreshForYear()` only on a year change; owed
settlements are read from the team actors of Filed records with a `periodKey`, once per dialog or Filed-group render.
The Mission summary prepares no actor (it reads the record, `names` and, in a full view, team names, levels and reward
ledgers) and redraws only by 6.12's list.

### 14. What changes against today

Kept: all this plan does not name. Changed: per-agent downtime healing (p.332), late settlement, Won't settle, Start's
preview with its Check lines and deliberate confirm, the healing note keeping a rolled healing time, a Mission summary
in place of the filed record's generated text. Removed: Start again, Plan the next mission, the drafts dialog, Play's
first-session list, Add antagonist's Scenes.

### 15. Build plan

1. **Data**: record, mirror, copy hook, `copyReset` (pages and UUID rewrite), op registry and lint, seasons, `pending`
   and lease, `startPlan`, `startChecks`, `endPlan`, `filePlan`, `nextStoryScenePlan`, `startDate`, `calendarDate`,
   `sizeGCDice`, migration, readiness, counts, `dramaticOutcome`; and, in one commit, the `mission` page type under
   its fixed id, its sheet, the `createDialog` filter, `_preCreate`, `ensureMissionPages` and `ensureOwnership`. Node
   tests as each section names them, and for 4.1 and 4.9: no repair in a compendium journal; two leads, one summary; a
   Filed record after a deleted agent and a season switch (names and base XP stand); a Filed record back from a pack,
   twice (the second a Planned copy); ownership by hand (all, one player, the entry) and an import with inheriting
   pages. **Browser test**, GM and one player client: `keepEmbeddedIds` and the page facts of 18.
2. **Campaign**: views, dialogs, Start/End/File, seasons, agents, guide. `test:layout` at 480 x 752 and 480 x 800 for
   every view, 300 x 752 for Play and Prep; Start and End at worst case; keyboard walk per dialog.
2b. **Mission summary**: sheet (view and edit window), template, CSS, print stylesheet, `toEmbed`, `onEmbed`, the
    redraw registry; `test:layout` per state (with no story scene and with a deleted agent among them) at a 600px
    column in the dark theme, in single-page and multi-page mode, with no horizontal scroll; Tab reaches the button,
    live in both page modes, after a redraw and in the edit window; a selection holds a redraw; a player client for
    the forced show, a link and an embed.
3. **Story scenes**: plan, live editor, Add antagonist, panel, state choices, fights, Next story scene, End.
4. **Maps**: folders, Shared maps, links, map line, badges, menus, filing moves; a player re-reads the briefing.
5. **Era and reuse**: year and date rules, `refreshForYear`, decade filter, Adventure import, Glass Wake.
6. **Docs**: `gc-tools.md` (the two wrong-start sentences; the Mission summary, linking, embedding and printing
   it), quickstart (guide, Begin session, At stake, Next story scene, a first fight, Wrap-up, settling late, a line
   on the Mission summary), `glass-wake.md`, style guide; copy check.

### 16. Style guide changes

7.7: four views; "at most one primary per view"; the strip shows the story scene; section actions per 6.9. 4.2:
glossary adds story scene, extra story scene, map, maps folder, season, in play, counted. New: a segmented state
choice (`role="radiogroup"`) for rows with exclusive states; console dialogs capped at the viewport less 16px with a
sticky footer; 7.11 "Foundry directories" (badges and menu entries only). 9.1: Alt+Shift+N, Ctrl+F in the console.
9.2: `margin: 0 0 4px` per console block. Rule 2 ("buttons never truncate") gains one exception: a Start button's
mission name (6.5). 8.2 applies as written: Start cannot be undone, so it lists everything first; 9 gains "Enter
submits from any control but a button or textarea; a step that is not undone confirms with Ctrl+Enter (⌘+Enter on
macOS), a click, or Enter on its focused button, and its warning sits in the sticky footer". New 7.12 "Journal page
sheets": a system page sheet is a view-only document in Prep's words (no input, nothing styled as a row button) with
at most one secondary button, which opens the console; CSS on `.journal-entry-page.<type>`; GC content behind the
sheet's own GM test. The glossary adds Mission summary.

### 17. Questions for the owner

**Decided by the owner**: the rulings at the head of this document, with the liquidation ruling (4.2, p.440).

Open, with the build's default: 1. **Own year for whole missions** (p.407): kept, with "Played as a flashback". 2.
**Historical year for new seasons** (p.407): fixed, prefilled from the first mission's date; migrated Season 1 uses
each mission's date. 3. **Filed maps folders**: moved into Missions › Filed (ticked). 4. **A new session**: the first
open of each day, turning at 6 a.m. 5. **Downtime healing off the team** (p.332): by own months; only the team gets
the mission's step.

### 18. Facts relied on, and how they were checked

- Foundry v14 API pages and the repo at 467fb62: as v15's 18 lists them, with line numbers. Read again for v16:
  `movedSince` asks before it acts (`undo.mjs` l.650); Set the date… (`game-clock.mjs` l.678); `system.json` and
  `spycraft2.mjs` l.406–422 declare only Actor and Item types and sheets. Weekdays: Python's Gregorian calendar.
- **Mission summary and page ownership**: `../verdict/FACTS.md` a to i, read by the Foundry seat in core 14.371's
  source. **Nothing was run**, so phase 1's browser test repeats each (the journal breaking without a sheet, the Add
  page list, the `_preCreate` refusals, both page modes, the forced show, a `LIMITED` against an `OBSERVER` entry for
  a player). Inferred or not checked: a frameless view re-rendering in place; page data and flags reaching every
  client; an older build keeping a hidden page's data; a Scene link's click (hence plain map names); what core draws
  around an embed; a journal opening on its first page from a link; Detach then the browser's print (phase 6). **New
  in v17**, with the fallback where named: the server refusing a second page under one `_id` (4.9); `duplicateSource`
  and `fromCompendium` reaching the pre-create hook (4.1); core calling `_createDocumentLink` on a drag (4.9); a
  user's own key winning over a page's default (FACTS f; phase 1, one player); a live button in a non-editable view
  (hence outside any form). `getPageSheet`, `onEmbed`, `inCompendium`: v14 API pages (the Foundry seat's read).
- Rules (printed): 61, 63, 332 (increments; table names; healing time), 397, 398, 399, 405–407, 423, 424–426, 429,
  430–431, 435, 440 (1d20 at the start of each mission, 4 + missions in a row), 441, 452.

### 19. Owner's principles of 2026-12-16: change anything, a quick path for everything, fewest clicks

Sacha, 2026-12-16, after reading the build so far. These rank first (section 1) and win where this plan differs; the
style guide still decides words and looks. Section 19 adds no state, no view and no new kind of row: it is overrides
on figures the plan already shows, defaults and remembered ticks on dialogs it already has, and quick-add lines.

1. **The GC can change everything, also off the rules.** The rules compute a default; the GC can set any figure or
   state the console shows to another value and it stays, used by every reader, even where the book says otherwise.
   A rule may warn; it never refuses a GC's value.
2. **A quick, narrated path beside the full one, for every mission feature.** The table narrates by voice or Discord;
   Foundry keeps the outcome. A GC must be able to run a whole mission typing only its name and, at the end, what it
   was worth; every field beyond the name is optional, and nothing nags a mission for being thin.
3. **Fewest clicks.** Players and GCs use Discord plus Foundry, without AI help; Foundry is the source of truth for
   characters and missions. Each flow has a click budget (19.3); the common case is the default and needs no click.

#### 19.1 Overrides: one pattern

A computed figure the GC may change is drawn as a value button (no border until hover or focus). Click or Enter turns
it into a number field in place, focused and selected; Enter (or blur) writes the override, one named operation; Esc
keeps the old value. The figure then reads "1,200 (set by GC) [Clear]" wherever it shows, and the rule's own figure
moves to the tooltip ("By the rules: 1,325"). This is today's `scenesOverride` row (4.3) made general.

| Figure | Where the GC sets it | Stored as | Owner |
| --- | --- | --- | --- |
| A row's story-scene count | its row in Prep's sections and in Wrap-up (exists) | `scenesOverride` (exists) | K, N |
| An NPC type's or complication's XP; an objective's grade | the row, typed (exists; any whole number, a grade above 5 warns) | the row (exists) | K |
| **The mission's base XP** | Prep's Base XP fact, the End dialog, Wrap-up step 2 | **`baseXpOverride`: null or a number, plan key** (so Duplicate keeps it). `missionBaseXP` returns it as the total, the breakdown kept and marked "set by GC" | N (record key, engine line, End, Wrap-up); K (Prep fact) |
| Threat Level, Caliber, team, date, season | Mission details, any state (exists, 6.2) | exists | J |
| Each Start effect | the Start preview: every "Start will" line but the usage period is a tick, ticked; the GC dice result is a value button | `choices.skip: { liquidation: [id], healing: [id], sessionDice, gcDice }`, `choices.gcDice: number \| null`, sent as local choices (11.2) | L |
| A played story scene's row states | All at stake opened for **any** played story scene (Wrap-up's sections and the Filed or Ended Prep link "Played story scenes…") | `played.rows` (exists) | M (dialog with `storySceneId`), N (links) |
| Story scenes played | exists ("Set story scenes played") | `scenesPlayed` | N |
| A mission's state, when it is not the setting's mission | Mission details: "State: Planned [Mark as filed…]" or "Filed [Make it Planned again…]" | one operation `setStateByHand { journalId, state }`; to Planned clears results as `copyReset` does; Undo note keeps them | J |

- **The usage period is not a tick.** Start always begins the mission usage period: it keys settlement (`periodKey`)
  and crash repair (4.2). A GC who wants a use kept gives it back on the sheet.
- **In-play moves stay the plan's.** Start, End, Resume, File and Undo file move the setting's mission; "Mark as
  filed" and "Make it Planned again" are only for a mission not in the setting, and change nothing on agents (no XP,
  standing, healing or roll; the dialog says so in one line). A mission marked filed has no `periodKey`, so nothing is
  owed from it: the GC settles by hand on the sheets if anything was earned. **Make it Planned again is offered only
  while no team agent owes for it** (owed as 6.5 reads it); otherwise it reads "Gannet has not settled Cold Lantern:
  settle or answer Won't settle first". Clearing the results clears `periodKey`, and every XP report card carries
  the journal id and `periodKey` it was posted under, so an older card's Settle button finds a different period and
  says "This report is out of date; settle from Wrap-up" instead of settling. Sacha's rulings stand: one mission in
  play, no pausing.
- **Every value is still the GC's in the sheets.** Per-agent XP, standing, healing and dice keep today's GC paths on
  the actor sheet and in the settle prompt; nothing here takes one away.

#### 19.2 The quick, narrated path

A **narrated mission** is simply one whose plan is thin: no story scenes beyond the Intel Phase, few or no rows. It
is not a mode, flag or state; every view works on it as on a full one, and every step below is the full path with its
defaults taken.

| Step | Quick path (clicks after the view is open) | What changes against v17 | Owner |
| --- | --- | --- | --- |
| Create | Campaign [New mission…], type the name, Enter (2 + typing) | New mission shows Name, Team, Caliber and Season (all defaulted: the last mission's team and Caliber, the season in force); Code, Copy from, In-world date and Make a maps folder fold under "> More details" (closed; per client, remembered open once opened). Threat Level stays a line. | J |
| Plan (optional) | Quick-add lines, Enter adds and keeps focus: story scene title (exists); in Prep's Objectives "3 Steal the plans !" (exists in the editor); in Antagonists "Dock guard 120" (name and XP: an antagonist with no NPC actor, standard type); in Complications "Alarm grid 50" (an "other" complication) | Prep's three section summaries get a quick-add line when opened; an antagonist needs no Actor (it can be linked later; Place on map… is disabled with "Link an NPC first") | K |
| Readiness | Folded and quiet for a narrated mission | Readiness stays closed when the mission has no numbered story scene, its summary reads "Readiness: 3 notes (optional)"; its notes never block and never take the filled button | K |
| Start | [Start Paper Moon…], Ctrl+Enter or click (2) | "[x] Show the Briefing to players" when the Briefing has text (unticked when empty, hidden with no Intel Phase) | L |
| Play | One click per row state (exists); the filled Next story scene is one click | **Next story scene acts at once** with the dialog's defaults (the panel's states as they stand, the planned next or a new untitled extra one when none is left, dramatic as planned, its map activated, clock unmoved) and posts its Undo note; a secondary **[Choose…]** beside it, the map menu's "Go to … here…" and 4.6's map offer open the dialog (6.7). Alt+Shift+N acts like the button. **"What happened…"**: one optional line per story scene (`played.note`, plain text) on the panel and in the dialog. **Quick-add at stake**: "+ Add what happened here" takes "3 Saved the defector" (an objective, listed here and Done), "Kray 300" with the kind picked from a small select (Objective, NPC, Complication; remembered per client), landing in its counted state (Done, Faced here, Overcome). Untitled extra story scenes read "Extra story scene 1", "Extra story scene 2" in played order. | M |
| End and file | Wrap-up's filled [End mission…], then End (2) | The End dialog adds, after End date: "Base XP: 1,325" as a value button (19.1), "[x] Post the XP report" (ticked) and "[ ] File it now" (unticked by default; remembered per client). With File it now ticked, the one confirm ends, posts the report when that tick is on (the two ticks are independent; an unposted report stays an open step) and files with the File dialog's defaults; any open step (report, standing, settlements) stays in Wrap-up as File already allows. | N |
| Players settle | From the XP report card, [Settle Kestrel's XP], confirm (2 per player) | The new report card (gated, N's own file) carries one button per team agent, live for that agent's owners and GCs, opening today's settle prompt under the record's `periodKey`; it replaces "open each agent's sheet in Edit: Abilities tab…" (4+ clicks today). | N |
| Maps | None needed | A mission with no maps folder or no map never shows an error or a nag outside Readiness; File hides its maps-folder tick when there is none | O |
| Seasons, dates | None needed | Season 1 and an undated mission work everywhere (exists) | C (done), J |

The first mission guide (5.3) keeps its six steps; step 2's line adds "or skip planning: Start works with just a
name" and the guide closes for good once any mission has started (P's follow-up, once K's Prep is on `main`).

#### 19.3 Click budget

Clicks and key presses from the view being open to the thing done, typing excluded, with focus already where the
flow starts and remembered choices as last used (picking another row kind in a quick-add line adds 1). Each view PR lists its flows
with the measured count in its description; a flow over budget is a review finding, and Q's live check counts them.

| Flow | Budget | Flow | Budget |
| --- | --- | --- | --- |
| Create a mission with a name | 2 | Next story scene, defaults | 1 |
| Start the first Planned mission | 2 | Next story scene, another choice | 3 |
| Begin session | 2 | Quick-add a row (Prep or Play) | 1 (Enter) |
| Mark a row's state | 1 | End, report and file (tick remembered) | 2 |
| Set any figure by hand | 2 (value, Enter) | A player settles XP | 2 |
| Show the Briefing to players | 0 at Start, else 1 | Open the mission in play in Prep | 1 |

**Defaults that save clicks**, everywhere: Enter confirms (5.1; Start's deliberate rule stays); focus starts where
typing is needed; the start state is the usual one (4.3); a tick the GC changes in a console dialog is remembered per
client when this section says so, through `rememberedChoice(dialog, key, fallback)` and `rememberChoice(dialog, key,
value)` in `missions/choices.mjs` (one client-scope setting `missionChoices`, `config: false`; N adds it, others import
it once it is on `main` and use the fallback until then).

## Foundry 14 facts for a Mission page (FX, 2026-12-14)

**How checked.** The test server answered (Foundry **14.371**, stable). It has no user "Claude", so I did not join.
The join page already loads the client bundle, so I read core classes there with `.toString()` and string
searches of `scripts/foundry.mjs`: read only, nothing changed, no system code loaded, tab closed.
**Source** = read in that 14.371 source. **Doc** = v14 API page or knowledge base. **Inferred** = follows from
source, not seen. **Nothing below was run**: no page of a custom type was rendered. Core issue 5241 read on GitHub.
Repo at 467fb62: `system.json` declares only Actor and Item types; sheets are registered at `spycraft2.mjs` l.406-422.

### a. Declaring the type and its sheet

- `system.json`: `"documentTypes": { "JournalEntryPage": { "mission": {} } }` (a system's key has no prefix; a
  module's would). `htmlFields` only if `system` holds HTML. **Doc** (the KB's own worked example is a quest page).
- `CONFIG.JournalEntryPage.dataModels.mission = <TypeDataModel>` in `init`. Label: lang key
  `TYPES.JournalEntryPage.mission` (core fills `typeLabels` itself); hint: `TYPES.HINTS.JournalEntryPage.mission`;
  icon: `CONFIG.JournalEntryPage.typeIcons.mission` (used on content links). **Source.**
- Sheet: `foundry.applications.apps.DocumentSheetConfig.registerSheet(JournalEntryPage, "spycraft2", Cls,
  { types: ["mission"], makeDefault: true, label })`. Leave `types` out and it registers for every page type.
  **Source.**
- Base class `foundry.applications.sheets.journal.JournalEntryPageHandlebarsSheet`. One class, two modes:
  `static VIEW_PARTS` (core image sheet: `{ content: { template, root: true } }`) and `static EDIT_PARTS`
  (`header` = name, heading level, category; your `content`; `footer` = Save). `isView` is `options.mode ===
  "view"`; the default is `"edit"`. Override `_prepareContentContext`. Defaults: `viewPermission` OBSERVER,
  `includeTOC: false`, `viewClasses: []`, `submitOnChange`, 600 x 680. **Source.**

### b. How it renders in the journal

- The entry sheet builds a view instance per page (`id "{id}-view"`, `tag "div"`, `mode "view"`, no frame), renders
  it, **strips the sheet root's classes** and appends it into an element classed `journal-entry-page mission
  level1 page` plus `viewClasses`. CSS must hang on `.journal-entry-page.mission`. **Source.**
- Single-page mode renders the current page only; multi-page renders all. The contents list shows each visible page
  with an ownership icon. `includeTOC: true` lists the view's own headings under it.
- The pencil is added when the view sheet's `isEditable` is true (owner, pack not locked); it opens `page.sheet`,
  a second instance in edit mode, as a child window. A sheet that returns `isEditable` false in view mode has no
  pencil; the contents list's Edit entry still opens the edit window. **Source.**
- **No sheet registered: the journal breaks.** The fallback is `BaseSheet`, which has no `isV2`, so the entry sheet
  takes its old V1 path and calls `getData()`, which does not exist. Multi-page mode fails at open; single-page
  fails on reaching that page. **Source (not run).**

### c. Keeping it out of ordinary journals

- "Add page" lists every key of `game.model.JournalEntryPage`; the entry sheet passes no filter and there is no
  hook for it. `createDialog` does accept `types`, so a `CONFIG.JournalEntryPage.documentClass` subclass (the repo
  has none) can override `static createDialog` and drop `mission`. **Source.**
- `TypeDataModel#_preCreate` and `preCreateJournalEntryPage` both run for a page created on its own, on the
  creating client, and `false` refuses. Refusing from the Add page dialog leaves an uncaught error (it then calls
  `doc.sheet` on nothing), so filter the list as well. **Source.**
- **Neither runs for a page that arrives inside a new parent** (the pre-create loop only touches the top-level
  documents). Issue 5241 is open, no milestone, off the V14 board since Feb 2026. **Source + GitHub.**

### d. Routes that delete, copy or move a page

| Route | Core does | Guard |
| --- | --- | --- |
| Contents list: Delete | confirm, `page.delete()` | `_preDelete` or `preDeleteJournalEntryPage` |
| Contents list: Duplicate | `clone(…, { save, addSource })` in the same entry; `_stats.duplicateSource` set | `_preCreate` or the hook |
| Drag to another open journal's list | **a copy, never a move** (`create(…, { parent, keepId })`); needs OBSERVER on the source, owner on the target | same |
| Drag inside the entry | sort only | none needed |
| Drag to the Journal sidebar | refused, wrong document type | none |
| Drag into an editor / onto a map | an `@UUID` link / a map pin (pin: known, not re-read) | none |
| Sidebar Duplicate of the entry | clone with `discardInvalidEmbedded`: an invalid page is silently left out of the copy | `preCreateJournalEntry` only |
| Compendium import, `JournalEntry.create` with pages | pages ride in the parent | `preCreateJournalEntry` only |
| Adventure import | creates with `keepId`; updates with `diff:false, recursive:false, noHook:true` | `preImportAdventure`; the `preUpdate…` hook is skipped, `updateJournalEntry` still fires |
| Sidebar "Import Data" (JSON) | same update options: every page replaced | `updateJournalEntry` (after), reconciliation |
| Deleting the entry | pages go with it, no page hooks (inferred) | `preDeleteJournalEntry` |

`noHook` skips only the three `pre…` hooks; document `_pre…` methods and the after-hooks still run. **Source.**
Also in the list: Configure Ownership (GM) and **Show Players** (any owner), see f.

### e. Links and embeds

- `@UUID[…]` on a page: an ordinary link with the page's name and type icon, **no permission check**. A click
  opens the parent entry at that page; a user who cannot see the page lands on the first one they can. **Source.**
- `@Embed[…]`: core calls `page.system.toEmbed(config, options)` first. `TypeDataModel#toEmbed` returns null, and
  only `text` and `image` have a core fallback, so a custom type shows nothing until it implements `toEmbed`
  (return an element or collection; core wraps it in `<document-embed>` with caption and cite). **No permission
  check**: `toEmbed` must test the user itself. **Source.** What a null result leaves in the text: not checked.
- **Not live.** `<document-embed>` only calls `onEmbed(element, { signal })` when attached. The content changes
  when the host re-renders, unless `onEmbed` adds its own listener. **Source.**

### f. Ownership

- A page with an explicit level ignores its entry (only INHERIT, the default for new pages, defers). So a page can
  be NONE under an OBSERVER or LIMITED entry, and is then absent from that player's contents list and paging.
  Page sheets need OBSERVER; a LIMITED page is hidden too. **Source.**
- **A LIMITED entry is not in a player's Journal sidebar.** `JournalEntry#visible` requires OBSERVER and the
  directory lists `contents.filter(c => c.visible)`. v15 4.1 raises the entry to LIMITED "so players find the
  mission": by this source they would not; it needs OBSERVER, with every GC page explicitly NONE and a rule for
  pages a GC adds by hand (they inherit OBSERVER). **Source; phase 1's browser test must confirm.**
- **Show Players always forces.** The dialog ends with `Journal.show(doc, { force: true })`, which gives the
  chosen players temporary observer rights on that page whatever its ownership; it can also set ownership.
- Force-show resolves the page on the player's client, so page data (and flags) are already there: hidden in the
  UI, not secret. The same holds for the flag today. **Inferred; server not read.**

### g. Invalid data

- World load builds each entry with `strict: true, dropInvalidEmbedded: true`. A page whose `system` fails is left
  out of `entry.pages`, its id goes to `pages.invalidDocumentIds`, one console error, no notice. The entry opens
  without it; the source data stays; `pages.getInvalid(id)` reads it. **Source.**
- An older build without the type: the type fails validation, same result (page hidden, data kept on disk:
  inferred). The KB says the same of a disabled module's types. **Source + Doc.**

### h. Update cost

- A page update with rendering on re-renders the page's own sheets and then the whole parent entry sheet (all
  parts; in multi-page mode every page, text pages enriched again) on every client that has that journal open.
  Other journals are untouched. A 2 s mirror would redraw an open journal every 2 s: scroll is restored, but
  focus and selection inside page views are not. **Source; not measured.**
- With `{ render: false }` (v15's mirror) nothing redraws anywhere, so an open page goes stale until the system
  re-renders that one view sheet itself. Re-rendering a frameless view in place: **inferred, needs a browser test.**

### i. Printing and export

- Core has no print: no print call in the client script (stylesheets not searched). v14 gives every window a
  Detach control (its own browser window), where the browser's print can be used: **not tested.**
- Export: the sidebar's Export Data writes the entry as JSON, pages and `system` included. No PDF or HTML.

### Other constraints for the sheet designer

- The page column is about 600 px wide; the test world forces the dark theme.
- The view is rebuilt on every entry render: keep it cheap and free of inputs.
- Core cannot enforce one page per entry; the system must (c, d), with repair on the lead.
- The name of a hidden page still shows on links to it; keep it generic.
