/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Reads the world for the new console's frame and hands plain data to the pure rules in shell-view.mjs. The only
 * file of the shell that touches settings and documents.
 */
import { gcDiceStatus } from "../../../../services/gc-dice.mjs";
import { pendingRequests } from "../../../gc-relay.mjs";
import { openRolls } from "../../../../rules/narration.mjs";
import { getMission, getSceneState, missionEpoch, missionTeam } from "../../state.mjs";
import { missionJournals, missionRecordOf } from "../access.mjs";
import { consoleFact } from "./registry.mjs";
import { prepMissionOf, primaryAction, sessionAge, settingState, shellView, statusStrip } from "./shell-view.mjs";

const safe = (read, fallback) => {
  try {
    return read() ?? fallback;
  } catch {
    return fallback;
  }
};

/** An NPC no player owns, still in the fight, with no Count yet: the ones Roll NPC Initiative rolls for. */
const npcWithoutCount = combatant =>
  !Number.isFinite(combatant.initiative) &&
  combatant.actor?.type === "npc" &&
  !combatant.hasPlayerOwner &&
  !combatant.isDefeated;

/** Every mission as the frame needs it, in planned order. */
function missionRows() {
  const journals = safe(() => [...missionJournals()], []);
  return journals
    .map(journal => {
      const record = safe(() => missionRecordOf(journal), null);
      return record
        ? {
            id: journal.id,
            name: journal.name,
            state: record.state ?? "planned",
            order: record.order ?? 0,
            code: record.code ?? ""
          }
        : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/** Whether a team member of the setting's mission still has standing to be paid. */
const standingOwed = record => safe(() => missionTeam(record).some(actor => !record.standingPaid?.[actor.id]), false);

/**
 * Everything the frame shows and every view is handed, for one view choice.
 * @param {object} [options]
 * @param {object|null} [options.stored]  the GC's kept view choice (`gcConsoleView`)
 * @param {string|null} [options.missionId]  the mission the GC opened in Prep; without one, see `prepMissionOf`
 * @param {number} [options.now]
 */
export function shellContext({ stored = null, missionId = null, now = Date.now() } = {}) {
  const record = getMission(),
    setting = settingState(record),
    fightNow = globalThis.game?.combat ?? null,
    fight = fightNow
      ? { started: !!fightNow.started, npcUnrolled: (fightNow.turns ?? []).filter(npcWithoutCount).length }
      : null;
  const missions = consoleFact("missions", null) ?? missionRows(),
    firstPlanned = missions.find(mission => mission.state === "planned") ?? null;
  const dice = safe(() => gcDiceStatus(), {}),
    startedAt = dice.startedAt ? new Date(dice.startedAt).getTime() : null,
    session = sessionAge({ startedAt, startedOffset: Number(dice.startedOffset) || 0 }, now);
  const scene = safe(() => getSceneState(), {});
  // A view choice lasts as long as the state it was made in: this fight, or this mission outside one.
  const state = fightNow ? "combat" : setting === "filed" ? "none" : setting,
    key = fightNow?.id ?? missionEpoch() ?? null,
    view = shellView(state, stored, key);
  const playing = setting === "active" || setting === "ended";
  const prepMission = prepMissionOf(missions, missionId, playing ? (record.missionId ?? null) : null);
  return {
    view,
    state,
    key,
    setting,
    record: setting === "none" ? null : record,
    missions,
    missionId: prepMission?.id ?? null,
    fight,
    session,
    strip: statusStrip({
      record,
      storySceneId: scene.storySceneId ?? null,
      dramatic: !!scene.dramatic,
      nextPlanned: firstPlanned,
      missions: missions.length,
      gcDice: dice.value ?? 0,
      round: fightNow?.started ? fightNow.round : null,
      requests: safe(() => pendingRequests(), 0),
      openRolls: safe(() => openRolls(game.messages ?? [], { limit: Infinity }).length, 0),
      session
    }),
    primary: primaryAction({
      view,
      fight,
      guide: consoleFact("guide", null, { missionId }),
      missions: missions.length,
      setting,
      firstPlannedId: firstPlanned?.id ?? null,
      prepMission,
      anyStarted: consoleFact(
        "anyStarted",
        setting !== "none" || missions.some(mission => mission.state !== "planned")
      ),
      newSessionDay: session.newDay,
      reportPosted: !!record?.reportPosted,
      outstanding: view === "wrapup" ? consoleFact("wrapupWork", null, { record, setting }) : null,
      standingUnpaid: consoleFact("standingUnpaid", null) ?? standingOwed(record)
    })
  };
}
