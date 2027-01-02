/**
 * Shared Handlebars template grouping definitions for build-time precompilation (`tools/build-templates.mjs`)
 * and runtime lazy hydration (`module/templates/registry.mjs`). Keeping this in one module guarantees build and
 * runtime partitions can never drift.
 */

export const SYSTEM_TPL_PREFIX = "systems/spycraft2/templates/";

export const AGENT_PLAY_PATHS = new Set([
  "systems/spycraft2/templates/actor/agent-rail.hbs",
  "systems/spycraft2/templates/actor/agent-rail-tail.hbs",
  "systems/spycraft2/templates/actor/agent-track.hbs",
  "systems/spycraft2/templates/actor/agent-tabs.hbs",
  "systems/spycraft2/templates/actor/agent-main.hbs",
  "systems/spycraft2/templates/actor/play/dashboard.hbs",
  "systems/spycraft2/templates/actor/play/identities.hbs",
  "systems/spycraft2/templates/actor/parts/weapon-row.hbs",
  "systems/spycraft2/templates/actor/parts/use-counter.hbs",
  "systems/spycraft2/templates/actor/parts/review-notices.hbs",
  "systems/spycraft2/templates/apps/browser-filters.hbs",
  "systems/spycraft2/templates/apps/browser-results.hbs",
  "systems/spycraft2/templates/apps/browser-preview.hbs"
]);

export const AGENT_TAB_PATHS = new Set([
  "systems/spycraft2/templates/actor/agent-skills.hbs",
  "systems/spycraft2/templates/actor/agent-gear.hbs",
  "systems/spycraft2/templates/actor/agent-abilities.hbs",
  "systems/spycraft2/templates/actor/agent-feats.hbs",
  "systems/spycraft2/templates/actor/agent-classes.hbs",
  "systems/spycraft2/templates/actor/agent-dossier.hbs",
  "systems/spycraft2/templates/actor/agent-training.hbs",
  "systems/spycraft2/templates/actor/agent-bio.hbs",
  "systems/spycraft2/templates/actor/parts/gear-heading.hbs",
  "systems/spycraft2/templates/actor/parts/gear-row-controls.hbs",
  "systems/spycraft2/templates/actor/parts/gear-row-status.hbs",
  "systems/spycraft2/templates/actor/parts/ability-counters.hbs",
  "systems/spycraft2/templates/actor/play/reference.hbs",
  "systems/spycraft2/templates/actor/play/reference-abilities.hbs",
  "systems/spycraft2/templates/actor/play/reference-combat.hbs",
  "systems/spycraft2/templates/actor/play/combat-attacks.hbs",
  "systems/spycraft2/templates/actor/play/combat-movement.hbs",
  "systems/spycraft2/templates/actor/play/combat-defense.hbs",
  "systems/spycraft2/templates/actor/play/combat-outcomes.hbs",
  "systems/spycraft2/templates/actor/play/combat-conditions.hbs",
  "systems/spycraft2/templates/actor/play/combat-review.hbs",
  "systems/spycraft2/templates/actor/play/round-counter.hbs",
  "systems/spycraft2/templates/actor/play/gc-review.hbs",
  "systems/spycraft2/templates/actor/parts/hazards.hbs",
  "systems/spycraft2/templates/actor/parts/shaken-sources.hbs"
]);

/** Partition a template path into its lazy precompiled bundle group. */
export function templateGroupFor(templatePath) {
  if (templatePath.includes("/apps/gc")) return "gc";
  if (AGENT_PLAY_PATHS.has(templatePath)) return "agent";
  if (AGENT_TAB_PATHS.has(templatePath)) return "tabs";
  return "ui";
}
