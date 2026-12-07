import { completeCharacterTarget, knownCharacterTargetInput } from "./character-target.mjs";
import { contemptPlan } from "../rules/contempt.mjs";
import { damageTargetChoices, resolveDamageTarget } from "./damage-target.mjs";
import { expertiseCombatContext } from "./combat-expertise.mjs";
import { standardAttackContextContent } from "./standard-attack-context.mjs";
import { finalAttackOptions, finalWeaponReady, postFinalAttack } from "./final-attack.mjs";
import { loc } from "../i18n.mjs";
import { isSpecialCharacter } from "../rules/campaign-rules.mjs";
import { formDialog, raw } from "./dialog-kit.mjs";
// A promoted NPC is special for this mission (p.398), so it cannot be a Contempt target.
const targetData = t => ({
  uuid: t.uuid,
  type: t.type,
  npcType: isSpecialCharacter(t.system) ? "special" : t.system.npcType
});
export async function takeContempt(actor, options = {}) {
  if (actor.type !== "agent" || !actor.isOwner) return null;
  finalAttackOptions(options);
  const clock = JSON.stringify(expertiseCombatContext(actor));
  let input = options;
  if (!Object.hasOwn(input, "targetStandardConfirmed")) {
    const esc = foundry.utils.escapeHTML,
      rows = await Promise.all(
        damageTargetChoices().actors.map(async row => {
          const t = await resolveDamageTarget(row.uuid);
          return t?.type === "npc" && !isSpecialCharacter(t.system) ? row : null;
        })
      ),
      targets = rows
        .filter(Boolean)
        .map(t => `<option value="${esc(t.uuid)}">${esc(t.name)}</option>`)
        .join(""),
      weapons = actor.items
        .filter(i => i.type === "weapon")
        .map(i => `<option value="${esc(i.id)}">${esc(i.name)}</option>`)
        .join("");
    input = await formDialog({
      title: loc`Contempt final attack`,
      intro: loc`Once per round, make one free final Standard Attack against a standard character. Your per-combat allowance equals your starting action-die count, including character options; this does not spend your dice. A new round does not refill the combat allowance. Special NPCs and player characters cannot qualify; the GC confirms an animal is standard.`,
      fields: [
        {
          select: "targetUuid",
          label: loc`Standard target`,
          options: [["", loc`Choose target`]],
          optionsHtml: raw(targets)
        },
        { select: "weaponId", label: loc`Your readied weapon`, optionsHtml: raw(weapons) },
        raw(standardAttackContextContent(actor, { includeCharacterTarget: false })),
        {
          check: "targetStandardConfirmed",
          agreed: true,
          label: loc`The GC confirms this target is a standard character (including a standard animal)`
        },
        {
          check: "attackLegalConfirmed",
          agreed: true,
          label: loc`This is a legal final Standard Attack against that target now; action/position/target requirements are satisfied`
        },
        {
          note: loc`Set Single-Shot mode first. No adjustments or other action combinations. For combined class declarations, use their normal controls and ask the GC to record the use in both round and combat counters.`
        }
      ]
    });
    if (!input) return null;
  }
  if (JSON.stringify(expertiseCombatContext(actor)) !== clock)
    throw new Error(loc`The Initiative Count changed. Review Contempt again.`);
  const currentTarget = async () => {
      if (!damageTargetChoices().actors.some(t => t.uuid === input.targetUuid))
        throw new Error(loc`The selected target is no longer available to this user.`);
      const target = await resolveDamageTarget(input.targetUuid);
      if (!target || target.uuid === actor.uuid) throw new Error(loc`Choose the standard target.`);
      return target;
    },
    target = await currentTarget(),
    plan = contemptPlan(actor.system, expertiseCombatContext(actor), targetData(target), input),
    opts = await completeCharacterTarget(
      actor,
      actor.items.get(input.weaponId)?.system,
      knownCharacterTargetInput(target.uuid, finalAttackOptions(input), "standard")
    );
  if (!opts) return null;
  if (target.system.npcType === "animal") opts.targetAnimal = true;
  const item = actor.items.get(input.weaponId);
  if (!finalWeaponReady(item)) throw new Error(loc`Choose an owned readied weapon.`);
  const preview = actor.weaponAttack(item, opts);
  if (
    (preview.ranged && !Number.isFinite(opts.distanceFeet)) ||
    preview.blocked ||
    (preview.firearm && preview.fireMode !== "single")
  )
    throw new Error(
      preview.reason || loc`A ranged final Standard Attack requires measured distance and Single-Shot mode.`
    );
  const signature = JSON.stringify(preview),
    receipt = { ...plan, id: foundry.utils.randomID(), weaponId: item.id, weaponUuid: item.uuid };
  return actor.useLimitedAbility(
    "contempt",
    async status => {
      const validate = async () => {
        if (!actor.isOwner || JSON.stringify(expertiseCombatContext(actor)) !== clock)
          throw new Error(loc`The Initiative Count or ownership changed.`);
        const fresh = contemptPlan(
            actor.system,
            expertiseCombatContext(actor),
            targetData(await currentTarget()),
            input
          ),
          w = actor.items.get(input.weaponId),
          used = actor.system.resourceUses ?? {};
        if (
          JSON.stringify(fresh) !== JSON.stringify(plan) ||
          !finalWeaponReady(w) ||
          JSON.stringify(actor.weaponAttack(w, opts)) !== signature ||
          used.contempt?.epoch !== status.epoch ||
          used.contempt.used !== status.used + 1 ||
          used.contemptRound?.epoch !== `${plan.combatId}:${plan.round}` ||
          used.contemptRound.used !== 1
        )
          throw new Error(loc`The standard target, weapon or reserved round/combat allowances changed.`);
      };
      // Resolve async target/permission checks before and after RNG through the normal root validator.
      return postFinalAttack(actor, input.weaponId, opts, { ...receipt, combatSequence: status.used + 1 }, validate);
    },
    { workflow: "contempt", additionalUses: [{ id: "contemptRound", workflow: "contemptRound" }] }
  );
}
