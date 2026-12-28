import { createHash } from "node:crypto";
import { computeNpcProfile, defaultNpcProfile } from "../../module/rules/npcs.mjs";
import { defaultMission } from "../../module/rules/gc/mission.mjs";
import { missionCatalog } from "../../module/rules/gc/mission-catalog.mjs";
import { resolveDevice } from "../../module/rules/gc/security.mjs";
import { GC_DATA } from "../../module/rules/gc-tables.mjs";
import { defaultMissionRecord, defaultStoryScene } from "../../module/apps/gc/missions/record.mjs";
import { openGlassWakeMission } from "./glass-wake-setup.mjs";

const ID_RE = /^[A-Za-z0-9]{16}$/;
const PLAN_FIELDS = [
  "name",
  "code",
  "caliber",
  "threatAdjust",
  "threatOverride",
  "team",
  "objectives",
  "antagonists",
  "dramaticScenes",
  "security",
  "gearRestrictions",
  "exposure",
  "bundle",
  "bundleCommonItems",
  "timeLimit",
  "qualities",
  "otherComplications",
  "scriptedEvents",
  "notes"
];

/** Assemble original scenario content around the current sample actors and maps, never a saved world. */
export function buildGlassWake(data, packs, { stats, extraScenes = {} } = {}) {
  const materialize = doc => {
    const { embedded, ...source } = structuredClone(doc);
    return { ...source, ...embedded };
  };
  const folder = label => {
    const match = data.folders.find(f => f.name === `Glass Wake — ${label}`);
    if (!match) throw new Error(`Glass Wake: missing ${label} folder`);
    return match._id;
  };
  const missionPageIds = new Set((data.missionJournal?.pages ?? []).map(p => p._id));
  for (const page of data.missionJournal?.pages ?? []) {
    if (!ID_RE.test(page._id)) throw new Error(`Glass Wake: invalid mission page id ${page._id}`);
  }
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
    if (spec.replaceArmor) {
      const armorSource = packs.armor?.docs.find(doc => doc.name === spec.replaceArmor);
      if (!armorSource) throw new Error(`Glass Wake: unknown replaceArmor ${spec.replaceArmor}`);
      const armorItem = materialize(armorSource);
      delete armorItem.folder;
      armorItem._id = createHash("sha256")
        .update(`glass-wake:armor:${spec._id}:${spec.replaceArmor}`)
        .digest("hex")
        .slice(0, 16);
      armorItem.system = { ...armorItem.system, equipped: true, carried: true };
      actor.items = [...(actor.items ?? []).filter(item => item.type !== "armor"), armorItem];
    }
    if (spec.npcGear) {
      if (!actor.system?.npcProfile) throw new Error(`Glass Wake: npcGear requires an NPC profile on ${actor.name}`);
      actor.system.npcProfile.equipment = {
        ...actor.system.npcProfile.equipment,
        gear: structuredClone(spec.npcGear)
      };
    }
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
  const missionJournalId = data.missionJournal._id;
  const scenes = data.scenes.map(spec => {
    const original =
      packs["sample-scenes"].docs.find(doc => doc.flags?.spycraft2?.sampleScene === spec.source) ??
      extraScenes?.[spec.source];
    if (!original) throw new Error(`Glass Wake: unknown scene ${spec.source}`);
    if (!spec.notesPageId || !missionPageIds.has(spec.notesPageId))
      throw new Error(`Glass Wake: unknown scene notesPageId ${spec.notesPageId} on ${spec.name}`);
    const scene = materialize(original);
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
      folder: folder("Maps"),
      navigation: true,
      active: false,
      ownership: { default: 0 },
      flags: { spycraft2: { glassWakeScene: spec.source } },
      thumb: scene.levels[0].background.src,
      journal: missionJournalId,
      journalEntryPage: spec.notesPageId,
      notes: (spec.notes ?? []).map(note => ({
        _id: note._id,
        entryId: missionJournalId,
        pageId: spec.notesPageId,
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
          hidden: Boolean(token.hidden)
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

  // Dynamically resolve security devices and validate mission-wide catalogs.
  mission.security = (mission.security ?? []).map(entry => {
    let device;
    try {
      device = resolveDevice(entry.id, entry.pr);
    } catch {
      throw new Error(`Glass Wake: unknown or invalid security device ${entry.id} (PR ${entry.pr})`);
    }
    if (!Number.isFinite(device.xp))
      throw new Error(`Glass Wake: security device ${entry.id} (PR ${entry.pr}) has non-numeric XP`);
    return {
      key: entry.key,
      id: entry.id,
      name: entry.name || `${device.name} (PR ${entry.pr})`,
      pr: entry.pr,
      xp: device.xp,
      count: entry.count ?? 1
    };
  });
  for (const entry of mission.qualities ?? []) {
    if (!missionCatalog.quality(entry.id)) throw new Error(`Glass Wake: unknown campaign quality ${entry.id}`);
  }
  for (const entry of mission.exposure ?? []) {
    if (!missionCatalog.exposure(entry.id)) throw new Error(`Glass Wake: unknown exposure objective ${entry.id}`);
  }
  const eventIds = new Set((GC_DATA.tables.events ?? []).map(e => e.id));
  for (const entry of mission.scriptedEvents ?? []) {
    if (!eventIds.has(entry.id)) throw new Error(`Glass Wake: unknown scripted event ${entry.id}`);
    if (!Number.isSafeInteger(entry.dice) || entry.dice < 1)
      throw new Error(`Glass Wake: invalid scripted event dice for ${entry.id}`);
  }
  for (const entry of mission.bundle ?? []) {
    if (!Number.isSafeInteger(entry.caliber) || entry.caliber < 1 || entry.caliber > 5)
      throw new Error(`Glass Wake: invalid bundle caliber for ${entry.name}`);
    if (!Number.isSafeInteger(entry.count ?? 1) || (entry.count ?? 1) < 1)
      throw new Error(`Glass Wake: invalid bundle count for ${entry.name}`);
  }
  if (!Number.isSafeInteger(mission.bundleCommonItems) || mission.bundleCommonItems < 0)
    throw new Error(`Glass Wake: invalid bundleCommonItems ${mission.bundleCommonItems}`);
  if (typeof mission.timeLimit !== "boolean") throw new Error("Glass Wake: timeLimit must be boolean");

  const journals = [
    ...data.journals.map(spec => ({
      _id: spec._id,
      name: spec.name,
      folder: folder("Briefing and GC Notes"),
      ownership: { default: 0 },
      flags: { spycraft2: { glassWake: true } },
      _stats: stats,
      pages: spec.pages.map(page => {
        if (!ID_RE.test(page._id)) throw new Error(`Glass Wake: invalid journal page id ${page._id}`);
        return {
          _id: page._id,
          name: page.name,
          type: "text",
          sort: page.sort,
          title: { show: true, level: 1 },
          text: { format: 1, content: page.content },
          ownership: { default: 0 },
          ...(page.flags ? { flags: structuredClone(page.flags) } : {})
        };
      })
    })),
    missionJournal(data, mission, {
      folder: folder("Briefing and GC Notes"),
      mapsFolderId: folder("Maps"),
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
        command: `await (${openGlassWakeMission.toString()})(${JSON.stringify({ missionJournalId: data.missionJournal._id })});`,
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
 * The mission itself, as a Planned mission journal (docs/design/gc-console.md 4.7): the full plan of `data.mission`
 * in the record's shape, an Intel Phase whose notes are the Briefing page and two player handouts, and five story
 * scenes linked to their maps, complications, events, branches, and per-scene GC notes pages.
 */
function missionJournal(data, mission, { folder, mapsFolderId, stats }) {
  const spec = data.missionJournal,
    objectives = new Set(mission.objectives.map(row => row.id)),
    antagonists = new Set(mission.antagonists.map(row => row.id)),
    complications = new Set([
      ...(mission.security ?? []).map(row => row.key ?? row.id),
      ...(mission.otherComplications ?? []).map(row => row.key ?? row.id)
    ]),
    events = new Set((mission.scriptedEvents ?? []).map(row => row.key ?? row.id)),
    maps = new Set(data.scenes.map(scene => scene._id)),
    sceneIds = new Set(spec.storyScenes.map(scene => scene.id)),
    pageIds = new Set(spec.pages.map(page => page._id));

  const storyScenes = Object.fromEntries(
    spec.storyScenes.map((scene, sort) => {
      for (const key of scene.objectives ?? [])
        if (!objectives.has(key)) throw new Error(`Glass Wake: story scene ${scene.id} lists unknown objective ${key}`);
      for (const { key } of scene.antagonists ?? [])
        if (!antagonists.has(key))
          throw new Error(`Glass Wake: story scene ${scene.id} lists unknown antagonist ${key}`);
      for (const key of scene.complications ?? [])
        if (!complications.has(key))
          throw new Error(`Glass Wake: story scene ${scene.id} lists unknown complication ${key}`);
      for (const key of scene.events ?? [])
        if (!events.has(key)) throw new Error(`Glass Wake: story scene ${scene.id} lists unknown event ${key}`);
      for (const map of scene.maps ?? [])
        if (!maps.has(map)) throw new Error(`Glass Wake: story scene ${scene.id} lists unknown map ${map}`);
      for (const target of scene.leadsTo ?? [])
        if (!sceneIds.has(target))
          throw new Error(`Glass Wake: story scene ${scene.id} leadsTo unknown story scene ${target}`);
      for (const uuid of scene.handouts ?? []) {
        const prefix = `JournalEntry.${spec._id}.JournalEntryPage.`;
        if (!uuid.startsWith(prefix) || !pageIds.has(uuid.slice(prefix.length)))
          throw new Error(`Glass Wake: story scene ${scene.id} lists unknown handout ${uuid}`);
      }
      if (scene.notesPageId && !pageIds.has(scene.notesPageId))
        throw new Error(`Glass Wake: story scene ${scene.id} lists unknown notesPageId ${scene.notesPageId}`);
      return [
        scene.id,
        {
          ...defaultStoryScene(scene.kind),
          sort,
          title: scene.title,
          style: scene.style ?? null,
          ownYear: scene.ownYear ?? null,
          maps: [...(scene.maps ?? [])],
          objectives: [...(scene.objectives ?? [])],
          antagonists: (scene.antagonists ?? []).map(listing => ({
            key: listing.key,
            place: listing.place,
            mayTurnUp: Boolean(listing.mayTurnUp)
          })),
          complications: [...(scene.complications ?? [])],
          events: [...(scene.events ?? [])],
          leadsTo: [...(scene.leadsTo ?? [])],
          handouts: [...(scene.handouts ?? [])],
          notesPageId: scene.notesPageId ?? null
        }
      ];
    })
  );
  const plan = Object.fromEntries(PLAN_FIELDS.map(key => [key, structuredClone(mission[key])]));
  const record = { ...defaultMissionRecord(), ...plan, mapsFolderId, keepFolder: true, storyScenes };
  return {
    _id: spec._id,
    name: mission.name,
    folder,
    ownership: { default: 0 },
    flags: { spycraft2: { glassWake: "mission", mission: record } },
    _stats: stats,
    pages: spec.pages.map(page => ({
      _id: page._id,
      name: page.name,
      type: "text",
      sort: page.sort,
      title: { show: true, level: 1 },
      text: { format: 1, content: page.content },
      ownership: { default: 0 },
      ...(page.flags ? { flags: structuredClone(page.flags) } : {})
    }))
  };
}
