import { Refusal } from "../error-notices.mjs";
import { completeCharacterTarget, observedAttackTargetChoices } from "./character-target.mjs";
import { opposedPickerMarkup, refreshOpposedPicker, wireOpposedPickers } from "./opposed-picker.mjs";
import { standardAttackContextContent, standardAttackContextInput } from "./standard-attack-context.mjs";
import { DISARM_SIZES } from "../rules/disarm.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { baseReachFeet } from "../rules/map.mjs";
import { reachIncreaseFeet } from "../rules/reach.mjs";
import { expertiseCombatContext } from "./combat-expertise.mjs";
import { loc } from "../i18n.mjs";
import { formDialog, raw } from "./dialog-kit.mjs";
/** No automatic weapon transfer or opponent-condition writes. */
export async function rollDisarm(actor, options = {}) {
  if (actor.type !== "agent" || !actor.isOwner) return null;
  const clock = JSON.stringify(expertiseCombatContext(actor));
  let input = options;
  if (!Object.hasOwn(input, "weaponId")) {
    const esc = foundry.utils.escapeHTML,
      weapons = actor.items.filter(i => i.type === "weapon"),
      initialWeapon = weapons.find(i => i.system?.equipped === true) ?? weapons[0] ?? null,
      choices = weapons
        .map(
          i => `<option value="${esc(i.id)}"${i.id === initialWeapon?.id ? " selected" : ""}>${esc(i.name)}</option>`
        )
        .join("");
    const naturalReach = baseReachFeet(actor.system);
    const eligibilityForWeapon = weapon => {
      let trained = true;
      if (weapon) {
        try {
          trained = actor.weaponAttack?.(weapon)?.trained !== false;
        } catch {
          trained = true;
        }
      }
      const reachExt = weapon && trained ? reachIncreaseFeet(weapon.system?.qualities ?? "") || 0 : 0;
      return {
        ranged: weapon ? cqbRangedWeapon(weapon.system) : false,
        reachFeet: naturalReach + reachExt,
        weapon
      };
    };
    input = await formDialog({
      title: loc`Disarm opposed attack check`,
      intro: loc`This rolls your side of the opposed Standard Attack; the GC checks the foe's weapon Size. Ranged: in CQB Range, no Size bonus. Melee: in Reach. No final attack.`,
      dialog: {
        render: (_event, app) => {
          const root = app?.element;
          const weaponSelect = root?.querySelector?.('select[name="weaponId"]');
          const currentOpts = () => {
            const w = weaponSelect?.value ? actor.items.get(weaponSelect.value) : initialWeapon;
            return eligibilityForWeapon(w ?? initialWeapon);
          };
          wireOpposedPickers(root, { actor, dialog: app, getEligibilityOptions: currentOpts });
          weaponSelect?.addEventListener?.("change", () => {
            const wrapper = root?.querySelector?.(".sc2-opposed-picker");
            if (wrapper) refreshOpposedPicker(wrapper, actor, { eligibilityOptions: currentOpts() });
          });
        }
      },
      fields: [
        { select: "weaponId", label: loc`Your readied weapon (or Unarmed Gear entry)`, optionsHtml: raw(choices) },
        raw(
          opposedPickerMarkup({
            actor,
            action: "disarm",
            role: "attacker",
            selectName: "targetActorUuid",
            label: loc`Opponent`,
            nameField: "opponentLabel",
            nameLabel: loc`Someone not on the map`,
            eligibilityOptions: eligibilityForWeapon(initialWeapon)
          })
        ),
        raw(standardAttackContextContent(actor, { includeCheapShot: false, includeCharacterTarget: false })),
        {
          select: "opponentWeaponSize",
          label: loc`Opponent weapon Size`,
          options: [["", loc`Choose Size`]],
          optionsHtml: raw(DISARM_SIZES.map(s => `<option value="${s}">${s}</option>`).join(""))
        },
        {
          check: "opponentArmedConfirmed",
          required: true,
          label: loc`The opponent holds the declared weapon; unarmed opponents cannot be disarmed`
        },
        { check: "lineOfSightConfirmed", required: true, label: loc`Line of sight to the opponent` },
        {
          check: "rangeConfirmed",
          required: true,
          label: loc`The opponent is within my Reach (melee/unarmed) or CQB Range (ranged)`
        }
      ]
    });
    if (!input) return null;
    const chosenTargetUuid = input.targetActorUuid ?? input.disarmOpponentUuid ?? "";
    if (chosenTargetUuid && !String(input.opponentLabel ?? "").trim()) {
      const picked = observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === chosenTargetUuid);
      if (picked) input = { ...input, opponentLabel: picked.name };
    }
  }
  const context = Object.fromEntries(
      ["opponentLabel", "opponentWeaponSize", "opponentArmedConfirmed", "lineOfSightConfirmed", "rangeConfirmed"].map(
        k => [k, input[k]]
      )
    ),
    opts = await completeCharacterTarget(actor, actor.items.get(input.weaponId)?.system, {
      ...standardAttackContextInput(input),
      attackAction: "standard",
      disarm: context
    });
  if (!opts) return null;
  const hasDistance = Number.isFinite(opts.distanceFeet);
  const item = actor.items.get(input.weaponId);
  if (item?.type !== "weapon" || item.system.equipped !== true || item.system.carried === false || item.system.reserve)
    throw new Refusal(loc`Choose your owned readied weapon.`);
  const preview = actor.weaponAttack(item, opts);
  if (
    preview.ranged &&
    (!hasDistance ||
      !Number.isFinite(opts.distanceFeet) ||
      opts.distanceFeet < 0 ||
      opts.distanceFeet > (actor.system.cqbRange ?? 30))
  )
    throw new Refusal(loc`Enter the nonnegative target distance within CQB Range.`);
  if (preview.blocked || (preview.firearm && preview.fireMode !== "single"))
    throw new Error(preview.reason || loc`Disarm requires Single-Shot mode for this Standard Attack check.`);
  const snapshot = JSON.stringify(preview),
    validate = () => {
      const current = actor.items.get(input.weaponId);
      if (
        !actor.isOwner ||
        JSON.stringify(expertiseCombatContext(actor)) !== clock ||
        !current ||
        current.system.equipped !== true ||
        current.system.carried === false ||
        current.system.reserve ||
        JSON.stringify(actor.weaponAttack(current, opts)) !== snapshot
      )
        throw new Refusal(
          loc`The weapon, Disarm circumstances or Initiative Count changed. Review the opposed check again.`
        );
    };
  validate();
  return actor.rollAttack(item, { ...opts, validateAttackContext: validate });
}
