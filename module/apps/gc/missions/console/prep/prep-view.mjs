/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the Prep view shows (docs/design/gc-console.md, 6.3), as pure functions of plain data: which mission, the one
 * banner line, the header, the four facts, Readiness and the story-scene list. No Foundry, so the Node tests and
 * the layout tests use them as the console does. `world.mjs` in this folder gathers the input; `prep.mjs` draws it.
 */
import { countNoun, loc } from "../../../../../i18n.mjs";
import { missionState } from "../../record.mjs";
import { storyScenesOf } from "../../counts.mjs";
import { missionDatesLabel, missionYear, calendarDate } from "../../dates.mjs";
import { stateChip } from "../shell-view.mjs";
import { valueButtonModel } from "../value-button.mjs";

const number = value => Math.round(Number(value) || 0).toLocaleString("en-US");
const ROMAN = ["", "I", "II", "III", "IV", "V"];
const counted = (count, one, many) => `${count} ${countNoun(count, one, many)}`;

/**
 * The mission Prep shows (6.3): the last one opened in Prep if it still exists, else the mission in play, else the
 * first Planned one in planned order, else null.
 * @param {{ opened?: string|null, inPlayId?: string|null, missions?: { id: string, state: string }[] }} input
 */
export function prepMissionId({ opened = null, inPlayId = null, missions = [] } = {}) {
  const has = id => !!id && missions.some(mission => mission.id === id);
  if (has(opened)) return opened;
  if (has(inPlayId)) return inPlayId;
  return missions.find(mission => mission.state === "planned")?.id ?? null;
}

/**
 * The one banner line above the header (6.3), or null. The first that applies wins.
 * @param {object} input
 * @param {{ id: string, name: string, state: string }} input.mission  the mission shown
 * @param {{ id: string, name: string }|null} input.inPlay  the mission in play (Active or Ended), if any
 * @param {boolean} input.inSetting  the mission shown is the one the `mission` setting holds
 * @param {boolean} input.deleted  its journal sits in Deleted missions
 * @param {{ id: string, name: string, code?: string }|null} input.copy  a Planned copy of a Filed mission
 * @param {{ text: string, buttons: object[] }|null} input.settle  the late-settlement line, from its owner
 * @param {boolean} input.canUndoFile
 */
export function prepBanner({
  mission,
  inPlay = null,
  inSetting = false,
  deleted = false,
  copy = null,
  settle = null,
  canUndoFile = false
} = {}) {
  if (!mission) return null;
  const wrapup = { action: "shellView", view: "wrapup", label: loc`Go to Wrap-up` };
  if (deleted)
    return {
      id: "deleted",
      text: loc`${mission.name}'s journal is in Deleted missions.`,
      buttons: [{ action: "restoreMission", key: mission.id, label: loc`Move it back` }]
    };
  if (mission.state === "planned" && inPlay && inPlay.id !== mission.id)
    return {
      id: "otherInPlay",
      text: loc`${inPlay.name} is in play.`,
      buttons: [{ action: "shellView", view: "prep", missionId: inPlay.id, label: loc`Back to ${inPlay.name}` }]
    };
  if (mission.state === "ended") return { id: "ended", text: loc`Ended: wrap-up in progress.`, buttons: [wrapup] };
  if (mission.state === "filed") {
    if (inSetting)
      return {
        id: "filed",
        // Contract decision 7: "record" is not used for the stored mission.
        text: loc`Filed. Changes in Prep do not change XP or standing already paid.`,
        buttons: [...(canUndoFile ? [{ action: "undoFile", key: mission.id, label: loc`Undo file` }] : []), wrapup]
      };
    if (settle?.text) return { id: "settle", text: settle.text, buttons: settle.buttons ?? [] };
    if (copy)
      return {
        id: "copy",
        text: copy.code ? loc`Planned again as ${copy.name} (${copy.code}).` : loc`Planned again as ${copy.name}.`,
        buttons: [{ action: "shellView", view: "prep", missionId: copy.id, label: loc`Open the copy` }]
      };
    return null;
  }
  if (mission.state === "active")
    return { id: "played", text: loc`Being played: changes here also change At stake.`, buttons: [] };
  return null;
}

/**
 * The mission in play reads its XP with the qualities in force; when its own season is another, Prep says so and
 * offers the switch (4.8). Null for any other mission, or when the two seasons are the same.
 */
export function seasonLine({
  record,
  season = null,
  state,
  inSetting = false,
  inForce = null,
  canSwitch = false
} = {}) {
  if (!inSetting || state === "planned" || state === "filed") return null;
  if (!inForce?.id || !record?.seasonId || !season || inForce.id === record.seasonId) return null;
  return {
    text: loc`XP uses the qualities in force (${inForce.name || loc`unnamed season`}), not those of ${season.name || loc`this mission's season`}.`,
    button: canSwitch ? { action: "switchSeason", key: record.seasonId, label: loc`Switch…` } : null
  };
}

/** The header's mission picker: every mission, grouped In play, Planned, Filed, the one shown selected. */
export function missionPicker(missions = [], shown = null, shownMission = null) {
  const names = new Map();
  for (const mission of missions) names.set(mission.name, (names.get(mission.name) ?? 0) + 1);
  // Two missions with one name both show their codes (6.1).
  const option = mission => ({
    id: mission.id,
    name: names.get(mission.name) > 1 && mission.code ? `${mission.name} (${mission.code})` : mission.name,
    selected: mission.id === shown
  });
  const groups = [
    { label: loc`In play`, states: ["active", "ended"] },
    { label: loc`Planned`, states: ["planned"] },
    { label: loc`Filed`, states: ["filed"] }
  ];
  const out = groups
    .map(group => ({
      label: group.label,
      choices: missions.filter(mission => group.states.includes(mission.state)).map(option)
    }))
    .filter(group => group.choices.length);
  // The mission shown but not listed (moved to Deleted missions) stays the selected choice, so the picker never
  // shows one mission while edits go to another, and choosing any listed one is a change.
  if (shown && !missions.some(mission => mission.id === shown))
    out.push({
      label: loc`Deleted`,
      choices: [{ id: shown, name: shownMission?.name || loc`Unnamed mission`, selected: true }]
    });
  return out;
}

/**
 * The Start button of the header (6.3, 8): it names the mission, is filled only when the shell's one filled button
 * is this mission's Start, and says why it is not.
 */
export function startButton({ mission, firstPlanned = null, inPlay = null, filled = false } = {}) {
  if (!mission || mission.state !== "planned") return null;
  let tooltip = loc`Opens the Start dialog: it fixes the Threat Level and rolls for the team`;
  if (inPlay) tooltip = loc`${inPlay.name} is still in play: wrap it up first`;
  else if (firstPlanned && firstPlanned.id !== mission.id) tooltip = loc`${firstPlanned.name} is next in planned order`;
  return {
    missionId: mission.id,
    // The name is its own element so a long one is cut and "Start" and the dots stay (6.5).
    before: loc`Start`,
    name: mission.name,
    after: "…",
    label: loc`Start ${mission.name}…`,
    filled: !!filled && !inPlay && (!firstPlanned || firstPlanned.id === mission.id),
    tooltip
  };
}

/** The four facts under the header (6.3). Caliber and Threat Level open Mission details; Base XP is the GC's to type over
 * (the shared value button), and Per story scene opens the XP breakdown. */
export function prepFacts({ record, missionId, xp = { total: 0, scenes: [] }, threatLevel = null } = {}) {
  // The GC's own base XP (v18 19.1) stands for the rules' figure; the rules' stays in the tooltip.
  const own = record?.baseXpOverride,
    set = Number.isSafeInteger(own) && own >= 0,
    total = set ? own : xp.total;
  const scenes = xp.scenes?.length ?? 0,
    each = scenes ? total / scenes : null,
    caliber = ROMAN[record?.caliber] ?? "";
  const details = field => ({ action: "editDetails", key: missionId, field });
  return [
    {
      id: "caliber",
      label: loc`Caliber`,
      value: caliber || "—",
      ...details("caliber"),
      tooltip: loc`How much support the team gets. Opens Mission details at Caliber`
    },
    {
      id: "threat",
      label: loc`Threat Level`,
      value: Number.isFinite(threatLevel) ? String(threatLevel) : "—",
      ...details("threat"),
      tooltip: loc`From the team's career levels (p.423). Opens Mission details at Threat Level`
    },
    {
      id: "baseXP",
      label: set ? loc`GC's base XP` : loc`Base XP`,
      valueButton: valueButtonModel({
        name: "baseXpOverride",
        value: total,
        rule: xp.total,
        set,
        label: loc`Base XP`,
        // Whose figure it is: a save landing after the GC picked another mission stays with this one.
        scope: missionId
      })
    },
    {
      id: "perScene",
      label: loc`Per story scene`,
      value: each === null ? "—" : number(each),
      action: "prepXPBreakdown",
      key: missionId,
      tooltip: loc`average; aim about 500, p.440. Opens the XP breakdown`
    }
  ];
}

/** Where a Readiness note's [Fix] goes: the action of the place that fixes it, with what that action reads. */
export function fixButton(note, { missionId, hasIntel = true } = {}) {
  const fix = note?.fix;
  if (!fix) return null;
  const base = { label: fix.label || loc`Fix`, name: loc`Fix: ${note.text}`, key: missionId };
  switch (fix.at) {
    case "details":
      return { ...base, action: "editDetails", field: fix.id ?? "" };
    case "season":
      return { ...base, action: "editDetails", field: "season" };
    case "storyScenes":
      // With no Intel Phase the fix is to add one; anything else is mended in the list itself.
      return fix.id === "intel" && !hasIntel
        ? { ...base, label: fix.label || loc`Add it`, action: "addIntelPhase" }
        : { ...base, action: "focusStoryScenes" };
    // A fix that opens a story scene needs to know which: without one there is no button.
    case "storyScene":
      return fix.id ? { ...base, action: "openStoryScene", sceneId: fix.id } : null;
    case "briefing":
      return fix.id ? { ...base, action: "openStoryScene", sceneId: fix.id, spot: "briefing" } : null;
    case "objectives":
    case "antagonists":
      return { ...base, action: "prepSection", section: fix.at, row: fix.id ?? "" };
    default:
      return null;
  }
}

/**
 * Readiness as Prep draws it (6.3, 11.4, 5.3): open while it has notes, closed while the first mission guide holds
 * it back; every note with its buttons.
 * @param {{ notes: object[] }} readiness  from `missionReadiness`
 * @param {{ missionId: string, hasIntel?: boolean, held?: boolean, open?: boolean|null }} options
 *   `held`: the guide's next step is 2 to 5; `open`: the GC's own choice this session, when made
 */
export function readinessBlock(
  readiness,
  { missionId, hasIntel = true, held = false, open = null, narrated = false } = {}
) {
  const notes = readiness?.notes ?? [],
    count = notes.length;
  // A narrated mission (no numbered story scene, v18 19.2) is run from the table's talk: its notes are there for the
  // GC who wants them, closed until opened, and never block anything.
  const summary = held
    ? loc`Readiness: ${count} more ${countNoun(count, loc`note`, loc`notes`)} after the guide`
    : count
      ? narrated
        ? loc`Readiness: ${counted(count, loc`note`, loc`notes`)} (optional)`
        : loc`Readiness: ${counted(count, loc`note`, loc`notes`)}`
      : loc`Readiness: nothing to note`;
  return {
    count,
    summary,
    open: held ? false : (open ?? (count > 0 && !narrated)),
    notes: notes.map(note => ({
      id: note.id,
      text: note.text,
      info: !!note.info,
      fix: fixButton(note, { missionId, hasIntel }),
      answers: (note.fixes ?? []).map(fix => ({ ...fix, name: loc`${fix.label}: ${note.text}`, key: missionId }))
    }))
  };
}

/** A story-scene row's short facts: "1 map", "no map", "2 objectives", "no objective", "1 NPC", "2 handouts". */
function sceneFacts(scene, { briefingEmpty = false } = {}) {
  const maps = (scene.maps ?? []).length,
    objectives = (scene.objectives ?? []).length,
    npcs = (scene.antagonists ?? []).length,
    handouts = (scene.handouts ?? []).length,
    facts = [];
  facts.push({ text: maps ? counted(maps, loc`map`, loc`maps`) : loc`no map`, lacking: !maps });
  if (scene.kind === "intel") {
    if (handouts) facts.push({ text: counted(handouts, loc`handout`, loc`handouts`) });
    if (briefingEmpty) facts.push({ text: loc`briefing empty`, lacking: true });
    return facts;
  }
  facts.push({
    text: objectives ? counted(objectives, loc`objective`, loc`objectives`) : loc`no objective`,
    lacking: !objectives
  });
  if (npcs) facts.push({ text: counted(npcs, loc`NPC`, loc`NPCs`) });
  return facts;
}

/**
 * The story-scene list (6.3): the Intel Phase, the planned story scenes numbered from 1, then any extra ones, each
 * with its tags, facts and row-menu choices.
 * @param {object} record
 * @param {{ nowId?: string|null, briefingEmpty?: boolean }} options  `nowId`: the story scene being played
 */
export function storySceneRows(record, { nowId = null, briefingEmpty = false } = {}) {
  const scenes = storyScenesOf(record);
  let at = 0;
  const planned = scenes.filter(scene => scene.kind !== "intel" && !scene.extra).length;
  return scenes.map(scene => {
    const intel = scene.kind === "intel",
      numbered = !intel && !scene.extra,
      place = numbered ? at++ : null,
      title = intel ? scene.title || loc`Intel Phase` : scene.title || loc`Untitled`,
      mark = intel ? loc`Intel` : scene.extra ? loc`Extra` : String(place + 1),
      facts = sceneFacts(scene, { briefingEmpty }),
      tags = [];
    if (scene.kind === "dramatic") tags.push({ id: "dramatic", text: loc`dramatic` });
    if (scene.id === nowId) tags.push({ id: "now", text: loc`now` });
    else if (scene.played) tags.push({ id: "played", text: loc`played` });
    const name = intel ? title : scene.extra ? loc`Extra: ${title}` : loc`${mark}. ${title}`;
    return {
      id: scene.id,
      mark,
      title,
      name,
      // The whole row in words, for the tooltip (the title on screen is cut first) and for screen readers.
      full: [name, ...tags.map(tag => tag.text), ...facts.map(fact => fact.text)].join(" · "),
      tags,
      facts,
      menuLabel: loc`More for ${name}`,
      movable: numbered,
      place,
      // The row menu (6.3): Open, Make dramatic or standard, Move to top, Remove.
      canMakeDramatic: !intel && scene.kind !== "dramatic",
      canMakeStandard: scene.kind === "dramatic",
      canMoveTop: numbered && place > 0 && planned > 1,
      canRemove: !scene.played
    };
  });
}

/** The Story scenes section's summary: "Story scenes (4) and Intel Phase", "Story scenes (0)". */
export function storyScenesSummary(record) {
  const scenes = storyScenesOf(record),
    planned = scenes.filter(scene => scene.kind !== "intel" && !scene.extra).length,
    intel = scenes.some(scene => scene.kind === "intel");
  return intel ? loc`Story scenes (${planned}) and Intel Phase` : loc`Story scenes (${planned})`;
}

/** The header's date: "Oct 1962", with "· prices 1962" when prices follow another year than the date's (4.8). */
export function prepDate(record, season = null) {
  const date = missionDatesLabel(record, season),
    year = missionYear(record, season),
    dated = calendarDate(record?.date).year ?? null;
  if (!date) return year ? loc`prices ${year}` : "";
  return year && dated !== null && year !== dated && !Number.isSafeInteger(record?.ownYear)
    ? loc`${date} · prices ${year}`
    : date;
}

/**
 * Everything prep.hbs draws for one mission.
 * @param {object} input
 * @param {string} input.missionId
 * @param {object} input.record  the mission's record (plan 11.1)
 * @param {string} input.name  the journal's name
 * @param {object} input.shell  the shell's context: `missions`, `primary`, `fight`
 * @param {object|null} input.season  the record's season
 * @param {{ notes: object[] }} input.readiness
 * @param {{ total: number, scenes: object[] }} input.xp
 * @param {object} input.world  `inPlay` `{ id, name }`, `inSetting`, `deleted`, `copy`, `settle`, `canUndoFile`,
 *   `nowId`, `briefingEmpty`, `threatLevel`, `unlistedMaps` `[{ id, name }]`
 * @param {{ shown?: boolean, holdsReadiness?: boolean }|null} input.guide
 * @param {{ readiness?: boolean, storyScenes?: boolean }} input.open  the GC's own open and closed sections
 */
export function prepModel({
  missionId,
  record,
  name,
  shell = {},
  season = null,
  readiness = { notes: [] },
  xp = { total: 0, scenes: [] },
  world = {},
  guide = null,
  open = {}
} = {}) {
  const state = missionState(record),
    missions = shell.missions ?? [],
    mission = { id: missionId, name: name || record.name || loc`Unnamed mission`, state },
    firstPlanned = missions.find(entry => entry.state === "planned") ?? null,
    inPlay = world.inPlay && world.inPlay.id !== missionId ? world.inPlay : null,
    primary = shell.primary ?? null,
    hasIntel = storyScenesOf(record).some(scene => scene.kind === "intel");
  const rows = storySceneRows(record, { nowId: world.nowId ?? null, briefingEmpty: !!world.briefingEmpty });
  const unlisted = world.unlistedMaps ?? [];
  return {
    missionId,
    mission,
    banner: prepBanner({ mission, ...world, inPlay: world.inPlay ?? null }),
    seasonLine: seasonLine({
      record,
      season,
      state,
      inSetting: !!world.inSetting,
      inForce: world.inForce ?? null,
      canSwitch: !!world.canSwitchSeason
    }),
    chip: stateChip(state),
    state,
    picker: missionPicker(missions, missionId, mission),
    date: prepDate(record, season),
    start: startButton({
      mission,
      firstPlanned,
      inPlay,
      filled: primary?.action === "startMission" && primary.missionId === missionId && !shell.fight
    }),
    facts: prepFacts({ record, missionId, xp, threatLevel: world.threatLevel ?? null }),
    readiness: readinessBlock(readiness, {
      missionId,
      hasIntel,
      held: !!guide?.holdsReadiness,
      open: open.readiness ?? null,
      narrated: !storyScenesOf(record).some(scene => scene.kind !== "intel" && !scene.extra)
    }),
    scenes: {
      summary: storyScenesSummary(record),
      open: open.storyScenes ?? true,
      rows,
      none: !rows.length
    },
    unlisted: unlisted.length
      ? {
          lead: loc`In its maps folder, not in a story scene:`,
          maps: unlisted.map(map => ({ ...map, label: loc`Link ${map.name}` }))
        }
      : null
  };
}
