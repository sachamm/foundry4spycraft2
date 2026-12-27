import { esc } from "../html.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { formDialog, raw } from "./dialog-kit.mjs";

const firstChoice = choices => choices.find(choice => choice.available);
const modifierLabel = choice =>
  Number.isFinite(choice.modifier)
    ? `${choice.modifier >= 0 ? "+" : "−"}${Math.abs(choice.modifier)}`
    : loc`See Strategy notes`;
const advantageLabel = choice =>
  choice.advantages.map(name => (name === "*" ? loc`Any except Victory` : name)).join(", ");

/** Short option names; the selected Strategy's numbers and conditions have room beside them. */
export function strategyChoiceContent(choices) {
  const unavailable = choices.filter(choice => !choice.available);
  const selected = firstChoice(choices);
  return `<div class="sc2-strategy-choice"><label>${loc`Strategy`} <select name="strategy" required>
    ${choices.map(choice => `<option value="${esc(choice.id)}"${choice === selected ? " selected" : ""}${choice.available ? "" : " disabled"}>${esc(choice.name)}</option>`).join("")}
    </select></label><dl class="sc2-strategy-details" aria-live="polite">
      <dt>${loc`Check modifier`}</dt><dd data-strategy-modifier></dd>
      <dt>${loc`Skill`}</dt><dd data-strategy-skill></dd>
      <dt>${loc`Round duration`}</dt><dd data-strategy-duration></dd>
      <dt>${loc`Advantages`}</dt><dd data-strategy-advantages></dd>
    </dl><label data-strategy-confirm hidden><input type="checkbox" name="confirmOther" /> <span data-strategy-requirement></span></label>
    ${unavailable.length ? `<details><summary>${loc`${unavailable.length} unavailable ${countNoun(unavailable.length, loc`Strategy`, loc`Strategies`)}`}</summary><ul>${unavailable.map(choice => `<li><b>${esc(choice.name)}</b>: ${esc(choice.reasons.join("; "))}</li>`).join("")}</ul></details>` : ""}</div>`;
}

export function validateStrategyChoice(choices, values) {
  const choice = choices.find(row => row.id === values.strategy);
  if (!choice?.available) return loc`Choose an available Strategy; review its Lead and rating requirements.`;
  if (choice.confirm && values.confirmOther !== true)
    return loc`Confirm the selected Strategy's requirement before locking it in.`;
  return null;
}

export function installStrategyChoice(root, choices) {
  const select = root?.querySelector('[name="strategy"]');
  if (!select || select.dataset.sc2Strategy) return;
  select.dataset.sc2Strategy = "true";
  const confirm = root.querySelector('[name="confirmOther"]');
  const update = (changed = false) => {
    const choice = choices.find(row => row.id === select.value);
    if (changed) confirm.checked = false;
    const put = (key, text) => {
      const node = root.querySelector(`[data-strategy-${key}]`);
      if (node) node.textContent = text;
    };
    put("modifier", choice ? modifierLabel(choice) : loc`No available Strategy`);
    put("skill", choice?.skill || loc`Use this conflict's skill`);
    put("duration", choice?.duration || loc`Use this conflict's round duration`);
    put("advantages", choice ? advantageLabel(choice) : "");
    const requirement = root.querySelector("[data-strategy-confirm]");
    requirement.hidden = !choice?.confirm;
    confirm.disabled = !choice?.confirm;
    confirm.required = !!choice?.confirm;
    put("requirement", choice?.confirm ? loc`Confirm the requirement or consequence: ${choice.confirm}` : "");
    const button = root.querySelector('button[data-action="ok"]');
    if (!button) return;
    button.textContent = choice?.available ? loc`Lock in ${choice.name}` : loc`Lock in this Strategy`;
    const reason = validateStrategyChoice(choices, { strategy: select.value, confirmOther: confirm.checked });
    button.disabled = !!reason;
    if (reason) {
      button.dataset.tooltip = reason;
      button.setAttribute("aria-description", reason);
    } else {
      delete button.dataset.tooltip;
      button.removeAttribute("aria-description");
    }
  };
  select.addEventListener("change", () => update(true));
  confirm.addEventListener("change", () => update());
  update();
}

/** A GC asks the player who controls a side to choose its Strategy privately, on the player's own screen. */
export const STRATEGY_QUERY = "spycraft2.conflictStrategy";
/** How long the GC waits for the player's choice before choosing on the GC's own screen. */
export const STRATEGY_TIMEOUT_MS = 5 * 60 * 1000;

/** Client-local memory of this player's own submitted Strategy name so the Play strip shows their own choice
 * without ever persisting or replicating it to other players. */
const ownSubmittedStrategies = new Map();
const ownStrategyKey = (id, side, round) => `${id ?? ""}:${side ?? ""}:${round ?? ""}`;
export const ownSubmittedStrategy = (id, side, round) =>
  ownSubmittedStrategies.get(ownStrategyKey(id, side, round)) ?? "";
export function recordOwnSubmittedStrategy(id, side, round, strategyName) {
  if (!id || !side || !strategyName) return;
  ownSubmittedStrategies.set(ownStrategyKey(id, side, round), String(strategyName));
  promptChanged();
}

/** Strategy prompts open on this client, so the Play strip says so and does not ask for another. */
const promptsOpen = new Map();
const promptKey = (id, side) => `${id ?? ""}:${side ?? ""}`;
/** Whether a Strategy prompt is open here: for one side of one conflict when both are given, else for any. */
export const strategyPromptOpen = (id = null, side = "") =>
  id === null ? promptsOpen.size > 0 : promptsOpen.has(promptKey(id, side));
const promptChanged = () => globalThis.Hooks?.callAll?.("spycraft2.conflictsChanged");

let lateSender = null;
/**
 * How a choice whose GC can no longer take it reaches the GC who leads now (conflict-strip.mjs sets it):
 * `async ({ id, side, round, strategy, confirmOther }) => true`, throwing with the reason when it is not locked in.
 */
export const setLateStrategySender = fn => void (lateSender = typeof fn === "function" ? fn : null);

/**
 * A choice made after the GC who asked stopped waiting for it: that GC left or reloaded, or the wait ran out. The
 * answer to the query would go nowhere, so the choice is sent to the GC who leads now, who locks it in under the
 * same checks. The player is told which way it went: a choice is never dropped without a word.
 */
async function sendLateStrategy(choice) {
  if (!lateSender || !globalThis.game?.users?.activeGM) {
    globalThis.ui?.notifications?.warn?.(
      loc`Your Strategy was not locked in: no GC is connected. Ask for the prompt again from the Play tab when a GC is here.`
    );
    return false;
  }
  try {
    await lateSender(choice);
    globalThis.ui?.notifications?.info?.(
      loc`The GC who asked is no longer waiting, so your Strategy went to the GC who leads now. It is locked in.`
    );
    return true;
  } catch (error) {
    globalThis.ui?.notifications?.warn?.(
      loc`Your Strategy was not locked in: ${error?.message ?? String(error)} Ask for the prompt again from the Play tab.`
    );
    return false;
  }
}

/** How near the end of the GC's wait a choice is sent as a late one. */
const LATE_MARGIN_MS = 3000;
/**
 * The player's side of the query: the same choice the GC would see, answered with the Strategy id or null.
 * `round` and `waitMs` let the choice outlive the GC who asked (sendLateStrategy).
 */
export async function answerStrategyQuery(
  { title = "", choices = [], conflictId = "", side = "", round = null, waitMs = STRATEGY_TIMEOUT_MS } = {},
  { user } = {}
) {
  if (!user?.isGM || !Array.isArray(choices) || !choices.length) return null;
  const key = promptKey(conflictId, side);
  promptsOpen.set(key, (promptsOpen.get(key) ?? 0) + 1);
  promptChanged();
  // Foundry does not tell a query's answerer that its asker has gone: this prompt watches for it.
  const asked = Date.now();
  let askerLeft = false;
  const hooks = globalThis.Hooks,
    listener = hooks?.on?.("userConnected", (who, connected) => {
      if (who?.id === user.id && connected === false) askerLeft = true;
    });
  try {
    const answer = await strategyPrompt(title, choices);
    const picked = answer ? choices.find(row => row.id === answer.strategy) : null;
    // The GC's wait began before this prompt opened, so a choice made in its last seconds counts as late too: an
    // answer to a GC who has just stopped waiting would be dropped without a word. Only record the local self-receipt
    // once the answer is actually accepted (either timely or confirmed by sendLateStrategy).
    const wait = (Number(waitMs) || STRATEGY_TIMEOUT_MS) - LATE_MARGIN_MS;
    if (answer && (askerLeft || Date.now() - asked > wait)) {
      const accepted = await sendLateStrategy({ id: conflictId, side, round, ...answer });
      if (accepted && picked?.name) recordOwnSubmittedStrategy(conflictId, side, round, picked.name);
      return null;
    }
    if (answer && picked?.name) recordOwnSubmittedStrategy(conflictId, side, round, picked.name);
    return answer;
  } finally {
    if (listener !== undefined) hooks?.off?.("userConnected", listener);
    const left = (promptsOpen.get(key) ?? 1) - 1;
    if (left > 0) promptsOpen.set(key, left);
    else promptsOpen.delete(key);
    promptChanged();
  }
}

async function strategyPrompt(title, choices) {
  const initial = firstChoice(choices);
  const input = await formDialog({
    title,
    ok: initial ? loc`Lock in ${initial.name}` : loc`Lock in this Strategy`,
    fields: [
      raw(
        `<p>${loc`Only you and the GC see this choice. It cannot be changed once locked in.`}</p>${strategyChoiceContent(choices)}`
      )
    ],
    validate: values => validateStrategyChoice(choices, values),
    dialog: { render: (event, app) => installStrategyChoice(app?.element ?? event?.target, choices) }
  });
  return input ? { strategy: input.strategy, confirmOther: input.confirmOther === true } : null;
}

/** Answer the GC's Strategy questions. Call during `init`. */
export function registerStrategyQuery() {
  CONFIG.queries[STRATEGY_QUERY] = answerStrategyQuery;
}
