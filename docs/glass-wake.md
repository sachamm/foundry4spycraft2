# Operation Glass Wake

Operation Glass Wake is an original first-session scenario for four level-1 agents at Threat Level 1 and Caliber II. The team finds a contact at a reception, locates a missing courier in a service annex and recovers a shipping ledger at Warehouse Nine. The GM notes offer social, covert and combat routes, alternate ways to find essential clues, motives and escape conditions. Encounter difficulty remains a starting point for GC review.

## Import and prepare

Open **Compendium Packs → The Field Agent's Handbook → Operation Glass Wake**, open the adventure and choose **Import Adventure**. No add-on module is required. The imported private GM journal begins with **Start Here — Import and Mission Setup** and includes the session run sheet. The separate Player Briefing has Observer access for players; PCs require player ownership assignments.

The adventure contains three maps, nine actors, three journals with four pages (two in the GM journal, one in the Player Briefing, and the mission's Briefing page), one macro and their folders. The reception stages Leila and Luc, Jun, Mara and Luka. The annex stages Niko and four independent watchkeepers. The warehouse stages Milo, four watchkeepers and Ada. Maps retain their walls, doors and lighting. The three maps start inactive; move the agents between maps according to the route they take.

The import brings the mission with it: **Operation Glass Wake — Session 1** appears in the GC Console's Campaign view as a Planned mission, with its team, two objectives, two antagonist types, an Intel Phase whose Briefing page points to the Player Briefing, and three story scenes, each linked to its map. The Encounters folder is its maps folder. Importing never replaces a mission already in the world; if this one is imported twice, the second arrives as a separate Planned copy. Nothing starts by itself: action dice, XP, the game clock, map activation and player ownership stay as they were.

Run the macro **Open Glass Wake in Prep**, linked from Start Here and found in the Macros tab, or pick the mission in Campaign. Review the plan in Prep and check its team against the agents your players took. At the table, press **Start mission…** and read the preview: Start fixes Threat Level 1. Then **Begin session…** with the players present: it gives the GC eight action dice for four agents at Caliber II. [gc-quickstart.md](gc-quickstart.md) covers the rest of the evening.

A world that already ran the earlier **Glass Wake — Configure Mission** macro keeps that mission: at the update it becomes a Planned mission in the Campaign view, and an old copy of the macro run later does the same. Importing the adventure again adds the new Planned journal beside it.

Imported documents have stable IDs distinct from the system's starter cast and blank sample maps. They retain the earlier standalone Glass Wake adventure's IDs so Foundry can identify a reimport. Reimporting can overwrite those previously imported maps, actors, journals and the macro after Foundry's warning; preserve campaign edits before accepting it. The mission journal is the one exception: it is never overwritten, and a second import brings it in as a separate Planned copy. The built-in compendium is GM-only and is never automatically imported on world launch.

## Authoring and release packaging

`src/data/glass-wake.json` contains the original scenario prose, stable import IDs, mission plan (story scenes, objectives, antagonists and map links) and token staging. `tools/lib/glass-wake.mjs` assembles its actors and maps from the existing sample packs, including current equipment and feats. Antagonist XP is calculated from the current profiles. The courier uses a standard graded civilian profile with Notice and no equipment picks.

The builder packages the mission as a journal entry carrying the Planned mission, so the import needs no setup step; `tools/lib/glass-wake-setup.mjs` supplies the self-contained function embedded in the GM macro, which opens Prep on that mission. It has no runtime dependency on `tools/` or a separate module. The builder packages complete actor inventories and scene geometry inside a native Adventure document.

Run `npm run build` to create `packs/glass-wake` and register it in `system.json`. Every release workflow already packages `packs/` and `assets/`; no separate installation artifact or release trigger is needed. The README and imported journals contain the end-user instructions delivered with the system.

`tools/test-glass-wake.mjs` checks playable builds, links, staging, asset paths, current catalog reuse and the packaged mission. `tools/check-glass-wake-pack.mjs`, included in `npm run test:packs`, checks the built LevelDB adventure and release packaging paths. `npm run check:schemas` also validates its actor systems and inventories with the installed Foundry models when available.
