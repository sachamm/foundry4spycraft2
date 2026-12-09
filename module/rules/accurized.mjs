import { loc } from "../i18n.mjs";
import { stable } from "./equal.mjs";
import { Refusal } from "../error-notices.mjs";
/** Accurized (ACC), p.301. Actual training and a currently valid aimed attack
 * are established by the enclosing weapon/action controller, not by feat names.
 */
export function accurizedAttackPlan(weapon, { trained = false, aimed = false } = {}) {
  if (typeof trained !== "boolean" || typeof aimed !== "boolean")
    throw new Refusal(loc`Review the weapon proficiency and currently valid Aim before applying Accurized.`);
  const qualities = weapon?.qualities ?? "";
  if (typeof qualities !== "string") throw new Refusal(loc`Review the weapon qualities before applying Accurized.`);
  const accurized = /\bACC\b/.test(qualities);
  if (accurized && /\b(?:INA|IMP)\b/.test(qualities))
    throw new Refusal(
      loc`Review mutually exclusive Accurized and Inaccurate/Imprecise qualities: gaining the opposing quality loses both (p.301).`
    );
  return { version: 1, accurized, trained, aimed, threatIncrease: accurized && trained && aimed ? 1 : 0 };
}
export function validateAccurizedProof(weapon, proof, { checkKind, trained = false, aimed = false } = {}) {
  if (!proof) return;
  if (checkKind !== "attack" || stable(accurizedAttackPlan(weapon, { trained, aimed })) !== stable(proof))
    throw new Refusal(loc`The Accurized weapon quality, proficiency or valid Aim changed before posting.`);
}
