import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { DISARM_SIZES } from "../rules/disarm.mjs";
import { readiedDisarmWeapons } from "../rules/disarm-response.mjs";
import { expertiseCombatContext } from "./combat-expertise.mjs";
import { loc } from "../i18n.mjs";
export function disarmResponseContent(actor, weaponId = "") {
  const esc = foundry.utils.escapeHTML,
    state = readiedDisarmWeapons(actor.system, actor.items);
  return optionsMarkup({
    fields: [
      {
        note: loc`Roll the opposed Standard Attack response for the exact readied weapon targeted by an incoming Disarm. Sure Grip gives +3 gear on this defense. Weapon transfer, counter-actions and conditions are resolved after comparing both results.`
      },
      raw(
        `<label>${loc`Weapon being disarmed`} <select name="weaponId"><option value="">${loc`Choose the targeted weapon`}</option>${state.weapons.map(w => `<option value="${esc(w.id)}"${w.id === weaponId ? " selected" : ""}>${esc(w.name)}</option>`).join("")}</select></label>`
      ),
      { text: "opponentLabel", label: loc`Attacker / weapon`, maxlength: 160, required: true },
      raw(
        `<label>${loc`Attacker weapon Size`} <select name="opponentWeaponSize"><option value="">${loc`Choose Size`}</option><option value="Unarmed">${loc`Unarmed (attacker Size minus two categories)`}</option>${DISARM_SIZES.map(s => `<option>${s}</option>`).join("")}</select></label>`
      ),
      raw(
        `<label>${loc`Attacker character Size (only if unarmed)`} <select name="opponentCharacterSize"><option value="">${loc`Choose Size`}</option>${DISARM_SIZES.map(s => `<option>${s}</option>`).join("")}</select></label>`
      ),
      {
        check: "incomingRanged",
        label: loc`The incoming Disarm uses a ranged weapon (no weapon-Size bonus for either participant)`
      },
      {
        check: "incomingProficient",
        label: loc`The attacker possesses the appropriate weapon proficiency (otherwise the Proficiency tag adds +2 error to both participants’ checks)`
      },
      { check: "lineOfSightConfirmed", label: loc`The attacker has line of sight to me`, required: true },
      { check: "rangeConfirmed", label: loc`I am within the attacker’s Reach (melee/unarmed) or CQB Range (ranged)` },
      {
        check: "confirmed",
        label: loc`The GC confirms a legal incoming Disarm targeting exactly this held weapon, the Sizes and attack mode`,
        agreed: true
      }
    ]
  });
}
export async function rollDisarmResponse(actor, options = {}) {
  if (actor.type !== "agent" || !actor.isOwner) return null;
  const clock = JSON.stringify(expertiseCombatContext(actor));
  let input = options;
  if (!Object.hasOwn(input, "confirmed")) {
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`Resist Disarm: targeted weapon` },
      rejectClose: false,
      content: disarmResponseContent(actor, input.weaponId)
    });
    if (!input) return null;
  }
  const item = actor.items.get(input.weaponId);
  if (item?.type !== "weapon") throw Error(loc`Choose the targeted owned weapon.`);
  const context = {
      role: "defender",
      targetWeaponId: input.weaponId,
      ...Object.fromEntries(
        [
          "opponentLabel",
          "opponentWeaponSize",
          "opponentCharacterSize",
          "incomingRanged",
          "incomingProficient",
          "lineOfSightConfirmed",
          "rangeConfirmed",
          "confirmed"
        ].map(k => [k, input[k]])
      )
    },
    opts = { attackAction: "standard", targetAnimal: false, askContext: false, disarm: context },
    preview = actor.weaponAttack(item, opts);
  if (preview.blocked) throw Error(preview.reason);
  if (preview.firearm && preview.fireMode !== "single")
    throw Error(loc`This opposed Standard Attack response requires Single-Shot mode.`);
  const snapshot = JSON.stringify(preview),
    validate = () => {
      const current = actor.items.get(item.id);
      if (
        !actor.isOwner ||
        JSON.stringify(expertiseCombatContext(actor)) !== clock ||
        !current ||
        JSON.stringify(actor.weaponAttack(current, opts)) !== snapshot
      )
        throw Error(
          loc`The targeted weapon, incoming Disarm circumstances or Initiative Count changed. Review the response again.`
        );
    };
  validate();
  return actor.rollAttack(item, { ...opts, validateAttackContext: validate });
}
