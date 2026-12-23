/** Token numbers on the GC's client and on map nameplates; the numbering itself is in rules/token-numbers.mjs. */
import { numberedName, tokenNumberUpdates } from "../rules/token-numbers.mjs";
import { isLeadGM } from "../writers.mjs";
import { loc } from "../i18n.mjs";

export {
  combatantName,
  numberedName,
  shownCombatantName,
  tokenNumber,
  tokenNumberUpdates,
  tokenNumbers
} from "../rules/token-numbers.mjs";

/** Core redraws take the numbered label too; visibility and ownership remain core decisions. */
export function numberedTokenClass(Base) {
  return class SpycraftNumberedToken extends Base {
    _refreshNameplate() {
      super._refreshNameplate();
      if (this.nameplate && this.document) this.nameplate.text = numberedName(this.document.name ?? "", this.document);
    }
  };
}

/** On the active GC's client, a token placed or renamed into a shared name fixes the numbers of its name. */
export function installTokenNumbers() {
  const config = globalThis.CONFIG?.Token;
  if (config?.objectClass) config.objectClass = numberedTokenClass(config.objectClass);
  const queues = new WeakMap();
  const refresh = scene => {
    for (const token of scene?.tokens ?? []) token.object?.renderFlags?.set?.({ refreshNameplate: true });
  };
  const fix = (token, newestId = token.id) => {
    const scene = token?.parent;
    if (!scene || !isLeadGM()) return;
    const pending = (queues.get(scene) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (!isLeadGM()) return;
        const updates = tokenNumberUpdates(token, { newestId });
        if (updates.length) await scene.updateEmbeddedDocuments("Token", updates);
        refresh(scene);
      });
    queues.set(scene, pending);
    pending.catch(() =>
      globalThis.ui?.notifications?.warn?.(
        loc`Token numbers could not be saved. Review the scene before adding more copies.`
      )
    );
    return pending;
  };
  globalThis.Hooks?.on?.("createToken", token => {
    refresh(token.parent);
    return fix(token);
  });
  globalThis.Hooks?.on?.("updateToken", (token, changed) => {
    if (Object.hasOwn(changed ?? {}, "name")) {
      refresh(token.parent);
      return fix(token);
    }
    if (
      changed?.flags?.spycraft2?.tokenNumber !== undefined ||
      changed?.flags?.spycraft2?.tokenNumberName !== undefined ||
      Object.hasOwn(changed ?? {}, "flags.spycraft2.tokenNumber") ||
      Object.hasOwn(changed ?? {}, "flags.spycraft2.tokenNumberName")
    )
      refresh(token.parent);
  });
  globalThis.Hooks?.on?.("deleteToken", token => refresh(token.parent));
  globalThis.Hooks?.on?.("canvasReady", canvas => {
    const scene = canvas?.scene ?? globalThis.canvas?.scene;
    refresh(scene);
    if (!isLeadGM()) return;
    const names = new Set();
    for (const token of scene?.tokens ?? [])
      if (!names.has(token.name)) {
        names.add(token.name);
        if (tokenNumberUpdates(token, { newestId: "" }).length) fix(token, "");
      }
  });
}
