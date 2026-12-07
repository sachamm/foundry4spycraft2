import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
import { announce } from "../announcements.mjs";
import { systemDialog } from "./dialog-theme.mjs";

/** Finish rendering before raising the editor above the sheet that opened it. */
export async function openItemEditor(item, focusField) {
  const sheet = item?.sheet;
  if (!sheet) return null;
  const result = await sheet.render({ force: true, ...(focusField ? { focusField } : {}) });
  sheet.bringToFront?.();
  if (!focusField) sheet.element?.querySelector('input[name="name"]')?.focus({ preventScroll: true });
  return result;
}

/** Ask only for the required choice; cancellation leaves the same setup reminder available. */
export async function promptItemChoice(item) {
  const actor = item?.actor ?? item?.parent;
  if (!actor?.isOwner || !["feat", "weapon"].includes(item?.type)) return false;
  const task = actor.system.todo?.find(entry => entry.field?.startsWith(`item:${item.id}:`));
  if (!task) return false;
  const field = task.field.split(":")[2];
  if (!["system.choice", "system.ammoCodeChoice"].includes(field)) return false;
  const context = await item.sheet._prepareContext({});
  const options = field === "system.choice" ? context.choiceOptions : context.ammunitionCodeOptions;
  const label = field === "system.choice" ? loc`Choice for ${item.name}` : loc`Supplied ammunition for ${item.name}`;
  if (options && !Object.keys(options).length) {
    const reason = loc`${item.name} has no eligible choice yet. Complete its required training first.`;
    ui.notifications.warn(reason);
    announce(reason);
    return false;
  }
  const input = await systemDialog.input({
    window: { title: label },
    rejectClose: false,
    ok: { label: loc`Save choice` },
    validate: values =>
      !String(values.choice ?? "").trim() || (options && !Object.hasOwn(options, values.choice))
        ? loc`Choose an eligible option before saving.`
        : "",
    content: `<div class="spycraft2-roll-options"><p>${esc(task.text)}</p><label>${esc(label)} ${
      options
        ? `<select name="choice" required><option value="">${loc`Choose one`}</option>${Object.entries(options)
            .map(([value, name]) => `<option value="${esc(value)}">${esc(name)}</option>`)
            .join("")}</select>`
        : '<input name="choice" type="text" required />'
    }</label></div>`
  });
  if (!input) return false;
  if (!actor.items.has(item.id)) return false;
  await item.update({ [field]: input.choice.trim() });
  announce(loc`${item.name}: choice saved.`);
  return true;
}
