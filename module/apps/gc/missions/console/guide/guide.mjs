/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The first mission guide in the new GC Console (workstream P, docs/design/gc-console.md 5.3): the thin layer over
 * guide-view.mjs. It reads the world, registers the guide as a console panel with its actions, and gives the shell
 * the `guide` fact its filled button waits on.
 *
 * How the other views meet it (nobody imports this file):
 *   - Place: the panel is drawn above the view. A view that wants it elsewhere holds one empty
 *     `<div data-guide-slot hidden></div>`; after each draw the guide moves into it (Prep: under header and facts).
 *   - `consoleFact("guide")` is `{ shown, nextStep, holdsReadiness, canShow, quickstart }` (see `guideFact`).
 *   - Prep's "Show the first mission guide" is a button with `data-action="showGuide"`, drawn while `canShow`.
 *   - A step button first opens the guide's mission in Prep, then calls the console action that owns the target,
 *     with the pressed button as `target` (`data-mission-id`, `data-key` a story scene id, `data-at`):
 *     `newMission` (Campaign), `openStoryScene` (Prep; `data-at` is maps, objective or antagonist),
 *     `startMission` (Start). Step 2 only focuses Prep's `[data-guide-target="quickAdd"]`.
 *   - `consoleFact("readinessCount")`, when a view registers it, is `missionId => number` for step 6's line.
 *
 * What a user chose (Close, Skip) is kept on the User document, `flags.spycraft2.missionGuide`; the fold is kept
 * for the session only.
 */
import { loc } from "../../../../../i18n.mjs";
import { missionInPlay, missionJournals, missionRecordOf } from "../../access.mjs";
import { missionState } from "../../record.mjs";
import { consoleAction, consoleFact, registerConsoleFact, registerConsolePanel } from "../registry.mjs";
import { GUIDE_VIEWS, guideFact, guideMission, guideState } from "./guide-view.mjs";

const SYSTEM = "spycraft2";
const USER_FLAG = "missionGuide";
const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/guide/guide.hbs";
const QUICKSTART = "https://github.com/sachamm/foundry4spycraft2/blob/main/docs/gc-quickstart.md";
const QUICK_ADD = '[data-guide-target="quickAdd"]';

/** Folded or not, by view, until the page reloads: null is the default (5.3). */
const folds = new Map();

const safe = (read, fallback) => {
  try {
    return read() ?? fallback;
  } catch {
    return fallback;
  }
};

/** One read of the world serves a whole draw (the fact, the panel's `when` and its `prepare`). */
let read = null;

/** Every mission with its record, in planned order; the mission in play reads the setting's record. */
function worldMissions() {
  if (read) return read;
  setTimeout(() => (read = null), 0);
  return (read = readMissions());
}

function readMissions() {
  const inPlay = safe(() => missionInPlay(), null),
    live = new Set(safe(() => [...missionJournals()], []).map(journal => journal.id));
  // Deleted missions come along, marked: one of them may be the proof that a first mission was played.
  return safe(() => [...missionJournals({ deleted: true })], [])
    .map(journal => {
      const record = journal.id === inPlay?.id ? inPlay.record : safe(() => missionRecordOf(journal), null);
      return record
        ? {
            id: journal.id,
            name: journal.name,
            state: missionState(record),
            order: record.order ?? 0,
            record,
            migrated: Boolean(journal.flags?.[SYSTEM]?.missionSource),
            deleted: !live.has(journal.id)
          }
        : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.order - b.order || String(a.name).localeCompare(String(b.name)));
}

const userChoices = () => safe(() => globalThis.game?.user?.getFlag?.(SYSTEM, USER_FLAG), {});
const keepChoice = change => globalThis.game.user.setFlag(SYSTEM, USER_FLAG, { ...userChoices(), ...change });

/**
 * The guide as the world stands, for one console's draw.
 * @param {string|null} view  the view on screen (null: only what every view shares)
 * @param {string|null} [prepMissionId]  the mission open in Prep in the console being drawn. The sidebar tab and
 *   its window can each have their own, so a draw passes its shell's; only a caller without a shell leaves it out.
 */
function readGuide(view = null, prepMissionId = globalThis.ui?.gc?.missionId ?? null) {
  const missions = worldMissions(),
    mission = guideMission(
      missions.filter(entry => !entry.deleted),
      prepMissionId
    ),
    // Wherever Start is on offer (it can be before step 6 is next), its note carries the Readiness count.
    readiness = mission ? safe(() => consoleFact("readinessCount", null)?.(mission.id), null) : null;
  return guideState({ missions, prepMissionId, view, user: userChoices(), fold: folds.get(view) ?? null, readiness });
}

/** Run the console action another view registered, as if the guide's button were its own. */
async function hand(name, event, target, app) {
  const handler = consoleAction(name);
  if (handler) await handler.call(app, event, target, app);
}

/** After a draw: the guide goes to the view's slot when it has one, and a fold is remembered for the session. */
function onRender(panels, context, app) {
  const root = app?.element ?? panels?.closest?.(".gc-shell") ?? panels?.ownerDocument,
    guide = panels?.querySelector?.(".gc-guide") ?? null;
  if (!guide) return;
  const slot = root?.querySelector?.(".gc-view [data-guide-slot]") ?? null;
  if (slot) {
    slot.replaceChildren(guide);
    slot.hidden = false;
    if (!panels.children.length) panels.hidden = true;
  }
  const details = guide.querySelector("details");
  // Drawing an open <details> queues a toggle of its own: only a change from what was drawn is the GC's.
  let drawn = Boolean(context.open);
  details?.addEventListener("toggle", () => {
    if (details.open === drawn) return;
    drawn = details.open;
    folds.set(context.view, !drawn);
  });
}

/** Register the guide with the console. Called once in `init`. */
export function registerMissionGuide() {
  // The shell may hand a fact the console it is drawing (`{ missionId }`); without it the main console is read.
  registerConsoleFact("guide", shell => guideFact(readGuide(null, shell?.missionId)));
  registerConsolePanel("guide", {
    template: TEMPLATE,
    when: shell => GUIDE_VIEWS.includes(shell.view) && readGuide(shell.view, shell.missionId).visible,
    prepare: shell => ({
      ...readGuide(shell.view, shell.missionId),
      view: shell.view,
      text: {
        close: loc`Close`,
        closeHint: loc`Take the guide away. More mission tools in Prep brings it back.`,
        nextUp: loc`Next:`,
        skip: loc`Skip`,
        skipHint: loc`A map is optional: go on without one.`,
        allDone: loc`All six steps are done.`,
        quickstart: loc`The GC quickstart explains each step.`,
        openQuickstart: loc`Open quickstart`,
        quickstartUrl: QUICKSTART
      }
    }),
    // Written as a literal so the template test finds each name.
    actions: {
      /** A step's button: the guide's mission opens in Prep first, then the step's own place. */
      async guideStep(event, target, app) {
        const { step, missionId } = target.dataset;
        if (step === "1") return hand("newMission", event, target, app);
        if (!missionId) return null;
        await app.showView("prep", { missionId, focus: step === "2" ? QUICK_ADD : null });
        if (step === "6") return hand("startMission", event, target, app);
        return step === "2" ? null : hand("openStoryScene", event, target, app);
      },
      async skipGuideMap() {
        await keepChoice({ mapSkipped: true });
      },
      async closeGuide(event, target, app) {
        await keepChoice({ closed: true });
        const text = loc`First mission guide closed. To bring it back, open More mission tools in Prep.`;
        globalThis.ui?.notifications?.info?.(text);
        app.announce?.(text);
      },
      async showGuide(event, target, app) {
        await keepChoice({ closed: false });
        folds.clear();
        app.focusAfter?.(".gc-guide summary");
      },
      async dismissQuickstart(event, target, app) {
        await keepChoice({ quickstartDismissed: true });
        app.announce?.(loc`First session quickstart dismissed.`);
      }
    },
    onRender
  });
}
