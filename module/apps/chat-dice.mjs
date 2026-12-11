import { loc } from "../i18n.mjs";
/**
 * The dice bar under the chat log: one button that rolls 1d20 at once, die buttons that build a "/r" formula in the
 * chat box, and a modifier stepper. The player still sends the formula themselves, so it can be checked or edited.
 * Foundry moves the one chat input between the sidebar, a popped-out log and the notification area it shows while
 * another sidebar tab is open; the bar follows it everywhere.
 */

export const CHAT_DICE = [4, 6, 8, 10, 12, 20];
const MODIFIER_LIMIT = 99;

/**
 * "/r 2d6+1d8+2" from the dice in the order first clicked and a modifier. Empty when there are no dice. With
 * advantage each term rolls twice as many dice and keeps the highest ("2d20kh", "4d6kh2"); disadvantage keeps the
 * lowest.
 */
export function chatDiceFormula(dice, modifier = 0, edge = "") {
  const keep = { advantage: "kh", disadvantage: "kl" }[edge];
  const term = (faces, count) => (keep ? `${count * 2}d${faces}${keep}${count > 1 ? count : ""}` : `${count}d${faces}`);
  const terms = [...dice].filter(([, count]) => count > 0).map(([faces, count]) => term(faces, count));
  if (!terms.length) return "";
  const mod = Number(modifier) || 0;
  return `/r ${terms.join("+")}${mod > 0 ? `+${mod}` : mod < 0 ? `-${-mod}` : ""}`;
}

/** The modifier as shown on the stepper: a sign on every value and a true minus. */
export const modifierLabel = modifier => (modifier < 0 ? `−${-modifier}` : `+${modifier}`);

/** Shift-click rolls with advantage; Option-click (Alt on Windows and Linux) with disadvantage. */
export const rollEdge = event => (event.shiftKey ? "advantage" : event.altKey ? "disadvantage" : "");

export const clampModifier = value => Math.max(-MODIFIER_LIMIT, Math.min(MODIFIER_LIMIT, Math.trunc(value) || 0));

const views = new WeakMap();
// `seen` is the chat box text the bar last knew about: what it wrote, or a draft it has already noticed.
const state = { dice: new Map(), modifier: 0, seen: "" };
let bar;
// The input Foundry last placed in a chat log. It can live in another window's document when the log is detached.
let currentInput;
const hooked = new WeakSet();
let installed = false;

const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const button = (className, text, label, tooltip) => {
  const node = make("button", className, text);
  node.type = "button";
  if (label) node.setAttribute("aria-label", label);
  if (tooltip) node.dataset.tooltip = tooltip;
  return node;
};

/** Where the open state of the folded dice row is kept, per browser. */
const DICE_OPEN_KEY = "spycraft2.chatDiceOpen";

const chatInput = () => currentInput;
const inputText = view => view?.state.doc.textContent.trim() ?? "";

/** Start over once the chat box changes under the bar: the formula was sent, cleared or edited. */
function syncWithInput(view) {
  const text = inputText(view);
  if (text === state.seen) return;
  state.seen = text;
  state.dice.clear();
  state.modifier = 0;
  refreshBar();
}

function writeFormula(view, edge = "") {
  const text = chatDiceFormula(state.dice, state.modifier, edge);
  const { state: editor } = view;
  const paragraph = editor.schema.nodes.paragraph.create(null, text ? editor.schema.text(text) : null);
  state.seen = text;
  let tr = editor.tr.replaceWith(0, editor.doc.content.size, paragraph);
  // Leave the cursor after the formula, ready for Enter.
  const TextSelection = globalThis.foundry?.prosemirror?.TextSelection;
  if (TextSelection && tr.doc) tr = tr.setSelection(TextSelection.atEnd(tr.doc));
  view.dispatch(tr);
}

function change(event, update) {
  const view = views.get(chatInput());
  if (!view) console.warn("Field Agent's Handbook | The chat box is not ready for the dice bar.");
  syncWithInput(view);
  const hadDice = state.dice.size > 0;
  update();
  // Only write when there is or was a formula, so a modifier chosen before any die does not clear a draft.
  if (view && (hadDice || state.dice.size)) writeFormula(view);
  // A mouse click leaves the cursor in the chat box; a key press keeps focus on the bar for keyboard users.
  if (view && event.detail > 0) view.focus();
  refreshBar();
  // Ctrl-click (Cmd-click on a Mac) builds and rolls in one go; Shift and Option do too, with advantage or
  // disadvantage.
  const edge = rollEdge(event);
  if (event.ctrlKey || event.metaKey || edge) return sendRoll(edge).finally(refreshBar);
}

/**
 * The buttons that build a roll do not take focus when pressed with the mouse, so the chat box keeps its cursor and
 * does not shrink and grow again between clicks.
 */
const keepChatFocus = node => node.addEventListener("mousedown", event => event.preventDefault());

/** Right-click handling without the browser's menu. It counts as a mouse click, so the cursor goes to the chat box. */
const onRightClick = (node, handler) =>
  node.addEventListener("contextmenu", event => {
    event.preventDefault();
    event.stopPropagation();
    const { ctrlKey, metaKey, shiftKey, altKey } = event;
    handler({ detail: 1, ctrlKey, metaKey, shiftKey, altKey });
  });

/** Send the chat box as Enter would, so the roll joins the chat history and the box clears. */
async function sendRoll(edge = "") {
  const view = views.get(chatInput());
  if (!view) return;
  syncWithInput(view);
  if (!state.dice.size) return;
  if (edge) writeFormula(view, edge);
  const plugin = globalThis.foundry?.prosemirror?.plugins?.chat?.ChatInputPlugin?.key?.get?.(view.state)?.spec
    ?.instance;
  if (plugin?.sendMessage) return plugin.sendMessage(view);
  await ui.chat.processMessage(inputText(view));
  state.dice.clear();
  state.modifier = 0;
  writeFormula(view);
}

/**
 * The Dice button tells what is shown: the row is open when chosen open or while a roll is being built. While dice
 * are picked the button is off, since the row cannot fold away from under them.
 */
function syncFold(root) {
  const more = root.querySelector(".sc2-chat-dice-more");
  if (!more) return;
  const building = root.classList.contains("sc2-chat-dice-building");
  more.setAttribute("aria-expanded", String(building || root.classList.contains("sc2-chat-dice-open")));
  more.disabled = building;
}

function refreshBar() {
  if (!bar) return;
  const value = bar.querySelector(".sc2-chat-dice-modifier output");
  value.textContent = modifierLabel(state.modifier);
  bar.querySelector("[data-step='-1']").disabled = state.modifier <= -MODIFIER_LIMIT;
  bar.querySelector("[data-step='1']").disabled = state.modifier >= MODIFIER_LIMIT;
  bar.classList.toggle("sc2-chat-dice-building", state.dice.size > 0);
  syncFold(bar);
  const send = bar.querySelector(".sc2-chat-dice-send");
  send.disabled = !state.dice.size;
  send.dataset.tooltip = state.dice.size
    ? loc`Rolls the roll in the chat box, as Enter does. Shift-click for advantage, Option-click (Alt) for disadvantage.`
    : loc`Pick a die first; this rolls what the dice buttons build in the chat box.`;
  for (const die of bar.querySelectorAll("[data-faces]")) {
    const count = state.dice.get(Number(die.dataset.faces)) ?? 0;
    die.setAttribute("aria-pressed", String(count > 0));
    die.querySelector(".sc2-chat-dice-count").textContent = count > 1 ? `×${count}` : "";
  }
}

function buildBar() {
  const root = make("section", "sc2-chat-dice");
  root.setAttribute("aria-label", loc`Dice`);
  const top = make("div", "sc2-chat-dice-row");
  const quick = button(
    "sc2-primary-action",
    loc`Roll d20`,
    loc`Roll d20 now`,
    loc`Rolls 1d20 straight away, with no modifier, in the chat mode set by the chat buttons. Shift-click for advantage, Option-click (Alt) for disadvantage.`
  );
  quick.addEventListener("click", async event => {
    quick.disabled = true;
    try {
      await ui.chat.processMessage(chatDiceFormula(new Map([[20, 1]]), 0, rollEdge(event)));
    } finally {
      quick.disabled = false;
    }
  });
  const modifier = make("div", "sc2-chat-dice-modifier");
  modifier.setAttribute("role", "group");
  modifier.setAttribute("aria-label", loc`Modifier`);
  const down = button(
    "sc2-action",
    "−",
    loc`Lower the modifier by 1`,
    loc`Takes 1 off the modifier on the roll in the chat box. Right-click adds 1; Ctrl-click also rolls, Shift with advantage, Option (Alt) with disadvantage.`
  );
  down.dataset.step = "-1";
  const value = make("output");
  value.setAttribute("aria-live", "polite");
  value.dataset.tooltip = loc`Modifier added to the roll in the chat box`;
  const up = button(
    "sc2-action",
    "+",
    loc`Raise the modifier by 1`,
    loc`Adds 1 to the modifier on the roll in the chat box. Right-click takes 1 off; Ctrl-click also rolls, Shift with advantage, Option (Alt) with disadvantage.`
  );
  up.dataset.step = "1";
  for (const step of [down, up]) keepChatFocus(step);
  for (const step of [down, up]) {
    const by = Number(step.dataset.step);
    step.addEventListener("click", event => change(event, () => (state.modifier = clampModifier(state.modifier + by))));
    // A right-click steps the other way.
    onRightClick(step, event => change(event, () => (state.modifier = clampModifier(state.modifier - by))));
  }
  modifier.append(down, value, up);
  const send = button("sc2-action sc2-chat-dice-send", loc`Roll`, loc`Roll the dice in the chat box`);
  send.addEventListener("click", async event => {
    send.disabled = true;
    try {
      await sendRoll(rollEdge(event));
    } finally {
      refreshBar();
    }
  });
  // Neither roll button takes focus either: the chat box would shrink on mouse-down and move the bar out from under
  // the pointer before the click lands.
  keepChatFocus(quick);
  keepChatFocus(send);
  // In a short window (styles/chat-dice.css, under 800px high) the dice row folds away behind this button, so the
  // chat log keeps its height (UX1-18). The choice to keep it open is remembered on this computer.
  const more = button(
    "sc2-action sc2-chat-dice-more",
    loc`Dice`,
    loc`Show or hide the dice buttons`,
    loc`Shows the d4 to d100 buttons. In a short window they fold away to leave room for the chat log.`
  );
  keepChatFocus(more);
  more.setAttribute("aria-controls", "sc2-chat-dice-dice");
  more.addEventListener("click", () => {
    const open = !root.classList.contains("sc2-chat-dice-open");
    root.classList.toggle("sc2-chat-dice-open", open);
    syncFold(root);
    try {
      globalThis.localStorage?.setItem(DICE_OPEN_KEY, open ? "1" : "");
    } catch {
      // Storage may be unavailable; the fold still works for this session.
    }
  });
  let remembered;
  try {
    remembered = !!globalThis.localStorage?.getItem(DICE_OPEN_KEY);
  } catch {
    remembered = false;
  }
  root.classList.toggle("sc2-chat-dice-open", remembered);
  syncFold(root);
  top.append(quick, modifier, send, more);
  const dice = make("div", "sc2-chat-dice-dice");
  dice.id = "sc2-chat-dice-dice";
  for (const faces of CHAT_DICE) {
    const die = button(
      "sc2-action",
      undefined,
      loc`Add a d${faces} to the roll in the chat box`,
      loc`Adds a d${faces} to the chat box's /r roll; right-click removes one. Ctrl-click adds and rolls, Shift-click with advantage, Option-click (Alt) with disadvantage.`
    );
    die.dataset.faces = String(faces);
    die.append(make("span", "sc2-chat-dice-face", `d${faces}`), make("span", "sc2-chat-dice-count"));
    keepChatFocus(die);
    die.addEventListener("click", event =>
      change(event, () => state.dice.set(faces, (state.dice.get(faces) ?? 0) + 1))
    );
    // A right-click takes one of that die away.
    onRightClick(die, event =>
      change(event, () => {
        const count = (state.dice.get(faces) ?? 0) - 1;
        if (count > 0) state.dice.set(faces, count);
        else state.dice.delete(faces);
      })
    );
    dice.append(die);
  }
  root.append(top, dice);
  return root;
}

/**
 * Follow the chat box. In a chat log the bar sits just above the chat controls. While another sidebar tab is open,
 * Foundry shows the chat box in the notification area instead, and the bar sits just above it there.
 */
function placeBar(_app, elements) {
  const input = elements?.["#chat-message"];
  const controls = elements?.["#chat-controls"];
  if (!input || !controls) return;
  currentInput = input;
  // Also listen on the input itself, which reaches it in a detached window's document too.
  if (!hooked.has(input)) {
    hooked.add(input);
    input.addEventListener("plugins", addViewPlugin);
  }
  bar ??= buildBar();
  if (input.closest?.(".chat-form")) controls.before(bar);
  else input.before(bar);
  refreshBar();
}

/** Watch each chat editor through a ProseMirror plugin, which is how the bar reaches the editor to write in it. */
function addViewPlugin(event) {
  const input = event.target;
  if (input?.id !== "chat-message" || !event.plugins) return;
  const { Plugin } = foundry.prosemirror;
  event.plugins.sc2ChatDice = new Plugin({
    view(view) {
      views.set(input, view);
      return {
        update: () => syncWithInput(view),
        destroy: () => {
          if (views.get(input) === view) views.delete(input);
        }
      };
    }
  });
}

export function installChatDiceHooks() {
  if (installed) return;
  installed = true;
  // Capture, so the plugin is added whether or not Foundry's event bubbles.
  document.addEventListener("plugins", addViewPlugin, true);
  Hooks.on("renderChatInput", placeBar);
}
