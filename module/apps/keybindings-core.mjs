/**
 * Lightweight keybinding registration, shared shortcut state, and agent-sheet opening helpers so startup does
 * not pull the full combat-card / HUD / mob-attack / console-turn keybinding runtime into the eager bundle.
 */
import { loc, locKey } from "../i18n.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { TACTICAL_PEEK_DEFAULT_KEY, TACTICAL_PEEK_KEYBINDING, tacticalPeekHandlers } from "./canvas-telemetry.mjs";
import { halfActionsLeft } from "./gc/combat.mjs";
import { loadLazyUI } from "./gc/gm-loader.mjs";

let loadedKeybindings = null;

/** Register the full keybindings runtime once `lazy-ui.mjs` loads. */
export function registerKeybindingsModule(mod) {
  loadedKeybindings = mod;
}

export let cardStepHooks = { nextCardStep: null, validateTurnTransition: null, runChatAction: null };

/** Register shared card-step and turn-transition validators from `chat-controls.mjs` without creating an import cycle. */
export function registerCardStepHooks(hooks = {}) {
  cardStepHooks = { ...cardStepHooks, ...hooks };
}

/** When this client saw the current turn begin (0 when not seen): cards from before it belong to an earlier turn. */
let turnSeenAt = 0,
  turnSeenFor = "",
  roundSeenAt = 0,
  roundSeenFor = "",
  fightEndedAt = 0;

export const getTurnSeenAt = () => turnSeenAt;
export const getRoundSeenAt = () => roundSeenAt;
export const getFightEndedAt = () => fightEndedAt;

globalThis.Hooks?.on?.("updateCombat", (combat, changed) => {
  if (!Object.hasOwn(changed ?? {}, "turn") && !Object.hasOwn(changed ?? {}, "round")) return;
  // Another scene's fight moving on says nothing about the cards of the one in front.
  if (globalThis.game?.combat && combat !== globalThis.game.combat) return;
  // Only a new combatant or round starts a turn: a re-sort that keeps the same combatant acting does not.
  const round = `${combat.id}:${combat.round}`;
  if (round !== roundSeenFor) {
    // The first change this client sees (after a reload or a join) is not the round's start: that is unknown, and
    // the fight's start stands in for it.
    if (roundSeenFor) roundSeenAt = Date.now();
    roundSeenFor = round;
  }
  const now = `${combat.id}:${combat.round}:${combat.combatant?.id ?? ""}`;
  if (now === turnSeenFor) return;
  turnSeenFor = now;
  turnSeenAt = Date.now();
});

globalThis.Hooks?.on?.("deleteCombat", () => {
  if (!globalThis.game?.combat?.started) fightEndedAt = Date.now();
});

export const cardMessage = card => globalThis.game?.messages?.get?.(card?.dataset?.messageId);

/**
 * Attack cards whose Defense this client has checked, with the attack roll as it stood: the key does not open that
 * check again, unless the attack on the card has changed since.
 */
export const defenseChecked = new Map();
const attackRevision = messageId =>
  JSON.stringify((globalThis.game?.messages?.get?.(messageId)?.rolls ?? []).map(roll => roll?.total ?? null));

/** Called when this client finishes a Defense check against an attack card. */
export const noteDefenseChecked = messageId => messageId && defenseChecked.set(messageId, attackRevision(messageId));
export const defenseDone = messageId =>
  defenseChecked.has(messageId) && defenseChecked.get(messageId) === attackRevision(messageId);

export function noPlayerStepNotice() {
  const checked = [...defenseChecked.keys()].some(id => {
    const check = globalThis.game?.messages?.get?.(id)?.flags?.spycraft2;
    return check && defenseDone(id) && !check.resolved && !check.superseded && !check.attackResolution;
  });
  return checked
    ? loc`Defense is checked. Wait for the attacker to resolve the attack.`
    : loc`No card of yours is waiting for a next step.`;
}

/** GC steps the key has pressed: the same button still on screen means its card has not moved on since. */
// Kept for this browser tab, so a GC who reloads is not offered again a step they already opened and left.
const GC_STEPS_STORE = "spycraft2.gcStepsPressed";
export const gcStepsPressed = (() => {
  let saved;
  try {
    saved = JSON.parse(globalThis.sessionStorage?.getItem(GC_STEPS_STORE) ?? "[]");
  } catch {
    saved = [];
  }
  const set = new Set(Array.isArray(saved) ? saved.slice(-200) : []);
  const save = () => {
    try {
      globalThis.sessionStorage?.setItem(GC_STEPS_STORE, JSON.stringify([...set].slice(-200)));
    } catch {
      // Without storage the set lasts until the page reloads.
    }
  };
  const add = set.add.bind(set),
    remove = set.delete.bind(set);
  set.add = key => {
    add(key);
    save();
    return set;
  };
  set.delete = key => {
    const had = remove(key);
    save();
    return had;
  };
  return set;
})();

/** A GC step by its card and the step's words: the same after any redraw of the card. */
export const gcStepKey = button => {
  const message = cardMessage(button.closest?.("[data-message-id]") ?? button);
  return [message?.id ?? "", button.textContent?.trim() ?? ""].join("|");
};

/** The card the newest "your card is waiting" notice named: the key it advertises presses that card. */
let lastAnnounced = null;
export function noteAnnouncedCard(id) {
  lastAnnounced = { id, at: Date.now() };
}
export const announcedCard = (within = 60000) =>
  lastAnnounced && Date.now() - lastAnnounced.at < within ? lastAnnounced.id : null;
export function clearAnnouncedCard() {
  lastAnnounced = null;
}

/** The keys bound to one of this system's shortcuts, as a person reads them ("Alt+N"), or "" when unbound. */
export function shortcutLabel(id) {
  try {
    const bound = globalThis.game?.keybindings?.get?.("spycraft2", id) ?? [];
    const first = bound[0];
    if (!first?.key) return "";
    const key = first.key.replace(/^Key/, "").replace(/^Digit/, "");
    return [...(first.modifiers ?? []), key].join("+");
  } catch {
    return "";
  }
}

/** An open dialog this user still has to answer: a next step is not pressed under it, which would open a second copy. */
export function openDialog(event = null) {
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
  if (!DialogV2) return null;
  const open = [...(globalThis.foundry.applications.instances?.values?.() ?? [])].filter(
    app =>
      app instanceof DialogV2 &&
      app.rendered &&
      !(app.constructor.RENDER_STATES?.CLOSING !== undefined && app.state === app.constructor.RENDER_STATES.CLOSING) &&
      !app.element?.classList?.contains("sc2-outcome-dialog") &&
      !app.element?.classList?.contains("closing")
  );
  if (!open.length) return null;
  // 1. Dialog directly containing the event target.
  if (event?.target) {
    const direct = open.find(app => app.element?.contains?.(event.target));
    if (direct) return direct;
  }
  // 2. Dialog whose owning document actually holds OS/browser focus and whose activeElement is inside it.
  const focused = open.find(app => {
    const doc = app.element?.ownerDocument;
    return doc?.hasFocus?.() === true && app.element?.contains?.(doc.activeElement);
  });
  if (focused) return focused;
  // 3. Topmost by z-index, preferring dialogs in the event's own document.
  const eventDoc = event?.target?.ownerDocument ?? null;
  const byZ = list =>
    [...list].sort((a, b) => (Number(b.position?.zIndex) || 0) - (Number(a.position?.zIndex) || 0))[0];
  if (eventDoc) {
    const sameDoc = open.filter(app => app.element?.ownerDocument === eventDoc);
    if (sameDoc.length) return byZ(sameDoc);
  }
  return byZ(open) ?? null;
}

/**
 * Whether this player is the one playing an agent they own, for the shortcut's sake: their assigned character, or an
 * agent no other connected player owns. Owner on a teammate's agent, held to cover for them when they are away, never
 * has the key roll or choose for that agent while the teammate is at the table.
 */
export function playsAgent(actor, user = globalThis.game?.user, users = Array.from(globalThis.game?.users ?? [])) {
  if (actor?.type !== "agent" || actor.isOwner !== true) return false;
  const assigned = user?.character;
  if (assigned && (assigned === actor || (!!assigned.uuid && assigned.uuid === actor.uuid))) return true;
  return !users.some(
    other => other?.active && !other.isGM && other.id !== user?.id && actor.testUserPermission?.(other, "OWNER")
  );
}

/** The character this user plays: the one chosen in their User Configuration, else the only agent they own. */
export function myCharacter(user, actors = []) {
  if (user?.character) return user.character;
  if (user?.isGM) return null;
  const owned = actors.filter(actor => actor.type === "agent" && actor.isOwner === true);
  return owned.length === 1 ? owned[0] : null;
}

/** Pick the preferred owned agent to pre-focus in the multi-agent chooser: acting combatant, single controlled token, else first. */
export function pickPreferredAgent(
  owned = [],
  { combat = globalThis.game?.combat, controlledTokens = globalThis.canvas?.tokens?.controlled ?? [] } = {}
) {
  if (!owned.length) return null;
  const byUuid = new Map(owned.map(actor => [actor.uuid ?? actor.id, actor]));
  const byId = new Map(owned.filter(actor => actor.id).map(actor => [actor.id, actor]));
  const match = candidate =>
    candidate ? (byUuid.get(candidate.uuid ?? candidate.id) ?? byId.get(candidate.id) ?? null) : null;
  if (combat?.started && combat.combatant?.actor) {
    const acting = match(combat.combatant.actor);
    if (acting) return acting;
  }
  if (controlledTokens.length === 1) {
    const controlled = match(controlledTokens[0]?.actor);
    if (controlled) return controlled;
  }
  return owned[0];
}

/** Open an agent's sheet, bring it to front, and move keyboard focus to its primary actionable control. */
export function focusOpenedSheet(actor) {
  const sheet = actor?.sheet;
  if (!sheet) return false;
  if (sheet.rendered) sheet.bringToFront?.();
  Promise.resolve(sheet.render(true))
    .then(rendered => {
      const root = rendered?.element ?? actor.sheet?.element ?? sheet.element;
      const shown = selector =>
        [...(root?.querySelectorAll?.(selector) ?? [])].find(element => element.getClientRects?.().length > 0);
      const combat = globalThis.game?.combat?.started ? globalThis.game.combat : null;
      const mine = combat ? [...combat.combatants].find(row => row.actor?.uuid === actor.uuid) : null;
      const ownTurn = !!mine && combat.combatant?.id === mine.id;
      let fresh;
      try {
        fresh = ownTurn && halfActionsLeft(mine) >= 1;
      } catch {
        fresh = false;
      }
      const target =
        (mine && !Number.isFinite(mine.initiative) ? shown('[data-action="rollInitiative"]') : null) ??
        (fresh ? shown('.quick-actions [data-action="rollAttack"]') : null) ??
        (fresh ? shown(".quick-actions button:not([disabled]):not([data-action='endTurn'])") : null) ??
        shown('[data-action="endTurn"]:not([disabled])') ??
        shown('.sheet-rail [data-action="setupTask"].sc2-primary-action') ??
        shown('.sc2-compact-setup-cue [data-action="setupTask"].sc2-primary-action') ??
        shown('[data-action="reviewWarnings"]') ??
        shown('[aria-current="step"]') ??
        shown(".window-content .tab.active button:not([disabled]), .window-content nav [aria-selected='true']") ??
        shown(".window-content button:not([disabled]), .window-content [tabindex='0']");
      target?.focus?.({ preventScroll: true });
      target?.scrollIntoView?.({ block: "nearest" });
    })
    .catch(() => null);
  return true;
}

const escHtml = value =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

let activeAgentChooser = null;
let chooserOpening = false;

/**
 * The single-instance, keyboard-accessible list both agent choosers use: one button per agent, the preferred one
 * focused, Enter to confirm, Escape to cancel with the focus put back. A second call while one is open brings that
 * one forward and answers `undefined`.
 */
export async function chooseAgentRow({ title, hint, rows, preferredKey = "", validate = () => true, event = null }) {
  if (activeAgentChooser || chooserOpening) {
    activeAgentChooser?.bringToFront?.();
    const el = activeAgentChooser?.element;
    (el?.querySelector?.("[data-sc2-preferred]") ?? el?.querySelector?.(".sc2-agent-choice"))?.focus?.();
    return undefined;
  }
  chooserOpening = true;
  const priorDoc =
    event?.target?.ownerDocument ??
    globalThis.foundry?.applications?.detached?.focused?.document ??
    globalThis.document;
  const priorFocus = priorDoc?.activeElement ?? null;
  let chosen = null;
  const firstKey = (rows.find(row => row.key === preferredKey) ?? rows[0])?.key;
  const list = rows
    .map(row => {
      const portrait = row.img
        ? `<img class="sc2-agent-choice-img" src="${escHtml(row.img)}" alt="" width="32" height="32" />`
        : "";
      const detail = row.detail ? `<span class="sc2-agent-choice-detail">${escHtml(row.detail)}</span>` : "";
      return `<li>
        <button type="button" class="sc2-action sc2-agent-choice"${row.key === preferredKey ? ' data-sc2-preferred="true"' : ""}${row.key === firstKey ? " data-sc2-first" : ""} data-actor-key="${escHtml(row.key)}">
          ${portrait}
          <span class="sc2-agent-choice-name">${escHtml(row.name)}</span>
          ${detail}
        </button>
      </li>`;
    })
    .join("");
  const content = `<div class="sc2-agent-chooser">
    <p class="sc2-agent-chooser-hint">${escHtml(hint)}</p>
    <ul class="sc2-agent-chooser-list">
      ${list}
    </ul>
  </div>`;
  try {
    await systemDialog.wait({
      window: { title },
      position: { width: 420 },
      content,
      rejectClose: false,
      buttons: [{ action: "cancel", label: loc`Cancel` }],
      render: (_event, dialog) => {
        activeAgentChooser = dialog;
        const root = dialog?.element;
        const choices = [...(root?.querySelectorAll?.(".sc2-agent-choice") ?? [])];
        const first = root?.querySelector?.("[data-sc2-preferred]") ?? choices[0];
        first?.focus?.();
        const again = () => {
          if (
            activeAgentChooser === dialog &&
            first?.isConnected &&
            !choices.includes(root.ownerDocument?.activeElement)
          )
            first.focus?.();
        };
        const win = root?.ownerDocument?.defaultView ?? globalThis;
        (win.requestAnimationFrame ?? globalThis.requestAnimationFrame ?? (run => setTimeout(run, 0)))(again);
        (win.setTimeout ?? setTimeout)(again, 60);
        choices.forEach((button, index) => {
          button.addEventListener("click", () => {
            const key = button.dataset.actorKey;
            if (validate(key)) chosen = key;
            dialog?.close?.();
          });
          button.addEventListener("keydown", event => {
            const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (!step) return;
            event.preventDefault();
            choices[(index + step + choices.length) % choices.length]?.focus?.();
          });
        });
      }
    });
  } finally {
    activeAgentChooser = null;
    chooserOpening = false;
  }
  if (chosen === null && priorFocus && priorFocus.isConnected !== false) priorFocus.focus?.();
  return chosen;
}

/**
 * Single-instance, keyboard-accessible chooser when a player owns 2+ agents without an assigned character
 * (docs/design/player-experience.md §3.1). Never overwrites `game.user.character`.
 */
export async function openAgentChooser({
  actors = [...(globalThis.game?.actors ?? [])],
  combat = globalThis.game?.combat,
  controlledTokens = globalThis.canvas?.tokens?.controlled ?? [],
  opener = focusOpenedSheet,
  event = null
} = {}) {
  const owned = actors.filter(actor => actor?.type === "agent" && actor.isOwner === true);
  if (!owned.length) return null;
  if (owned.length === 1) {
    opener(owned[0]);
    return owned[0];
  }
  const keyOf = actor => actor.uuid ?? actor.id ?? "";
  const preferred = pickPreferredAgent(owned, { combat, controlledTokens });
  const live = key => {
    const current = globalThis.game?.actors ? [...globalThis.game.actors] : owned;
    return current.find(actor => keyOf(actor) === key) ?? null;
  };
  const key = await chooseAgentRow({
    title: loc`Choose agent`,
    hint: loc`Choose which agent sheet to open.`,
    rows: owned.map(actor => ({ key: keyOf(actor), name: actor.name, img: actor.img })),
    preferredKey: preferred ? keyOf(preferred) : "",
    event,
    validate: chosen => {
      if (live(chosen)?.isOwner === true) return true;
      globalThis.ui?.notifications?.warn?.(loc`You no longer own that agent.`);
      return false;
    }
  });
  const chosenActor = key ? live(key) : null;
  if (chosenActor?.isOwner === true) {
    opener(chosenActor);
    return chosenActor;
  }
  return null;
}

export function openMySheet(context = null) {
  const actors = [...(game.actors ?? [])];
  const actor = myCharacter(game.user, actors);
  if (actor?.sheet) return focusOpenedSheet(actor);
  if (!game.user?.isGM) {
    const owned = actors.filter(a => a.type === "agent" && a.isOwner === true);
    if (owned.length >= 2) {
      openAgentChooser({ actors, event: context?.event ?? null }).catch(() => null);
      return true;
    }
  }
  ui.notifications.info(loc`No character is assigned to you. Choose one in your User Configuration.`);
  return true;
}

/**
 * Foundry ignores its keyboard shortcuts while a button holds the focus, and a button keeps the focus after a mouse
 * click. Release it after a pointer click on this system's sheets, cards and console, so the next shortcut works.
 * A press from the keyboard keeps its focus.
 */
export function releaseFocusAfterClick(
  event,
  active = event?.target?.ownerDocument?.activeElement ?? globalThis.document?.activeElement
) {
  if (!event || event.detail === 0) return false;
  const button = event.target?.closest?.("button, a[data-action]");
  if (!button || button !== active) return false;
  if (!button.closest?.(".spycraft2, .chat-message .message-content, .spycraft2-row-state")) return false;
  if (button.closest?.("dialog, .dialog, .application.dialog")) return false;
  button.blur?.();
  return true;
}

/** Request bookkeeping alone does not make a canceled optional step ready again. */
export function shortcutProgress(changed = {}) {
  const bookkeeping = new Set(["gcDeclinedSteps", "criticalRequest", "coverRequest", "opponentCriticalAsk"]);
  const flags = Object.keys(changed.flags?.spycraft2 ?? {}).filter(key => !bookkeeping.has(key.split(".")[0]));
  const freshRequest = [changed.flags?.spycraft2?.criticalRequest, changed.flags?.spycraft2?.coverRequest].some(
    request => request?.state === "waiting"
  );
  return Object.hasOwn(changed, "content") || Object.hasOwn(changed, "rolls") || flags.length > 0 || freshRequest;
}

let shortcutHooksInstalled = false;
export function installShortcutFocusRelease() {
  if (shortcutHooksInstalled) return;
  shortcutHooksInstalled = true;
  globalThis.Hooks?.on?.("updateChatMessage", (message, changed) => {
    if (!shortcutProgress(changed)) return;
    for (const key of gcStepsPressed) if (key.startsWith(`${message.id}|`)) gcStepsPressed.delete(key);
  });
  globalThis.Hooks?.on?.("spycraft2.gcStepLeft", button => {
    if (globalThis.game?.user?.isGM) gcStepsPressed.add(gcStepKey(button));
  });
}

const ROLL_CONTROL_FOCUS_SELECTOR =
  '.sc2-skill-menu, .sc2-skill-micro, .sc2-roll, .sc2-stat-action, [data-action="rollSkill"], [data-action="openSkillMenu"], [popover]:popover-open';

function invokeLazyShortcut(id, context) {
  if (loadedKeybindings) return loadedKeybindings.runShortcut(id, context);
  if (id === "cardPrimary" || id === "cardQuick") {
    const activeEl = context?.event?.target ?? globalThis.document?.activeElement;
    if (activeEl?.closest?.(ROLL_CONTROL_FOCUS_SELECTOR)) return false;
    if (context?.event) {
      const waiting = openDialog(context.event);
      if (waiting && waiting.element?.contains?.(context.event.target)) return false;
    }
  }
  if (id === "mobAttack" && !(game.combat?.started && game.combat.combatant)) return false;
  loadLazyUI()
    .then(mod => mod.keybindings.runShortcut(id, context))
    .catch(error => globalThis.ui?.notifications?.warn?.(error.message));
  return true;
}

const coreBindings = ({ openConsole }) => [
  [
    "nextTurn",
    locKey`Next turn`,
    locKey`Ends the current turn in the active combat.`,
    [{ key: "KeyN", modifiers: ["Alt"] }],
    true,
    context => invokeLazyShortcut("nextTurn", context)
  ],
  [
    "previousTurn",
    locKey`Previous turn`,
    locKey`Steps the active combat back one turn.`,
    [{ key: "KeyP", modifiers: ["Alt"] }],
    true,
    context => invokeLazyShortcut("previousTurn", context)
  ],
  [
    "gcConsole",
    locKey`Open the GC Console`,
    locKey`Opens the GC Console, or brings it to the front.`,
    [{ key: "KeyG", modifiers: ["Alt"] }],
    true,
    () => (openConsole(), true)
  ],
  [
    "activeSheet",
    locKey`Open the acting character's sheet`,
    locKey`Opens the sheet of the combatant whose turn it is.`,
    [{ key: "KeyS", modifiers: ["Alt"] }],
    true,
    context => invokeLazyShortcut("activeSheet", context)
  ],
  [
    "endMyTurn",
    locKey`End my turn`,
    locKey`Ends your combatant's turn, as End turn on its sheet does. Works only while it is your turn.`,
    [{ key: "KeyE", modifiers: ["Alt"] }],
    false,
    context => invokeLazyShortcut("endMyTurn", context)
  ],
  [
    "mySheet",
    locKey`Open my character sheet`,
    locKey`Opens the sheet of the character you play, or brings it to the front.`,
    [{ key: "KeyC", modifiers: ["Alt"] }],
    false,
    openMySheet
  ],
  [
    "cardPrimary",
    locKey`Press the next step on the newest card`,
    locKey`Presses waiting requests, saves and damage first, then the acting combatant's step or your newest card. Taking a player's card needs a double press.`,
    [{ key: "Enter", modifiers: ["Alt"] }],
    false,
    context => invokeLazyShortcut("cardPrimary", context)
  ],
  [
    "cardQuick",
    locKey`Quick-press the next step on the newest card`,
    locKey`Runs the next card step with Shift held (for example, quick damage on a confirmed hit).`,
    [{ key: "Enter", modifiers: ["Shift"] }],
    false,
    context => invokeLazyShortcut("cardQuick", context)
  ],
  [
    "spendDice",
    locKey`Spend GC action dice`,
    locKey`Opens Spend dice, with the acting NPC chosen when one is acting.`,
    [{ key: "KeyD", modifiers: ["Alt"] }],
    true,
    () => {
      const actor = game.combat?.started ? game.combat.combatant?.actor : null;
      import("./gc/gm-loader.mjs")
        .then(({ loadGM }) => loadGM())
        .then(module => module.spendGCDice({ preferActor: actor?.type === "npc" ? actor : null }))
        .catch(error => ui.notifications.warn(error.message));
      return true;
    }
  ],
  ...[1, 2].map(number => [
    `actingWeapon${number}`,
    number === 1 ? locKey`Attack with the first weapon` : locKey`Attack with the second weapon`,
    locKey`Attacks with the first or second weapon of the acting character (for the GC) or your active agent (for a player).`,
    [{ key: `Digit${number}`, modifiers: ["Alt"] }],
    false,
    context => invokeLazyShortcut(`actingWeapon${number}`, context)
  ]),
  [
    "mobAttack",
    locKey`Mob attack for the acting NPC's group`,
    locKey`Opens the mob attack for the group of standard NPCs the acting combatant belongs to.`,
    [{ key: "KeyM", modifiers: ["Alt"] }],
    true,
    context => invokeLazyShortcut("mobAttack", context)
  ],
  [
    "gcBoost",
    locKey`GC boost on your newest NPC card`,
    locKey`Spends a GC action die on the card under the pointer, or on the newest result you posted that can still be boosted. Press twice: the first press names the card.`,
    [{ key: "KeyB", modifiers: ["Alt"] }],
    true,
    context => invokeLazyShortcut("gcBoost", context)
  ],
  [
    "openTokenHud",
    locKey`Open Token HUD`,
    locKey`Opens the Token HUD for your single selected token and focuses its toolbar.`,
    [{ key: "KeyH", modifiers: ["Alt"] }],
    false,
    context => invokeLazyShortcut("openTokenHud", context)
  ],
  (() => {
    const { onDown, onUp } = tacticalPeekHandlers();
    return [
      TACTICAL_PEEK_KEYBINDING,
      locKey`Peek tactical map overlay`,
      locKey`Hold to show the on-canvas tactical overlay for the selected token when the overlay setting is enabled.`,
      [...TACTICAL_PEEK_DEFAULT_KEY],
      false,
      onDown,
      onUp
    ];
  })()
];

let registeredHandlers = [];
const attachedKeybindingDocs = new WeakMap();
const handledShortcutEvents = new WeakSet();
let detachedKeybindingHooksInstalled = false;

export function registerKeybindings(actions) {
  installShortcutFocusRelease();
  const handlers = [];
  for (const [id, name, hint, editable, restricted, onDown, onUp] of coreBindings(actions)) {
    game.keybindings.register("spycraft2", id, {
      name,
      hint,
      editable,
      restricted,
      onDown,
      ...(onUp ? { onUp } : {})
    });
    handlers.push({ id, restricted, onDown });
  }
  registeredHandlers = handlers;
  attachKeybindingDocument(globalThis.document, handlers);
  if (!detachedKeybindingHooksInstalled && globalThis.Hooks?.on) {
    detachedKeybindingHooksInstalled = true;
    globalThis.Hooks.on("renderApplicationV2", (_app, element) => {
      if (element?.ownerDocument) attachKeybindingDocument(element.ownerDocument);
    });
    globalThis.Hooks.on("renderChatMessageHTML", (_msg, html) => {
      if (html?.ownerDocument) attachKeybindingDocument(html.ownerDocument);
    });
  }
}

const TEXT_INPUTS = new Set(["text", "search", "number", "email", "password", "tel", "url", "date", "time"]);
const choiceControl = node =>
  node?.tagName === "SELECT" ||
  (node?.tagName === "BUTTON" && !!node.closest?.("form")) ||
  (node?.tagName === "INPUT" && !TEXT_INPUTS.has(String(node.type).toLowerCase()));

export function attachKeybindingDocument(doc, handlers = registeredHandlers) {
  if (!doc?.addEventListener || attachedKeybindingDocs.has(doc)) return false;
  const win = doc.defaultView ?? globalThis;
  const Controller =
    typeof win?.AbortController === "function" && win.AbortController.prototype?.abort
      ? win.AbortController
      : AbortController;
  const controller = new Controller();
  attachedKeybindingDocs.set(doc, controller);
  const cleanup = () => {
    controller.abort();
    attachedKeybindingDocs.delete(doc);
  };
  if (doc !== globalThis.document && win?.addEventListener) {
    win.addEventListener("pagehide", cleanup, { once: true, signal: controller.signal });
  }
  const schedule = win?.setTimeout?.bind(win) ?? setTimeout;
  doc.addEventListener("click", event => schedule(() => releaseFocusAfterClick(event), 0), {
    signal: controller.signal
  });
  doc.addEventListener(
    "keydown",
    event => {
      if (handledShortcutEvents.has(event)) return;
      const choice = choiceControl(event.target);
      const hudButton = event.target?.tagName === "BUTTON" && !!event.target?.closest?.(".spycraft2");
      const typing =
        event.target?.tagName === "TEXTAREA" ||
        event.target?.isContentEditable ||
        (event.target?.tagName === "INPUT" && TEXT_INPUTS.has(String(event.target.type).toLowerCase()));
      if (event.repeat || (!choice && !hudButton && !typing) || !(event.altKey || event.ctrlKey || event.metaKey))
        return;
      const held = new Set(
        [event.altKey && "Alt", event.ctrlKey && "Control", event.shiftKey && "Shift", event.metaKey && "Meta"].filter(
          Boolean
        )
      );
      for (const { id, restricted, onDown } of handlers) {
        const consoleSearch = !!event.target?.closest?.(".sc2-tool-search") && event.altKey && !event.ctrlKey;
        const allowPeekFromHud = hudButton && id === TACTICAL_PEEK_KEYBINDING;
        if (!choice && !consoleSearch && !allowPeekFromHud && !(typing && id === "mySheet")) continue;
        if (restricted && !game.user?.isGM) continue;
        const keys = game.keybindings.get?.("spycraft2", id) ?? [];
        const match = keys.some(
          binding =>
            binding.key === event.code &&
            (binding.modifiers ?? []).length === held.size &&
            (binding.modifiers ?? []).every(modifier => held.has(modifier))
        );
        if (!match) continue;
        handledShortcutEvents.add(event);
        if (onDown({ event }) !== false) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
    },
    { capture: true, signal: controller.signal }
  );
  return true;
}
