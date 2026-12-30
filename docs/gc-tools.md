# Game Control tools

Open the **GC Console** with Alt+G (it opens as a window beside the chat log), from the sidebar tab after Combat, marked with a spy icon (GC only), or run `game.spycraft2.gc.open()`. Every function is also available under `game.spycraft2.gc` for macros, and any console button that needs no row or combatant (Spend dice, Post XP report and the like) can be dragged to the hotbar, where it becomes a macro that runs `game.spycraft2.gc.run("…")`. A mission's row in the Campaign view can be dragged there too: it makes a macro that opens that mission in Prep. From a character sheet, weapons, weapon damage buttons, skills, saves, attributes, Knowledge and combat actions (Aim, Total Defense, Stand up, Drop prone, Ready action, Delay, End turn, Reload, Boost Defense, Initiative, Damage save) can also be dragged to the hotbar as macros; holding Shift when running one flips the quick-roll setting, just like on the sheet. Page references are printed page numbers.

New to the console? Start with [gc-quickstart.md](gc-quickstart.md).

Foundry already supplies maps (its Scene documents), tokens, journals, roll tables and the combat tracker. These tools add what is specific to this system's rules. The console links to Foundry's documents and never copies them: maps stay in the Scenes directory, notes in the Journal, NPCs in Actors.

## Words the console uses

| Word | What it means here |
| --- | --- |
| **mission** | One operation, planned or played (pp.423–440). Each mission is a journal entry in the Missions folder. |
| **story scene** | A scene in the rules' sense: once-per-scene uses, the dramatic state, standard NPCs' damage and XP all follow it (pp.424, 440). The console never says "scene" alone. |
| **Intel Phase** | The briefing every mission opens with (p.423). It comes first, has no number and earns no XP of its own. |
| **extra story scene** | A story scene added during play that the plan did not have. |
| **map** | A Foundry Scene document. |
| **maps folder** | The folder in the Scenes directory that holds one mission's maps. |
| **in play** | The one mission that Play and Wrap-up work on: it has started and has not yet been replaced by the next Start. |
| **counted** | A row (an objective, a complication, an NPC) earns XP for this story scene. An objective pays only once it is done. |
| **season** | A run of linked missions that share their campaign qualities (pp.405, 425). |
| **filed** | Finished and kept. |
| **Mission summary** | The view-only first page of a mission's journal, for GCs. |

A story scene is named "Docks at night (2)" in lists and buttons and "Story scene 2: Docks at night" in headings. Planned story scenes are numbered by their place in the plan; the Intel Phase and extra story scenes have no number, so nothing is renumbered during play.

## The console

- **Four views**, switched with the tabs under the status strip: **Campaign** (every mission, the seasons, the agents and the organizations), **Prep** (one mission's plan), **Play** (the story scene being played, fights, checks and the GC action dice) and **Wrap-up** (the closing steps of the mission in play). The console opens in Campaign while no mission is in play, in Play while one is active and in Wrap-up once it has ended; it keeps your own choice of view after that.
- **The status strip** names the mission in play with its state, the story scene being played, a `DRAMATIC` mark while it is dramatic, and how many planned story scenes have been played. Its second line shows when the last session began (on a new session day), the round during a fight, the player requests waiting and the rolls not yet narrated (**Open rolls**, hidden at 0; press it to open their list). Press the mission's name to open it in Prep, or the story scene to open Play. With nothing in play it names the next planned mission.
- **One filled button** in a view is the step you most likely take next: New mission… in an empty Campaign, "Start Paper Moon…" for the first planned mission, Begin session… on a new session day, Next story scene during a session, Next turn in a fight, then each Wrap-up step in turn. A view can have none. A new session day begins at 6 a.m., so a game that runs past midnight is still one session.
- **Find** (Ctrl+F while the console has the keyboard) searches the console's tools and the missions by name. Esc closes it.
- **Console dialogs** share one behavior: Enter confirms from any field, Esc cancels, and a long dialog scrolls while its buttons stay in view. Start mission is the exception, described below.
- **Lists** (missions, story scenes) take one Tab stop. Up and Down move, Enter opens the row, Right reaches the row's menu, and Alt+Up or Alt+Down moves a row in the order.
- The **sidebar tab** shows the same four views in a narrower layout.

World settings that change the flow:

- _Show opponents' Defense to players_ (on): players can resolve an attack against the targeted token in one click.
  Off keeps NPC Defense hidden; players pick the target in the resolve dialog.
- _Trust the table_ (off): dialogs open with the player's declaration boxes already ticked, with a note saying so.
  Boxes that only said the GC agreed are gone whatever this says; the rules trust the table.
- _Record fluid initiative from damage_ (on): losing wounds to an applied damage roll records the fluid initiative
  event without a trip to the console.

Client settings that change the flow:

- _Show on-canvas tactical overlay_ (off): draws close-quarters range, Reach, weapon range increments and maximum
  range, cover, elevation and visible flanking squares on weapon hover, while holding the peek key (`Alt+T`), or during
  a movement drag.
- _Equip / Ready on add_ in the compendium browser (off; remembered per client for weapons and armor): readies weapons
  or equips armor immediately when added or dragged to a character sheet.

A player's request to change something they do not own (damage to an NPC, treating a teammate) arrives as a card in the GC's chat with **Allow** and **Decline**, so play is not stopped by a pop-up. The card says when it runs out (the _Time to answer a player's request_ setting, 110 seconds by default), and ends by saying whether the change was applied or failed. A request open when the GC's client reloads is marked lost, and the player asks again.

## Missions (pp.423–440)

Any number of missions can be planned; one is in play at a time. A mission is in one of four states:

| State | Means | How it gets there |
| --- | --- | --- |
| **Planned** | Being prepared. | New mission…, Duplicate, or a mission brought in by an Adventure or from a compendium. |
| **Active** | Being played: the Threat Level is fixed and the mission's usage period runs. | Start mission…, or Resume mission from Ended. |
| **Ended** | The operation is over; the XP report, settling and standing are still to do. | End mission…, or Undo file. |
| **Filed** | Done and kept. | File mission… |

**Import…** in Campaign is the exception: unless you leave the state out, it keeps the one its file has, so it can lead to any of the four (see [Campaign view](#campaign-view)).

There is no pausing. An Ended mission can be resumed (Resume mission) until it is filed. To run a filed mission again, either duplicate it and start the copy, which keeps the filed one and its results, or make it Planned again in Mission details, which clears its results and keeps its plan (see [Setting figures and states by hand](#setting-figures-and-states-by-hand)).

### Where a mission is kept

Each mission is a journal entry in the **Missions** journal folder, which the console makes the first time it is needed. The journal holds the mission's pages:

- **Mission summary**, first (last in a mission filed by an older version, whose own page is its record). It shows the plan (and, once the mission is filed, the outcome) to GCs and cannot be edited: change the mission in the console. It has one button, which opens the console on that mission. Players never see it. If you delete it, it is put back; to remove a mission, use Delete… on its Campaign row.
- **Briefing**, the Intel Phase's page, hidden from players until you show it.
- A notes page for each story scene and a **GC notes** page, each made the first time you open it.
- **After-action notes**, an empty page added when the mission is filed, for your own account of what happened.

Add any other pages you like. A page you add starts hidden from players.

**Showing pages to players.** Use **Show to players** on the Briefing or on a handout, from the Intel Phase's editor in Prep or its rows in Play. Foundry's own ownership controls on a page work too, for everyone or for one player. The journal entry's own ownership follows its pages and cannot be set by hand: it is listed in a player's Journal sidebar only while that player has been shown at least one page. So hiding the whole entry from players while one of its pages is shown does not hold: the system sets the entry back to Observer and says so in a warning. To take a mission out of the players' Journal, hide each shown page (its own ownership, or **Hide its shown pages from players** when you file the mission); the entry follows.

**Linking and embedding the summary.** Drag the Mission summary page into the text of any journal page to make a link; the link is labelled with the mission's name and code. Change `@UUID` to `@Embed` in that text to show a three-line card instead: state, team, Caliber, Threat Level and the base XP. Both are for GCs; a player who follows one sees only "This page is for the GC."

**Printing the summary.** Open the Mission summary, choose Detach in its journal window's title-bar menu (⋮), and use the browser's Print in that window. The printout is the summary alone, black on white, without the button.

### Campaign view

- **Missions** lists the mission in play, then the Planned ones in planned order, then closed groups for Filed and Deleted missions. Filter by season or decade, and sort by planned order or by in-world date. Drag a Planned row, or press Alt+Up or Alt+Down, to change the planned order.
- A row's menu has Open in Prep, Edit details…, Start mission… (Planned), Duplicate, Export JSON…, Open journal, Open maps folder, Move to top, Undo file (for the mission last filed, until the next Start) and Delete….
- **Delete…** moves the journal to a **Deleted missions** folder, where **Restore** brings it back. Nothing is lost until you empty that folder yourself, and a mission's maps are never deleted. The mission in play, or the one last filed until the next Start, cannot be deleted.
- **Duplicate** copies a Planned or in-play mission's plan, without any results. For a Filed mission it asks whether to run it again now (the season in force, no date, the last mission's team) or to make an exact copy of the plan as it was.
- **Export JSON…** saves the mission to a file through your browser, named after the mission (`paper-moon-mission.json`). The file holds the mission as it stands: its state, its plan, what has been played and counted so far, and every journal page except the Mission summary, which is made again on import. For the mission in play it also holds which story scene is being played and whether it is dramatic. Maps, NPCs and agents are not in the file, only the mission's links to them, and an image, PDF or video page keeps the path to its file, not the file itself. A journal with a page of another kind, such as one a module added, is not exported, and the console names the kind.

  For a mission that is not Planned it first asks whether to **Include the mission state**. Untick it and the file holds the plan alone, as a Planned mission: no results, no story scene in play and no After-action notes page, as Duplicate would copy it, with the date it was planned for. A mission filed by an older version then keeps only its name and team.
- **Import…**, beside New mission…, reads a file that Export JSON… wrote, makes a new mission from it and opens that mission in Prep. It never replaces a mission: a file imported into the world it came from makes a second mission. The new mission keeps its code unless another mission has it, has no maps folder (pick one in Mission details) and has every page hidden from players, whatever was shown where it came from. Its links find the maps, NPCs and agents only in a world that has them; Readiness notes a missing map or season. A file that is damaged or is not such an export is refused, and nothing is made. For a file that is not Planned, Import… asks whether to **Include the mission state**. Untick it and the mission arrives Planned with its plan alone, last in planned order, and nothing in play changes. With the state included:
  - A **Planned** file arrives Planned, last in planned order.
  - A **Filed** file arrives Filed with its results, at its place in the played order or, when that place is taken, after the last one. Nothing changes on the agents. An agent of its team who is in this world and has not settled it counts as still to settle on its row.
  - An **Active** or **Ended** file becomes the mission in play at once, in that state and at the story scene it was exported in, with no Start dialog. While another mission is in play the state cannot be included: end and file that one first, or import the plan alone.

  Putting a file in play this way starts a new mission usage period and a new story-scene period, so once-per-mission and once-per-story-scene uses come back and standard NPCs' damage clears, as after Start and Next story scene. The dramatic state comes from the file and replaces the one the world had. Nothing else that Start does happens: no liquidation check and no healing, and the GC action dice, the game clock and the season in force stay as they are. The mission filed before it loses its Undo file, as after a Start.

  Import… leaves no Undo note. To take an import back, use Delete… on its row; one that is in play has to be ended and filed first, and can be deleted after the next Start.

  These two are the console's own, not Foundry's **Export Data** and **Import Data** in a journal's menu in the Journal sidebar: Import… refuses a file that Export Data wrote, and Import Data overwrites the journal it is used on, where Import… always makes a new mission. For the complete JSON schema, valid catalog IDs and hand-authoring examples, see the [mission import file specification](mission-import-spec.md).
- A Filed row says how many of its agents are still to settle.
- **Played order and dates…**, in the Filed group's menu, puts missions filed by an older version into the order and dates they were played.
- **Seasons**, **Agents** (the next team first) and **Organizations** follow.

### New mission and Mission details

**New mission…** shows the name, team, Caliber and season, each already filled in (the last mission's team and Caliber, the season in force), so a name and Enter is enough. **More details** holds the rest and stays open once you have opened it: a short code (used on map badges and made unique for you), **Copy from** another mission's plan, the in-world date, **Make a maps folder** (a folder named after the mission under Missions in the Scenes directory) and **Notes**, which go on the mission's private GC notes page, never to players (write what players read on the Intel Phase's Briefing page). The new mission opens in Prep with an Intel Phase.

**Edit details…** (Prep's header menu, or the Caliber or Threat Level fact) opens the same form with more fields: the maps folder, an own year for a mission set in the past, the Threat Level adjustment or a fixed Threat Level, and a **Published** tick for a mission written for publication, which keeps its fixed figures and hides the per-story-scene XP warning. Nothing is locked once a mission has started; the form says what each change does to a mission in play. For a mission that is not in play, Mission details also has its **State** (see [Setting figures and states by hand](#setting-figures-and-states-by-hand)).

- **Threat Level** is the team's career levels added together, divided by 5 and rounded up (p.423), with an optional adjustment of −2 to +2. It is set when the mission starts and stays fixed after that: type another in Mission details to set it by hand, or press **Recalculate Threat Level** in Prep to work it out again from the team.
- **Caliber** runs from I to V. **Raise the Caliber…**, in Prep's Notes and More mission tools, raises it under the rules during a mission, which also gives the GC 2 dice for each step (p.398).

NPCs with **Follow mission TL** ticked use the Threat Level of the mission in play instead of their own number.

### Prep view

Prep shows one mission: the one you last opened, else the one in play, else the first Planned one. The name in the header is a picker for any other.

- **Facts**: Caliber, Threat Level, base XP and the average per story scene. The last two open the XP breakdown. As a guide, aim for about 500 base XP a story scene; over 750 in one draws a note (p.440).
- **Readiness** lists what the plan still lacks, each note with a **Fix** button that opens the place to fix it. The notes inform and never block: a mission can be started with any of them open.
- **Story scenes**: the Intel Phase, then the numbered story scenes. Type a title in the field under the list and press Enter to add one. A row opens its editor; its menu has Make dramatic or Make standard, Move to top and Remove. Drag a row or press Alt+Up or Alt+Down to reorder; the numbers follow.
- **Objectives**, **Antagonists** and **Complications** list every row of the mission with its XP, wherever it is listed. Each has a quick-add line: `3 Steal the plans !` adds an objective (grade first, `!` for a critical one), `Dock guard 120` an antagonist with that XP, and `Alarm grid 50` a complication. Enter adds the row and keeps the line ready for the next. An antagonist added this way needs no NPC actor; link one later with Edit, which **Place on map…** needs.
- **Notes and More mission tools** holds the GC notes page and the rare tools.
- A line above the header appears when it matters: another mission is in play, this one has ended or is filed, or an agent has not settled.

**The story scene editor** saves each change as you make it; it has Close and no Save. For one story scene it sets the title, standard or scripted dramatic (p.435), a style, its maps (the first is its main map), the objectives, antagonists and complications listed in it, the events held for it, the story scenes it leads to, and its notes page. A row can be listed in several story scenes.

- Type `3 Steal the plans !` in the objective field and press Enter: the grade comes first and `!` marks a critical objective.
- **Add antagonist…** picks an NPC from the world or a compendium, reads its XP from its build and lists it in this story scene. It places no token. **Place on map…** then views the story scene's main map and places the number you set, hidden.
- **May turn up** marks a full special NPC that might appear here: the planned XP leaves that listing out.
- The Intel Phase's editor has the Briefing and handouts in place of objectives, each with Show to players.
- Removing a story scene, a row, a map link, a handout or an event leaves an Undo line. A story scene that has been played cannot be removed.

Dropping works in the editor as well: a map links it, and an NPC opens Add antagonist with it chosen. In the Intel Phase's editor, a dropped journal entry or page becomes a handout; other story scenes refuse it. In Prep's list, dragging a story-scene row moves it.

### What the mission is worth

- **Objectives**: grade × 25 XP, paid only for an objective that is done, once for each played story scene it was open or done in. One critical objective is free, each further one adds 25 XP and having none costs 50 XP. An objective can be marked secondary (p.430).
- **Antagonists**: an ordinary NPC type pays its XP once a mission, when first faced; a special NPC pays four times its XP, once; a full or promoted special NPC pays 300 XP for each story scene it is faced in (pp.441, 452).
- **Complications placed in a story scene** (security devices by Power Rating, free-form entries): their XP for each story scene they are counted in, and half, rounded up, for one the team bypassed (p.435).
- **Scripted dramatic story scenes**: the first is free, each further one that runs adds 100 XP, and a mission with none, or where none ran or was bypassed, loses 50 XP. One the team bypassed counts half.
- **Mission-wide complications**: a time limit (+50), campaign qualities, gear restrictions (Table 7.8), exposure objectives (Table 7.7), mission bundle picks (−10 XP per Caliber, −1 per Common Item). Marking one **ignored** halves it, rounded up. While the mission runs, a gear restriction takes its picks off every agent's sheet, where the player (or the GC, as the row says) chooses which categories lose them; for the two list restrictions, enter the allowed weapons or Mechanisms one per line and the sheet flags picks that are not on the list.

Before a mission starts, these are worked out from the plan. Once it is in play they follow what happened: each row counts for the story scenes it was counted in. Any of these figures can be set by hand; see the next section.

## Setting figures and states by hand

The console works the figures out by the rules, and you can change any of them. A figure you set reads "(set by GC)", with **Clear** beside it to go back to the rules; the rules' own figure stays in its tooltip ("By the rules: 1,325").

| What | Where |
| --- | --- |
| How many story scenes a row counts for | Its row in Wrap-up's Objectives and Antagonists (**Set…**); a complication counts from the played story scenes, so correct its state there |
| A row's XP, an objective's grade | The row, in Prep (a grade above 5 is kept, with a warning) |
| Whether a row was done or faced | **Mark done** or **Mark faced** on its row in Wrap-up; for one story scene, Wrap-up's **Open what was at stake in…** opens the states of any played story scene |
| The mission's base XP | The End mission dialog, and Wrap-up's step 2: click the figure, type, Enter |
| How many story scenes were played, for a mission played with no story scenes planned | The End mission dialog |
| Threat Level, Caliber, team, date, season | Mission details, in any state |

**Marking a mission filed, or Planned again.** Mission details' **State** changes a mission that is not in play between Planned and Filed: to record a mission played before you used the console, or to plan a filed one again. It changes nothing on the agents: no XP, standing, healing or rolls, so settle anything earned by hand on their sheets. Making a mission Planned again clears its results (story scenes played, rows marked, XP figures) and keeps its plan; it asks first, and is refused while an agent still has to settle it. The mission in play only changes state through Start, End, Resume, File and Undo file.

**Treat as a filed mission…**, in the Journal directory's menu of an ordinary journal entry, turns that entry into a filed mission, keeping its pages as its written record. It goes among the older records: after the last one dated no later than it or, undated, after the last undated one made before it; in a world with no older records it is played first. The question says where it lands. Date it and move it with **Played order and dates…** in Campaign.

Per-agent XP, standing, healing and dice keep their usual GC controls on the agent's sheet and in the settle prompt.

## Seasons, dates and the year

A **season** groups linked missions and holds their season qualities. Every world has at least one, and every mission belongs to one. The **season in force** is the one whose qualities apply now. It changes only when you tick the season row in a Start dialog, press **Switch…** in Prep, or edit that season; Switch… lists the qualities added and removed before you confirm, and leaves an Undo note.

A season with the Historical quality has a **Historical year**: one fixed year, or "each mission's date". A fixed-year season can also be **played as a flashback**, for a prequel season set before the present of your campaign.

A mission's **in-world date** is a year, month, day and hour, all optional. Its **own year** (in Mission details) is for a whole mission set in the past or sent back in time.

- **Prices and gear follow the mission's year**: its own year if it has one, else its season's Historical year, and a season set to each mission's date uses the mission's date. Without Historical, money is never converted (p.407).
- **Start moves the game clock forward to the mission's date** and never back unless you choose that. A mission dated behind the clock is re-dated to the clock by default. A flashback mission leaves the clock where it is.
- A **flashback story scene** (a style in its editor, with its own year) leaves the clock alone; prices and gear follow its year while it is played.

Dates use the real calendar, so weekdays and leap years are those of the year shown.

## Maps and the Scenes directory

Maps stay ordinary Foundry Scenes. A mission only links to them.

- **Link a map** by dropping it on a story-scene row in Prep, from the editor's **Add a map…**, or from the map's menu in the Scenes directory (**Link this map to a story scene…**). Linking moves nothing. One map can serve several story scenes and several missions.
- Prep lists maps that sit in the mission's maps folder and are in no story scene, each with **Link**.
- In the Scenes directory, a linked map carries a badge with the mission's code and the story scene's number ("CL 2", "Intel", "CL extra"), and "now" on the main map of the story scene being played. The map's menu adds Unlink, **Missions using this map…** and, for the mission in play, **Go to Cellar (3) here…**, which opens Next story scene with that story scene chosen.
- An NPC's menu in the Actors directory has **Missions using this NPC**.
- When you activate a map that another story scene of the mission in play lists, Play offers "This map is Cellar (3)" with **Go there** and **Not now**. Nothing changes until you choose.
- Filing offers to move the mission's maps folder into **Missions › Filed**. A map that another mission still uses, or that a season links into each new Intel Phase, goes to **Shared maps** instead, and the dialog says why.

## Running a session

### Start mission

**Start mission…** opens a preview of everything Start will do. Nothing changes until you confirm. The preview names the mission, its date, Caliber, season and team, then lists:

- **Check** lines when something looks unintended: this is not the next planned mission, or the clock would go back. **Note** lines mark a season change or a clock jump of a year or more.
- Agents who have **not settled** an earlier filed mission, each with **Settle…** and **Won't settle**.
- Ticks for switching the season in force, setting the clock, activating the first map and running a dramatic first story scene.
- Up to three Readiness notes.
- **Start will**: the new mission usage period (once-per-mission uses come back); the liquidation check (p.440) for each targeted agent; injury healing from downtime (p.332), one step for the mission plus one for each full month since the agent last played, with agents off the team healing by their months alone; and the GC action dice resized if they were set up for another Caliber (p.397).

An agent whose standing is below −20 Reputation or −$1,000,000 Net Worth is targeted for the liquidation check. An agent below 0 is marked burned on the sheet and in the Agents list, and cannot allocate reserves, make Requests or Gear checks.

**Start cannot be undone**, because it rolls dice everyone sees. So the confirm is deliberate: press Ctrl+Enter (⌘+Enter on macOS), click the Start button, or Tab to that button and press Enter. A plain Enter anywhere else only reminds you of this.

- **Started too early?** There is nothing to do. The mission is in play and Prep still edits it.
- **Started the wrong mission?** A wrong start still counts as a start: end that mission and file it, then start the one you meant. Since nobody earned anything, untick **Post the XP report** in the End dialog, mark each agent **Won't settle** in Wrap-up, and award no standing. Start's Undo notes in chat take back its healing, liquidation count and starting dice. The clock and the season it moved are put right in the next Start dialog (choose "Set the clock back" where it is offered, and tick the season row if it is unticked) or by hand: **Set the date…** under Play's Game clock and Reference, and **Switch…** in Prep.
- **Another mission still in play?** Start offers **Go to Wrap-up** instead and remembers the mission you wanted: the File button then reads "File and start Paper Moon".

### Begin session

**Begin session…** starts the session's usage period, sets up the GC action dice from the player characters present and the Caliber (p.397), and applies each agent's starting-dice adjustments (the p.61 Threat Level bonus and campaign-quality changes), once a session. It can be pressed before or after Start: whichever comes second adds only what the first could not. With no mission started yet it asks which Caliber to size the dice for.

On an open NPC card the GC gets **GC boost** and **Activate threat… (GC dice)**, paid from the GC action dice.

### Play between fights

The panel at the top of Play is the story scene being played:

- **Map**: its main map, with **Activate for players**. **On the map** counts the tokens there; **Not placed** names listed NPCs with no token yet, with **Place on map…**.
- **At stake here**: each objective, complication and NPC listed in this story scene, with its state as a row of choices. The first choice is where a row starts, so most rows need no press.

  | Row | States |
  | --- | --- |
  | Objective | Open, Done, Not here |
  | Complication | Counted, Overcome, Bypassed (half), Not here |
  | Full or promoted special NPC (pays for each story scene) | Not faced, Faced here |
  | Any other NPC: an ordinary type, or a special NPC that is not full | Not faced, Faced (pays once a mission) |

  A fight marks its listed NPCs as faced by itself. **All at stake** lists every row of the mission; **Count here** counts a row in this story scene that the plan did not list here.
- **Events held here**, each with **Spend…** at its cost in GC action dice (p.399).
- **Add what happened here**, for something the plan did not have: pick Objective, NPC or Complication and type `3 Saved the defector` or `Kray 300`. Enter adds the row, lists it in this story scene and marks it done, faced or overcome.
- During the **Intel Phase** the panel shows the Briefing and handouts with Show to players, and reminds you that mission gear is picked now.

The persistent top pane sits above the four views in every state, holding **GC dice** (stepper, Spend, Award die), the **Game clock** (Date/Time, `R>`/`M>`/`H>`/`D>`, Timers), and the four quick table actions (**Ask for a check**, **Directed check**, **Add NPC to map** — also accepting dropped NPC actors — and **Record exposure infraction**). During active combat it compacts to a single 36px bar with the GC dice stepper (or **Set up GC dice** when uninitialized), compact clock (`time` + `R>`), and a **Table tools ▾** menu. Below the story scene panel in Play: **Next story scene** with **Choose…**, then Combat, GC action dice, Dramatic Conflicts, and Reference.

**Next story scene** (Alt+Shift+N) acts at once with its usual choices: what the panel shows as counted, the next planned story scene (or a new extra one, "Extra story scene 1", when none is left), dramatic as planned, its map activated, the clock unmoved. One Undo note in chat takes it back. **Choose…** beside it, the map menu's Go to … here… and Play's map offer open the dialog instead:

- **Count it toward the mission** is ticked; untick it for a brief transition the table did not play out. Under it, **Counted in it** lists what this story scene pays for; untick anything that did not happen here.
- **Next**: the next planned story scene, any other unplayed one, or **An extra story scene** with a title. A story scene you skip stays in the plan and earns nothing unless it is played later.
- Ticks to run a planned dramatic story scene as planned, to activate its map for players and to move the clock on.
- Confirming brings back once-per-story-scene uses, clears standard NPCs' damage and ends a dramatic state. One Undo note in chat takes all of it back.
- **What happened (optional)**: one line of your own about the story scene, also on Play's panel. It is kept with the story scene.

It is not offered during a fight. Stopping for the night needs no press: the story scene stays as it is until the next session.

With no mission in play, sessions, checks and fights still work; Play only lacks the story scene panel.

### End mission and Wrap-up

**End mission…** is for the end of the operation, not the end of a session. It closes the last story scene as Next story scene does, asks for each scripted dramatic story scene that did not run whether the team bypassed it or it did not come up (p.435), lists rows that were counted less often than planned, offers the ignored ticks for mission-wide complications and records the end date. Then it shows the **base XP**, which you can set by hand, and two ticks: **Post the XP report** (ticked) and **File it now** (unticked; the console remembers your choice). With both ticked, one confirm ends the mission, posts the report and files it; anything still open stays in Wrap-up.

Wrap-up then numbers the closing steps. None of them blocks the next.

1. **End mission.** **Resume mission** reopens the mission with nothing changed.
2. **Post XP report** posts the base XP and each character's total: (base + 25 per awarded action die, capped at 25 × level) × the lower of career level and Threat Level. The base XP figure here can be set by hand. The report card has a **Settle (name)'s XP** button for each agent, which that agent's player or a GC can press; a card posted before the mission's results changed says it is out of date and sends you to Wrap-up.
3. **Settle XP**, for each agent: **Settle…** here, the report card, or the player's own sheet. **Won't settle** is for an agent who was killed, retired or rewarded by hand; it leaves an Undo note. When the figures change after an agent settled, the row shows both and offers **Settle again…** or **Leave it**.
4. **Record exposure…**: an infraction lowers that agent's Reputation or Net Worth at once; committing it to prevent an equal or worse one costs half, rounded up.
5. **Award standing…** pays Table 7.10's reward by Caliber, shifted by Table 7.5 when the Threat Level was adjusted.
6. **File mission…** keeps the mission as a filed one, adds the After-action notes page, and offers to move the maps folder into Filed and to hide the pages you showed to players. Steps still open are listed with their buttons; Wrap-up keeps them until the next Start.

The base XP is worked out when the mission ends and can still be changed in Wrap-up until the mission is filed. Changing a filed mission in Prep later does not change XP or standing already paid.

**Undo file** returns the mission last filed to Ended, until the next Start.

**Settling late.** An agent who has not settled when the next mission starts can still settle afterwards, with the filed mission's own figures: from that mission's line in Prep, from the next Start dialog, or from its Campaign row, which shows how many are still to settle. The mission now in play is settled separately.

## Sharing and reusing missions

- **A similar mission**: Duplicate on its Campaign row, or Copy from in New mission.
- **Between worlds**: put the mission's journal, its maps folder and its NPCs in a Foundry Adventure document in a compendium, then import that Adventure in the other world. A mission imported in an Adventure always arrives as a new Planned mission and never replaces one already in the world. A seasonless mission binds automatically to the world's default season; if it carries a foreign season ID that does not exist there, Readiness still offers **Pick season**.
- **From a compendium**: a mission journal dragged into a compendium keeps everything. Imported back, it becomes a Planned copy (binding to the world's default season when seasonless, or offering **Pick season** for a foreign season ID), except that a filed mission the world no longer has returns as filed.
- **As a file**: **Export JSON…** on its Campaign row, then **Import…** in Campaign. The file carries one mission with its pages, and its state if you include it, without its maps and NPCs (see [Campaign view](#campaign-view) and the [mission import file specification](mission-import-spec.md)).
- **An older journal**: **Treat as a filed mission…** (see [Setting figures and states by hand](#setting-figures-and-states-by-hand)).

## With more than one GC

Changes to missions are made by one GC's console at a time, the **lead GC** (Foundry's active GM); the other GCs' consoles pass their changes to it. If the lead's console does not answer, yours says so and offers to apply the change itself. If a step is interrupted, by a closed browser for instance, the lead's console finishes it the next time it loads; a step that keeps failing is shown with **Try again** and a way to skip it.

## GC action dice and dramatic story scenes (pp.397–399, 424, 452)

The GC action dice for a session are the player characters present + 2 × Caliber. **Spend dice** covers every listed use, charges the pool and rolls the right die:

- d4, or d6 for a minion, d8 for a henchman, d10 for a mastermind; each story-critical grade raises it one type, to d12 at most.
- Boosting a DC uses a d12, once per DC (three times in a dramatic story scene).
- A standard NPC's threats cannot be activated without *treacherous* (attacks) or *prodigy* (skills).
- Promote a standard NPC (2 dice), save a special NPC (4; 3 for a henchman, 2 for a mastermind; never from death in a dramatic story scene), add a campaign quality (its listed cost), prompt a dramatic story scene (4), prompt an event (1–4, one less with a trigger).

A story scene is **dramatic** either because the plan scripted it so and you ran it as planned (ticked at Start or in Next story scene), or because you paid for it with GC action dice (**Make it dramatic** in Next story scene, or Spend dice); only the scripted kind counts toward the mission's XP. The dramatic state lasts until the next story scene starts. While it lasts, GC dice explode on a natural 1 as well as the maximum, the extra spends appear, and **Double opponents' Initiative** doubles each non-player Count once, to at most 50.

## Combat (pp.323–324)

- Combatants start flat-footed (world setting).
- Order is Count, then Initiative bonus, then a stored d20 roll-off.
- **Fluid initiative event** (console, or the combatant's context menu) records a Table 5.2 modifier. When the round advances the recorded modifiers are applied, limited to ±10; a Count of 0 or less causes reeling and flat-footed and gains 20; 50 or more flags a forced Press. Delay, Press and a triggered Ready change the Count at once.
- **Roll NPC Initiative** makes one roll per NPC type, or one for all. It rolls NPCs only, and only those with no
  Count yet; an NPC of a kind already rolled joins that kind's Count. An agent no player owns is named in the report so
  it can be rolled from its sheet. A combatant whose Initiative is rolled after the round has passed its Count takes
  its turn next, then the order carries on.
- The tracker's right-click menu has **Spend half action**, **Spend full action**, **Give back this turn's
  actions** (the console's own names for them), **Delay 1 Count**, **Delay…**, **Ready an action**, **Readied action triggered** and **Fluid initiative
  event…**. On the acting combatant's row, inline controls also expose clickable **Half action** pips (spend or refund),
  **Delay**, **Ready**, and **Readied action triggered**; rows you can edit also carry a **Conditions** button that
  opens a searchable condition drawer (staying open across redraws while you apply conditions, favorites, Shaken steps
  or timers). Delay asks for the Count to move to and lists who is still to act; Ready asks for the trigger, which shows on the
  combatant's row, and ends the turn unless unticked. A readied combatant is marked on its row until the action goes
  off or its next turn comes; while it is, the console shows **Readied action triggered: (name)** under the order,
  whoever's turn it is. Delay is
  refused for a combatant whose turn has already passed this round; a readied action that goes off after the
  combatant's turn uses up the turn it would get at the new Count. Delay and Ready lines for an NPC no player
  runs are whispered to the GCs.
- A Henchman or Mastermind named as an attack's target narrows the threat range and raises the critical's cost; the
  attack card says so. Apply the same rule by hand to skill checks aimed at them.
- **Surprise round** takes each side's opposed result and announces who acts.

Fluid initiative can be turned off in the system settings.

### Running a combat turn

1. The tracker row of the acting combatant shows the half actions it has left; rows also say "flat-footed", and
   the wound state of characters whose sheet you may open.
2. Open the acting character's sheet (shortcut below) and roll from its Play tab or stat block. A plain click opens
   the roll's dialog; a Shift-click rolls at once with your safe weapon choices (dropping target-specific choices and re-measuring from the map when targeting someone new, or opening the dialog with a short reason when cover, target, or a confirmation is missing).
3. Work down the chat card: the guide at the top names the state (Pending, Hit, Miss and so on) and the main
   button is the next step. Press **Finish** when nothing is left to do on the card.
4. Record spent actions from the combatant's context menu if the roll did not do so, then press **Next turn**.

The console's Combat section can run the same turn without the sheet. The **acting block** names the combatant
whose turn it is, with Defense, health, conditions and half actions left, a button for each weapon (with one token
targeted it goes straight to hit or miss), Delay, Ready, the standard NPC's Damage save and **Next step on the newest
card**. A defeated combatant gets no attack or action buttons. Each row of the list is a button that centers the
map on the token and opens the sheet. While a fight runs, the Combat section stays on screen in every view, and
**Previous turn** stops at the first turn of round 1.

**Mob attack** appears when two or more standing standard NPCs of one kind are in the fight. Pick the weapon and
tick the targets: every member makes one attack, the targets are shared out in order, and the turn then moves past
the group.

### Keyboard

These shortcuts are listed under Configure Controls, where each can be changed or cleared.

| Shortcut  | Action                                             | Who |
| --------- | -------------------------------------------------- | --- |
| Alt+N     | Next turn                                          | GC  |
| Alt+P     | Previous turn                                      | GC  |
| Alt+G     | Open the GC Console (as a window, by default)      | GC  |
| Alt+Shift+N | Next story scene, for the mission in play (not during a fight) | GC  |
| Ctrl+F    | Find, while the console has the keyboard           | GC  |
| Alt+S     | Open the sheet of the combatant whose turn it is   | GC  |
| Alt+E     | End my turn: ends the turn while the acting combatant is yours (a GC ends the current turn) | All |
| Alt+C     | Open the sheet of the character you play (the one chosen in User Configuration, else the only agent you own) | All |
| Alt+Enter | Press the main button on the acting combatant's newest card during a fight (when they have none, a second press within 3 s takes your own newest card), else on the newest card | All |
| Shift+Enter | Quick-press the next step on the newest card (Shift-click semantics, e.g. quick damage on a confirmed hit) | All |
| Alt+B     | GC boost on the card under the pointer, else your newest NPC card; press twice (the first press marks the card) | GC  |
| Alt+D     | Spend GC action dice, with the acting NPC chosen   | GC  |
| Alt+K     | Ask for a check (from anywhere)                    | GC  |
| Alt+R     | Advance the game clock 1 round (6 seconds)         | GC  |
| Alt+M | Mob attack for the acting NPC's group | GC |
| Alt+1, Alt+2 | Attack with the first or second weapon of the acting character (GC) or your active agent (player) | All |
| Alt+H | Open the Token HUD for your single selected token and focus its toolbar | All |
| Alt+T | Hold to peek the on-canvas tactical overlay for the selected token when the overlay setting is enabled | All |

A button clicked with the mouse lets go of the focus, so the shortcuts keep working after a click. Alt+S follows the
turn: the sheet it opened last closes when it opens the next one.

Four more GC shortcuts, one to open the console on each of its views (Campaign, Prep, Play, Wrap-up), are listed under Configure Controls with no key set; give them keys there if you want them.

On Linux and Windows some browsers use Alt with a digit to switch tabs. If Alt+1 or Alt+2 changes the tab instead,
rebind them under Configure Controls (the button sits under Play's Game clock and Reference).

Every control is also reachable with Tab; Enter submits a dialog and Esc cancels it. The Start mission dialog alone needs Ctrl+Enter (⌘+Enter on macOS), a click, or Enter on its focused Start button.

### What a hit did

When damage is applied, what it did to each target is written on the damage card itself, under the total, so a hit
reads as its attack card and its damage card. An outcome that calls for a save, shows dice, or comes from a whispered
card still gets a card of its own.

### Undo

Applying damage from a card, rolling a standard NPC's Damage save and spending GC action dice each leave a short
note in chat, whispered to you and the GCs, with an **Undo** button. Undo restores what the step changed on the character
(vitality, wounds, the damage track, conditions it added or removed, a defeated mark, an Initiative Count), gives
back the GC dice, and frees the damage card to be applied again. If a number has moved again since, it asks first;
vitality and wounds then get back the amount the step took, counted from where they stand now. A GC boost or a
critical bought from a card changes the card itself and leaves no Undo note.

The console's mission steps follow one rule. A removal or a reorder (a story scene, a row, a map link, a deleted
mission) leaves an Undo line or note, and so do Next story scene, Won't settle and a season switch. Ticks, state
choices and field edits leave none: change them back. End mission has Resume mission, and File mission has Undo file
until the next Start. Start mission is never undone as a whole; its two Undo notes take back the liquidation counts
and the healing and downtime (a healing time already rolled stands), and the starting-dice adjustment keeps its own.

## Standard NPC damage (pp.331–332, 452)

Standard NPCs and animals have a Damage section under their weapons. **Roll Damage save…** rolls against DC 10 + half of all damage taken this story scene. A failure kills (lethal) or knocks out (subdual, stress); blast damage adds a failed save per 10 points missed; each die spent activating a critical hit is an automatic failure; each *tough* grade ignores one failed save per story scene. Accumulated damage clears when a save fails or the next story scene starts. The **save adjustment** field holds the +1 per wound / per 2 vitality conversion.

The sheet also has an NPC **skill check** (the higher of Competence and the skilled bonus, which also sets the result cap) and **Disposition**.

## Disposition (pp.457–458)

Each NPC stores a general disposition and one per character. The dialog shifts it (at most two grades either way per mission, one automatic shift per mission), shows the Intimacy and Fondness check modifiers, and rolls Loyalty and join-the-fight decisions, including the foil modifier. A skill dialog for an Intimacy or Fondness check asks for the targeted NPC's disposition (filled in from the target when the player can see it) and adds its modifier, threat and error changes, plus Diplomatic's +1; villains are immune.

## Dramatic Conflicts (pp.363–388)

All seven types are supported with their printed Strategies, requirements, modifiers and Advantages. The tracker walks each round: both Strategies, the opposed check, the winner's Advantages (1 + 1 per 4 points of margin), outside actions. It applies Lead changes, critical shifts, role swaps and victory. **Manage** shows the type's tables, sets the Lead and handles a concession.

## Campaign qualities (pp.405–408)

All 60 qualities are listed with XP modifier and action die cost. Season qualities are set on the season (Campaign view, Seasons) and apply to every mission while that season is in force; mission qualities are scripted (XP applies) or bought with action dice (no XP).

The qualities in force change the rolls themselves: threat and attack modifiers (Violent, Subtle), Triumph thresholds (the Spectacle qualities), range and blast increments (Gunmen), critical injury bands and costs (Bloodbath and its kin), stress (Tense, Mellow), falling damage (Wire-Fu), the skill caps (Omni-Competent), surprise and persuasion modifiers (Paranoid), error ranges (Comedy of Errors), action dice (Spirited), Lead Advantage and challenge counts (Speed-Frame, Thriller) and the honor exposure penalty (Virtuous, Corrupt). Season qualities that change characters reach the sheets too: the growth schedules (Fast and Slow Attributes, Feats, Interests, Proficiencies and Growth), Small Screen's 32 points, Fragile's fixed vitality, Jack-of-All-Trades, the tree qualities (a feat from that tree may fill another tree's choice), and Big Budget's +4 Wealth. Big Budget and Shoe-String Budget move the Caliber a mission gear pick or Request may reach. Under Historical, money follows Table 7.4 for the mission's year (×0.1 in the 1950s up to ×0.6 in the 1980s; see Seasons, dates and the year): Net Worth awards, Net Worth request costs and Spending Cash. Gear newer than that year stays in the gear browser as a gadget one Caliber up, and mission picks and Requests are checked at that Caliber; an item that would pass Caliber V cannot be had. Play qualities with effects of their own are applied as well: Bottomless Clip stops counting shots in weapons of 5 or more, Omni-Competent halves skill penalties, Comedy of Errors caps skill error activation at 2 dice and slows take 10, Common Spectacle's Triumph share goes into mission XP (with the Crossroads share), and Gladiators sets CQB Range to 20 ft. and gives +1 Defense against ranged attacks per Melee or Unarmed Combat feat, NPCs included. Catch Phrase adds a reminder to threat cards. Feat Purchase puts a **Buy a feat** button on the feats pane (1,000 XP per career level, never below the level's minimum), Modular trades feats for attribute points at 2 each, Soap allows one more Subplot, and Routine turns off Crossroads Titles. The Campaign qualities section lists each change in force.

## Organizations (pp.389–395)

**Add organization** records the Agency or a rival with its five Power Ratings, goals, turning points, Image facets, Sites and Tools. The console shows each one's total and what is over or under its Ratings; **Post summary** whispers its Ratings, the Canvass and Research levels of each facet, the cover and immunity bonuses its people carry, and its goal dice. Marking one as the Agency puts its Sites on the Request dialog (+4 and half the delivery time in the categories each Site serves), and either side of a Dramatic Conflict can take its Ratings from a recorded organization. An NPC built from grades can name its organization; its Tools then cap the Caliber of each equipment pick. Drop an NPC from the Actors directory on an organization's row to link it as one of its people; the row lists linked NPCs, each opening its sheet, with × to unlink.

## Reference

Security devices at any Power Rating with sensor and trap rolls (Table 7.9), hazards and nature's fury by dice spent (Tables 7.2–7.3), event summaries, and random possessions (Table 7.16, also a **GC Tables** roll-table compendium).

## What is left to the GC

- Strategy choices are entered by the GC; players tell the GC their choice privately. Opposed checks are rolled on the sheets and the totals typed in.
- Advantage effects other than Lead, Swap, Victory and Halt are reported, not applied.
- Campaign qualities that need a ruling at the table (a DC the GC calls aloud, which side a story scene favors, Black & White's sides, a Revolving Door return) appear as card notes or in the Campaign qualities section.
- Organization goal dice and turning-point morale are listed on the summary card; the GC grants them.
- Initiative boosts for the dramatic story scene spend change the Count; Defense and DC boosts are reported for the GC to apply.
- Some printed cells are garbled or inconsistent in the source text; each is listed under `anomalies` in `src/data/gc-tables.json` and `src/data/conflicts.json` and kept as printed.

Where the data lives and how it is tested: [maintaining-gc-data.md](maintaining-gc-data.md).
