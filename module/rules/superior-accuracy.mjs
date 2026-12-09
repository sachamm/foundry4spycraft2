import { loc } from "../i18n.mjs";
import { stable } from "./equal.mjs";
import { Refusal } from "../error-notices.mjs";
/** Superior Accuracy (SPA), p.302: all three qualifications apply to this attack. */
export function superiorAccuracyAttackPlan(weapon, { trained = false, aimed = false, braced = false } = {}) {
  if ([trained, aimed, braced].some(v => typeof v !== "boolean"))
    throw new Refusal(loc`Review weapon proficiency, valid Aim and valid Brace before applying Superior Accuracy.`);
  const qualities = weapon?.qualities ?? "";
  if (typeof qualities !== "string")
    throw new Refusal(loc`Review the weapon qualities before applying Superior Accuracy.`);
  const superiorAccuracy = /\bSPA\b/.test(qualities);
  if (superiorAccuracy && /\b(?:INA|IMP)\b/.test(qualities))
    throw new Refusal(loc`Review Superior Accuracy: it may not be added to an Inaccurate or Imprecise weapon (p.302).`);
  return {
    version: 1,
    superiorAccuracy,
    trained,
    aimed,
    braced,
    threatIncrease: superiorAccuracy && trained && aimed && braced ? 1 : 0
  };
}
export function validateSuperiorAccuracyProof(
  weapon,
  proof,
  { checkKind, trained = false, aimed = false, braced = false } = {}
) {
  if (!proof) return;
  if (
    checkKind !== "attack" ||
    stable(superiorAccuracyAttackPlan(weapon, { trained, aimed, braced })) !== stable(proof)
  )
    throw new Refusal(
      loc`The Superior Accuracy weapon quality, proficiency, valid Aim or valid Brace changed before posting.`
    );
}
