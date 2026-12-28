import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { buildPacks, ROOT } from "./lib/pack-docs.mjs";
import { buildGlassWake } from "./lib/glass-wake.mjs";
import { openGlassWakeMission } from "./lib/glass-wake-setup.mjs";
import { checkedMissionRecord, missionState } from "../module/apps/gc/missions/record.mjs";
import { adventureImportPlan, incomingMission, duplicatePlan } from "../module/apps/gc/missions/copies.mjs";
import { buildMissionExport, prepareMissionImport } from "../module/apps/gc/missions/export-import.mjs";
import { missionReadiness, storySceneXP } from "../module/apps/gc/missions/readiness.mjs";
import { withMissionCounts } from "../module/apps/gc/missions/counts.mjs";
import { prepSections } from "../module/apps/gc/missions/console/prep/sections-view.mjs";
import { playPanel } from "../module/apps/gc/missions/console/play/play-view.mjs";
import { missionSummaryView } from "../module/apps/gc/missions/summary-page/view.mjs";
import { defaultMission, missionBaseXP } from "../module/rules/gc/mission.mjs";
import { missionCatalog } from "../module/rules/gc/mission-catalog.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { computeNpcProfile } from "../module/rules/npcs.mjs";
import { SPYCRAFT } from "../module/config.mjs";

const built = buildPacks(),
  adventure = built.packs["glass-wake"].docs[0],
  data = JSON.parse(readFileSync(new URL("../src/data/glass-wake.json", import.meta.url))),
  stats = adventure._stats;

const extraScenes = Object.fromEntries(
  ["glass-wake-customs-quay", "glass-wake-pier-seven"].map(slug => {
    const scene = JSON.parse(readFileSync(new URL(`../src/scenes/${slug}.json`, import.meta.url), "utf8"));
    const embedded = {};
    for (const key of ["levels", "walls", "lights", "tokens", "drawings", "tiles", "notes", "sounds", "regions"]) {
      embedded[key] = scene[key] ?? [];
      scene[key] = embedded[key].map(d => d._id);
    }
    return [slug, { ...scene, _stats: stats, embedded }];
  })
);

test("Glass Wake has 16 actors, 5 maps, 2 private journals (10 pages), valid links and clean staging", () => {
  assert.equal(adventure._id, "76167ee4038d3ebd");
  assert.equal(adventure.actors.length, 16);
  assert.equal(adventure.scenes.length, 5);
  assert.equal(adventure.journal.length, 2);
  assert.equal(adventure.journal.flatMap(j => j.pages).length, 10);
  assert.equal(built.packs["sample-scenes"].docs.length, 3);
  assert.ok(adventure.folders.some(f => f._id === "f84b3e1c5179bb43" && f.name === "Glass Wake — Maps"));
  assert.ok(
    adventure.folders.some(f => f._id === "cd21c39592eabebe" && f.name === "Glass Wake — Briefing and GC Notes")
  );
  assert.deepEqual(
    adventure.scenes.map(s => s.tokens.length),
    [7, 6, 4, 5, 6]
  );
  assert.deepEqual(
    adventure.scenes.map(s => s.notes?.length ?? 0),
    [3, 3, 3, 3, 4]
  );

  const roots = new Map(
    Object.entries({
      Actor: adventure.actors,
      Scene: adventure.scenes,
      JournalEntry: adventure.journal,
      Macro: adventure.macros,
      Folder: adventure.folders
    }).map(([type, docs]) => [type, new Map(docs.map(d => [d._id, d]))])
  );
  const missionJournal = adventure.journal.find(j => j.flags.spycraft2.glassWake === "mission");

  for (const scene of adventure.scenes) {
    assert.equal(scene.active, false);
    assert.equal(scene.journal, missionJournal._id);
    assert.ok(missionJournal.pages.some(p => p._id === scene.journalEntryPage));
    for (const note of scene.notes ?? []) {
      assert.equal(note.entryId, missionJournal._id);
      assert.equal(note.pageId, scene.journalEntryPage);
      assert.deepEqual(note.levels, [scene.initialLevel]);
    }
    for (const token of scene.tokens) {
      assert.ok(roots.get("Actor").has(token.actorId));
      assert.equal(token.level, scene.initialLevel);
      assert.equal(token.delta, undefined);
      if (token.name.startsWith("Meridian Watch")) assert.equal(token.actorLink, false);
      if (roots.get("Actor").get(token.actorId).type === "agent") assert.equal(token.actorLink, true);
    }
  }

  // Hidden tokens: Anton on S3 and 2 reserve Watch on S5.
  assert.equal(adventure.scenes[2].tokens.find(t => t.name.startsWith("Anton Rusk")).hidden, true);
  assert.equal(adventure.scenes[4].tokens.filter(t => t.hidden).length, 2);
  // Ada Quinn is on S5 (not S4).
  assert.equal(
    adventure.scenes[3].tokens.some(t => t.name.startsWith("Ada Quinn")),
    false
  );
  assert.equal(
    adventure.scenes[4].tokens.some(t => t.name.startsWith("Ada Quinn")),
    true
  );

  // Explicit ownership.default === 0 on EVERY journal and EVERY page.
  for (const journal of adventure.journal) {
    assert.equal(journal.ownership.default, 0, journal.name);
    for (const page of journal.pages) {
      assert.equal(page.ownership.default, 0, `${journal.name}/${page.name}`);
      assert.match(page._id, /^[A-Za-z0-9]{16}$/);
    }
  }

  const serialized = JSON.stringify(adventure);
  assert.doesNotMatch(serialized, /worlds\/|C:\\|operation-glass-wake\.|Prepared State and Rehearsal/);
  assert.deepEqual(adventure.combats, []);
  for (const [, uuid] of serialized.matchAll(/@UUID\[([^\]]+)\]/g)) {
    if (uuid.startsWith("Compendium.")) continue;
    const parts = uuid.split(".");
    const [type, id] = parts;
    assert.ok(roots.get(type)?.has(id), uuid);
    if (parts[2] === "JournalEntryPage") {
      assert.ok(
        roots
          .get("JournalEntry")
          .get(id)
          .pages.some(p => p._id === parts[3]),
        uuid
      );
    }
  }
  for (const path of new Set(serialized.match(/systems\/spycraft2\/[^"<>\s]+\.(?:webp|png|svg|jpg)/g)))
    assert.ok(existsSync(`${ROOT}/${path.replace("systems/spycraft2/", "")}`), path);

  // Zero spoilers in Briefing & Handouts 1-2.
  const playerPages = missionJournal.pages.slice(0, 3);
  for (const page of playerPages) {
    assert.doesNotMatch(
      page.text.content,
      /Vespera Maritime|North Lantern|Batch GL-09|Milo moved it|double-cross|Anton Rusk|Vera Kestrel|Tessa Serrin/
    );
  }
  // Exact 3 verbatim orientation lines from docs/design/player-experience.md §3.2.
  const briefing = missionJournal.pages[0].text.content;
  assert.ok(
    briefing.includes(
      "Open <strong>Actors</strong> and choose your agent (or ask the GC to assign one). Double-click a sheet header to collapse it and view the map."
    )
  );
  assert.ok(
    briefing.includes(
      "Describe what you try; when asked for a check, open <strong>Play</strong>, pick a skill or <strong>All skills</strong>, and read the result in <strong>Chat</strong>."
    )
  );
  assert.ok(
    briefing.includes(
      "Returning after a disconnect? Check <strong>Play</strong> for any waiting <strong>Check Defense</strong> prompt."
    )
  );

  // Zero banned vocabulary regressions in user-facing journal copy.
  const allCopy = adventure.journal
    .flatMap(j => [j.name, ...j.pages.flatMap(p => [p.name, p.text.content])])
    .join("\n");
  assert.doesNotMatch(allCopy, /\bGM\b|Game Master|\bsettlement\b|mission record/i);

  // Key actor checks: Ada, Niko, Tessa, Leila, Milo.
  const ada = adventure.actors.find(a => a.flags.spycraft2.glassWake === "ada");
  assert.equal(ada.prototypeToken.disposition, 1);
  assert.equal(ada.prototypeToken.actorLink, true);
  assert.equal(
    ada.system.npcProfile.qualities.some(q => q.id === "minion"),
    false
  );
  const niko = adventure.actors.find(a => a.flags.spycraft2.glassWake === "niko");
  assert.equal(niko.prototypeToken.actorLink, true);
  assert.match(niko.img, /niko-serrin\/portrait\.webp$/);
  const tessa = adventure.actors.find(a => a.flags.spycraft2.glassWake === "tessa");
  assert.equal(tessa.prototypeToken.disposition, 0);
  assert.equal(tessa.prototypeToken.actorLink, true);
  assert.match(tessa.img, /tessa-serrin\/portrait\.webp$/);
  const leilaToken = adventure.scenes[0].tokens.find(t => t.name.startsWith("Leila Sayegh"));
  assert.equal(leilaToken.disposition, 0);
  const mainDoor = adventure.scenes[0].walls.find(w => w._id === "85f781d3ea26c07c");
  assert.equal(mainDoor.ds, 1);

  const milo = adventure.actors.find(a => a.flags.spycraft2.glassWake === "milo");
  assert.equal(
    milo.items.some(i => i.type === "weapon" && i.system.equipped),
    false
  );
  assert.deepEqual(
    milo.items.filter(i => i.type === "armor").map(i => i.name),
    ["Duty vest, Class IIA"]
  );
  assert.deepEqual(milo.system.npcProfile.equipment.gear, [3, 2, 2, 1]);
  assert.equal(computeNpcProfile(milo.system.npcProfile, milo.system.npcType, 1, milo.system.abilities).xp, 100);
});

test("Glass Wake pregens remain complete and NPCs use valid current profiles", () => {
  for (const actor of adventure.actors) {
    assert.equal(actor.flags.spycraft2.sampleAgent, undefined);
    assert.equal(actor.flags.spycraft2.sampleNpc, undefined);
    if (actor.type === "agent") {
      const prepared = computeAgent(
        structuredClone(actor.system),
        actor.items.map(i => ({ ...i, id: i._id })),
        SPYCRAFT
      );
      assert.deepEqual(prepared.todo, [], actor.name);
      assert.deepEqual(prepared.warnings, [], actor.name);
      assert.equal(actor.system.vitality.value, prepared.vitality.max);
      assert.equal(actor.system.wounds.value, prepared.wounds.max);
      assert.equal(actor.system.actionDice.value, 3);
    } else {
      assert.equal(
        computeNpcProfile(actor.system.npcProfile, actor.system.npcType, 1, actor.system.abilities).complete,
        true,
        actor.name
      );
      assert.ok(!actor.system.damageTrack);
    }
  }
});

test("Glass Wake follows catalog changes without mutating the source actors or scenes", () => {
  const packs = structuredClone(built.packs);
  const guard = packs["sample-npcs"].docs.find(d => d.flags.spycraft2.sampleNpc === "meridian-guard");
  guard.system.npcProfile.grades.attack++;
  guard.embedded.items[0].system.description = "Updated catalog equipment";
  const before = structuredClone(packs);
  const changed = buildGlassWake(data, packs, { stats, extraScenes }).docs[0];
  const watch = changed.actors.find(a => a.flags.spycraft2.glassWake === "watch");
  assert.equal(watch.system.npcProfile.grades.attack, guard.system.npcProfile.grades.attack);
  assert.equal(watch.items[0].system.description, "Updated catalog equipment");
  assert.deepEqual(packs, before);
  const record = changed.journal.find(entry => entry.flags.spycraft2.glassWake === "mission").flags.spycraft2.mission;
  assert.ok(record.antagonists.some(row => row.xp === 50));
});

test("Glass Wake rejects missing actor, scene, catalog and mission bindings during the build", () => {
  for (const mutate of [
    d => {
      d.actors[0].source = "missing";
    },
    d => {
      d.scenes[0].source = "missing";
    },
    d => {
      d.scenes[0].tokens[0].actor = "missing";
    },
    d => {
      d.mission.team[0] = "missing";
    },
    d => {
      d.mission.security[0].id = "unknown-device";
    },
    d => {
      d.mission.qualities[0].id = "unknown-quality";
    },
    d => {
      d.mission.exposure[0].id = "unknown-exposure";
    },
    d => {
      d.mission.scriptedEvents[0].id = "unknown-event";
    },
    d => {
      d.missionJournal.storyScenes[1].complications.push("missing");
    },
    d => {
      d.missionJournal.storyScenes[1].events.push("missing");
    },
    d => {
      d.missionJournal.storyScenes[1].leadsTo.push("missing");
    },
    d => {
      d.missionJournal.storyScenes[0].handouts.push("JournalEntry.4pYiEyC1TijPl8d3.JournalEntryPage.missing123456789");
    }
  ]) {
    const changed = structuredClone(data);
    mutate(changed);
    assert.throws(() => buildGlassWake(changed, built.packs, { stats, extraScenes }), /Glass Wake/);
  }
});

test("Glass Wake mission plan passes Readiness with 0 notes, reconciles 2,186 Base XP, and renders Prep/Play/Summary cleanly", () => {
  const journal = adventure.journal.find(entry => entry.flags.spycraft2.glassWake === "mission");
  const rawRecord = journal.flags.spycraft2.mission;
  assert.equal(journal._id, data.missionJournal._id);
  assert.deepEqual(checkedMissionRecord(rawRecord).problems, []);
  assert.equal(missionState(rawRecord), "planned");
  assert.equal(rawRecord.mapsFolderId, adventure.folders.find(folder => folder.name === "Glass Wake — Maps")._id);
  assert.equal(rawRecord.keepFolder, true);

  // Real incomingMission + missionReadiness => 0 notes!
  const imported = incomingMission(journal, {}, { defaultSeasonId: "s1", records: [] });
  const record = imported.flags.spycraft2.mission;
  const readiness = missionReadiness(
    record,
    { id: "s1", name: "Season 1", qualities: [] },
    {
      mapIds: new Set(adventure.scenes.map(s => s._id)),
      actorUuids: new Set(adventure.actors.map(a => `Actor.${a._id}`)),
      team: adventure.actors
        .filter(a => a.type === "agent")
        .map(a => ({ id: a._id, name: a.name, burned: false, targeted: false })),
      briefingEmpty: false,
      lookup: missionCatalog
    }
  );
  assert.deepEqual(readiness.notes, []);

  // Real missionBaseXP & storySceneXP.
  const base = missionBaseXP(withMissionCounts(record), missionCatalog, { planned: true });
  assert.deepEqual(base.warnings, []);
  assert.equal(base.total, 2186);

  const perScene = storySceneXP(record, { lookup: missionCatalog });
  assert.equal(perScene.total, 2186);
  assert.deepEqual(
    perScene.scenes.map(s => s.xp),
    [191, 257, 549, 564, 625]
  );
  assert.ok(perScene.scenes.every(s => s.xp <= 750));

  // Mission summary figures reconcile.
  const sumGroup = name => base.rows.filter(r => r.group === name).reduce((s, r) => s + r.xp, 0);
  const figures = {
    baseXP: base.total,
    perStoryScene: Math.round(base.total / 5),
    objectives: { xp: sumGroup("Objectives") },
    antagonists: { xp: sumGroup("Antagonists") },
    complications: {
      count: base.rows.filter(r => r.group === "Complications" || r.group === "Mission bundle").length,
      xp: sumGroup("Complications") + sumGroup("Mission bundle")
    }
  };
  assert.equal(figures.objectives.xp, 550);
  assert.equal(figures.antagonists.xp, 1464);
  assert.equal(figures.complications.xp, 172);
  assert.equal(figures.objectives.xp + figures.antagonists.xp + figures.complications.xp, 2186);
  const summary = missionSummaryView(record, { isGM: true, figures, readinessNotes: 0 });
  assert.ok(summary);

  // Prep sections show bundle, 5 Common Items, Time limit, and all complications.
  const sections = prepSections({
    record,
    missionId: journal._id,
    xpRows: base.rows,
    lookup: missionCatalog
  });
  const compNames = sections.complications.rows.map(r => r.name);
  assert.ok(compNames.some(n => n.includes("Cover identity")));
  assert.ok(compNames.some(n => n.includes("5 Common Items")));
  assert.ok(compNames.includes("Time limit"));

  // Play view Intel Phase briefing + 2 handouts fits in <= 3 rows with 0 overflow.
  const activeRecord = structuredClone(record);
  activeRecord.state = "active";
  activeRecord.active = true;
  activeRecord.ended = false;
  activeRecord.storyScenes.gwIntel0.played = { session: 1, at: Date.now(), order: 0, counted: false, rows: {} };
  const panel = playPanel(activeRecord, {
    sceneState: { storySceneId: "gwIntel0" },
    handouts: [
      { id: "OInlIO8ArOg2IGl2", name: "Briefing", empty: false, shown: true },
      { id: "GwPageAgentNot01", name: "Agent Briefing Notes", empty: false, shown: false },
      { id: "GwPageDossier002", name: "Harbor District Dossier & Contact Protocol", empty: false, shown: false }
    ]
  });
  assert.equal(panel.intel.handouts.length, 3);
  assert.equal(panel.intel.more, null);
});

test("Glass Wake mission journal round-trips through buildMissionExport, prepareMissionImport and duplicatePlan with remapped internal UUIDs", () => {
  const journal = adventure.journal.find(entry => entry.flags.spycraft2.glassWake === "mission");
  const source = { ...structuredClone(journal), id: journal._id };
  let seq = 0;
  const newId = () => `NewIdRemap${String(++seq).padStart(6, "0")}`;

  // Export & import round-trip.
  const exported = buildMissionExport(source, { includeState: false });
  const prepared = prepareMissionImport(exported, { existingCodes: ["GW"], newId });
  assert.equal(prepared.pages.length, 9);
  const importedPageIds = new Set(prepared.pages.map(p => p._id));
  const importedScenes = Object.values(prepared.record.storyScenes);
  assert.equal(importedScenes.length, 6);
  for (const scene of importedScenes) {
    assert.ok(scene.notesPageId && importedPageIds.has(scene.notesPageId), scene.notesPageId);
  }
  assert.equal(prepared.record.storyScenes.gwIntel0.handouts.length, 2);
  for (const uuid of prepared.record.storyScenes.gwIntel0.handouts) {
    assert.ok(uuid.startsWith(`JournalEntry.${prepared.journalId}.JournalEntryPage.`), uuid);
    assert.ok(importedPageIds.has(uuid.split(".")[3]), uuid);
  }

  // duplicatePlan round-trip.
  const dup = duplicatePlan(
    { id: journal._id, entry: structuredClone(journal), record: structuredClone(journal.flags.spycraft2.mission) },
    { missions: [{ id: journal._id, record: journal.flags.spycraft2.mission }], newId }
  );
  assert.equal(dup.data.pages.length, 9);
  const dupPageIds = new Set(dup.data.pages.map(p => p._id));
  const dupScenes = Object.values(dup.data.flags.spycraft2.mission.storyScenes);
  assert.equal(dupScenes.length, 6);
  for (const scene of dupScenes) {
    assert.ok(scene.notesPageId && dupPageIds.has(scene.notesPageId), scene.notesPageId);
  }
  assert.equal(dup.data.flags.spycraft2.mission.storyScenes.gwIntel0.handouts.length, 2);
  for (const uuid of dup.data.flags.spycraft2.mission.storyScenes.gwIntel0.handouts) {
    assert.ok(uuid.startsWith(`JournalEntry.${dup.data._id}.JournalEntryPage.`), uuid);
    assert.ok(dupPageIds.has(uuid.split(".")[3]), uuid);
  }
});

test("Glass Wake reimport via adventureImportPlan redirects all 5 scenes, map pins and Start Here links to the new mission copy", () => {
  const missionJournal = adventure.journal.find(entry => entry.flags.spycraft2.glassWake === "mission");
  const startHere = adventure.journal.find(entry => entry._id === "e1db80d320c386fb");
  const existingSceneIds = new Set(["a7cf8b3630930c39", "54fd38fb246121f4", "b996f7931629d99a"]);
  const lists = {
    toCreate: {
      Scene: adventure.scenes.filter(s => !existingSceneIds.has(s._id))
    },
    toUpdate: {
      JournalEntry: [missionJournal, startHere],
      Scene: adventure.scenes.filter(s => existingSceneIds.has(s._id))
    }
  };
  let seq = 0;
  const plan = adventureImportPlan(lists, { newId: () => `ReimpMission${String(++seq).padStart(4, "0")}` });
  const newMissionId = plan.toCreate.JournalEntry[0]._id;
  assert.equal(newMissionId, "ReimpMission0001");
  const allScenes = [...plan.toCreate.Scene, ...plan.toUpdate.Scene];
  assert.equal(allScenes.length, 5);
  for (const scene of allScenes) {
    assert.equal(scene.journal, newMissionId, scene.name);
    for (const note of scene.notes ?? []) {
      assert.equal(note.entryId, newMissionId, `${scene.name}/${note._id}`);
    }
  }
  const startHereContent = plan.toUpdate.JournalEntry[0].pages[0].text.content;
  assert.ok(startHereContent.includes(`@UUID[JournalEntry.${newMissionId}]{Operation Glass Wake}`));
  assert.ok(
    startHereContent.includes(`@UUID[JournalEntry.${newMissionId}.JournalEntryPage.GwPageGcNotes003]{GC notes}`)
  );
  assert.ok(!startHereContent.includes(`JournalEntry.${missionJournal._id}`));
});

function context({ current = defaultMission(), confirm = true, gm = true, journals = [] } = {}) {
  const calls = { writes: [], warnings: [], dialogs: 0, opens: 0, views: [] };
  let record = structuredClone(current);
  globalThis.game = {
    user: { isGM: gm },
    system: { id: "spycraft2" },
    actors: new Map(adventure.actors.map(a => [a._id, structuredClone({ ...a, id: a._id })])),
    settings: {
      get: (scope, key) => {
        assert.equal(scope, "spycraft2");
        assert.equal(key, "mission");
        return structuredClone(record);
      },
      set: async (scope, key, value) => {
        assert.equal(scope, "spycraft2");
        assert.equal(key, "mission");
        record = structuredClone(value);
        calls.writes.push(value);
      }
    },
    journal: Object.assign(journals, { get: id => journals.find(journal => journal.id === id) }),
    spycraft2: {
      gc: {
        open: async () => {
          calls.opens++;
          return { showView: async (view, options) => calls.views.push({ view, ...options }) };
        }
      }
    }
  };
  globalThis.ui = {
    notifications: { warn: m => calls.warnings.push(m), error: m => calls.warnings.push(m), info: () => {} }
  };
  globalThis.foundry = {
    applications: {
      api: {
        DialogV2: {
          confirm: async () => {
            calls.dialogs++;
            return typeof confirm === "function"
              ? confirm({
                  change: value => {
                    record = value;
                  }
                })
              : confirm;
          }
        }
      }
    }
  };
  return calls;
}

test("the macro opens Prep on the imported mission", async () => {
  const execute = new (Object.getPrototypeOf(async function () {}).constructor)(adventure.macros[0].command);
  const builtJournal = adventure.journal.find(entry => entry.flags.spycraft2.glassWake === "mission");
  const mission = { id: builtJournal._id, flags: structuredClone(builtJournal.flags) };
  let calls = context({ journals: [mission] });
  await execute();
  assert.deepEqual(calls.views, [{ view: "prep", missionId: data.missionJournal._id }]);
  assert.deepEqual(calls.writes, []);
  const filed = {
      id: data.missionJournal._id,
      flags: { spycraft2: { glassWake: "mission", mission: { state: "filed" } } }
    },
    planned = { id: "new", flags: { spycraft2: { glassWake: "mission", mission: { state: "planned" } } } };
  calls = context({ journals: [filed, planned] });
  await execute();
  assert.deepEqual(calls.views, [{ view: "prep", missionId: "new" }]);
  calls = context({ journals: [filed] });
  await execute();
  assert.deepEqual(calls.views, [{ view: "prep", missionId: data.missionJournal._id }]);
  calls = context();
  await execute();
  assert.equal(calls.opens, 0);
  assert.match(calls.warnings[0], /Import/);
  calls = context({ gm: false, journals: [mission] });
  await openGlassWakeMission({ missionJournalId: mission.id });
  assert.equal(calls.opens, 0);
});

test("a Glass Wake story scene that lists an unknown row or map stops the build", () => {
  for (const mutate of [
    d => d.missionJournal.storyScenes[2].objectives.push("missing"),
    d => d.missionJournal.storyScenes[2].objectives.push(d.mission.antagonists[0].id),
    d => d.missionJournal.storyScenes[3].maps.push("missing")
  ]) {
    const changed = structuredClone(data);
    mutate(changed);
    assert.throws(() => buildGlassWake(changed, built.packs, { stats, extraScenes }), /Glass Wake/);
  }
});
