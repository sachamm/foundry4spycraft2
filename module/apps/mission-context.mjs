/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What a player's sheet says about the mission being played (docs/design/player-experience.md §5.1): its name and
 * Caliber, whether the Caliber rose in this scene, and a link to the Briefing when the GC has shown one.
 *
 * Only what the current user may read is ever returned: a page counts when Foundry's own permission test gives the
 * user Observer on it, and the GC-only Mission summary never counts. Nothing here names a page or counts pages, so
 * a handout the GC has not shown leaves no trace on a player's sheet.
 */
import { loc } from "../i18n.mjs";
import { refuse } from "../error-notices.mjs";
import { romanCaliber } from "../rules/gear-readiness.mjs";

const SYSTEM = "spycraft2";
const read = (key, fallback) => {
  try {
    return globalThis.game?.settings?.get(SYSTEM, key) ?? fallback;
  } catch {
    return fallback;
  }
};

/** The mission being played, or null between missions: `{ id, name, caliber, journal, record }`. */
export function activeMission() {
  const record = read("mission", null);
  if (!record) return null;
  const active = record.state ? record.state === "active" : record.active === true && record.ended !== true;
  if (!active) return null;
  const journal = (record.missionId && globalThis.game?.journal?.get?.(record.missionId)) || null;
  const caliber =
    Number.isSafeInteger(record.caliber) && record.caliber >= 1 && record.caliber <= 5 ? record.caliber : 0;
  return { id: record.missionId ?? null, name: journal?.name || record.name || "", caliber, journal, record };
}

/**
 * The Caliber the mission rose to in the story scene still being played, or 0. The mark is written with the scene
 * it belongs to, so the next story scene and the end of the mission clear it without another write; an Undo that
 * puts the Caliber back stops it matching.
 */
export function caliberRoseInScene(mission = activeMission()) {
  if (!mission?.caliber) return 0;
  const state = read("sceneState", {}),
    scene = String(read("usagePeriods", {})?.scene ?? "initial");
  return state?.scene === scene && Number(state.caliberRoseInScene) === mission.caliber ? mission.caliber : 0;
}

const canRead = (page, user) => {
  try {
    return page?.type !== "mission" && page?.testUserPermission?.(user, "OBSERVER") === true;
  } catch {
    return false;
  }
};

/**
 * The page the Briefing link opens for this user: the Intel Phase's Briefing when they may read it, else the first
 * page they may read, in the journal's own order. Null when the GC has shown them nothing.
 */
export function briefingPage(user = globalThis.game?.user, mission = activeMission()) {
  const journal = mission?.journal;
  if (!journal || !user) return null;
  const pages = [...(journal.pages ?? [])]
    .filter(page => canRead(page, user))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  if (!pages.length) return null;
  const intel = Object.values(mission.record?.storyScenes ?? {}).find(scene => scene?.kind === "intel");
  const page = pages.find(candidate => candidate.id === intel?.notesPageId) ?? pages[0];
  return { journal, page };
}

/** Open the Briefing at its page, in the journal's own sheet, so the other shown handouts are one click away. */
export function openBriefing(user = globalThis.game?.user) {
  const found = briefingPage(user);
  // Asked again here: the GC may have hidden the page since the sheet was drawn.
  if (!found) return refuse(loc`The GC has not shared a briefing for this mission.`);
  return found.journal.sheet.render({ force: true, pageId: found.page.id });
}

/** What the Gear tab and the Play strip show about the mission, for this user; null between missions. */
export function missionContext(user = globalThis.game?.user) {
  const mission = activeMission();
  if (!mission) return null;
  const roman = romanCaliber(mission.caliber);
  const rose = caliberRoseInScene(mission);
  return {
    name: mission.name || loc`Mission`,
    caliber: mission.caliber,
    caliberLabel: roman ? loc`Caliber ${roman}` : "",
    cue: roman
      ? loc`Caliber ${roman}: mission gear up to Caliber ${roman} is available; issued gear uses picks and returns at mission end; personal possessions cost 0 picks.`
      : loc`Issued gear uses picks and returns at mission end; personal possessions cost 0 picks.`,
    rose: rose > 0,
    roseLabel: loc`Caliber rose — gear swap allowed`,
    roseTip: loc`The Caliber rose in this story scene: at its end you may swap mission gear for picks at the new Caliber.`,
    briefing: !!briefingPage(user, mission),
    briefingLabel: loc`Briefing`,
    briefingTip: loc`Open the mission briefing the GC shared.`
  };
}

const JOURNAL_HOOKS = [
  "createJournalEntryPage",
  "updateJournalEntry",
  "updateJournalEntryPage",
  "deleteJournalEntry",
  "deleteJournalEntryPage"
];
const SETTING_KEYS = [`${SYSTEM}.mission`, `${SYSTEM}.sceneState`, `${SYSTEM}.usagePeriods`];

/**
 * Keep an open sheet's mission line and Briefing link true while it is open: a page the GC shows appears, and one
 * the GC hides goes, without a reload. `onChange(reason)` runs only when what this user would see has changed
 * (`reason` is "caliber", "mission" or "briefing").
 * @returns {() => void} stop watching (call it when the sheet closes)
 */
export function watchMissionContext(onChange, { hooks = globalThis.Hooks, user = () => globalThis.game?.user } = {}) {
  if (!hooks?.on) return () => {};
  const signature = () => {
    const context = missionContext(user());
    const mission = activeMission();
    return {
      mission: `${mission?.id ?? ""}|${mission?.record?.recordId ?? ""}|${context?.name ?? ""}`,
      caliber: `${context?.caliber ?? ""}|${context?.rose ?? ""}`,
      briefing: `${context?.briefing ?? ""}|${context ? (briefingPage(user(), mission)?.page?.id ?? "") : ""}`
    };
  };
  let last = signature();
  const check = () => {
    const next = signature();
    const reason = ["mission", "caliber", "briefing"].find(key => next[key] !== last[key]);
    last = next;
    if (reason) onChange(reason);
  };
  const ids = JOURNAL_HOOKS.map(name => [name, hooks.on(name, check)]);
  for (const name of ["updateSetting", "createSetting"])
    ids.push([name, hooks.on(name, setting => SETTING_KEYS.includes(setting?.key) && check())]);
  return () => {
    for (const [name, id] of ids) hooks.off(name, id);
  };
}
