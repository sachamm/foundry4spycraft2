/**
 * Who still owes an XP settlement for a mission, and Won't settle (GC Console plan 6.5, 6.10, 11.1).
 * Pure functions over plain objects, and the two named operations.
 *
 * A mission's settlements are booked on each agent under the mission usage period that ran when it started
 * (`record.periodKey`; a record without one, started by an older build, uses the period running now, which the
 * caller passes). One rule says who owes, for the mission in Wrap-up and for every Filed one: a team agent that
 * still exists, has no reward under that key, and has not been waived with Won't settle.
 */
import { loc } from "../../../../i18n.mjs";
import { Refusal } from "../../../../error-notices.mjs";
import { missionState } from "../record.mjs";
import { withFigures } from "./end.mjs";

/** The key a mission period has in an agent's reward and award ledgers. */
export const rewardKey = period => encodeURIComponent(String(period ?? "initial")).replaceAll(".", "%2E");

/** The period a record settles under: its own, else the one given (the period running). */
export const settlementPeriod = (record, running = "initial") => String(record?.periodKey ?? running ?? "initial");

/** Whether an agent's rewards hold a settlement for that period that Resume has not reopened. */
export function settledUnder(rewards, period) {
  const reward = rewards?.[rewardKey(period)];
  return !!reward && !reward.reopened;
}

/**
 * The team's agents by where their settlement stands.
 * @param {object} record
 * @param {{ id: string, name: string, rewards: object }[]} team  the team's agents still in the world
 * @param {string} [running]  the mission usage period running now
 * @returns {{ period: string, settled: object[], owed: object[], waived: object[] }}
 */
export function settlementStanding(record, team = [], running = "initial") {
  const period = settlementPeriod(record, running),
    out = { period, settled: [], owed: [], waived: [] };
  for (const agent of team) {
    if (!agent?.id) continue;
    const row = { id: agent.id, name: agent.name ?? "" };
    if (settledUnder(agent.rewards, period)) out.settled.push(row);
    else if (record?.settleWaived?.[agent.id]) out.waived.push(row);
    else out.owed.push(row);
  }
  return out;
}

const settles = record => {
  const state = record ? missionState(record) : "planned";
  if (state === "planned") throw new Refusal(loc`A mission that has not started has nothing to settle.`);
  return record;
};

/** `wontSettle` and `undoWontSettle` take `{ journalId?, actorId }`; the first returns whether it changed anything. */
export const SETTLE_OPS = Object.freeze({
  wontSettle: {
    writes: ["mission", "journal"],
    apply(current, { actorId } = {}) {
      const record = settles(current.record);
      if (!actorId) throw new Refusal(loc`Choose the agent who will not settle.`);
      if (record.settleWaived?.[actorId]) return { result: { changed: false } };
      return {
        record: withFigures(record, { settleWaived: { ...(record.settleWaived ?? {}), [actorId]: true } }),
        result: { changed: true }
      };
    }
  },
  undoWontSettle: {
    writes: ["mission", "journal"],
    apply(current, { actorId } = {}) {
      const record = settles(current.record);
      if (!record.settleWaived?.[actorId]) return { result: { changed: false } };
      const { [actorId]: _gone, ...rest } = record.settleWaived;
      return { record: withFigures(record, { settleWaived: rest }), result: { changed: true } };
    }
  }
});
