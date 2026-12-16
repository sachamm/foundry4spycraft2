import test from "node:test";
import assert from "node:assert/strict";
import { defaultMissionRecord, defaultStoryScene, stateFields } from "../module/apps/gc/missions/record.mjs";
import {
  FILED_MAPS_FLAG,
  MAPS_ROOT_FLAG,
  SHARED_MAPS_FLAG,
  filingMoves,
  folderDepth,
  folderHeight,
  linkChange,
  linkChoices,
  mapBadges,
  mapUses,
  mapsFolderPlace,
  mapsFolderRename,
  mapsIn,
  missionsUsingActor,
  missionsUsingMap,
  sceneMenu,
  storySceneLabels,
  unfileMapsPlan,
  inFiledMaps,
  duplicateMapsFolders,
  unfiledParent,
  unlistedMapsOf
} from "../module/apps/gc/missions/maps-core.mjs";

/* Missions and maps (plan 4.4, 4.5): pure rules over a plain snapshot of the world. */

const storyScene = (sort, title, kind, maps, more = {}) => ({ ...defaultStoryScene(kind), sort, title, maps, ...more });
const mission = (id, name, state, more = {}) => ({
  id,
  name,
  record: { ...defaultMissionRecord(), ...stateFields(state), name, ...more }
});
const flag = key => ({ spycraft2: { [key]: true } });
const folder = (id, name, parentId = null, flags = {}) => ({ id, name, parentId, flags });
const scene = (id, name, folderId = null) => ({ id, name, folderId });

/** Cold Lantern in play at its Cellar; Paper Moon and Salt Line planned; Gannet filed. */
function sampleWorld() {
  return {
    missions: [
      mission("pm", "Paper Moon", "planned", {
        order: 2,
        code: "PM",
        mapsFolderId: "fPM",
        storyScenes: {
          i: storyScene(0, "", "intel", ["office"]),
          a: storyScene(1, "Embassy reception", "standard", ["embassy", "cellar"])
        }
      }),
      mission("cl", "Cold Lantern", "active", {
        order: 1,
        code: "CL",
        mapsFolderId: "fCL",
        antagonists: [{ id: "row1", uuid: "Actor.guard", name: "Dock guard" }],
        storyScenes: {
          i: storyScene(0, "", "intel", ["office"]),
          a: storyScene(1, "Docks", "standard", ["docks"], { antagonists: [{ key: "row1", place: true }] }),
          b: storyScene(2, "Roof", "standard", ["roof", "cellar"]),
          c: storyScene(3, "Cellar", "dramatic", ["cellar"]),
          x: storyScene(4, "Chase", "standard", ["docks"], { extra: true })
        }
      }),
      mission("sl", "Salt Line", "planned", { order: 3, code: "", storyScenes: {} }),
      mission("gn", "Gannet", "filed", {
        order: 0,
        code: "GN",
        mapsFolderId: "fGN",
        antagonists: [{ id: "g1", uuid: "Actor.guard", name: "Dock guard" }],
        storyScenes: { a: storyScene(1, "Harbour", "standard", ["docks", "harbour"]) }
      })
    ],
    inPlayId: "cl",
    storySceneId: "c",
    folders: [
      folder("root", "Missions", null, flag(MAPS_ROOT_FLAG)),
      folder("fPM", "Paper Moon", "root"),
      folder("fCL", "Cold Lantern", "root"),
      folder("fCLsub", "Interiors", "fCL"),
      folder("fGN", "Gannet", "root")
    ],
    scenes: [
      scene("office", "Control's office", "fCL"),
      scene("docks", "Docks", "fCL"),
      scene("roof", "Roof", "fCLsub"),
      scene("cellar", "Cellar", "fCLsub"),
      scene("spare", "Old mill", "fCLsub"),
      scene("embassy", "Embassy", "fPM"),
      scene("harbour", "Harbour", "fGN"),
      scene("loose", "Somewhere else", null)
    ],
    seasons: { s1: { name: "Season 1", introMapId: "office" } },
    maxDepth: 4
  };
}

test("story scenes are numbered in plan order; the Intel Phase and extras have no number", () => {
  const labels = storySceneLabels(sampleWorld().missions[1].record);
  assert.deepEqual(Object.fromEntries(Object.entries(labels).map(([id, label]) => [id, [label.short, label.long]])), {
    i: ["Intel", "Intel Phase"],
    a: ["1", "Docks (1)"],
    b: ["2", "Roof (2)"],
    c: ["3", "Cellar (3)"],
    x: ["extra", "Extra: Chase"]
  });
  assert.equal(labels.c.dramatic, true);
  assert.equal(storySceneLabels({ storyScenes: { a: storyScene(1, "", "standard", []) } }).a.long, "Untitled (1)");
});

test("uses list the mission in play first and mark the main map being played", () => {
  const uses = mapUses(sampleWorld());
  assert.deepEqual(
    uses.cellar.map(use => [use.missionId, use.storySceneId, use.main, use.now]),
    [
      ["cl", "b", false, false],
      ["cl", "c", true, true],
      ["pm", "a", false, false]
    ]
  );
  assert.deepEqual(
    uses.docks.map(use => [use.missionId, use.state]),
    [
      ["cl", "active"],
      ["cl", "active"],
      ["gn", "filed"]
    ]
  );
  // An Ended mission is in play but plays no story scene.
  const ended = sampleWorld();
  Object.assign(ended.missions[1].record, stateFields("ended"));
  assert.equal(
    mapUses(ended).cellar.some(use => use.now),
    false
  );
});

test("badges: now, code and number, Intel once, the code alone for an unlisted map, the rest collapsed", () => {
  const badges = mapBadges(sampleWorld());
  const texts = id => badges[id]?.badges.map(badge => badge.text);
  assert.deepEqual(texts("cellar"), ["now", "CL 2", "+2"]);
  assert.deepEqual(badges.cellar.lines, [
    "Cold Lantern: Roof (2)",
    "Cold Lantern: Cellar (3), dramatic",
    "Paper Moon: Embassy reception (1)"
  ]);
  assert.deepEqual(texts("office"), ["Intel"], "two missions' Intel Phases share one badge");
  assert.equal(badges.office.lines.length, 2);
  assert.deepEqual(texts("docks"), ["CL 1", "CL extra"]);
  assert.equal(badges.docks.lines.at(-1), "and 1 filed mission");
  assert.deepEqual(
    badges.spare.badges,
    [{ text: "CL", kind: "folder" }],
    "an unlisted map in a maps folder shows the code alone"
  );
  assert.deepEqual(badges.spare.lines, ["In Cold Lantern's maps folder, not in a story scene"]);
  assert.equal(badges.harbour, undefined, "a filed mission alone gives no badge");
  assert.equal(badges.loose, undefined);
  assert.deepEqual(texts("embassy"), ["PM 1"]);
});

test("badges: a mission without a code shows the story scene alone, and no badge for its unlisted maps", () => {
  const world = sampleWorld();
  world.missions[2].record.mapsFolderId = "fSL";
  world.missions[2].record.storyScenes = { a: storyScene(1, "Pier", "standard", ["loose"]) };
  world.folders.push(folder("fSL", "Salt Line", "root"));
  world.scenes.push(scene("slx", "Unused", "fSL"));
  const badges = mapBadges(world);
  assert.deepEqual(
    badges.loose.badges.map(badge => badge.text),
    ["1"]
  );
  assert.equal(badges.slx, undefined);
  // Two missions without codes at their first story scene are two badges, not one.
  world.missions[0].record.code = "";
  world.missions[0].record.storyScenes.a.maps = ["loose"];
  world.missions[1].record.code = "";
  world.missions[1].record.storyScenes.a.maps = ["loose"];
  assert.deepEqual(
    mapBadges(world).loose.badges.map(badge => badge.text),
    ["1", "1", "+1"]
  );
});

test("unlisted maps are those in the maps folder, sub-folders included, that no story scene lists", () => {
  const world = sampleWorld();
  assert.deepEqual(unlistedMapsOf(world, "cl"), [{ id: "spare", name: "Old mill" }]);
  assert.deepEqual(unlistedMapsOf(world, "pm"), []);
  assert.deepEqual(unlistedMapsOf(world, "sl"), [], "no maps folder");
  assert.deepEqual(
    mapsIn(world, "fCL").map(entry => entry.id),
    ["cellar", "office", "docks", "spare", "roof"]
  );
});

test("the map menu offers link, each unlink, go to and who uses it", () => {
  const world = sampleWorld();
  const cellar = sceneMenu(world, "cellar");
  assert.equal(cellar.link, true);
  assert.deepEqual(
    cellar.unlinks.map(entry => entry.label),
    [
      "Unlink from Cold Lantern: Roof (2)",
      "Unlink from Cold Lantern: Cellar (3)",
      "Unlink from Paper Moon: Embassy reception (1)"
    ]
  );
  assert.deepEqual(
    cellar.goTo.map(entry => entry.label),
    ["Go to Roof (2) here…"],
    "not the story scene being played, and only the mission in play"
  );
  assert.equal(cellar.goTo[0].missionId, "cl", "the entry names its mission: story scene ids repeat across missions");
  const harbour = sceneMenu(world, "harbour");
  assert.deepEqual([harbour.unlinks, harbour.goTo, harbour.using], [[], [], true]);
  assert.equal(sceneMenu(world, "loose").using, false);
  assert.equal(sceneMenu({ ...world, seasons: { s1: { name: "S", introMapId: "loose" } } }, "loose").using, true);
  const filedOnly = { ...world, missions: [world.missions[3]], inPlayId: null };
  assert.equal(sceneMenu(filedOnly, "docks").link, false);
  // An Ended mission offers no "Go to".
  Object.assign(world.missions[1].record, stateFields("ended"));
  assert.deepEqual(sceneMenu(world, "cellar").goTo, []);
});

test("who uses a map names every mission, filed included, and a season's Intel Phase map", () => {
  const world = sampleWorld();
  assert.deepEqual(
    missionsUsingMap(world, "docks").map(entry => entry.line),
    ["Cold Lantern (in play): Docks (1), Extra: Chase", "Gannet (filed): Harbour (1)"]
  );
  assert.deepEqual(
    missionsUsingMap(world, "office").map(entry => entry.line),
    ["Cold Lantern (in play): Intel Phase", "Paper Moon (planned): Intel Phase", "Season 1: its Intel Phase map"]
  );
  assert.deepEqual(
    missionsUsingActor(world, "Actor.guard").map(entry => entry.line),
    ["Gannet (filed)", "Cold Lantern (in play): Docks (1)"]
  );
  assert.deepEqual(missionsUsingActor(world, "Actor.nobody"), []);
  // A row recorded from an unlinked token names the token in `uuid` and the world NPC in `typeKey`.
  world.missions[0].record.antagonists.push({ key: "tok", uuid: "Scene.s.Token.t.Actor.a", typeKey: "Actor.thug" });
  assert.equal(missionsUsingActor(world, "Actor.thug").length, 1);
});

test("link choices list missions in play and Planned with their story scenes", () => {
  const choices = linkChoices(sampleWorld(), "cellar");
  assert.deepEqual(
    choices.map(entry => entry.name),
    ["Cold Lantern", "Paper Moon"],
    "in play first; a mission with no story scene and a filed one are left out"
  );
  assert.deepEqual(
    choices[0].storyScenes.map(entry => [entry.label, entry.linked]),
    [
      ["Intel Phase", false],
      ["Docks (1)", false],
      ["Roof (2)", true],
      ["Cellar (3)", true],
      ["Extra: Chase", false]
    ]
  );
});

test("linking appends a map once; unlinking removes it; nothing else in the record changes", () => {
  const record = sampleWorld().missions[1].record;
  const linked = linkChange(record, { storySceneId: "a", sceneId: "roof" });
  assert.deepEqual(Object.keys(linked), ["storyScenes"]);
  assert.deepEqual(linked.storyScenes.a.maps, ["docks", "roof"]);
  assert.equal(linked.storyScenes.b, record.storyScenes.b);
  assert.equal(linkChange(record, { storySceneId: "a", sceneId: "docks" }), null);
  assert.deepEqual(linkChange(record, { storySceneId: "b", sceneId: "roof", linked: false }).storyScenes.b.maps, [
    "cellar"
  ]);
  assert.equal(linkChange(record, { storySceneId: "a", sceneId: "roof", linked: false }), null);
  assert.equal(linkChange(record, { storySceneId: "gone", sceneId: "roof" }), null);
});

test("a maps folder goes in Missions, made first when absent, or at the top level when Missions sits too deep", () => {
  const world = sampleWorld();
  assert.deepEqual(mapsFolderPlace(world), { rootId: "root", createRoot: false, topLevel: false, note: null });
  assert.deepEqual(mapsFolderPlace({ ...world, folders: [] }), {
    rootId: null,
    createRoot: true,
    topLevel: false,
    note: null
  });
  const deep = {
    ...world,
    folders: [
      folder("a", "A"),
      folder("b", "B", "a"),
      folder("c", "C", "b"),
      folder("root", "Missions", "c", flag(MAPS_ROOT_FLAG))
    ]
  };
  const place = mapsFolderPlace(deep);
  assert.equal(place.topLevel, true);
  assert.match(place.note, /4 deep at most/);
  assert.equal(folderDepth(world, "fCLsub"), 3);
  assert.equal(folderHeight(world, "fCL"), 2);
  assert.equal(folderHeight(world, "fPM"), 1);
});

test("filing moves the maps folder into Filed, and maps others still use to Shared maps first", () => {
  const world = sampleWorld();
  const plan = filingMoves(world, "cl");
  assert.equal(plan.offered, true);
  assert.equal(plan.ticked, true);
  assert.equal(plan.folderId, "fCL");
  assert.deepEqual(plan.lines, [
    "Cellar moves to Shared maps: Paper Moon uses it.",
    "Control's office moves to Shared maps: Paper Moon uses it."
  ]);
  assert.deepEqual(
    plan.shared.map(entry => entry.sceneId),
    ["cellar", "office"]
  );
  // A season's Intel Phase map moves out too, even when no other mission lists it.
  world.missions[0].record.storyScenes.i.maps = [];
  assert.deepEqual(filingMoves(world, "cl").lines, [
    "Cellar moves to Shared maps: Paper Moon uses it.",
    "Control's office moves to Shared maps: it is Season 1's Intel Phase map."
  ]);
  // A filed mission's use keeps nothing out of Filed.
  assert.deepEqual(filingMoves(world, "pm").lines, []);
});

test("filing: not offered without a folder or once in Filed; unticked with the reason when it cannot move", () => {
  const world = sampleWorld();
  assert.equal(filingMoves(world, "sl").offered, false);
  assert.equal(filingMoves(world, "nobody").offered, false);
  world.missions[2].record.mapsFolderId = "gone";
  assert.equal(filingMoves(world, "sl").offered, false, "the folder was deleted");

  const filed = sampleWorld();
  filed.folders.push(folder("filed", "Filed", "root", flag(FILED_MAPS_FLAG)));
  filed.folders.find(entry => entry.id === "fGN").parentId = "filed";
  assert.equal(filingMoves(filed, "gn").offered, false, "already in Filed");

  const twoOwners = sampleWorld();
  twoOwners.missions[0].record.mapsFolderId = "fCL";
  const held = filingMoves(twoOwners, "cl");
  assert.deepEqual([held.offered, held.ticked], [true, false]);
  assert.equal(held.reason, "Paper Moon keeps its maps in this folder too.");

  const nested = sampleWorld();
  nested.missions[0].record.mapsFolderId = "fCLsub";
  const inner = filingMoves(nested, "cl");
  assert.deepEqual([inner.offered, inner.ticked], [true, false]);
  assert.equal(inner.reason, "Paper Moon keeps its maps in a folder inside this one.");

  // Missions, Shared maps and Filed themselves, or a folder that holds one of them, are never filed.
  for (const reserved of ["root", "shared", "outer"]) {
    const odd = sampleWorld();
    odd.folders.push(folder("shared", "Shared maps", "root", flag(SHARED_MAPS_FLAG)));
    odd.folders.push(folder("outer", "Everything"));
    odd.folders.find(entry => entry.id === "root").parentId = "outer";
    odd.missions[1].record.mapsFolderId = reserved;
    assert.equal(filingMoves(odd, "cl").offered, false, reserved);
  }

  // Missions (1) > Filed (2) > Cold Lantern (3) > Interiors (4) fits a limit of 4; one more level does not.
  assert.equal(filingMoves(sampleWorld(), "cl").ticked, true);
  const tall = sampleWorld();
  tall.folders.push(folder("deeper", "Rooms", "fCLsub"));
  const refused = filingMoves(tall, "cl");
  assert.deepEqual([refused.offered, refused.ticked], [true, false]);
  assert.match(refused.reason, /4 deep at most/);
  assert.deepEqual(refused.lines, []);
});

test("a copy of a filed mission may take its maps folder out of Filed when nobody else owns it", () => {
  const world = sampleWorld();
  assert.equal(unfileMapsPlan(world, "gn").offered, false, "not in Filed");
  world.folders.push(folder("filed", "Filed", "root", flag(FILED_MAPS_FLAG)));
  world.folders.push(folder("shared", "Shared maps", "root", flag(SHARED_MAPS_FLAG)));
  world.folders.find(entry => entry.id === "fGN").parentId = "filed";
  const plan = unfileMapsPlan(world, "gn");
  assert.deepEqual([plan.offered, plan.ticked, plan.folderId], [true, true, "fGN"]);
  assert.equal(plan.label, "Move Gannet's maps folder out of Filed for the copy (Gannet keeps its map links)");
  world.missions[2].record.mapsFolderId = "fGN";
  assert.equal(unfileMapsPlan(world, "gn").ticked, false, "a planned mission already owns it");
  // A Planned mission whose folder sits in Filed still uses it: Duplicate does not offer to take it away.
  world.missions[2].record.mapsFolderId = "fPM2";
  world.missions[0].record.mapsFolderId = "fGN";
  assert.equal(unfileMapsPlan(world, "pm").offered, false, "only a filed mission is asked about");
});

test("renaming a mission offers the folder's rename only while the folder has the old name", () => {
  const world = sampleWorld();
  assert.deepEqual(mapsFolderRename(world, "pm", "Paper Moon", "Paper Sun"), {
    folderId: "fPM",
    from: "Paper Moon",
    to: "Paper Sun"
  });
  assert.equal(mapsFolderRename(world, "pm", "Moon", "Paper Sun"), null, "the GC named the folder by hand");
  assert.equal(mapsFolderRename(world, "pm", "Paper Moon", "Paper Moon"), null);
  assert.equal(mapsFolderRename(world, "sl", "Salt Line", "Salt Road"), null, "no folder");
});

test("a folder coming out of Filed goes to Missions, or to the top level when Missions cannot take it", () => {
  const world = (folders, maxDepth = 4) => ({ folders, maxDepth, missions: [], scenes: [] });
  const root = folder("root", "Missions", null, flag(MAPS_ROOT_FLAG));
  const filed = folder("filed", "Filed", "root", flag(FILED_MAPS_FLAG));
  const mine = folder("mine", "Gannet", "filed");
  assert.equal(unfiledParent(world([root, filed, mine]), "mine"), "root");
  assert.equal(unfiledParent(world([filed, mine]), "mine"), null, "no Missions folder");
  // Missions two deep and a folder two high would end four deep: one too many when the limit is three.
  const deep = [folder("a", "A"), { ...root, parentId: "a" }, filed, mine, folder("sub", "Sub", "mine")];
  assert.equal(unfiledParent(world(deep, 3), "mine"), null);
  assert.equal(unfiledParent(world(deep, 4), "mine"), "root");
  // Missions sorted inside Filed, or inside the folder itself.
  const inside = [{ ...filed, parentId: null }, { ...root, parentId: "filed" }, mine];
  assert.equal(unfiledParent(world(inside), "mine"), null);
  assert.equal(
    unfiledParent(
      world([
        { ...root, parentId: "mine" },
        { ...mine, parentId: null }
      ]),
      "mine"
    ),
    null
  );
});

test("flagged folders made twice are found, the one every client reads is kept, and both count as Filed", () => {
  const world = sampleWorld();
  world.folders.push(
    folder("filedB", "Filed", "root", flag(FILED_MAPS_FLAG)),
    folder("filedA", "Filed", "root", flag(FILED_MAPS_FLAG)),
    folder("old", "Old job", "filedB")
  );
  assert.deepEqual(duplicateMapsFolders(world), [{ flag: FILED_MAPS_FLAG, keepId: "filedA", extraIds: ["filedB"] }]);
  assert.equal(inFiledMaps(world, "old"), true, "a folder in the second Filed is still filed until it is merged");
  world.folders.find(entry => entry.id === "fGN").parentId = "filedB";
  assert.equal(filingMoves(world, "gn").offered, false);
  assert.equal(unfileMapsPlan(world, "gn").offered, true);
});

test("a second flagged folder inside a maps folder keeps it out of File, and a missing id matches no season or NPC", () => {
  const world = sampleWorld();
  world.folders.push(
    folder("rootA", "Missions", null, flag(MAPS_ROOT_FLAG)),
    folder("rootZ", "Missions", "fPM", flag(MAPS_ROOT_FLAG))
  );
  assert.equal(filingMoves(world, "pm").offered, false);
  const seasonless = { ...world, seasons: { s1: { name: "S", introMapId: null } } };
  assert.equal(sceneMenu(seasonless, null).using, false);
  assert.deepEqual(missionsUsingMap(seasonless, null), []);
  assert.deepEqual(missionsUsingActor(world, null), []);
});

test("File keeps the folder out of Filed while Shared maps itself sits in Filed", () => {
  const world = sampleWorld();
  world.folders.push(
    folder("filed", "Filed", "root", flag(FILED_MAPS_FLAG)),
    folder("shared", "Shared maps", "filed", flag(SHARED_MAPS_FLAG))
  );
  const plan = filingMoves(world, "cl");
  if (plan.shared.length) {
    assert.equal(plan.ticked, false);
    assert.match(plan.reason, /Shared maps sits inside Filed/);
  }
  assert.ok(plan.shared.length > 0, "Cold Lantern has a map another mission uses");
});

test("Duplicate leaves the folder in Filed, unticked, when a live mission keeps its maps in a folder inside it", () => {
  const world = sampleWorld();
  world.folders.push(folder("filed", "Filed", "root", flag(FILED_MAPS_FLAG)), folder("inner", "Inner", "fGN"));
  world.folders.find(entry => entry.id === "fGN").parentId = "filed";
  world.missions[0].record.mapsFolderId = "inner";
  assert.deepEqual([unfileMapsPlan(world, "gn").offered, unfileMapsPlan(world, "gn").ticked], [true, false]);
});
