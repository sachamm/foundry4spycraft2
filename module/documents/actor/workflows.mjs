/**
 * App-layer workflows that actor document mixins invoke (payments, target inputs, map measuring, remembered choices,
 * stance and trip proofs and the like). The app layer registers each one (`module/apps/actor-workflows.mjs`), so the
 * documents layer does not import from `module/apps/`.
 */
const WORKFLOWS = new Map();

/** Register app-layer workflows by name: `{ [name]: fn }`. */
export function registerActorWorkflows(workflows) {
  for (const [name, fn] of Object.entries(workflows)) WORKFLOWS.set(name, fn);
}

/** Call the registered app-layer workflow `name`. */
export function actorWorkflow(name, ...args) {
  const fn = WORKFLOWS.get(name);
  if (!fn) throw new Error(`No actor workflow is registered as "${name}".`);
  return fn(...args);
}

/** Names of all currently registered actor workflows (used by graph/registration tests). */
export function registeredActorWorkflows() {
  return [...WORKFLOWS.keys()].sort();
}
