/** Token numbers on the GC's client and on map nameplates; the numbering itself is in rules/token-numbers.mjs. */
import { numberedName, tokenNumberUpdates } from "../rules/token-numbers.mjs";

export { combatantName, numberedName, tokenNumber, tokenNumberUpdates, tokenNumbers } from "../rules/token-numbers.mjs";

/** On the active GC's client, a token placed or renamed into a shared name fixes the numbers of its name. */
export function installTokenNumbers() {
  const fix = token => {
    if (globalThis.game?.users?.activeGM?.isSelf !== true) return;
    const updates = tokenNumberUpdates(token);
    if (updates.length) token.parent?.updateEmbeddedDocuments?.("Token", updates).catch(() => {});
  };
  globalThis.Hooks?.on?.("createToken", fix);
  // The map's nameplate carries the number too, so "Guard #2" in a list can be found on the map.
  globalThis.Hooks?.on?.("refreshToken", token => {
    const plate = token?.nameplate,
      document = token?.document;
    if (!plate || !document) return;
    const text = numberedName(document.name ?? "", document);
    if (plate.text !== text) plate.text = text;
  });
  globalThis.Hooks?.on?.("updateToken", (token, changed) => {
    if (Object.hasOwn(changed ?? {}, "name")) fix(token);
  });
}
