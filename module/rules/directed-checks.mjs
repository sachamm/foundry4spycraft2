import { classFeatureLevel } from "./class-features.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

const id = value =>
  typeof value === "string" &&
  /^[A-Za-z0-9_-]{1,80}$/.test(value) &&
  !["constructor", "prototype", "__proto__"].includes(value);
const text = value => typeof value === "string" && value.trim() && value.length <= 300;
const ranks = (system, key) => system.skillTotals?.[key]?.ranks;
const clock = context =>
  Number.isFinite(context?.worldTime) &&
  Number.isSafeInteger(context.sceneSequence) &&
  context.sceneSequence >= 0 &&
  typeof context.scene === "string" &&
  !!context.scene;

/** The tutor's original task and rank evidence; the teaching check takes ten times its ordinary duration. */
export function directedDeclarationPlan(system, input, { fieldOfExpertise = [] } = {}) {
  const count = ranks(system, input.skillKey);
  if (
    !id(input.id) ||
    !text(input.tutorUuid) ||
    !text(input.task) ||
    !text(input.checkId) ||
    !Number.isSafeInteger(count) ||
    count < 4 ||
    input.confirmed !== true
  )
    throw new Refusal(loc`Choose a tutor with at least 4 ranks, an identical task and the teaching time.`);
  const brainTrust =
    classFeatureLevel(system, "virtuoso") >= 4 &&
    fieldOfExpertise.some(
      scope =>
        scope.skillKey === input.skillKey &&
        (scope.focus === null || String(scope.focus ?? "") === String(input.focus ?? ""))
    );
  return {
    version: 1,
    id: input.id,
    tutorUuid: input.tutorUuid,
    skillKey: input.skillKey,
    checkId: input.checkId,
    focus: String(input.focus ?? ""),
    task: input.task.trim(),
    tutorRanks: count,
    brainTrust,
    timeMultiplier: 10
  };
}

/** Freeze the completed secret check, its eligible witnesses and its original expiry before any recipient write. */
export function directedOutcomePlan(declaration, check, observers, context, { errorDice = 0 } = {}) {
  if (
    declaration?.version !== 1 ||
    !id(declaration.id) ||
    !Number.isSafeInteger(declaration.tutorRanks) ||
    declaration.tutorRanks < 4 ||
    check?.checkKind !== "skill" ||
    check.actorUuid !== declaration.tutorUuid ||
    check.skillKey !== declaration.skillKey ||
    check.checkId !== declaration.checkId ||
    String(check.focus ?? "") !== declaration.focus ||
    check.checkMethod !== "roll" ||
    check.rollMode !== "blindroll" ||
    check.superseded ||
    !check.resolved ||
    typeof check.successConfirmed !== "boolean" ||
    !clock(context) ||
    !Number.isSafeInteger(context.sceneSequence + 2) ||
    !text(context.sourceUuid) ||
    !Number.isSafeInteger(errorDice) ||
    errorDice < 0 ||
    (errorDice > 0 && !check.errorConfirmed) ||
    (check.criticalSuccess && !check.successConfirmed) ||
    (check.criticalFailure && check.successConfirmed)
  )
    throw new Refusal(loc`Resolve the original secret teaching check before applying its result.`);
  if (!Array.isArray(observers) || new Set(observers.map(row => row?.uuid)).size !== observers.length)
    throw new Refusal(loc`Choose distinct observers who watched the entire teaching check.`);
  for (const observer of observers)
    if (
      !text(observer?.uuid) ||
      observer.uuid === declaration.tutorUuid ||
      !Number.isSafeInteger(observer.ranks) ||
      observer.ranks < 0 ||
      declaration.tutorRanks - observer.ranks < 4 ||
      observer.watched !== true
    )
      throw new Refusal(loc`Each observer needs at least 4 fewer ranks and must watch without taking other actions.`);
  if (!check.successConfirmed && !errorDice) return [];
  const penalty = errorDice > 0,
    critical = check.criticalSuccess === true,
    tutorBonus = check.directedTutorBonus;
  if (!penalty && declaration.brainTrust && !Number.isSafeInteger(tutorBonus))
    throw new Refusal(loc`Review the tutor's original skill bonus before applying Brain Trust.`);
  return observers.map(observer => ({
    version: 1,
    id: declaration.id,
    sourceUuid: context.sourceUuid,
    tutorUuid: declaration.tutorUuid,
    recipientUuid: observer.uuid,
    skillKey: declaration.skillKey,
    checkId: declaration.checkId,
    focus: declaration.focus,
    task: declaration.task,
    kind: penalty ? "penalty" : declaration.brainTrust ? "replacement" : "synergy",
    value: penalty ? -errorDice : declaration.brainTrust ? tutorBonus : 2,
    completedAt: context.worldTime,
    scene: context.scene,
    sceneSequence: context.sceneSequence,
    expiresAtSceneSequence: context.sceneSequence + (critical && !penalty ? 2 : 1),
    expiresAt: penalty ? null : context.worldTime + declaration.tutorRanks * 60 * (critical ? 2 : 1),
    usedBy: null
  }));
}

/** Matching the exact task remains a table declaration; time and scene boundaries are enforced. */
export function directedBenefitActive(record, context) {
  if (
    record?.version !== 1 ||
    !id(record.id) ||
    !clock(context) ||
    !["synergy", "replacement", "penalty"].includes(record.kind) ||
    !Number.isSafeInteger(record.value) ||
    !Number.isFinite(record.completedAt) ||
    !Number.isSafeInteger(record.sceneSequence) ||
    !Number.isSafeInteger(record.expiresAtSceneSequence) ||
    record.expiresAtSceneSequence <= record.sceneSequence ||
    (record.kind !== "penalty" && (!Number.isFinite(record.expiresAt) || record.expiresAt <= record.completedAt))
  )
    throw new Refusal(loc`Review this directed-check benefit and its original timing.`);
  return (
    context.worldTime >= record.completedAt &&
    context.sceneSequence >= record.sceneSequence &&
    context.sceneSequence < record.expiresAtSceneSequence &&
    (context.sceneSequence !== record.sceneSequence || context.scene === record.scene) &&
    (record.expiresAt === null || context.worldTime < record.expiresAt) &&
    (record.kind === "penalty" || record.usedBy === null)
  );
}

export function directedBenefitPlan(record, context, { skillKey, checkId, focus = "", identicalTask = false } = {}) {
  if (
    !directedBenefitActive(record, context) ||
    record.skillKey !== skillKey ||
    record.checkId !== checkId ||
    record.focus !== focus ||
    identicalTask !== true
  )
    throw new Refusal(loc`Use this benefit only for the same task, skill check and focus before its original expiry.`);
  return record;
}
