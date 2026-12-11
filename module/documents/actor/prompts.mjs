/**
 * Dialogs that actor methods open when a caller gives no input. The app layer registers each one by id
 * (module/apps/actor-prompts/), so the document mixins keep the rules and the persistence and do not import apps.
 */
const PROMPTS = new Map();

/** Register dialogs: id → (actor, context) => the dialog's answer (or null when closed). */
export function registerActorPrompts(prompts) {
  for (const [id, ask] of Object.entries(prompts)) PROMPTS.set(id, ask);
}

/** The dialog registered as `id` (tests put it back after replacing it). */
export const registeredActorPrompt = id => PROMPTS.get(id);

/** Open the dialog registered as `id` for this actor. */
export function actorPrompt(id, actor, context = {}) {
  const ask = PROMPTS.get(id);
  if (!ask) throw new Error(`No dialog is registered as "${id}".`);
  return ask(actor, context);
}
