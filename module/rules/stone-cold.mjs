import { validOwnCountClock } from "./own-count-duration.mjs";
import { rollPipeline } from "./roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
/** Stone Cold p.205: being considered armed satisfies Intimidate's exact weapon gear requirement. */
export function stoneColdSkillPlan(system, key, check) {
  // Stone Cold (p.205) and Martial Arts (p.186) both count the character as armed for Intimidate.
  const source = system.activeFeatNames?.includes("Stone Cold")
    ? "Stone Cold"
    : system.activeFeatNames?.includes("Martial Arts")
      ? "Martial Arts"
      : "";
  if (key !== "intimidate" || !source) return { evidence: null, check, notes: [] };
  const tagsBefore = String(check.tags ?? ""),
    tags = tagsBefore.replace(/\bGear \(weapon\)/gi, "");
  return {
    evidence: {
      version: 1,
      source,
      kind: "skill",
      skillKey: key,
      checkId: check.id,
      armed: true,
      tagsBefore,
      tagsAfter: tags,
      weaponGearWaived: tags !== tagsBefore
    },
    check: { ...check, tags },
    notes: [
      source === "Stone Cold"
        ? loc`Stone Cold: considered armed for this Intimidate check; an exact Gear (weapon) requirement is satisfied without creating a weapon (p.205).`
        : loc`Martial Arts: considered armed with a deadly weapon for this Intimidate check; an exact Gear (weapon) requirement is satisfied (p.186).`
    ]
  };
}
/** The Will benefit is untyped and applies during the character's actual started combat, including off Count. */
export function stoneColdSavePlan(system, key, combat) {
  if (key !== "will" || !system.activeFeatNames?.includes("Stone Cold") || !validOwnCountClock(combat)) return null;
  return {
    version: 1,
    source: "Stone Cold",
    kind: "save",
    checkId: key,
    bonus: 1,
    type: "",
    combat: { id: combat.id, combatantId: combat.combatantId, started: true }
  };
}
export function validateStoneColdProof(system, proof, { checkKind, skillKey, checkId, combat = null } = {}) {
  if (!proof) return;
  const current =
    proof.kind === "save"
      ? stoneColdSavePlan(system, checkId, combat)
      : stoneColdSkillPlan(system, skillKey, { id: checkId, tags: proof.tagsBefore }).evidence;
  if (
    checkKind !== proof.kind ||
    proof.checkId !== checkId ||
    !current ||
    JSON.stringify(current) !== JSON.stringify(proof)
  )
    throw new Refusal(loc`The Stone Cold source, armed check or combat save context changed before posting.`);
}

// Roll pipeline: how this rule takes part in a roll (see module/rules/roll-pipeline.mjs).
rollPipeline.register({
  id: "stoneCold",
  order: 1560,
  record: ["stoneCold"],
  validate: ({ actor, options, checkKind, checkId, skillKey }) =>
    validateStoneColdProof(actor.system, options.stoneCold, {
      checkKind,
      skillKey,
      checkId,
      combat: actor.mentalLeapCombatContext()
    })
});

// Stone Cold's part of a save plan.
rollPipeline.register({
  id: "stoneColdSaveTerm",
  kinds: ["save"],
  order: 9420,
  terms({ actor, system, saveKey }) {
    const plan = stoneColdSavePlan(system, saveKey, actor.mentalLeapCombatContext());
    return {
      rowAt: 30,
      rows: [[loc`Stone Cold`, plan?.bonus ?? 0]],
      flavorAt: 100,
      flavor: plan ? loc` — Stone Cold: combat Will +1` : "",
      options: { stoneCold: plan }
    };
  }
});
