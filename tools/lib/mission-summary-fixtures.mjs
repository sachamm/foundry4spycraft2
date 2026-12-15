/**
 * Records and world facts for the Mission summary's tests (Node and layout), one per state the design draws
 * (6.12). Every name is invented.
 */
import { MISSION_PAGE_ID, MISSION_PAGE_TYPE } from "../../module/apps/gc/missions/summary-page/constants.mjs";

const page = (id, name, ownership, extra = {}) => ({
  id,
  uuid: `JournalEntry.j1.JournalEntryPage.${id}`,
  name,
  type: "text",
  ownership,
  ...extra
});
export const PAGES = [
  { ...page(MISSION_PAGE_ID, "Mission summary", { default: 0 }), type: MISSION_PAGE_TYPE },
  page("briefing", "Briefing", { default: 0 }),
  page("cipher", "The cipher room", { default: 0 }),
  page("photo", "Station photo", { default: 2 }, { type: "image" }),
  page("dossier", "Dossier", { default: 0, mara: 2 })
];
export const AFTER_ACTION = page("aar", "After-action notes", { default: 0 }, { afterAction: true, empty: true });

const NAMES = {
  "Actor.kestrel": "Kestrel",
  "Actor.gannet": "Gannet",
  "Actor.tinker": "Tinker",
  "Actor.kray": "Dr. Anselm Kray",
  "Scene.office": "Control's office",
  "Scene.reception": "Embassy reception hall",
  "Scene.basement": "Embassy basement",
  "Scene.border": "Border crossing at night",
  "JournalEntry.j1.JournalEntryPage.photo": "Station photo",
  "JournalEntry.j1.JournalEntryPage.dossier": "Dossier"
};

export function record(extra = {}) {
  return {
    schema: 7,
    state: "planned",
    code: "PM",
    name: "Paper Moon",
    caliber: 2,
    date: { year: 1962, month: 10, day: null, hour: null },
    team: ["kestrel", "gannet", "tinker"],
    objectives: [
      { id: "o1", name: "Photograph the cipher book", grade: 3, critical: true },
      { id: "o2", name: "Leave no trace", grade: 2, secondary: true },
      { id: "o3", name: "Meet the courier on the Linz train", grade: 1 },
      { id: "o4", name: "Cross the border before dawn", grade: 2 }
    ],
    antagonists: [
      { id: "a1", name: "Dr. Anselm Kray", uuid: "Actor.kray", full: true },
      { id: "a2", name: "Embassy guard", xp: 40 },
      { id: "a3", name: "Border patrol", xp: 60 }
    ],
    security: [{ id: "s1", name: "Alarm grid", xp: 200 }],
    otherComplications: [{ key: "c1", name: "Flooded cellar", xp: 100 }],
    qualities: [],
    timeLimit: true,
    storyScenes: {
      k0: {
        sort: 0,
        kind: "intel",
        maps: ["office"],
        notesPageId: "briefing",
        handouts: ["JournalEntry.j1.JournalEntryPage.photo", "JournalEntry.j1.JournalEntryPage.dossier"]
      },
      k1: {
        sort: 1,
        kind: "standard",
        title: "Embassy reception",
        maps: ["reception"],
        objectives: ["o2"],
        antagonists: [{ key: "a2" }]
      },
      k2: {
        sort: 2,
        kind: "dramatic",
        title: "The cipher room",
        maps: ["basement"],
        notesPageId: "cipher",
        objectives: ["o1"],
        antagonists: [{ key: "a1" }, { key: "a2", mayTurnUp: true }],
        complications: ["s1"]
      },
      k3: { sort: 3, kind: "standard", title: "Train to Linz", maps: [], objectives: ["o3"], antagonists: [] },
      k4: { sort: 4, kind: "standard", title: "Border crossing", maps: ["border"], antagonists: [{ key: "a3" }] }
    },
    ...extra
  };
}

export function world(extra = {}) {
  return {
    isGM: true,
    journal: { id: "j1", name: "Paper Moon", pages: PAGES },
    users: [
      { id: "mara", name: "Mara" },
      { id: "ana", name: "Ana", isGM: true }
    ],
    resolve: uuid => (NAMES[uuid] ? { name: NAMES[uuid] } : null),
    label: () => null,
    season: { name: "Vienna 1962-63" },
    planned: { position: 1, of: 3 },
    threatLevel: 3,
    figures: {
      baseXP: 1375,
      perStoryScene: 344,
      record: 1375,
      objectives: { xp: 375 },
      antagonists: { xp: 600 },
      complications: { count: 2, xp: 400 }
    },
    readinessNotes: 2,
    ...extra
  };
}

const playedScenes = (base, ids, rows = {}) => ({
  ...base,
  storyScenes: Object.fromEntries(
    Object.entries(base.storyScenes).map(([id, scene]) => [
      id,
      ids.includes(id)
        ? { ...scene, played: { order: ids.indexOf(id), ranDramatic: id === "k2", rows: rows[id] ?? {} } }
        : scene
    ])
  )
});

/** One [name, record, world] per state of 6.12, the two edge cases of the build plan among them. */
export function states() {
  const filed = playedScenes(
    record({
      state: "filed",
      threatLevel: 3,
      code: "CL",
      date: { year: 1962, month: 3 },
      endDate: { year: 1962, month: 3, day: 15 },
      objectives: record().objectives.map((row, index) => ({ ...row, complete: index !== 0 })),
      infractions: [{ id: "i1", actor: "gannet", name: "seen on camera", currency: "reputation", penalty: 2 }],
      settlementFigures: { baseXP: 1325 },
      settleWaived: { tinker: true },
      standingPaid: { kestrel: { reputation: 2 } },
      names: { "Actor|tinker": "Tinker (level 4)" }
    }),
    ["k0", "k1", "k2", "k3", "k4"],
    { k1: { o2: "done", a2: "faced" }, k2: { o1: "open", a1: "faced", s1: "bypassed" } }
  );
  const filedWorld = world({
    journal: { id: "j1", name: "Cold Lantern", pages: [...PAGES, AFTER_ACTION] },
    season: { name: "Season 1" },
    settled: ["kestrel"],
    copy: { uuid: "JournalEntry.j9", name: "Cold Lantern (CL2)" }
  });
  return [
    ["planned", record(), world()],
    [
      "planned, no story scene",
      record({ storyScenes: { k0: { sort: 0, kind: "intel", maps: [], handouts: [] } } }),
      world({ planned: { position: 2, of: 3 }, readinessNotes: 4 })
    ],
    ["active", playedScenes(record({ state: "active", threatLevel: 3 }), ["k0", "k1"]), world({ storySceneId: "k2" })],
    [
      "ended",
      playedScenes(record({ state: "ended", threatLevel: 3, endDate: { year: 1962, month: 11, day: 3 } }), [
        "k0",
        "k1",
        "k2",
        "k3",
        "k4"
      ]),
      world()
    ],
    ["filed", filed, filedWorld],
    [
      "filed, deleted agent",
      filed,
      { ...filedWorld, copy: null, resolve: uuid => (uuid === "Actor.tinker" ? null : filedWorld.resolve(uuid)) }
    ],
    [
      "older record",
      { state: "filed", legacy: true, name: "Glass Harbor", team: ["kestrel", "gannet"], date: null },
      world({
        journal: { id: "j2", name: "Glass Harbor", pages: [] },
        season: { name: "Season 1" },
        legacyPage: { uuid: "JournalEntry.j2.JournalEntryPage.rec", name: "Glass Harbor" }
      })
    ],
    [
      "damaged",
      { state: "planned", damaged: true, code: "QO", date: { year: 1983 }, caliber: 1, team: [] },
      world({ journal: { id: "j3", name: "Quiet Orchard", pages: [] }, season: { name: "Season 1" }, planned: null })
    ],
    ["deleted", record(), world({ journal: { id: "j1", name: "Paper Moon", deleted: true, pages: PAGES } })],
    [
      "compendium copy",
      record(),
      world({ journal: { id: "j1", name: "Paper Moon", inCompendium: true, pages: PAGES } })
    ],
    ["player", record(), world({ isGM: false })],
    ["not a mission", null, world()]
  ];
}
