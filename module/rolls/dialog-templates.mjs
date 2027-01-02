/**
 * Roll dialogs drawn from .hbs templates (HBS-05 part 3, #248). A dialog's own fields live in its template; rule
 * modules still add pieces through `rollPipeline` contributors, and the template places them with
 * `{{sc2slot from to}}`, which prints every piece whose position is at least `from` and below `to`.
 *
 * Templates are compiled once (Foundry's getTemplate at init; the test harness compiles them itself), so a dialog
 * still renders synchronously when it opens.
 */

import { loc } from "../i18n.mjs";
import { ensureTemplates } from "../templates/registry.mjs";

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
const compiledByPath = new Map();
const pendingByPath = new Map();

function loadTemplatePath(path) {
  if (compiledByPath.has(path)) return Promise.resolve(compiledByPath.get(path));
  if (pendingByPath.has(path)) return pendingByPath.get(path);
  const getTemplate = globalThis.foundry?.applications?.handlebars?.getTemplate;
  if (typeof getTemplate !== "function") return Promise.resolve(null);
  const task = Promise.resolve()
    .then(() => ensureTemplates([path]))
    .then(() => getTemplate(path))
    .then(template => {
      if (typeof template !== "function") throw new TypeError(loc`Could not load the ${path} roll dialog template.`);
      compiledByPath.set(path, template);
      for (const [id, templatePath] of Object.entries(ROLL_DIALOG_TEMPLATES)) {
        if (templatePath === path) compiled.set(id, template);
      }
      return template;
    })
    .finally(() => {
      pendingByPath.delete(path);
    });
  pendingByPath.set(path, task);
  return task;
}

/** Whether a roll dialog template is already compiled and ready for synchronous rendering. */
export const hasRollDialogTemplate = id => compiled.has(id);

/** Compile one roll dialog template through Foundry, caching by file so unrelated failures cannot block it. */
export function loadRollDialogTemplate(id) {
  if (compiled.has(id)) return Promise.resolve();
  const path = ROLL_DIALOG_TEMPLATES[id];
  if (!path) return Promise.resolve();
  return loadTemplatePath(path).then(() => undefined);
}

/** Warm every roll dialog template through Foundry, caching each file independently so failed ones remain retryable. */
export async function loadRollDialogTemplates() {
  const missing = [
    ...new Set(
      Object.entries(ROLL_DIALOG_TEMPLATES)
        .filter(([id]) => !compiled.has(id))
        .map(([, path]) => path)
    )
  ];
  if (!missing.length) return;
  const results = await Promise.allSettled(missing.map(loadTemplatePath));
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
}

/** Use an already compiled template for a dialog (the test harness compiles the real files). */
export function setRollDialogTemplate(id, template) {
  if (!template) {
    compiled.delete(id);
    const path = ROLL_DIALOG_TEMPLATES[id];
    if (path) compiledByPath.delete(path);
    return;
  }
  compiled.set(id, template);
}

/** A roll dialog's form: its template, given the dialog's values and the contributors' placed pieces. */
export function renderRollDialog(id, context, pieces = []) {
  const template = compiled.get(id);
  if (!template) throw new TypeError(loc`The ${id} roll dialog template is not loaded yet.`);
  return template({ ...context, pieces }, { allowProtoPropertiesByDefault: false }).trim();
}
