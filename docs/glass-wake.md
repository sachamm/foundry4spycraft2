# Operation Glass Wake

Operation Glass Wake is an original five-scene harbor espionage mission for four level-1 agents at Threat Level 1 and Caliber II. The team makes contact at a maritime trade reception, traces a missing courier through a service annex, shields an innocent customs clerk on the quay, stops a double-cross inside Warehouse Nine, and clears Pier Seven before the 02:15 ferry sails. GC notes support social, covert, and combat routes, Three Clue fail-forward paths, Express (3 hr, 4 story scenes) or Full (5–6 hr, all 5 story scenes) pacing, and branching via **Choose…** in Play.

## Import and prepare

Open **Compendium Packs → The Field Agent's Handbook → Operation Glass Wake**, open the adventure and choose **Import Adventure**. No add-on module is required. All journals and pages import private to the GC (`ownership.default = 0`) until shared from Play; agents require player ownership assignments.

The adventure contains 5 maps, 16 actors (4 level-1 agents, 8 antagonist types, and 4 non-antagonist cast), 2 journals with 10 pages (**Glass Wake — Start Here (GC)** and the **Operation Glass Wake** mission journal with Briefing, 2 player handouts, GC notes, and 5 per-scene cards), 1 macro, and their folders (**Glass Wake — Maps**, **Glass Wake — Briefing and GC Notes**, **Glass Wake — Agents**, **Glass Wake — NPCs**, **Glass Wake — Mission Setup**).

- **01 — Embassy Reception: Contact & Cover** stages Luc, Jun, Mara, and Luka on the terrace, Leila Sayegh (Neutral) on the east floor, and two Meridian Covert Liaisons (weapons stowed), with the main reception doors open.
- **02 — Service Annex: Trace the Courier** stages Niko Serrin (Neutral) behind the western utility unit, four Meridian Watch patrols, and one Meridian Clean-Up Intruder by the server room.
- **03 — Customs House Quay: Tessa's Shift** stages Tessa Serrin (Neutral) exiting the west arcade, two Meridian Debt Collectors (weapons stowed), and Anton Rusk hidden at the northeast curb gate for Beat 2.
- **04 — Warehouse Nine: Milo's Betrayal** stages Milo Vale in the manager's office (weapon stowed, Duty vest Class IIA) and four Meridian Watch guards behind the locked east personnel door.
- **05 — Pier Seven Berth: The 02:15 Ferry** stages Vera Kestrel in the VIP Lounge, two Meridian Extraction Wheelmen in the causeway van bays, two hidden reserve Meridian Watch guards on the concourse, and Ada Quinn (Friendly) waiting past the south causeway gate.

The import brings **Operation Glass Wake** directly into the GC Console's Campaign view as a Planned mission with zero Readiness notes and zero XP warnings: 9 objectives (550 XP), 8 antagonist types (1,464 XP), 8 dynamically resolved security devices (57 XP), 5 held scripted events, the Diplomatic quality (−25 XP), 5 non-critical Exposure objectives (+100 XP), a soft Time Limit (+50 XP), and a Caliber I Mission Bundle (−35 XP) totaling 2,186 Base XP (437/story scene). Each Foundry map links directly to its per-scene GC notes page inside the mission journal, and **Glass Wake — Maps** is its maps folder. Importing never replaces a mission already in the world; importing twice brings a second Planned copy. Nothing starts automatically: action dice, XP, the game clock, map activation, and player ownership stay unchanged.

Run **Open Glass Wake in Prep** (linked from Start Here and in the Macros tab) or pick the mission in Campaign to review the plan. At the table:

1. Press **Start Operation Glass Wake…** in Prep or Campaign: confirm Threat Level 1 and Caliber II, leave **Show the Briefing to players** ticked (the Briefing is spoiler-free), start the mission, and open Play on the Intel Phase.
2. Press **Begin session…** in Play once players sit down: confirm 4 players to set the 8 GC action dice (4 players + 2 × Caliber II, p.397) and confirm 3 starting action dice per agent. Share the two Intel Phase handouts from Play when ready.
3. Activate Map 1 or press **Next story scene** when the team heads to the reception. See [gc-quickstart.md](gc-quickstart.md) for the rest of the evening.

Imported documents retain stable IDs so Foundry recognizes reimports. Reimporting can overwrite previously imported maps, actors, the Start Here journal, and the macro after Foundry's warning; preserve campaign edits before accepting. The mission journal is never overwritten and imports again as a separate Planned copy. The built-in compendium is GC-only and is never automatically imported on world launch.

## Authoring and release packaging

`src/data/glass-wake.json` holds the original scenario prose, stable import IDs, full mission plan (story scenes, objectives, antagonists, security devices, exposure, qualities, bundle, held events, branches, handouts, and per-scene GC notes), and token staging. `tools/lib/glass-wake.mjs` assembles actors and maps from the sample packs plus the two Glass Wake harbor maps (`src/scenes/glass-wake-customs-quay.json` and `src/scenes/glass-wake-pier-seven.json`) without adding them to `sample-scenes`. Antagonist XP is computed from current NPC profiles, and security device XP is resolved dynamically via `resolveDevice`.

The builder packages the mission as a Planned mission journal; `tools/lib/glass-wake-setup.mjs` supplies the self-contained macro function that opens Prep on that mission without runtime dependencies on `tools/`. Run `npm run build` to write `packs/glass-wake`.

`tools/test-glass-wake.mjs` verifies document counts, Readiness notes (0), Base XP (2,186) and per-story-scene XP (`[191, 257, 549, 564, 625]`), Milo's armor and XP (100), Prep/Play/Mission summary views, `ownership.default === 0`, spoiler checks, vocabulary checks, `@UUID` links, asset paths, and `buildMissionExport`/`prepareMissionImport`/`duplicatePlan` round-trips. `tools/check-glass-wake-pack.mjs`, included in `npm run test:packs`, checks the built LevelDB adventure and release packaging paths. `npm run check:schemas` validates actor systems and inventories against the installed Foundry models when available.
