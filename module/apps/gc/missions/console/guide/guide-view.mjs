/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The first mission guide's rules (workstream P, docs/design/gc-console.md 5.3): six steps to build and start a
 * first mission, ticked from what the world already holds. Pure: plain objects in, plain objects out.
 *
 * Where the plan leaves a choice, this file takes the smallest rule:
 *   - "Close" takes the guide away for this user; folding it (the summary and the next step) is a separate thing
 *     and is not stored.
 *   - The guide is gone for good once any mission has started (19.2), so it is only ever drawn with nothing in
 *     play, and step 6 is the last thing it offers. Planning is optional: Start works from step 2 on.
 *   - The steps need not be done in order: the next step is the first one not done.
 *   - A step's button is drawn only when its target exists: steps 3 to 5 need a numbered story scene.
 *   - Step 1 is done when the guide has a mission to speak of (one that is not Filed or deleted).
 */
import { loc } from "../../../../../i18n.mjs";
import { missionState } from "../../record.mjs";
import { numberedStoryScenes } from "../shell-view.mjs";

export const GUIDE_STEPS = 6;
/** The views the guide is drawn in. */
export const GUIDE_VIEWS = Object.freeze(["campaign", "prep"]);

const scenesOf = record => Object.values(record?.storyScenes ?? {});
const stateOf = mission => mission.state ?? missionState(mission.record);
const playing = mission => ["active", "ended"].includes(stateOf(mission));
const lists = (scene, key) => Array.isArray(scene?.[key]) && scene[key].length > 0;

/**
 * Whether a first mission is under way: some mission has started (it is Active, Ended or Filed, or a story scene of
 * it has been played). From then on the guide is gone for everybody and cannot be brought back (plan 19.2, which
 * replaces 5.3's "a Start pressed early keeps the guide in Prep").
 * @param {Array<{record: object}>} missions
 */
export function guideUnderWay(missions = []) {
  return missions.some(
    mission => stateOf(mission) !== "planned" || scenesOf(mission.record).some(scene => Boolean(scene.played))
  );
}

/**
 * The mission the guide speaks of: the one open in Prep unless it is Filed, else the one in play, else the first
 * Planned one in planned order.
 * @param {Array<{id: string, state?: string, record: object}>} missions  in planned order
 * @param {string|null} prepMissionId
 * @returns {object|null} the entry of `missions`
 */
export function guideMission(missions = [], prepMissionId = null) {
  const open = prepMissionId ? missions.find(mission => mission.id === prepMissionId) : null;
  if (open && stateOf(open) !== "filed") return open;
  return missions.find(playing) ?? missions.find(mission => stateOf(mission) === "planned") ?? null;
}

/** Whether this world's missions came from the old console: Close then starts pressed. */
export const guideStartsClosed = (missions = []) =>
  missions.some(mission => mission.record?.legacy === true || mission.migrated === true);

/**
 * Each step's "done" as a boolean, by step number.
 * @param {object} input
 * @param {Array} input.missions
 * @param {object|null} input.mission  the guide's mission
 * @param {boolean} input.mapSkipped  Skip was pressed on step 3
 */
export function guideDone({ missions = [], mission = null, mapSkipped = false } = {}) {
  const record = mission?.record ?? null,
    scenes = scenesOf(record),
    numbered = numberedStoryScenes(record);
  return {
    // A world holding only Filed missions has none to build: creating one is still the first step.
    1: mission != null,
    2: scenes.filter(scene => scene.kind !== "intel" && !scene.extra).length >= 2,
    3: mapSkipped || numbered.some(scene => lists(scene, "maps")),
    4: scenes.some(scene => lists(scene, "objectives")),
    5: scenes.some(scene => lists(scene, "antagonists")),
    6: missions.some(playing)
  };
}

const stepText = () => ({
  1: { label: loc`Create a mission`, button: loc`New mission…` },
  2: {
    label: loc`Add two story scenes; make one dramatic`,
    short: loc`Add two story scenes`,
    button: loc`Add story scenes`,
    hint: loc`Make dramatic is in a row's menu. Or skip planning: Start works with just a name.`
  },
  3: { label: loc`Link a map (optional)`, short: loc`Link a map`, button: loc`Pick a map…` },
  4: { label: loc`Add an objective to a story scene`, short: loc`Add an objective`, button: loc`Add an objective` },
  5: {
    label: loc`Add an antagonist (place it if its story scene has a map)`,
    short: loc`Add an antagonist`,
    button: loc`Add antagonist…`
  },
  6: { label: loc`Start the mission at the table`, short: loc`Start the mission` }
});

/** The Start button names the mission; the stylesheet cuts a long name (6.5) and the tooltip keeps it whole. */
const startLabel = name => loc`Start ${String(name ?? "").trim() || loc`the mission`}…`;

/** What step 6 says under its button; the Readiness sentence only when a count is known and not zero. */
function startHint(readiness) {
  const press = loc`Press Start when your players sit down: it fixes the Threat Level and rolls for the team.`;
  if (!Number.isInteger(readiness) || readiness <= 0) return press;
  const notes =
    readiness === 1
      ? loc`Readiness: 1 note; check it before the session.`
      : loc`Readiness: ${readiness} notes; check them before the session.`;
  return `${press} ${notes}`;
}

/**
 * Where a step's button goes: the registered console action it calls and the data its button carries.
 * `at` and `key` are read by Prep's `openStoryScene` (which story scene's editor, and where in it).
 */
function stepTarget(number, mission, readiness) {
  if (number === 1) return { action: "newMission" };
  if (!mission) return null;
  const numbered = numberedStoryScenes(mission.record),
    first = numbered[0] ?? null,
    mapped = numbered.find(scene => lists(scene, "maps")) ?? null,
    at = (scene, where) => (scene ? { action: "openStoryScene", key: scene.id, at: where } : null);
  switch (number) {
    case 2:
      return { action: "addStoryScenes" };
    case 3:
      return at(numbered.find(scene => !lists(scene, "maps")) ?? null, "maps");
    case 4:
      return at(first, "objective");
    case 5: {
      const target = at(mapped ?? first, "antagonist");
      return target && !mapped ? { ...target, hint: loc`Place it once a map is linked.` } : target;
    }
    default:
      return stateOf(mission) === "planned"
        ? { action: "startMission", label: startLabel(mission.name), hint: startHint(readiness) }
        : null;
  }
}

/**
 * The guide for one draw.
 * @param {object} input
 * @param {Array<{id: string, name: string, state?: string, record: object, migrated?: boolean, deleted?: boolean}>} input.missions
 *   every mission in planned order; the mission in play carries the setting's record, and one in Deleted missions
 *   carries `deleted: true`
 * @param {string|null} [input.prepMissionId]  the mission open in Prep
 * @param {string|null} [input.view]  the view on screen; null asks only for the facts every view shares
 * @param {{closed?: boolean|null, mapSkipped?: boolean}} [input.user]  what this user chose
 * @param {boolean|null} [input.fold]  true folded, false unfolded, null the default
 * @param {number|null} [input.readiness]  the guide's mission's Readiness notes, when Prep can count them
 * @returns {object} `available` (no first mission is under way), `closed`, `shown` (the guide is on for this
 *   user), `visible` (drawn in `view`), `open`, `mission`, `steps`, `done`, `total`, `nextStep`, `next`,
 *   `holdsReadiness` and `quickstart` (no mission has been filed yet)
 */
export function guideState({
  missions: every = [],
  prepMissionId = null,
  view = null,
  user = {},
  fold = null,
  readiness = null
} = {}) {
  // What happened stays true of a deleted mission (played, filed, moved from the old console); it is only no
  // target for a step.
  const missions = every.filter(mission => !mission.deleted),
    available = !guideUnderWay(every),
    closed = typeof user?.closed === "boolean" ? user.closed : guideStartsClosed(every),
    shown = available && !closed,
    inPlay = missions.some(playing),
    mission = guideMission(missions, prepMissionId),
    done = guideDone({ missions, mission, mapSkipped: user?.mapSkipped === true }),
    text = stepText(),
    numbers = Array.from({ length: GUIDE_STEPS }, (unused, index) => index + 1),
    nextStep = numbers.find(number => !done[number]) ?? null;
  const steps = numbers.map(number => {
    const target = done[number] ? null : stepTarget(number, mission, readiness),
      isNext = number === nextStep;
    return {
      number,
      label: `${number}. ${text[number].label}`,
      short: `${number}. ${text[number].short ?? text[number].label}`,
      done: done[number],
      next: isNext,
      status: done[number] ? loc`done` : isNext ? loc`next` : "",
      hint: [text[number].hint, target?.hint].filter(Boolean).join(" "),
      button: target
        ? {
            label: target.label ?? text[number].button,
            action: target.action,
            missionId: mission?.id ?? "",
            key: target.key ?? "",
            at: target.at ?? "",
            cut: target.action === "startMission"
          }
        : null,
      skip: number === 3 && !done[3]
    };
  });
  const count = numbers.filter(number => done[number]).length;
  return {
    available,
    closed,
    shown,
    visible: shown && (view === "prep" || (view === "campaign" && !inPlay)),
    open: typeof fold === "boolean" ? !fold : view === "campaign" && missions.length === 0,
    mission: mission ? { id: mission.id, name: mission.name } : null,
    steps,
    done: count,
    total: GUIDE_STEPS,
    summary: loc`First mission guide: ${count} of ${GUIDE_STEPS} done`,
    nextStep,
    next: steps.find(step => step.next) ?? null,
    holdsReadiness: shown && !inPlay && nextStep >= 2 && nextStep <= 5,
    quickstart: !user?.quickstartDismissed && !every.some(mission => stateOf(mission) === "filed")
  };
}

/**
 * What the shell and the other views read through `consoleFact("guide")`.
 * `shown` and `nextStep` decide the filled button (8); `holdsReadiness` keeps Prep's Readiness closed; `canShow`
 * says "Show the first mission guide" has something to bring back; `quickstart` adds the quickstart row to Play.
 */
export const guideFact = state => ({
  shown: state.shown,
  nextStep: state.nextStep,
  holdsReadiness: state.holdsReadiness,
  canShow: state.available && state.closed,
  quickstart: state.quickstart
});
