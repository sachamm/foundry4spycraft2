/**
 * Roll dialogs drawn from .hbs templates (HBS-05 part 3, #248). A dialog's own fields live in its template; rule
 * modules still add pieces through `rollPipeline` contributors, and the template places them with
 * `{{sc2slot from to}}`, which prints every piece whose position is at least `from` and below `to`.
 *
 * Templates are compiled once (Foundry's getTemplate at init; the test harness compiles them itself), so a dialog
 * still renders synchronously when it opens.
 */

import { loc } from "../i18n.mjs";

/** Each templated roll dialog and its file. */
export const ROLL_DIALOG_TEMPLATES = Object.freeze({
  ...Object.fromEntries(
    ["reachGeometry", "mortarDamage", "launcherDamage", "cqbDamageDistance", "killerInstinct"].map(id => [
      id,
      "systems/spycraft2/templates/rolls/follow-up-options.hbs"
    ])
  ),
  attack: "systems/spycraft2/templates/rolls/attack-options.hbs",
  damage: "systems/spycraft2/templates/rolls/damage-options.hbs",
  knowledge: "systems/spycraft2/templates/rolls/knowledge-options.hbs",
  rangedAttack: "systems/spycraft2/templates/rolls/ranged-attack-options.hbs",
  save: "systems/spycraft2/templates/rolls/save-options.hbs",
  skill: "systems/spycraft2/templates/rolls/skill-options.hbs"
});

const compiled = new Map();

/** Compile every roll dialog template through Foundry, once, before the first dialog opens. */
export async function loadRollDialogTemplates() {
  const { getTemplate } = foundry.applications.handlebars;
  await Promise.all(
    Object.entries(ROLL_DIALOG_TEMPLATES).map(async ([id, path]) => compiled.set(id, await getTemplate(path)))
  );
}

/** Use an already compiled template for a dialog (the test harness compiles the real files). */
export function setRollDialogTemplate(id, template) {
  compiled.set(id, template);
}

/** A roll dialog's form: its template, given the dialog's values and the contributors' placed pieces. */
export function renderRollDialog(id, context, pieces = []) {
  const template = compiled.get(id);
  if (!template) throw new TypeError(loc`The ${id} roll dialog template is not loaded yet.`);
  return template({ ...context, pieces }, { allowProtoPropertiesByDefault: false }).trim();
}
