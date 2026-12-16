/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the story scene editor shows (docs/design/gc-console.md, 6.4), as a pure function of the mission record and
 * the few names the world supplies. No Foundry, so the Node and layout tests draw it as the console does.
 */
import { loc } from "../../../../../i18n.mjs";
import { GC_DATA } from "../../../../../rules/gc-tables.mjs";
import { rowKey, rowState, storyScenesOf } from "../../counts.mjs";

const M = GC_DATA.core.mission;

/** Scene styles (pp.424–426) by the id a story scene stores. The ids are what Readiness matches after folding. */
export const sceneStyles = () => [
  { id: "opening", label: loc`Opening scene` },
  { id: "cutscene", label: loc`Cut-scene` },
  { id: "dream", label: loc`Dream sequence` },
  { id: "flashback", label: loc`Flashback` },
  { id: "montage", label: loc`Montage` },
  { id: "parallel", label: loc`Parallel scene` }
];
const foldStyle = style =>
  String(style ?? "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

/** A story scene's name for a window title or a list: "Story scene 2: The cipher room", "Intel Phase", "Extra …". */
export function storySceneName(record, id) {
  const scenes = storyScenesOf(record),
    scene = scenes.find(entry => entry.id === id);
  if (!scene) return "";
  if (scene.kind === "intel") return scene.title ? loc`Intel Phase: ${scene.title}` : loc`Intel Phase`;
  const title = scene.title || loc`Untitled`;
  if (scene.extra) return loc`Extra story scene: ${title}`;
  const number = scenes.filter(entry => entry.kind !== "intel" && !entry.extra).findIndex(entry => entry.id === id) + 1;
  return loc`Story scene ${number}: ${title}`;
}

const kindOf = npc =>
  npc.full ? loc`full special` : npc.promoted ? loc`promoted` : npc.type === "special" ? loc`special` : loc`standard`;

/**
 * Everything editor.hbs draws for one story scene, or null when it is no longer in the plan.
 * @param {object} record  the mission record (plan 11.1)
 * @param {string} sceneId
 * @param {object} [world]  `maps` `{ id: name }` of the maps that exist; `docs` `{ uuid: name }` of the handouts that
 *   resolve; `pages` `{ id: name }` of the mission journal's pages; `shown` `{ uuid or page id: "shown to …" }`; `nowId` the story scene being played; `xp`
 *   `[{ id, xp }]` from `storySceneXP`; `published`
 * @param {{ list: string, key: string }|null} [ask]  a row just unticked here that still counts (4.3)
 */
export function editorModel(record, sceneId, world = {}, ask = null) {
  const scenes = storyScenesOf(record),
    scene = scenes.find(entry => entry.id === sceneId);
  if (!scene) return null;
  const intel = scene.kind === "intel",
    numbered = scenes.filter(entry => entry.kind !== "intel" && !entry.extra),
    numberOf = id => numbered.findIndex(entry => entry.id === id) + 1,
    maps = world.maps ?? {},
    docs = world.docs ?? {},
    pages = world.pages ?? {},
    // The NPC actors that can no longer be found (null: not checked, all taken as there).
    goneActors = new Set(world.goneActors ?? []),
    shown = world.shown ?? {},
    live = world.nowId === sceneId,
    style = foldStyle(scene.style);

  const elsewhere = key => {
    const places = numbered
      .filter(entry => entry.id !== sceneId && (entry.objectives ?? []).includes(key))
      .map(entry => numberOf(entry.id));
    return places.length ? loc`(in ${places.join(", ")})` : "";
  };
  const objectives = (record.objectives ?? []).map(entry => {
    const key = rowKey(entry),
      grade = Number.isSafeInteger(entry.grade) ? entry.grade : 1;
    return {
      key,
      name: entry.name || loc`Objective`,
      detail: [loc`grade ${grade}`, entry.critical ? loc`critical` : "", entry.secondary ? loc`secondary` : ""]
        .filter(Boolean)
        .join(", "),
      listed: (scene.objectives ?? []).includes(key),
      elsewhere: elsewhere(key)
    };
  });

  const rows = new Map((record.antagonists ?? []).map(entry => [rowKey(entry), entry]));
  const mainMap = (scene.maps ?? []).find(id => id in maps) ?? null;
  const antagonists = (scene.antagonists ?? []).map(listing => {
    const npc = rows.get(listing?.key),
      // One count for the field, Place on map… and its hint, whatever the stored value holds.
      place = Number.isSafeInteger(listing?.place) ? listing.place : 1;
    return {
      key: listing?.key,
      name: npc?.name || loc`NPC deleted`,
      missing: !npc,
      kind: npc ? kindOf(npc) : "",
      uuid: npc?.uuid ?? "",
      typeKey: npc?.typeKey ?? "",
      place,
      // "May turn up" is offered for full and promoted NPCs only (4.3).
      perScene: !!(npc?.full || npc?.promoted),
      mayTurnUp: !!listing?.mayTurnUp,
      canPlace: !!mainMap && !!npc?.uuid && !goneActors.has(npc.uuid) && place > 0,
      placeHint: !mainMap
        ? loc`Link a map first`
        : !npc?.uuid
          ? loc`Link an NPC first: Edit in Prep's Antagonists`
          : goneActors.has(npc.uuid)
            ? loc`Its NPC actor was deleted`
            : place <= 0
              ? loc`None to place: set how many first`
              : // Add NPC to scene places up to 20 at a time.
                place > 20
                ? loc`Places up to 20 at a time: type how many more in the next one`
                : ""
    };
  });

  const placed = [
    ...(record.security ?? []).map(entry => ({ entry, kind: loc`security` })),
    ...(record.otherComplications ?? []).map(entry => ({ entry, kind: "" }))
  ];
  const complications = placed.map(({ entry, kind }) => {
    const key = rowKey(entry);
    return {
      key,
      name: entry.name || loc`Complication`,
      kind,
      listed: (scene.complications ?? []).includes(key)
    };
  });

  // The mission's antagonists not in this story scene, named or with an actor: listed again by their row.
  const listedKeys = new Set((scene.antagonists ?? []).map(listing => listing?.key));
  const moreAntagonists = [...rows]
    .filter(([key]) => !listedKeys.has(key))
    .map(([key, entry]) => ({ key, name: entry?.name || loc`Antagonist` }));

  const eventRows = new Map((record.scriptedEvents ?? []).map(entry => [rowKey(entry), entry]));
  const eventName = entry => {
    const dice = Number(entry?.dice ?? entry?.cost);
    return Number.isFinite(dice) && dice > 0
      ? loc`${entry.name} (${dice} GC ${dice === 1 ? loc`die` : loc`dice`})`
      : (entry?.name ?? loc`Event deleted`);
  };
  const events = (scene.events ?? []).map(key => ({ key, name: eventName(eventRows.get(key)) }));
  const moreEvents = [...eventRows]
    .filter(([key]) => !(scene.events ?? []).includes(key))
    .map(([key, entry]) => ({ key, name: eventName(entry) }));

  const sceneLabel = entry => loc`${entry.title || loc`Untitled`} (${numberOf(entry.id)})`;
  const leadsTo = (scene.leadsTo ?? []).map(id => {
    const target = numbered.find(entry => entry.id === id);
    return { id, name: target ? sceneLabel(target) : loc`Removed story scene` };
  });
  const leadChoices = numbered
    .filter(entry => entry.id !== sceneId && !(scene.leadsTo ?? []).includes(entry.id))
    .map(entry => ({ id: entry.id, name: sceneLabel(entry) }));

  const own = world.xp?.find(entry => entry.id === sceneId)?.xp;
  const asked =
    ask && live
      ? {
          ...ask,
          name:
            (ask.list === "objectives" ? objectives : ask.list === "complications" ? complications : antagonists).find(
              row => row.key === ask.key
            )?.name ??
            rows.get(ask.key)?.name ??
            loc`this row`
        }
      : null;

  return {
    id: sceneId,
    name: storySceneName(record, sceneId),
    intel,
    live,
    title: scene.title ?? "",
    kinds: intel
      ? []
      : [
          { value: "standard", label: loc`Standard`, selected: scene.kind !== "dramatic" },
          { value: "dramatic", label: loc`Dramatic, scripted (p.435)`, selected: scene.kind === "dramatic" }
        ],
    styles: [
      { value: "", label: loc`none`, selected: !style },
      ...sceneStyles().map(entry => ({ value: entry.id, label: entry.label, selected: entry.id === style }))
    ],
    // A flashback story scene may have its own year (4.8).
    ownYear: style === "flashback" ? { value: Number.isSafeInteger(scene.ownYear) ? scene.ownYear : "" } : null,
    maps: (scene.maps ?? []).map(id => ({
      id,
      name: maps[id] ?? loc`map deleted`,
      missing: !(id in maps),
      main: id === mainMap
    })),
    objectives,
    noObjectives: !intel && !objectives.length,
    antagonists,
    complications,
    events,
    moreEvents,
    moreAntagonists,
    leadsTo,
    leadChoices,
    // "shown to players", "shown to Mara": who can read each handout now (4.1); the world says, the model shows.
    handouts: (scene.handouts ?? []).map(uuid => ({
      uuid,
      name: docs[uuid] ?? loc`handout deleted`,
      missing: !(uuid in docs),
      // Shown to players one page at a time: a whole journal may hold pages that are the GC's alone.
      canShow: uuid in docs && uuid.includes(".JournalEntryPage.") && !uuid.startsWith("Compendium."),
      shown: shown[uuid] ?? ""
    })),
    notes: {
      pageId: scene.notesPageId ?? "",
      exists: !!scene.notesPageId && scene.notesPageId in pages,
      // Only the Briefing is shown to players from here; a story scene's notes are the GC's.
      canShow: intel && !!scene.notesPageId && scene.notesPageId in pages,
      shown: intel ? (shown[scene.notesPageId] ?? "") : ""
    },
    xpLine:
      intel || scene.extra || !Number.isFinite(own) || world.published
        ? ""
        : loc`This story scene: about ${Math.round(own)} base XP (aim ${M.sceneXPTarget}, most ${M.sceneXPMaximum}).`,
    overXP: Number.isFinite(own) && Math.round(own) > M.sceneXPMaximum,
    asked
  };
}

/** Every string editor.hbs shows that is not the mission's own. */
export const editorLabels = (model = {}) => ({
  gone: loc`This story scene is no longer in the plan.`,
  live: loc`Being played: changes here also change At stake.`,
  title: loc`Title`,
  kind: loc`Kind`,
  style: loc`Style`,
  ownYear: loc`Own year`,
  ownYearHint: loc`Blank: the mission's year`,
  maps: loc`Maps`,
  main: loc`(main)`,
  view: loc`View`,
  remove: loc`Remove`,
  addMap: loc`Add a map…`,
  dropMap: loc`or drop one here`,
  noMaps: loc`No map linked yet.`,
  objectives: loc`Objectives`,
  noObjectives: loc`The mission has no objectives yet.`,
  objectiveLine: loc`New objective: grade, name, ! if critical`,
  objectiveLineHint: loc`3 Steal the plans !`,
  addObjective: loc`Add objective…`,
  antagonists: loc`Antagonists`,
  noAntagonists: loc`No antagonist listed here yet.`,
  mayTurnUp: loc`may turn up`,
  toPlace: loc`to place`,
  place: loc`Place on map…`,
  addAntagonist: loc`Add antagonist…`,
  dropNpc: loc`or drop an NPC`,
  complications: loc`Complications here`,
  noComplications: loc`The mission has no complications.`,
  events: loc`Events`,
  noEvents: loc`No scripted event listed here.`,
  addEvent: loc`Add an event`,
  chooseEvent: loc`Add an event…`,
  addListedAntagonist: loc`List one of the mission's antagonists`,
  chooseAntagonist: loc`One of the mission's…`,
  leadsTo: loc`Leads to`,
  addLead: loc`Add a story scene this one leads to`,
  chooseLead: loc`Add…`,
  handouts: loc`Handouts`,
  noHandouts: loc`Drop a journal entry or page here to list it as a handout.`,
  notes: model.intel ? loc`Briefing` : loc`Notes`,
  openNotes: model.intel ? loc`Open Briefing page` : loc`Open notes page`,
  show: loc`Show to players`,
  showHint: loc`Players can read it from now on, and it opens on their screens`,
  useIt: loc`Use it`,
  undo: loc`Undo`,
  stop: loc`Stop counting`,
  keep: loc`Keep counting`,
  close: loc`Close`
});

/** Whether a row unticked in the story scene being played still counts there (4.3): the editor then asks. */
export function countsHere(record, sceneId, list, key) {
  const scene = storyScenesOf(record).find(entry => entry.id === sceneId),
    kind = { objectives: "objective", complications: "complication", antagonists: "antagonist" }[list];
  if (!scene?.played || !kind) return false;
  return ["open", "done", "counted", "overcome", "bypassed", "faced"].includes(rowState(record, scene, kind, key));
}

/**
 * The per-player levels a page takes over from its journal when it stops inheriting (Show to players sets its own
 * default): every explicit level the journal gives a player, higher or lower than the new default, so an owner stays
 * owner and a player set to None stays hidden. Levels the page already sets for a player are its own and stay.
 * @param {{ownership?: object, parent?: {ownership?: object}}} page
 * @param {number} newDefault  the default the page is given
 * @returns {Record<string, number>}  update keys, `ownership.<userId>`
 */
export function keptLevels(page, newDefault) {
  const kept = {};
  for (const [id, value] of Object.entries(page?.parent?.ownership ?? {})) {
    const level = Number(value);
    if (id === "default" || !Number.isInteger(level) || level < 0 || level === newDefault) continue;
    if (!Object.hasOwn(page.ownership ?? {}, id)) kept[`ownership.${id}`] = level;
  }
  return kept;
}

/**
 * "shown to players" or "shown to Mara, Lev" for a page, or every page of a journal, that players can read now,
 * else "". A journal's line names only the players who can read all of its pages.
 */
export function shownLine(pages, users = [...(globalThis.game?.users ?? [])]) {
  const all = (Array.isArray(pages) ? pages : [pages]).filter(page => page?.ownership);
  if (!all.length) return "";
  const players = users.filter(user => !user.isGM),
    readers = players.filter(user => all.every(page => canRead(page, user)));
  // Every player reads it (a player's own None override counts against): shown to players; else by name.
  if (players.length && readers.length === players.length) return loc`shown to players`;
  // No player accounts yet (prep before the first session): shown when every page reads by default.
  if (!players.length && all.every(page => levelOf(page, { id: "" }) >= 2)) return loc`shown to players`;
  return readers.length ? loc`shown to ${readers.map(user => user.name).join(", ")}` : "";
}

/** A user's own level on a document: their override, else its default; "inherit" (-1) reads its parent's. */
function levelOf(doc, user) {
  const own = doc?.ownership?.[user.id] ?? doc?.ownership?.default;
  return Number(own) === -1 && doc.parent ? levelOf(doc.parent, user) : Number(own) || 0;
}

/** Whether a player can read a page: Foundry's own permission test where there is one (overrides, inheritance). */
const canRead = (page, user) =>
  typeof page.testUserPermission === "function" ? page.testUserPermission(user, "OBSERVER") : levelOf(page, user) >= 2;
