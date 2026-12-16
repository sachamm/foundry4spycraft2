import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { buildPacks, ROOT } from "./lib/pack-docs.mjs";
import { buildGlassWake } from "./lib/glass-wake.mjs";
import { configureGlassWakeMission, openGlassWakeMission } from "./lib/glass-wake-setup.mjs";
import { checkedMissionRecord, missionState } from "../module/apps/gc/missions/record.mjs";
import { defaultMission } from "../module/rules/gc/mission.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { computeNpcProfile } from "../module/rules/npcs.mjs";
import { SPYCRAFT } from "../module/config.mjs";

const built = buildPacks(),
  adventure = built.packs["glass-wake"].docs[0],
  data = JSON.parse(readFileSync(new URL("../src/data/glass-wake.json", import.meta.url))),
  stats = adventure._stats;
const setup = {
  mission: data.mission,
  emptyMission: defaultMission(),
  participants: adventure.actors.map(a => ({ id: a._id, key: a.flags.spycraft2.glassWake, type: a.type }))
};

test("Glass Wake has portable document links, private GM notes and fully linked staged encounters", () => {
  assert.equal(adventure._id, "76167ee4038d3ebd");
  assert.equal(adventure.actors.length, 9);
  assert.equal(adventure.scenes.length, 3);
  assert.equal(adventure.journal.length, 3);
  assert.equal(adventure.journal.flatMap(j => j.pages).length, 4);
  assert.deepEqual(
    adventure.scenes.map(s => s.tokens.length),
    [5, 5, 6]
  );
  assert.equal(
    adventure.scenes.reduce((n, s) => n + s.walls.length, 0),
    80
  );
  assert.equal(
    adventure.scenes.reduce((n, s) => n + s.lights.length, 0),
    26
  );
  assert.equal(
    adventure.scenes.reduce((n, s) => n + (s.notes?.length ?? 0), 0),
    7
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
  for (const scene of adventure.scenes) {
    assert.equal(scene.active, false);
    assert.ok(
      roots
        .get("JournalEntry")
        .get(scene.journal)
        .pages.some(p => p._id === scene.journalEntryPage)
    );
    for (const note of scene.notes ?? []) {
      assert.deepEqual(note.levels, [scene.initialLevel]);
    }
    for (const token of scene.tokens) {
      assert.ok(roots.get("Actor").has(token.actorId));
      assert.equal(token.level, scene.initialLevel);
      assert.equal(token.delta, undefined);
      if (token.name.startsWith("Meridian Watch")) assert.equal(token.actorLink, false);
      // An agent's token is the agent itself, so changes made through it reach the character in the Actors list.
      if (roots.get("Actor").get(token.actorId).type === "agent") assert.equal(token.actorLink, true);
    }
  }
  assert.equal(adventure.journal[0].ownership.default, 0);
  assert.equal(adventure.journal[1].ownership.default, 2);
  const serialized = JSON.stringify(adventure);
  assert.doesNotMatch(serialized, /worlds\/|C:\\|operation-glass-wake\.|Prepared State and Rehearsal/);
  assert.deepEqual(adventure.combats, []);
  for (const [, uuid] of serialized.matchAll(/@UUID\[([^\]]+)\]/g)) {
    if (uuid.startsWith("Compendium.")) continue;
    const [type, id] = uuid.split(".");
    assert.ok(roots.get(type)?.has(id), uuid);
  }
  for (const path of new Set(serialized.match(/systems\/spycraft2\/[^"<>\s]+\.(?:webp|png|svg|jpg)/g)))
    assert.ok(existsSync(`${ROOT}/${path.replace("systems/spycraft2/", "")}`), path);
  assert.doesNotMatch(
    adventure.journal[1].pages[0].text.content,
    /Vespera Maritime|North Lantern|Batch GL-09|Milo moved it/
  );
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
  const leilaToken = adventure.scenes[0].tokens.find(t => t.name.startsWith("Leila Sayegh"));
  assert.equal(leilaToken.disposition, 0);
  const mainDoor = adventure.scenes[0].walls.find(w => w._id === "85f781d3ea26c07c");
  assert.equal(mainDoor.ds, 1);
  const milo = adventure.actors.find(a => a.flags.spycraft2.glassWake === "milo");
  assert.equal(
    milo.items.some(i => i.type === "weapon" && i.system.equipped),
    false
  );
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
  const changed = buildGlassWake(data, packs, { stats }).docs[0];
  const watch = changed.actors.find(a => a.flags.spycraft2.glassWake === "watch");
  assert.equal(watch.system.npcProfile.grades.attack, guard.system.npcProfile.grades.attack);
  assert.equal(watch.items[0].system.description, "Updated catalog equipment");
  assert.deepEqual(packs, before);
  // The embedded mission plan is priced from the updated NPC, rather than the saved scenario's old XP.
  assert.match(changed.macros[0].command, /"xp":50/);
});

test("Glass Wake rejects missing actor, scene and mission bindings during the build", () => {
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
    }
  ]) {
    const changed = structuredClone(data);
    mutate(changed);
    assert.throws(() => buildGlassWake(changed, built.packs, { stats }), /Glass Wake/);
  }
});

function context({ current = defaultMission(), confirm = true, gm = true, next = false, journals = [] } = {}) {
  const calls = { writes: [], warnings: [], dialogs: 0, opens: 0, views: [] };
  let record = structuredClone(current);
  globalThis.game = {
    user: { isGM: gm },
    system: { id: "spycraft2" },
    actors: new Map(adventure.actors.map(a => [a._id, structuredClone({ ...a, id: a._id })])),
    settings: {
      get: (scope, key) => {
        assert.equal(scope, "spycraft2");
        if (key === "missionsNext") return next;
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

test("the serialized GM macro creates only an inactive mission after confirmation and refuses a second setup", async () => {
  const calls = context();
  const execute = new (Object.getPrototypeOf(async function () {}).constructor)(adventure.macros[0].command);
  await execute();
  assert.equal(calls.writes.length, 1);
  assert.equal(calls.writes[0].active, false);
  assert.equal(calls.writes[0].caliber, 2);
  assert.deepEqual(calls.writes[0].team, setup.mission.team);
  assert.equal(calls.opens, 1);
  await execute();
  assert.equal(calls.writes.length, 1);
  assert.equal(calls.dialogs, 1);
  assert.match(calls.warnings.at(-1), /will not replace/);
});

test("setup preserves named, active, unnamed edited and unknown future mission state", async () => {
  for (const patch of [
    { name: "Campaign" },
    { active: true },
    { notes: "Unfinished prep" },
    { team: ["another"] },
    { caliber: 3 },
    { futureField: true }
  ]) {
    const calls = context({ current: { ...defaultMission(), ...patch } });
    await configureGlassWakeMission(setup);
    assert.deepEqual(calls.writes, []);
    assert.equal(calls.dialogs, 0);
  }
});

test("setup cancellation, player invocation and partial imports do not write or change resources", async () => {
  let calls = context({ confirm: false });
  await configureGlassWakeMission(setup);
  assert.deepEqual(calls.writes, []);
  calls = context({ gm: false });
  await configureGlassWakeMission(setup);
  assert.equal(calls.dialogs, 0);
  assert.deepEqual(calls.writes, []);
  for (const remove of [
    a => game.actors.delete(a.id),
    a => {
      game.actors.get(a.id).flags.spycraft2.glassWake = "another";
    }
  ]) {
    calls = context();
    remove(setup.participants[0]);
    await configureGlassWakeMission(setup);
    assert.equal(calls.dialogs, 0);
    assert.deepEqual(calls.writes, []);
  }
});

test("setup rechecks the mission and imported actors after the confirmation dialog", async () => {
  for (const confirm of [
    ({ change }) => {
      change({ ...defaultMission(), notes: "Another GM edited this" });
      return true;
    },
    () => {
      game.actors.clear();
      return true;
    }
  ]) {
    const calls = context({ confirm });
    await configureGlassWakeMission(setup);
    assert.deepEqual(calls.writes, []);
    assert.equal(calls.opens, 0);
    assert.match(calls.warnings[0], /changed/);
  }
});

test("the adventure brings the mission as a Planned mission journal, its story scenes on the three maps", () => {
  const journal = adventure.journal.find(entry => entry.flags.spycraft2.glassWake === "mission"),
    record = journal.flags.spycraft2.mission;
  assert.equal(journal._id, data.missionJournal._id);
  assert.deepEqual(checkedMissionRecord(record).problems, []);
  assert.equal(missionState(record), "planned");
  assert.equal(record.name, data.mission.name);
  assert.deepEqual(record.team, data.mission.team);
  assert.equal(record.mapsFolderId, adventure.folders.find(folder => folder.name === "Glass Wake — Encounters")._id);
  assert.equal(record.keepFolder, true);
  const scenes = Object.values(record.storyScenes).sort((a, b) => a.sort - b.sort);
  assert.deepEqual(
    scenes.map(scene => scene.kind),
    ["intel", "standard", "standard", "dramatic"]
  );
  assert.deepEqual(
    scenes.slice(1).map(scene => scene.maps),
    adventure.scenes.map(scene => [scene._id])
  );
  assert.equal(scenes[0].notesPageId, journal.pages[0]._id);
  // Every listed row is one of the mission's, priced as the build prices it.
  const keys = new Set([...record.objectives, ...record.antagonists].map(row => row.id));
  for (const scene of scenes)
    for (const key of [...scene.objectives, ...scene.antagonists.map(listing => listing.key)]) assert.ok(keys.has(key));
  assert.equal(record.antagonists.find(row => row.id === "BC45lnAmcy2bcaNA").xp, 49);
  assert.equal(adventure.macros[0].name, "Open Glass Wake in Prep");
});

test("the macro opens Prep on the imported mission once the new console is on", async () => {
  const execute = new (Object.getPrototypeOf(async function () {}).constructor)(adventure.macros[0].command);
  // The journal as the adventure builds it, so the macro reads the record's real fields.
  const built = adventure.journal.find(entry => entry.flags.spycraft2.glassWake === "mission");
  const mission = { id: built._id, flags: structuredClone(built.flags) };
  let calls = context({ next: true, journals: [mission] });
  await execute();
  assert.deepEqual(calls.views, [{ view: "prep", missionId: data.missionJournal._id }]);
  assert.deepEqual(calls.writes, []);
  // Imported again after the first was played, the new copy has a new id; the Planned one is opened.
  const filed = {
      id: data.missionJournal._id,
      flags: { spycraft2: { glassWake: "mission", mission: { state: "filed" } } }
    },
    planned = { id: "new", flags: { spycraft2: { glassWake: "mission", mission: { state: "planned" } } } };
  calls = context({ next: true, journals: [filed, planned] });
  await execute();
  assert.deepEqual(calls.views, [{ view: "prep", missionId: "new" }]);
  // With no Planned copy left, the adventure's own journal is opened.
  calls = context({ next: true, journals: [filed] });
  await execute();
  assert.deepEqual(calls.views, [{ view: "prep", missionId: data.missionJournal._id }]);
  calls = context({ next: true });
  await execute();
  assert.equal(calls.opens, 0);
  assert.match(calls.warnings[0], /Import/);
  calls = context({ next: true, gm: false, journals: [mission] });
  await openGlassWakeMission({ missionJournalId: mission.id }, () => assert.fail("no setup for a player"));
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
    assert.throws(() => buildGlassWake(changed, built.packs, { stats }), /Glass Wake/);
  }
});
