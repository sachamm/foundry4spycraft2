import { countNoun, loc } from "../i18n.mjs";
import { campaignVitalityDie, campaignXP } from "./campaign-creation.mjs";
import { ownedCrossroadsTitle } from "./crossroads-xp.mjs";
import { Refusal } from "../error-notices.mjs";

const levelOf = system => system.progression?.length ?? system.level ?? 0;
const careerLevel = value => Number.isSafeInteger(value) && value >= 0 && value <= 20;

/** Kept in the same settings transaction as the mission period, including its rollback journal. */
export function missionLevelSnapshot(actors, mission) {
  const levels = {},
    crossroadsTitles = {};
  for (const actor of actors.filter(a => a.type === "agent" && !a.system.companionOf?.ownerUuid)) {
    const level = levelOf(actor.system);
    if (!careerLevel(level) || typeof actor.uuid !== "string" || !actor.uuid)
      throw new Refusal(loc`Review character levels before starting the mission.`);
    levels[actor.uuid] = level;
    crossroadsTitles[actor.uuid] = ownedCrossroadsTitle({ ...actor.system, level });
  }
  return { version: 1, mission, levels, crossroadsTitles };
}

/**
 * Whether the next career level may be gained now. A refusal carries `code` and `advisory`: an advisory one is a
 * timing rule the table may deliberately set aside (player-experience.md 8.3, 9), the others are fixed limits.
 *   "cap"          Career Level 20 (fixed)
 *   "limitConfig"  the campaign's between-mission limit is not 1 or 2 (fixed: the GC repairs the campaign)
 *   "missionActive" | "snapshot" | "limit" | "xp"   advisory
 */
export function advancementPlan(
  system,
  cfg,
  { actorUuid, periods = {}, missionActive = false, effects = {}, review = null } = {}
) {
  const level = levelOf(system),
    next = level + 1;
  const mission = String(periods.mission ?? "initial");
  const fail = (reason, code) => ({
    allowed: false,
    reason,
    code,
    advisory: !["cap", "limitConfig"].includes(code),
    mission,
    next
  });
  if (!careerLevel(level) || next > 20) return fail(loc`A career cannot exceed level 20.`, "cap");
  if (system.companionOf?.ownerUuid || next === 1 || (mission === "initial" && !missionActive))
    return { allowed: true, mission, next, creation: true };
  const reviewed =
    review?.version === 1 &&
    review.mission === mission &&
    review.confirmed === true &&
    typeof review.note === "string" &&
    !!review.note.trim();
  if (reviewed && review.mode === "grant" && careerLevel(review.ceiling) && next <= review.ceiling)
    return { allowed: true, mission, next, gcGrant: true };
  // The fixed limit is read before any timing rule an owner may set aside, so an override never steps past it.
  const limit = effects.betweenMissionLevels ?? 1;
  if (![1, 2].includes(limit)) return fail(loc`Review the campaign's between-mission level limit.`, "limitConfig");
  if (missionActive)
    return fail(
      loc`Gain career levels between missions. The GC can review a new character's starting level or a specific level grant.`,
      "missionActive"
    );
  const snapshot = periods.missionCareerLevels;
  const baseline =
    reviewed && review.mode === "history"
      ? review.baseline
      : snapshot?.version === 1 && snapshot.mission === mission && Object.hasOwn(snapshot.levels ?? {}, actorUuid)
        ? snapshot.levels[actorUuid]
        : null;
  if (!careerLevel(baseline))
    return fail(
      loc`The GC must review this character's level at the start of the last mission before advancement.`,
      "snapshot"
    );
  if (next > baseline + limit)
    return fail(
      loc`Only ${limit} ${countNoun(limit, loc`career level`, loc`career levels`)} may be gained between these missions. Keep excess XP for advancement after the next mission.`,
      "limit"
    );
  const minimumXP = campaignXP(cfg.tables.levels[next]?.xp, effects);
  if (!Number.isFinite(minimumXP) || !Number.isFinite(system.xp) || system.xp < minimumXP)
    return fail(loc`Career Level ${next} requires ${minimumXP} XP. The GC can review a specific level grant.`, "xp");
  return { allowed: true, mission, next, baseline, limit, minimumXP };
}

/**
 * Career levels (zero-based indices) saved without their vitality: the level is in the career, its class rolls a
 * vitality die, the campaign does not fix that die, and no roll or kept history stands for it. Level 1 never waits:
 * it takes the die's maximum.
 * @param {object} system  the agent's system data (`progression`)
 * @param {object[]} items  the agent's items (its classes are read)
 * @param {object} effects  the campaign's effects
 * @param {(die: *, effects: object) => number|null} fixedDie  the campaign's fixed vitality for a die, or null
 */
export function pendingVitalityLevels(system, items = [], effects = {}, fixedDie = campaignVitalityDie) {
  const progression = system?.progression ?? [];
  if (progression.length <= 1) return [];
  const classes = new Map(
    [...items].filter(item => item?.type === "class").map(item => [item.system?.identifier || item.name, item])
  );
  return progression.flatMap((entry, index) => {
    if (index < 1 || !entry || entry.vitality || entry.vitalityHistoryId) return [];
    const die = classes.get(entry.classId)?.system?.vitalityDie;
    return die && fixedDie(die, effects) === null ? [index] : [];
  });
}
