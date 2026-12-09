import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
const validId = id =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(id) && !["constructor", "prototype", "__proto__"].includes(id);
export function vitalitySource(actor, index, { allowInvalidValue = false } = {}) {
  if (!Number.isSafeInteger(index) || index < 1 || index >= (actor.system.progression?.length ?? 0))
    throw new Refusal(
      loc`Career Level 1 vitality is automatic maximum; choose an existing higher career level (p.60).`
    );
  const entry = actor.system.progression[index],
    cls = actor.items.find(i => i.type === "class" && (i.system.identifier || i.name) === entry.classId),
    die = cls?.system.vitalityDie;
  if (!cls || !Number.isSafeInteger(die) || die < 2)
    throw new Refusal(loc`Review this career level and its class vitality die.`);
  if (!allowInvalidValue && (!Number.isSafeInteger(entry.vitality) || entry.vitality < 0 || entry.vitality > die))
    throw new Refusal(
      loc`The saved vitality result is outside its class die. Use Review vitality to enter the confirmed result before rolling.`
    );
  const levelId = entry.vitalityRollId ?? "",
    reviewId = entry.vitalityReviewId ?? "",
    historyId = entry.vitalityHistoryId ?? "";
  if ((levelId && !validId(levelId)) || (reviewId && !validId(reviewId)) || (historyId && !validId(historyId)))
    throw new Refusal(loc`Review this career level’s vitality references.`);
  return {
    index,
    careerLevel: index + 1,
    classId: entry.classId,
    classItemId: cls.id,
    className: cls.name,
    die,
    value: entry.vitality,
    levelId,
    reviewId,
    historyId
  };
}
export const vitalitySourceEvidence = source => JSON.stringify(source);
/**
 * A level that was removed and added again keeps its first roll: the stored roll for the same career level, class and die
 * that no current level points at.
 */
export function keptVitalityRoll(actor, source) {
  const rolls = actor.flags?.spycraft2?.vitalityRolls ?? {},
    inUse = new Set((actor.system.progression ?? []).map(entry => entry?.vitalityRollId).filter(Boolean));
  return (
    Object.values(rolls)
      .filter(
        record =>
          record &&
          validId(record.id) &&
          !inUse.has(record.id) &&
          record.index === source.index &&
          record.classId === source.classId &&
          record.die === source.die &&
          Number.isSafeInteger(record.value) &&
          record.value >= 1 &&
          record.value <= source.die
      )
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0] ?? null
  );
}
/**
 * The latest GC review of a stored vitality roll (reviews are kept by the roll's level id), or null. Each review names
 * the one it replaced, and several can share a world time, so the latest is the one no other review replaced.
 */
export function latestVitalityReview(actor, levelId) {
  if (!levelId) return null;
  const reviews = Object.values(actor.flags?.spycraft2?.vitalityReviews ?? {}).filter(
    review => review?.levelId === levelId && validId(review.id) && Number.isSafeInteger(review.value)
  );
  const replaced = new Set(reviews.map(review => review.previousReviewId).filter(Boolean));
  return reviews.filter(review => !replaced.has(review.id)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0] ?? null;
}
export function vitalityRollRecord(actor, source, roll, at) {
  if (
    !validId(source.levelId) ||
    !Number.isSafeInteger(roll.total) ||
    roll.total < 1 ||
    roll.total > source.die ||
    roll.formula !== `1d${source.die}` ||
    !Number.isFinite(at)
  )
    throw new Refusal(loc`The raw vitality roll does not match its class die.`);
  return {
    version: 1,
    id: source.levelId,
    actorUuid: actor.uuid,
    index: source.index,
    careerLevel: source.careerLevel,
    classId: source.classId,
    classItemId: source.classItemId,
    className: source.className,
    die: source.die,
    value: roll.total,
    formula: roll.formula,
    rollData: structuredClone(roll.toJSON()),
    at,
    rollerId: globalThis.game?.user?.id ?? null,
    messageId: null,
    actionDiceAllowed: false
  };
}
export function vitalityMessageTag(record) {
  return {
    version: 1,
    actorUuid: record.actorUuid,
    levelId: record.id,
    careerLevel: record.careerLevel,
    classId: record.classId,
    die: record.die,
    value: record.value,
    at: record.at,
    actionDiceAllowed: false
  };
}
export function vitalityReviewRecord(actor, source, { value, note, confirmed } = {}, id, at) {
  if (
    confirmed !== true ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > source.die ||
    typeof note !== "string" ||
    !note.trim() ||
    note.length > 500 ||
    !validId(id) ||
    !validId(source.levelId) ||
    !Number.isFinite(at)
  )
    throw new Refusal(
      loc`Confirm the raw die result (1–${source.die}) and a bounded source/review note; Constitution and other bonuses apply separately.`
    );
  return {
    version: 1,
    id,
    actorUuid: actor.uuid,
    levelId: source.levelId,
    index: source.index,
    careerLevel: source.careerLevel,
    classId: source.classId,
    die: source.die,
    previousReviewId: source.reviewId || null,
    originalRollId: actor.flags?.spycraft2?.vitalityRolls?.[source.levelId]?.id ?? null,
    before: source.value,
    value,
    note: note.trim(),
    at,
    reviewer: globalThis.game?.user?.id ?? null
  };
}
