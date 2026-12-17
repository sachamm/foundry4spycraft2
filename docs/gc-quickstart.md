# First session as GC

A short path from an empty world to the end of a first mission. [gc-tools.md](gc-tools.md) is the full reference; page
numbers are printed page numbers of the rulebook.

## The console in one minute

Press **Alt+G** to open the GC Console. It opens in its own window, so the chat log, where you resolve the cards,
stays in the sidebar beside it. (The GC tab after Combat in the sidebar opens it there instead; the setting "GC
Console in its own window" changes what Alt+G does.)

The console has four views, switched with the tabs under the status strip:

- **Campaign**: every mission, planned and filed, with the seasons, agents and organizations.
- **Prep**: one mission's plan.
- **Play**: the story scene being played, fights, checks and the GC action dice.
- **Wrap-up**: the closing steps once the operation is over.

Three words to know before you start. A **mission** is one operation. It is made of **story scenes**: the stretches
of play the rules call scenes, which decide when once-per-scene abilities come back and what the mission pays in XP.
A **map** is a Foundry Scene, the thing tokens stand on. The console always says "story scene" or "map", never
"scene" alone, so the two are not confused.

A view's one filled button is the step you most likely take next. Every button's tooltip says what it changes, and
its key when it has one.

## Before the players arrive

An empty Campaign view opens with the **First mission guide**: six steps, each with a button that takes you to the
right place. Do them in any order; the guide ticks each one off as it is done and goes away once your first mission
is under way. **Close** hides it, and "Show the first mission guide" under More mission tools in Prep brings it
back.

Before the guide, make the agents: each player creates an agent actor and follows the setup list on its sheet. The
Sample Agents compendium has finished characters if you want to start at once.

1. **Create a mission.** Press **New mission…**, type a name and press Enter. The team, Caliber and season are
   filled in for you; tick the agents who are going. The date, a code and the rest wait under **More details**. The
   mission opens in Prep with an **Intel Phase** (the briefing) already in its plan.
2. **Add two story scenes; make one dramatic.** Type a title in the field under the story-scene list and press Enter,
   then the next. **Make dramatic** is in a row's menu. A mission wants at least two story scenes after the Intel
   Phase, and one of them dramatic (pp.423, 435). Or skip planning: Start works with just a name (see Quick mission
   below).
3. **Link a map** (optional). **Pick a map…** opens the first story scene's editor at its maps. If the world has no
   maps yet, the picker can create one in the mission's maps folder. **Skip** if you play without maps.
4. **Add an objective to a story scene.** In the editor's objective field type `3 Find the manifest !` and press
   Enter: the grade comes first, and `!` marks a critical objective. Objectives set most of the mission's XP.
5. **Add an antagonist.** **Add antagonist…** picks an NPC (see [npc-creation.md](npc-creation.md) to make one) and
   lists it in the story scene. If the story scene has a map, **Place on map…** puts its tokens there, hidden.
6. **Start the mission at the table.** Leave this for when your players sit down.

**Readiness**, in Prep, notes what the plan still lacks ("The briefing is empty.", a story scene with no objective),
each with a **Fix** button. The notes are advice: a mission starts with any of them open.

Each mission is also a journal entry in the Missions folder. Its first page, the **Mission summary**, shows the whole
plan on one page for you alone; write the briefing and your own notes on the pages beside it.

## When play begins

1. Press **Start Paper Moon…** (your mission's name is on the button). The dialog shows everything Start will do:
   the Threat Level it fixes from the team, the date it sets the game clock to, the rolls it makes. Read it, then
   press **Ctrl+Enter** (⌘+Enter on macOS) or click the Start button. A plain Enter does not start, because Start
   cannot be undone. If you started before everyone arrived, nothing needs fixing: Prep still edits the mission.
2. The console opens in Play with **Begin session…** filled. Press it at the start of every session. It asks how many
   player characters are at the table (the GC action dice count those present, p.397), then sets up the GC action
   dice and gives each agent its starting action dice, with any Threat Level bonus. Start and Begin session can be
   pressed in either order.
3. Play now shows the Intel Phase. **Show to players** on the Briefing row opens that page to them. Players choose
   their mission gear on their sheets during this phase.

## Running a story scene

The panel at the top of Play is the story scene being played: its map, who is on it, and **At stake here**, the
objectives, complications and NPCs this story scene lists.

- Each row under At stake has its state as a row of choices. Press **Done** when the team completes an objective, or
  **Overcome** or **Bypassed** for a complication. Rows start where they usually end up (an objective is Open, an NPC
  Not faced), and a fight marks the NPCs in it as faced, so most rows need no press.
- When the story moves on, press **Next story scene** (Alt+Shift+N). It moves straight to the next planned story
  scene and activates its map for the players; with none left it starts an extra one. One Undo note in chat takes
  the whole step back. To go somewhere else, or to untick something the ending story scene should not count, press
  **Choose…** beside it instead: its dialog lists what is counted and every story scene you can go to, or an extra
  one you name on the spot.
- Something happened that the plan did not have? **Add what happened here** under At stake takes a line such as
  `3 Saved the defector` and marks it done in this story scene.
- Stopping for the night needs no press. Next session, press Begin session and carry on.

## The first combat

1. Select the tokens on the map and press **Start a fight with the selected tokens** in Play's Combat section
   (**Add selected tokens** brings in late arrivals). Players roll Initiative from their sheets.
2. Press **Roll NPC Initiative by type**, then **Begin combat**. It rolls only the NPCs that have no Count yet, one
   roll per kind; an NPC added later joins the Count its kind already has. Until everyone has rolled, the button says
   how many have not.
3. The **turn bar** at the top of the fight holds **Next turn** (Alt+N), **Previous turn** (Alt+P) and **Spend GC
   dice** with the acting NPC already chosen (Alt+D).
4. On an NPC's turn, the acting block under it has an **Attack** button for each weapon, with its bonus and damage
   (Shift-click with one target goes straight to hit or miss; Alt+1 and Alt+2 attack with the first two, and Alt+M
   opens the mob attack for the acting mob; in some browsers Alt with a digit switches tabs, so rebind it in
   Configure Controls if it clashes), then **Card: next step**, which presses the main button of that combatant's
   newest card and says which one, and **Delay** and **Ready**. Spending actions and the Damage save are under
   **Turn actions**. A player's turn is rolled from their own sheet; the card's top line names its state and its
   main button is the next step. During a fight Alt+Enter presses the acting combatant's newest card and marks the
   card it pressed. When that combatant has none waiting it says so; a second press within three seconds takes your
   own newest card. Next turn warns the same way when the acting combatant's damage has not been applied yet.
5. For an NPC's result, **GC boost** on its card spends a GC action die. Alt+B does the same: the first press marks
   the card it would boost, a second press within three seconds spends the die.
6. Click a name in the order to select its token and center the map on it; double-click to open its sheet.

When the fight is over, **End combat…** under the order closes it; Foundry asks first. The story scene panel comes
back, with the NPCs that fought marked as faced.

## When the operation is over (Wrap-up)

**End mission…** is for the end of the whole operation, not the end of a session. On the last planned story scene
Play shows it in a line of its own; it is also Wrap-up's filled button. Its dialog closes the last story scene, asks
about anything the plan had that did not happen and shows the base XP, which you can change. **Post the XP report**
is ticked; tick **File it now** too and the same confirm files the mission, skipping the steps below that you do not
need.

Wrap-up then lists the closing steps in order, and its filled button moves down them:

1. **Post XP report** shows the base XP and each character's total in chat.
2. **Settle XP**: each player presses the button with their agent's name on the XP report card, or you press
   **Settle…** beside the agent's name in Wrap-up.
3. **Record exposure…** and **Award standing…**, when they apply.
4. **File mission…** keeps the mission among the filed ones. Its Mission summary now leads with the outcome, and an
   empty After-action notes page is added for your own account.

Nothing here blocks the next step, and nobody is locked out. An agent whose player was away can **settle late**
after the next mission has started, with the filed mission's own figures: the next Start dialog and the filed
mission's row in Campaign both say who is still to settle. For an agent who will never settle (killed, retired),
press **Won't settle**.

The next mission is then one press away: the Campaign view's filled button is the first planned mission's Start.

## Quick mission

A mission does not need a plan. For a one-evening operation you run from your head:

1. **New mission…**, type the name, Enter.
2. **Start (name)…**, then Ctrl+Enter.
3. **Begin session…**, then Enter: it sets up the GC action dice and the agents' starting dice for the evening.
4. Play the evening. Each time the story moves on, press **Next story scene**: with nothing planned it starts "Extra
   story scene 1", "Extra story scene 2" and so on. Type a line in **What happened** if you want a note of it. When
   the team does something worth XP, type it in **Add what happened here**: `3 Saved the defector` (an objective of
   grade 3, done), `Kray 300` with NPC picked (faced) or `Collapsed stairs 40` with Complication picked (overcome).
5. **End mission…**: check the base XP (click it to set your own), tick **File it now**, confirm.
6. Each player presses their agent's button on the XP report card.

Readiness notes never stop a start; every step above is the full console with its usual choices taken, so you can
plan more of the next mission whenever you like. Any figure the console works out can be set by hand: see "Setting
figures and states by hand" in [gc-tools.md](gc-tools.md).

## What stays with you

The system does the arithmetic and keeps the books. Rulings, descriptions and anything a card marks as a GC step
remain your call; the list is at the end of [gc-tools.md](gc-tools.md).
