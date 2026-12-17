/**
 * Begin session, as its dialog shows it (GC Console plan v17, 6.5 "Begin session"; rules pp.61, 397). Pure.
 *
 * `beginSessionPlan(world)` takes
 *
 *   { mission, missionName,          the Active mission's record and name, or null
 *     next: { name, caliber },       the first Planned mission, or null
 *     team, levels,                  how many agents are on the team, and their career levels
 *     pool: { startedAt, startedOffset, playersPresent },   the GC's pool as stored
 *     now, offset,                   the wall clock and this client's minutes east of UTC
 *     fights,                        the fights running, in words, or ""
 *     storyScene }                   the story scene in play, in words, or null
 *
 * and returns `{ lines, caliber: { value, choose, note }, present, again }`: the lines above the fields, the Caliber
 * the pool is sized for (chosen by the GC only while no mission is Active), the number of agents to suggest and
 * whether a session already began today. `gcDiceTotal(present, caliber, team)` is the line that follows the fields.
 */
import { countNoun, loc } from "../../../../i18n.mjs";
import { threatBonusActionDice } from "../../../../rules/gc/mission.mjs";
import { sessionAge } from "../console/shell-view.mjs";
import { missionState } from "../record.mjs";
import { caliberLabel } from "./start.mjs";

const two = value => String(value).padStart(2, "0");
/** A moment as the time of day in a UTC offset (minutes east): "14:02". */
export function timeOfDay(ms, offsetMinutes = 0) {
  const minutes = Math.floor((ms + offsetMinutes * 60000) / 60000),
    ofDay = ((minutes % 1440) + 1440) % 1440;
  return `${two(Math.floor(ofDay / 60))}:${two(ofDay % 60)}`;
}

/** "GC dice: 3 present + 2 × Caliber II = 7", with a note when more are present than the team holds. */
export function gcDiceTotal(present, caliber, team = 0) {
  const text = loc`GC dice: ${present} present + 2 × Caliber ${caliberLabel(caliber)} = ${present + 2 * caliber}.`;
  if (!present) return `${text} ${loc`Check: nobody present.`}`;
  return team && present > team
    ? `${text} ${loc`That is more than the team's ${team} ${countNoun(team, loc`agent`, loc`agents`)}: count guests only.`}`
    : text;
}

export function beginSessionPlan({
  mission = null,
  missionName = "",
  next = null,
  team = 0,
  levels = [],
  pool = {},
  now = 0,
  offset = 0,
  fights = "",
  storyScene = null
} = {}) {
  const active = Boolean(mission) && missionState(mission) === "active",
    began = Number.isFinite(pool?.startedAt) ? pool.startedAt : null,
    storedOffset = Number(pool?.startedOffset) || 0,
    again = began !== null && !sessionAge({ startedAt: began, startedOffset: storedOffset }, now).newDay,
    present = Math.max(0, Math.trunc(Number(pool?.playersPresent) || 0));
  const lines = [];
  if (again)
    lines.push(
      loc`A session began today at ${timeOfDay(began, storedOffset)} with ${present} ${countNoun(present, loc`agent`, loc`agents`)} present. If this is a new sitting, begin another.`
    );
  if (fights) lines.push(loc`A fight is running (${fights}).`);
  lines.push(loc`Start a new session: abilities usable once per session come back and each agent's action dice reset.`);
  // A mission's first session names the story scene in play.
  if (active && storyScene && !(began !== null && began >= (Number(mission.startedAt) || 0)))
    lines.push(loc`${missionName}'s first session. Story scene in play: ${storyScene}.`);
  if (active && mission.threatLevel) {
    const extra = threatBonusActionDice(mission.threatLevel, levels);
    lines.push(
      extra
        ? loc`Threat Level ${mission.threatLevel} gives each agent ${extra} more starting action ${countNoun(extra, loc`die`, loc`dice`)} (p.61); campaign qualities may add more.`
        : loc`Threat Level ${mission.threatLevel} is not far enough above the team's level to add starting action dice (p.61); campaign qualities may still change them.`
    );
  } else lines.push(loc`Campaign qualities may change the agents' starting action dice.`);
  const caliber = active
    ? { value: mission.caliber, choose: false, note: loc`${missionName}` }
    : {
        value: next?.caliber ?? 1,
        choose: true,
        note: next ? loc`${next.name}, next` : loc`no mission planned`
      };
  return { lines, caliber, present: Math.max(1, team), again, offset };
}

/** How many are present, as typed: a blank keeps the suggestion, anything else is a whole number from 0. The
 * live total and the save read it the same way, so the pool made is the one the GC saw. */
export const presentOf = (typed, suggested) => {
  const text = String(typed ?? "").trim();
  return text === "" ? suggested : Math.max(0, Math.trunc(Number(text)) || 0);
};
