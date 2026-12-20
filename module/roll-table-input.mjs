import { Refusal } from "./error-notices.mjs";
import { loc } from "./i18n.mjs";
import { systemDialog } from "./apps/dialog-theme.mjs";
import { optionsMarkup } from "./dialog-fields.mjs";

const SYSTEM = "spycraft2";

/** Only the marked injury table needs input. Native draw, drawMany, chat and compendium behavior stay available. */
export function inputRollTableClass(Base) {
  return class SpycraftRollTable extends Base {
    async roll(options = {}) {
      if (this.getFlag(SYSTEM, "rollInput") !== "criticalInjury" || options.roll) return super.roll(options);
      const input = await systemDialog.input({
        window: { title: loc`The Table of Ouch` },
        rejectClose: false,
        content: optionsMarkup({
          intro: loc`Use after a valid critical-injury trigger. This draw posts the result without changing an actor. For tracked injuries, use the actor's injury workflow.`,
          fields: [
            { number: "damage", label: loc`Damage suffered`, min: 0, step: 1, required: true },
            {
              select: "die",
              label: loc`Injury die`,
              options: [
                ["20", loc`Normal: d20`],
                ["10", loc`Guts applies: d10`]
              ]
            }
          ]
        })
      });
      // The v14 sheet reads roll.total even with no results. Zero is outside this table and uses no RNG.
      if (!input) return { roll: await new Roll("0").evaluate(), results: [] };
      const damage = input.damage === "" || input.damage == null ? NaN : Number(input.damage);
      const die = Number(input.die);
      if (
        !Number.isSafeInteger(damage) ||
        damage < 0 ||
        damage > Number.MAX_SAFE_INTEGER - 20 ||
        ![10, 20].includes(die)
      )
        throw new Refusal(loc`Enter nonnegative whole damage and choose the injury die.`);
      return super.roll({ ...options, roll: new Roll(`1d${die} + @damage`, { damage }) });
    }
  };
}
