import { computeNpcProfile, defaultNpcProfile } from "../../module/rules/npcs.mjs";
import { defaultMission } from "../../module/rules/gc/mission.mjs";
import { defaultMissionRecord, defaultStoryScene } from "../../module/apps/gc/missions/record.mjs";
import { configureGlassWakeMission, openGlassWakeMission } from "./glass-wake-setup.mjs";

/** Assemble original scenario content around the current sample actors and maps, never a saved world. */
export function buildGlassWake(data, packs, { stats }) {
  const materialize = doc => {
    const { embedded, ...source } = structuredClone(doc);
    return { ...source, ...embedded };
  };
  const folder = label => {
    const match = data.folders.find(f => f.name === `Glass Wake — ${label}`);
    if (!match) throw new Error(`Glass Wake: missing ${label} folder`);
    return match._id;
  };
  const actors = data.actors.map(spec => {
    let actor;
    if (spec.pack) {
      const source = packs[spec.pack]?.docs.find(
        doc =>
          (doc.flags?.spycraft2?.sampleAgent ??
            doc.flags?.spycraft2?.sampleNpc ??
            doc.flags?.spycraft2?.npcTemplate) === spec.source
      );
      if (!source) throw new Error(`Glass Wake: unknown ${spec.pack}/${spec.source}`);
      actor = JSON.parse(JSON.stringify(materialize(source)).replaceAll(source._id, spec._id));
    } else {
      actor = {
        type: "npc",
        img: spec.portrait ?? "icons/svg/mystery-man.svg",
        items: [],
        effects: [],
        system: {
          npcType: "standard",
          threatLevel: 1,
          followMission: true,
          abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(key => [key, { value: 10 }])),
          vitality: { value: 0 },
          wounds: { value: 0 },
          npcProfile: {
            ...defaultNpcProfile(),
            enabled: true,
            skills: [{ key: "notice", grade: 1 }],
            equipment: { weapons: [], gear: [], vehicles: [] }
          }
        },
        prototypeToken: {
          actorLink: spec.actorLink ?? true,
          disposition: spec.disposition ?? 0,
          texture: { src: spec.token ?? spec.portrait ?? "icons/svg/mystery-man.svg" }
        }
      };
    }
    actor._id = spec._id;
    actor.name = spec.name;
    if (spec.portrait) actor.img = spec.portrait;
    if (spec.token) actor.prototypeToken.texture = { ...actor.prototypeToken.texture, src: spec.token };
    if (spec.disposition !== undefined) actor.prototypeToken.disposition = spec.disposition;
    if (spec.actorLink !== undefined) actor.prototypeToken.actorLink = spec.actorLink;
    if (spec.stowWeapons) {
      for (const item of actor.items ?? []) {
        if (item.type === "weapon") {
          item.system.equipped = false;
          item.system.useHands = 0;
        }
      }
    }
    actor.folder = folder(actor.type === "agent" ? "Agents" : "NPCs");
    actor.ownership = { default: 0 };
    actor._stats = stats;
    actor.flags = { spycraft2: { ...actor.flags?.spycraft2, glassWake: spec.key } };
    for (const key of [
      "sampleAgent",
      "sampleClass",
      "sampleCompanions",
      "sampleNpc",
      "npcTemplate",
      "npcTemplateCategory"
    ])
      delete actor.flags.spycraft2[key];
    actor.prototypeToken.name = actor.name;
    if (spec.biography) actor.system.biography = spec.biography + (actor.system.biography ?? "");
    return actor;
  });
  const actorByKey = new Map(data.actors.map((spec, index) => [spec.key, actors[index]]));
  const scenes = data.scenes.map(spec => {
    const original = packs["sample-scenes"].docs.find(doc => doc.flags?.spycraft2?.sampleScene === spec.source);
    if (!original) throw new Error(`Glass Wake: unknown scene ${spec.source}`);
    const scene = materialize(original);
    const gmJournalId = data.journals[0]._id;
    const runOfPlayPageId = data.journals[0].pages.find(p => p.name.startsWith("Session 1"))._id;
    if (spec.openDoors?.length) {
      for (const doorId of spec.openDoors) {
        const wall = (scene.walls ?? []).find(w => w._id === doorId);
        if (!wall) throw new Error(`Glass Wake: unknown openDoor ${doorId} on ${spec.name}`);
        wall.ds = 1;
      }
    }
    Object.assign(scene, {
      _id: spec._id,
      name: spec.name,
      folder: folder("Encounters"),
      navigation: true,
      active: false,
      ownership: { default: 0 },
      flags: { spycraft2: { glassWakeScene: spec.source } },
      thumb: scene.levels[0].background.src,
      journal: gmJournalId,
      journalEntryPage: runOfPlayPageId,
      notes: (spec.notes ?? []).map(note => ({
        _id: note._id,
        entryId: gmJournalId,
        pageId: runOfPlayPageId,
        x: note.x,
        y: note.y,
        text: note.text,
        global: false,
        iconSize: 36,
        fontSize: 24,
        levels: [scene.initialLevel]
      })),
      tokens: spec.tokens.map(token => {
        const actor = actorByKey.get(token.actor);
        if (!actor) throw new Error(`Glass Wake: unknown token actor ${token.actor}`);
        return {
          ...structuredClone(actor.prototypeToken),
          _id: token._id,
          actorId: actor._id,
          name: token.name,
          x: token.x,
          y: token.y,
          ...(token.disposition !== undefined ? { disposition: token.disposition } : {}),
          level: scene.initialLevel,
          hidden: false
        };
      })
    });
    return scene;
  });
  const mission = { ...defaultMission(), ...structuredClone(data.mission) };
  mission.antagonists = mission.antagonists.map(entry => {
    const actor = actors.find(a => a._id === entry.uuid.split(".")[1]);
    if (!actor || actor.type !== "npc") throw new Error(`Glass Wake: unknown antagonist ${entry.uuid}`);
    const result = computeNpcProfile(actor.system.npcProfile, actor.system.npcType, 1, actor.system.abilities);
    if (!result.complete) throw new Error(`Glass Wake: invalid antagonist ${actor.name}`);
    return { ...entry, xp: result.xp, type: actor.system.npcType };
  });
  if (mission.team.some(id => !actors.some(actor => actor._id === id && actor.type === "agent")))
    throw new Error("Glass Wake: the mission team must use imported agents");
  const setup = {
    mission,
    emptyMission: defaultMission(),
    participants: data.actors.map((spec, index) => ({ id: spec._id, key: spec.key, type: actors[index].type }))
  };
  const journals = [
    ...data.journals.map(spec => ({
      _id: spec._id,
      name: spec.name,
      folder: folder("Briefing and GM Notes"),
      ownership: structuredClone(spec.ownership),
      flags: { spycraft2: { glassWake: true } },
      _stats: stats,
      pages: spec.pages.map(page => ({
        _id: page._id,
        name: page.name,
        type: "text",
        sort: page.sort,
        title: { show: true, level: 1 },
        text: { format: 1, content: page.content },
        ownership: { default: -1 }
      }))
    })),
    missionJournal(data, mission, {
      folder: folder("Briefing and GM Notes"),
      mapsFolderId: folder("Encounters"),
      stats
    })
  ];
  const adventure = {
    _id: data._id,
    name: data.name,
    img: scenes[0].levels[0].background.src,
    caption: data.caption,
    description: data.description,
    actors,
    scenes,
    journal: journals,
    macros: [
      {
        ...data.macro,
        type: "script",
        scope: "global",
        img: "icons/svg/book.svg",
        folder: folder("Mission Setup"),
        ownership: { default: 0 },
        command: `const legacy = ${configureGlassWakeMission.toString()};\nawait (${openGlassWakeMission.toString()})(${JSON.stringify({ ...setup, missionJournalId: data.missionJournal._id })}, legacy);`,
        _stats: stats
      }
    ],
    folders: structuredClone(data.folders),
    items: [],
    combats: [],
    tables: [],
    cards: [],
    playlists: [],
    folder: null,
    sort: 0,
    flags: { core: { sheetClass: "core.AdventureImporterV2" }, spycraft2: { glassWake: 1 } },
    _stats: stats
  };
  return { label: "Operation Glass Wake", type: "Adventure", collection: "adventures", folders: [], docs: [adventure] };
}

/**
 * The mission itself, as a Planned mission journal (docs/design/gc-console.md 4.7): the plan of `data.mission` in
 * the record's shape, an Intel Phase whose notes are the Briefing page, and one story scene per map, each with its
 * objectives and antagonists listed. The maps folder is the adventure's Encounters folder, which comes along with
 * it (`keepFolder`). An import gives it a fresh `recordId` and resets it to Planned (copies.mjs).
 */
function missionJournal(data, mission, { folder, mapsFolderId, stats }) {
  const spec = data.missionJournal,
    objectives = new Set(mission.objectives.map(row => row.id)),
    antagonists = new Set(mission.antagonists.map(row => row.id)),
    maps = new Set(data.scenes.map(scene => scene._id));
  const storyScenes = Object.fromEntries(
    spec.storyScenes.map((scene, sort) => {
      for (const key of scene.objectives)
        if (!objectives.has(key)) throw new Error(`Glass Wake: story scene ${scene.id} lists unknown objective ${key}`);
      for (const { key } of scene.antagonists)
        if (!antagonists.has(key))
          throw new Error(`Glass Wake: story scene ${scene.id} lists unknown antagonist ${key}`);
      for (const map of scene.maps)
        if (!maps.has(map)) throw new Error(`Glass Wake: story scene ${scene.id} lists unknown map ${map}`);
      return [
        scene.id,
        {
          ...defaultStoryScene(scene.kind),
          sort,
          title: scene.title,
          maps: [...scene.maps],
          objectives: [...scene.objectives],
          antagonists: scene.antagonists.map(listing => ({ key: listing.key, place: listing.place, mayTurnUp: false })),
          notesPageId: scene.kind === "intel" ? spec.briefingPageId : null
        }
      ];
    })
  );
  const plan = Object.fromEntries(
    ["name", "code", "caliber", "threatAdjust", "threatOverride", "team", "objectives", "antagonists", "notes"].map(key => [
      key,
      structuredClone(mission[key])
    ])
  );
  const record = { ...defaultMissionRecord(), ...plan, mapsFolderId, keepFolder: true, storyScenes };
  return {
    _id: spec._id,
    name: mission.name,
    folder,
    ownership: { default: 0 },
    flags: { spycraft2: { glassWake: "mission", mission: record } },
    _stats: stats,
    pages: [
      {
        _id: spec.briefingPageId,
        name: "Briefing",
        type: "text",
        sort: 100000,
        title: { show: true, level: 1 },
        text: { format: 1, content: spec.briefing },
        ownership: { default: -1 }
      }
    ]
  };
}
