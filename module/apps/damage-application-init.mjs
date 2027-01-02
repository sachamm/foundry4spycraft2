/**
 * Lightweight startup registration for damage-application settings and chat hooks.
 * Defers loading the full `damage-application.mjs` workflow until an actual Spycraft damage or cover card arrives.
 */
import { locKey } from "../i18n.mjs";
import { loadLazyUI } from "./gc/gm-loader.mjs";

let damageModule = null;
const ensureDamageModule = () =>
  damageModule
    ? Promise.resolve(damageModule)
    : loadLazyUI().then(mod => {
        // `damage-application.mjs` calls `registerDamageApplicationModule` with `renderAfterCover` during module
        // evaluation; preserve that registration instead of overwriting with the raw module namespace.
        damageModule ??= mod.damageApplication;
        return damageModule;
      });

/** Allow direct registration when `damage-application.mjs` is already loaded (e.g. Node unit tests). */
export function registerDamageApplicationModule(mod) {
  damageModule = mod;
}

/** The GC's setting: a quick (Shift-click) NPC attack on a known target is resolved as soon as it is rolled. */
export function registerQuickResolveSetting() {
  game.settings.register("spycraft2", "quickNpcResolve", {
    name: locKey`Resolve quick NPC attacks at once`,
    hint: locKey`On: quick NPC attacks against one targeted token resolve against its Defense at once. Use a normal click to spend action dice before resolving.`,
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
}

function redrawDrawnCard(message) {
  if (!message?.id) return;
  const node = globalThis.document?.querySelector?.(`.chat-message[data-message-id="${message.id}"]`);
  if (!node) return;
  try {
    globalThis.ui?.chat?.updateMessage?.(message);
  } catch {
    // A card that cannot be drawn again keeps its current DOM until chat redraws.
  }
}

/**
 * Attack cards drawn before the scene was ready could not measure the cover between the two tokens, so their Resolve
 * label left it out. Once the canvas is ready, the unresolved attack cards are drawn again with the cover counted.
 */
export function installCoverLabelRefresh() {
  Hooks.on("userConnected", () => {
    for (const message of game.messages ?? [])
      if (["queued", "failed"].includes(message.flags?.spycraft2?.coverRequest?.state)) redrawDrawnCard(message);
  });
  Hooks.on("updateChatMessage", (message, changed) => {
    const flags = changed?.flags?.spycraft2;
    if (
      !flags ||
      ![
        "coverInterception",
        "coverAwaiting",
        "-=coverAwaiting",
        "criticalSuccess",
        "criticalActivation",
        "criticalShotApplied"
      ].some(key => key in flags)
    )
      return;
    for (const other of [...(game.messages ?? [])].slice(-50)) {
      if (other.flags?.spycraft2?.sourceAttack?.uuid !== message.uuid) continue;
      try {
        ui.chat?.updateMessage?.(other);
      } catch {
        // A card that cannot be drawn again keeps its buttons until the chat is next drawn.
      }
    }
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const check = message?.flags?.spycraft2;
    if (!check || check.checkKind !== "damage") return;
    if (!check.coverInterception && !check.sourceAttack?.uuid) return;
    if (damageModule) return damageModule.renderAfterCover(message, html, damageModule.coverOutcomeOf);
    ensureDamageModule()
      .then(mod => mod?.renderAfterCover?.(message, html, mod.coverOutcomeOf))
      .catch(() => null);
  });
  Hooks.on("canvasReady", () => {
    for (const message of [...(game.messages ?? [])].slice(-30)) {
      const check = message.flags?.spycraft2;
      if (check?.checkKind !== "attack" || check.resolved || check.attackResolution) continue;
      try {
        ui.chat?.updateMessage?.(message);
      } catch {
        // A card that cannot be drawn again keeps its first label.
      }
    }
  });
}

// A card drawn before the canvas was ready (a reload) read the scene without its tokens: once it is, the system's
// cards in the log are drawn again, so their target lists and repair buttons match the map.
globalThis.Hooks?.once?.("canvasReady", () => {
  for (const node of globalThis.document?.querySelectorAll?.(".chat-message[data-message-id]") ?? []) {
    const message = globalThis.game?.messages?.get?.(node.dataset.messageId);
    if (message?.flags?.spycraft2) globalThis.ui?.chat?.updateMessage?.(message);
  }
});

function dispatchDamageAttackRedraw(message, changed = null) {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "damage" || !check.sourceAttack?.uuid) return;
  if (changed !== null) {
    const flags = changed?.flags?.spycraft2;
    if (!flags || typeof flags !== "object" || Object.keys(flags).length === 0) return;
  }
  if (damageModule) return damageModule.redrawAttackForDamageCard(message, changed);
  ensureDamageModule()
    .then(mod => mod?.redrawAttackForDamageCard?.(message, changed))
    .catch(() => null);
}

// A damage card counts against its attack card's hits and applied state: redraw only that attack card
// whenever a damage card posts, updates (apply / Undo all / single-hit Undo), or is deleted.
globalThis.Hooks?.on?.("createChatMessage", message => dispatchDamageAttackRedraw(message));
globalThis.Hooks?.on?.("updateChatMessage", (message, changed) => dispatchDamageAttackRedraw(message, changed));
globalThis.Hooks?.on?.("deleteChatMessage", message => dispatchDamageAttackRedraw(message));
