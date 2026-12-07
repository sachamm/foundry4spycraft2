import { esc } from "../html.mjs";
import { countNoun, loc } from "../i18n.mjs";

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
