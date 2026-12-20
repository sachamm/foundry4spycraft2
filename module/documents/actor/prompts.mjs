/**
 * Dialogs that actor methods open when a caller gives no input. The app layer registers each one by id
 * (module/apps/actor-prompts/), so the document mixins keep the rules and the persistence and do not import apps.
 */
const PROMPTS = new Map();
let promptLoader = null;

/** Register an async loader that imports the prompt modules on first use. */
export function setActorPromptLoader(fn) {
  promptLoader = typeof fn === "function" ? fn : null;
}

/** Register dialogs: id → (actor, context) => the dialog's answer (or null when closed). */
export function registerActorPrompts(prompts) {
  for (const [id, ask] of Object.entries(prompts)) PROMPTS.set(id, ask);
}

/** The dialog registered as `id` (tests put it back after replacing it). */
export const registeredActorPrompt = id => PROMPTS.get(id);

/** Open the dialog registered as `id` for this actor. */
export async function actorPrompt(id, actor, context = {}) {
  let ask = PROMPTS.get(id);
  if (!ask && promptLoader) {
    await promptLoader();
    ask = PROMPTS.get(id);
  }
  if (!ask) throw new Error(`No dialog is registered as "${id}".`);
  return ask(actor, context);
}
