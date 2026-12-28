/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the new GC Console's frame shows, as pure functions of plain data (plan v17 sections 5.2 and 8): the view in
 * use, the status strip, the one filled button and the search results. No Foundry, so Node tests and the layout
 * tests use them as the shell does. Records are shaped as plan 11.1.
 */
import { countNoun, loc } from "../../../../i18n.mjs";
import { missionState } from "../record.mjs";
import { SHELL_VIEWS } from "./registry.mjs";

export { SHELL_VIEWS };

/** The tab names, in order. */
export const viewTitles = () => ({
  campaign: loc`Campaign`,
  prep: loc`Prep`,
  play: loc`Play`,
  wrapup: loc`Wrap-up`
});

/** The state of the `mission` setting's record: "active", "ended", "filed", or "none" (empty, or only planned). */
export function settingState(record) {
  const state = record ? missionState(record) : "planned";
  return state === "planned" ? "none" : state;
}

/** A mission is in play while it is Active or Ended; a Filed one still in the setting is not. */
export const inPlay = record => ["active", "ended"].includes(settingState(record));

/**
 * The view in use: the GC's own choice while the state it was made in lasts, else the one the state calls for
 * (Campaign with nothing in play, Play when Active or in a fight, Wrap-up when Ended).
 */
export function shellView(state, stored = null, key = null) {
  if (stored && stored.state === state && (stored.key ?? null) === key && SHELL_VIEWS.includes(stored.view))
    return stored.view;
  return state === "active" || state === "combat" ? "play" : state === "ended" ? "wrapup" : "campaign";
}

const bySort = scenes =>
  Object.entries(scenes ?? {})
    .filter(([, scene]) => scene && typeof scene === "object")
    .map(([id, scene]) => ({ id, ...scene }))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id.localeCompare(b.id));

/** The planned story scenes in plan order, numbered from 1; the Intel Phase and extra ones have no number. */
export function numberedStoryScenes(record) {
  return bySort(record?.storyScenes)
    .filter(scene => scene.kind !== "intel" && !scene.extra)
    .map((scene, index) => ({ ...scene, number: index + 1 }));
}

/**
 * A story scene's short name in two parts, so a narrow line can cut the title and keep the number:
 * "Docks at night" + " (2)", "Intel Phase", "Extra: Back alley".
 */
export function storySceneShort(record, id) {
  const scene = record?.storyScenes?.[id];
  if (!scene) return null;
  if (scene.kind === "intel") return { title: loc`Intel Phase`, suffix: "" };
  const title = scene.title || loc`Untitled`;
  if (scene.extra) return { title: loc`Extra: ${title}`, suffix: "" };
  const number = numberedStoryScenes(record).find(entry => entry.id === id)?.number;
  return { title, suffix: number ? ` (${number})` : "" };
}

const DAY = 86400000;
/** The session day a moment falls in: days turn at 6 a.m. in the given UTC offset (minutes east of UTC). */
export const sessionDay = (ms, offsetMinutes = 0) => Math.floor((ms + offsetMinutes * 60000 - 6 * 3600000) / DAY);

/**
 * Whether no session has begun today, and how many session days ago the last one began (null when none ever did).
 * `startedOffset` is the offset stored with that Begin session, so the day does not move with the GC's clock zone.
 */
export function sessionAge({ startedAt = null, startedOffset = 0 } = {}, now = Date.now()) {
  if (!Number.isFinite(startedAt)) return { newDay: true, daysAgo: null };
  const daysAgo = sessionDay(now, startedOffset) - sessionDay(startedAt, startedOffset);
  return { newDay: daysAgo > 0, daysAgo: Math.max(0, daysAgo) };
}

const stateChips = () => ({
  planned: loc`PLANNED`,
  active: loc`ACTIVE`,
  ended: loc`ENDED`,
  filed: loc`FILED`
});
export const stateChip = state => stateChips()[state] ?? "";

/**
 * The status strip's two lines (5.2).
 * @param {object} input
 * @param {object|null} input.record  the `mission` setting's record
 * @param {string|null} input.storySceneId  the story scene being played
 * @param {boolean} input.dramatic  whether that story scene runs as dramatic
 * @param {{name: string}|null} input.nextPlanned  the first Planned mission
 * @param {number} input.missions  how many missions exist
 * @param {number} input.gcDice  the GC's action dice
 * @param {number|null} input.round  the round of a running fight
 * @param {number} input.requests  player requests waiting
 * @param {number} input.openRolls  roll cards the GC has not narrated yet
 * @param {{newDay: boolean, daysAgo: number|null}} input.session  from `sessionAge`
 */
export function statusStrip({
  record = null,
  storySceneId = null,
  dramatic = false,
  nextPlanned = null,
  missions = 0,
  gcDice = 0,
  round = null,
  requests = 0,
  openRolls = 0,
  session = { newDay: false, daysAgo: null }
} = {}) {
  const playing = inPlay(record),
    state = settingState(record);
  const facts = [];
  // On a new session day the pool is last session's: the line says how long ago that was.
  // GC dice itself lives in the interactive top-pane stepper right below the strip (not duplicated here).
  if (playing && state === "active" && session.newDay && session.daysAgo)
    facts.push({
      id: "session",
      label: loc`Last session`,
      value: session.daysAgo === 1 ? loc`1 day ago` : loc`${session.daysAgo} days ago`
    });
  if (Number.isFinite(round) && round !== null) facts.push({ id: "round", label: loc`Round`, value: String(round) });
  if (requests > 0) facts.push({ id: "requests", label: loc`Requests`, value: String(requests), warn: true });
  // One click opens the Open rolls summary (in Play, or after the turn order in a fight).
  if (openRolls > 0)
    facts.push({
      id: "openRolls",
      label: loc`Open rolls`,
      value: String(openRolls),
      action: "shellOpenRolls",
      hint: loc`Show the rolls not narrated yet`
    });
  if (!playing) {
    const empty = !missions
      ? loc`No missions yet`
      : nextPlanned?.name
        ? loc`No mission in play · next: ${nextPlanned.name}`
        : loc`No mission in play`;
    return { inPlay: false, empty, tooltip: empty, facts };
  }
  const numbered = numberedStoryScenes(record),
    done = numbered.filter(scene => scene.played).length;
  const played = numbered.length ? loc`${done} of ${numbered.length} played` : "";
  const storyScene = storySceneShort(record, storySceneId);
  const mission = record.name || loc`Unnamed mission`;
  const chip = stateChip(state);
  return {
    inPlay: true,
    mission,
    state,
    chip,
    storyScene,
    dramatic: !!dramatic && !!storyScene,
    played,
    // The full line, for the tooltip: the title on screen is cut first.
    tooltip: [
      `${mission} ${chip}`,
      storyScene ? `${storyScene.title}${storyScene.suffix}` : "",
      dramatic && storyScene ? loc`DRAMATIC` : "",
      played
    ]
      .filter(Boolean)
      .join(" · "),
    facts
  };
}

/**
 * The mission Prep shows (6.3): the last one opened, else the mission in play, else the first Planned one.
 * @param {{id: string, state: string}[]} missions  in planned order
 * @param {string|null} [opened]  the mission the GC last opened in Prep
 * @param {string|null} [inPlayId]  the mission in play, if any
 * @returns {{id: string, state: string}|null}
 */
export function prepMissionOf(missions, opened = null, inPlayId = null) {
  const byId = id => (id ? missions.find(mission => mission.id === id) : null);
  return byId(opened) ?? byId(inPlayId) ?? missions.find(mission => mission.state === "planned") ?? null;
}

/**
 * The one filled button of a view (8): the first row that matches wins. Returns `{ action, missionId? }` or null.
 * Actions: nextTurn, groupInitiative, newMission, startMission, goToWrapup, beginSession, nextStoryScene,
 * endMission, postXPReport, awardStanding, fileMission.
 * @param {object} input
 * @param {string} input.view
 * @param {{started: boolean, npcUnrolled: number}|null} input.fight
 * @param {{shown: boolean, nextStep: number}|null} input.guide  the first mission guide (5.3)
 * @param {number} input.missions  how many missions exist
 * @param {string} input.setting  `settingState` of the `mission` setting
 * @param {string|null} input.firstPlannedId  the first Planned mission in planned order
 * @param {{id: string, state: string}|null} input.prepMission  the mission open in Prep
 * @param {boolean} input.anyStarted  whether any mission has ever started
 * @param {boolean} input.newSessionDay
 * @param {boolean} input.reportPosted
 * @param {boolean} input.standingUnpaid
 */
export function primaryAction({
  view,
  fight = null,
  guide = null,
  missions = 0,
  setting = "none",
  firstPlannedId = null,
  prepMission = null,
  anyStarted = false,
  newSessionDay = false,
  reportPosted = false,
  outstanding = null,
  standingUnpaid = false
} = {}) {
  if (fight?.started) return { action: "nextTurn" };
  // A disabled button is never the filled one: once every NPC has a Count, Begin combat is next.
  if (fight) return { action: fight.npcUnrolled ? "groupInitiative" : "nextTurn" };
  const playing = setting === "active" || setting === "ended";
  const start = firstPlannedId ? { action: "startMission", missionId: firstPlannedId } : null;
  if (view === "campaign" || view === "prep") {
    if (!playing && guide?.shown && guide.nextStep >= 2 && guide.nextStep <= 5) return null;
    if (view === "campaign") return !missions ? { action: "newMission" } : playing ? null : start;
    return !playing && prepMission?.state === "planned" && prepMission.id === firstPlannedId ? start : null;
  }
  if (view === "play") {
    if (!anyStarted) return null;
    if (setting === "ended") return { action: "goToWrapup" };
    if (newSessionDay) return { action: "beginSession" };
    return setting === "active" ? { action: "nextStoryScene" } : null;
  }
  if (view === "wrapup") {
    if (setting === "none") return null;
    if (outstanding) return outstanding[0] ?? (setting === "ended" ? { action: "fileMission" } : null);
    if (setting === "active") return { action: "endMission" };
    if (!reportPosted) return { action: "postXPReport" };
    if (standingUnpaid) return { action: "awardStanding" };
    return setting === "ended" ? { action: "fileMission" } : null;
  }
  return null;
}

const folded = text => String(text ?? "").toLocaleLowerCase();
/** Every word typed appears in the text, in any order. */
export const findMatches = (text, query) =>
  folded(query)
    .split(/\s+/)
    .filter(Boolean)
    .every(word => folded(text).includes(word));

/**
 * What Find lists for a query: the entries (a view's own, mission names) whose words or label hold every word typed.
 * @param {string} query
 * @param {{words?: string, label: string, view?: string, action?: string, missionId?: string}[]} entries
 */
export function findResults(query, entries = [], limit = 8) {
  if (!folded(query).trim()) return [];
  return entries.filter(entry => findMatches(`${entry.label} ${entry.words ?? ""}`, query)).slice(0, limit);
}

/** The line Find's status region says. */
export function findStatus(query, shown, listed) {
  if (!folded(query).trim()) return "";
  const total = shown + listed;
  return total
    ? loc`${total} ${countNoun(total, loc`match`, loc`matches`)}`
    : loc`Nothing in the console matches. Try another word.`;
}

/** Find's entries for the missions themselves: choosing one opens it in Prep. */
export function missionFindEntries(missions = []) {
  return missions.map(mission => ({
    label: loc`${mission.name} (${stateChip(mission.state) || loc`mission`})`,
    words: `${mission.code ?? ""} ${loc`mission`}`,
    view: "prep",
    missionId: mission.id
  }));
}
