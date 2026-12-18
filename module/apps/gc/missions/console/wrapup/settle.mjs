/**
 * Who owes an XP settlement, settling late and Won't settle, bound to the world (GC Console plan 6.5, 6.10, 11.1).
 * The rule is plans/settle.mjs; this file reads the actors and journals.
 *
 *   owedMissions()                   filed missions with agents still to settle, most recently played first:
 *                                    `[{ id, name, agents: [{ id, name }] }]` (Campaign's "to settle", Start's list)
 *   teamLedgers(record)              the team's agents as `settlementStanding` takes them
 *   settleLate(journalId, actorId)   today's settle prompt, prefilled from that mission and booked under its period
 *   wontSettle(journalId, actorId)   waives the agent, with an Undo note
 */
import { loc } from "../../../../../i18n.mjs";
import { refuse } from "../../../../../error-notices.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { missionJournals, missionRecordOf } from "../../access.mjs";
import { missionOp } from "../../ops.mjs";
import { recordBaseXP } from "../../plans/end.mjs";
import { allowMissionUndo, postMissionUndo } from "../../plans/next-story-scene-ops.mjs";
import { settlementPeriod, settlementStanding } from "../../plans/settle.mjs";
import { missionState } from "../../record.mjs";
import { runningPeriod } from "./ops.mjs";

allowMissionUndo("undoWontSettle");

/** The team's agents still in the world (a deleted agent never owes), with their reward ledgers. */
export function teamLedgers(record) {
  return (record?.team ?? [])
    .map(id => game.actors?.get(id))
    .filter(actor => actor?.type === "agent")
    .map(actor => ({ id: actor.id, name: characterName(actor), rewards: actor.system?.missionXPRewards ?? {} }));
}

export const standingOf = record => settlementStanding(record, teamLedgers(record), runningPeriod());

export function owedMissions() {
  // The filed mission the setting still holds settles under the period running when it has none of its own (an
  // older or migrated record): Start stamps that period on it, and the list must read the same before and after.
  const held = game.settings.get("spycraft2", "mission")?.missionId ?? null;
  return missionJournals()
    .map(journal => ({ journal, record: missionRecordOf(journal) }))
    .filter(
      ({ journal, record }) =>
        record &&
        missionState(record) === "filed" &&
        (record.periodKey != null || (held != null && journal.id === held))
    )
    .sort(
      (a, b) =>
        (b.record.playedOrder ?? 0) - (a.record.playedOrder ?? 0) ||
        (a.journal.id < b.journal.id ? -1 : a.journal.id > b.journal.id ? 1 : 0)
    )
    .map(({ journal, record }) => ({ id: journal.id, name: journal.name, agents: standingOf(record).owed }))
    .filter(mission => mission.agents.length);
}

const missionOf = journalId => {
  const journal = game.journal?.get(journalId),
    record = journal ? missionRecordOf(journal) : null;
  return record ? { journal, record } : null;
};

const WAIVED = actor => loc`${characterName(actor)} won't settle XP for this mission. Undo that first.`;

/** Settle an agent's XP for a mission that may no longer be the one running, under that mission's own period. */
export async function settleLate(journalId, actorId, { resettle = null } = {}) {
  const mission = missionOf(journalId),
    actor = game.actors?.get(actorId);
  if (!mission || !actor) return refuse(loc`That mission or agent no longer exists.`);
  // The figures are read from the record now and again when the dialog is confirmed (`read`).
  const figuresOf = record => {
    const kept = record.settlementFigures;
    return {
      // A mission ended by an older build kept no figures: it settles on what it reads now.
      baseXP: Number.isSafeInteger(kept?.baseXP) ? kept.baseXP : recordBaseXP(record, record.qualitiesAtEnd ?? []),
      threatLevel: Number.isSafeInteger(kept?.threatLevel ?? record.threatLevel)
        ? (kept?.threatLevel ?? record.threatLevel)
        : null
    };
  };
  const { record } = mission,
    periodKey = settlementPeriod(record, runningPeriod());
  if (record.settleWaived?.[actorId]) return refuse(WAIVED(actor));
  if (!["ended", "filed"].includes(missionState(record)))
    return refuse(loc`That mission is in play again: agents settle once it has ended.`);
  return actor.settleMissionXP({
    settlement: {
      periodKey,
      ...(resettle ? { resettle } : {}),
      ...figuresOf(record),
      // Read again at confirmation: a mission resumed meanwhile, or its journal reused for another period, no
      // longer settles (null refuses).
      read: () => {
        const now = missionOf(journalId)?.record;
        // Won't settle stands until its Undo: a waiver made while the prompt was open refuses too.
        const settles =
          now &&
          !now.settleWaived?.[actorId] &&
          ["ended", "filed"].includes(missionState(now)) &&
          settlementPeriod(now, runningPeriod()) === periodKey;
        return settles ? figuresOf(now) : null;
      }
    }
  });
}

/** Won't settle: the agent stops owing for that mission, for good unless its Undo note is pressed. */
export async function wontSettle(journalId, actorId) {
  if (!journalId) return refuse(loc`A mission from before journals is settled from today's prompt only.`);
  const mission = missionOf(journalId),
    actor = game.actors?.get(actorId);
  if (!mission) return refuse(loc`That mission no longer exists.`);
  const result = await missionOp("wontSettle", { journalId, actorId });
  if (!result.ok) return refuse(result.message ?? loc`That could not be saved.`);
  if (result.result?.changed)
    await postMissionUndo(
      loc`${actor ? characterName(actor) : loc`An agent`} won't settle XP for ${mission.journal.name}.`,
      "undoWontSettle",
      { journalId, actorId }
    );
  return result;
}
