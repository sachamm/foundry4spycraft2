/**
 * The shared kit for dialogs and chat cards built in code: escaping, refusals, the lead-GC check, and a small
 * builder for option dialogs. One import instead of a local copy of each helper in every file.
 *
 * A dialog is described as a list of fields, not typed out as one long string of HTML:
 *
 *   const input = await formDialog({
 *     title: loc`Opportunist final attack`,
 *     intro: loc`Once per round, …`,
 *     fields: [
 *       { text: "triggerDescription", label: loc`What happened`, maxlength: 300 },
 *       weaponField(actor, loc`Your readied weapon`),
 *       raw(standardAttackContextContent(actor)),
 *       { check: "triggerConfirmed", label: loc`The GC confirms …` }
 *     ]
 *   });
 *
 * Every label and option is escaped. The result is what DialogV2.input returns: the form's values by field name,
 * or null when the dialog is closed.
 */
import { esc, markup, markupFragment, raw, RawHTML } from "../html.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { loc } from "../i18n.mjs";

export { esc, markup, markupFragment, raw, RawHTML };
export { refuse } from "../error-notices.mjs";
export { isLeadGM, primaryWriterFor } from "../writers.mjs";

const attribute = (name, value) =>
  value === undefined || value === null || value === false ? "" : markupFragment` ${raw(name)}="${value}"`;

/**
 * One field as markup. A field is an object whose first key names its kind and holds the form field's name:
 *
 *   { text: name, label, maxlength?, value?, placeholder? }
 *   { number: name, label, min?, max?, step?, value?, required? }
 *   { check: name, label, checked? }     A tick box. Name a GC attestation "…Confirmed": with "Trust the table"
 *                                        on, those are ticked when the dialog opens; other boxes never are.
 *   { select: name, label, options?, selected?, blank?, optionsHtml? }   options: [[value, label], …]; blank:
 *                                        label of an empty first choice; optionsHtml: raw(…) option elements
 *                                        built elsewhere, placed after the others
 *   { note: text }                       A paragraph
 *
 * Markup built elsewhere goes in as raw(…) or a markupFragment.
 */
export function fieldMarkup(field) {
  if (field instanceof RawHTML) return field;
  if (!field) return raw("");
  if ("text" in field)
    return markupFragment`<label>${field.label} <input name="${field.text}"${attribute("value", field.value)}${attribute("placeholder", field.placeholder)}${attribute("maxlength", field.maxlength)} /></label>`;
  if ("number" in field)
    return markupFragment`<label>${field.label} <input name="${field.number}" type="number"${attribute("min", field.min)}${attribute("max", field.max)}${attribute("step", field.step)}${attribute("value", field.value)}${raw(field.required ? " required" : "")} /></label>`;
  if ("check" in field)
    return markupFragment`<label><input name="${field.check}" type="checkbox"${raw(field.checked ? " checked" : "")} /> ${field.label}</label>`;
  if ("select" in field) {
    const options = (field.options ?? []).map(
      ([value, label]) =>
        markupFragment`<option value="${value}"${raw(field.selected !== undefined && String(field.selected) === String(value) ? " selected" : "")}>${label}</option>`
    );
    const blank = field.blank === undefined ? "" : markupFragment`<option value="">${field.blank}</option>`;
    return markupFragment`<label>${field.label} <select name="${field.select}">${blank}${options}${field.optionsHtml ?? ""}</select></label>`;
  }
  if ("note" in field) return markupFragment`<p>${field.note}</p>`;
  throw new Error(`Unknown dialog field: ${Object.keys(field).join(", ")}`);
}

/** The body of an option dialog: an optional purpose line, then the fields in the order they are decided. */
export function optionsMarkup({ intro, fields = [] }) {
  return markup`<div class="spycraft2-roll-options">${intro ? markupFragment`<p>${intro}</p>` : ""}${fields.map(fieldMarkup)}</div>`;
}

/** Put the keyboard in the first field a person fills in, so the submit button is not what Enter lands on first. */
export function focusFirstField(content) {
  let done = false;
  return String(content).replace(/<(input|select|textarea)\b([^>]*)>/g, (tag, name, rest) => {
    if (
      done ||
      /\bautofocus\b/.test(rest) ||
      /type="(?:checkbox|radio|hidden)"/.test(rest) ||
      /\bdisabled\b/.test(rest)
    )
      return tag;
    done = true;
    return `<${name} autofocus${rest}>`;
  });
}

/**
 * Whether a field marked data-when="name=a|b" (or "name!=a|b") is wanted for the form's current choices.
 * @param {string} rule
 * @param {(name: string) => string} valueOf  Current value of the named control
 */
export function whenMatches(rule, valueOf) {
  const match = /^([\w-]+)(!?=)(.*)$/.exec(String(rule ?? ""));
  if (!match) return true;
  const listed = match[3].split("|").includes(String(valueOf(match[1]) ?? ""));
  return match[2] === "=" ? listed : !listed;
}

/**
 * Show only the fields that go with the option chosen: every element carrying data-when is hidden until the control
 * it names holds one of the listed values. Hidden fields keep their values, so what was typed survives a change of
 * mind, and the code reading the form sees the same names as before.
 */
export function wireConditionalFields(root) {
  const fields = [...(root?.querySelectorAll?.("[data-when]") ?? [])];
  if (!fields.length) return;
  const form = fields[0].closest("form") ?? root;
  const valueOf = name => form.querySelector(`[name="${name}"]`)?.value ?? "";
  const apply = () => {
    for (const field of fields) {
      field.hidden = !whenMatches(field.dataset.when, valueOf);
      relaxHiddenRules(field);
    }
  };
  form.addEventListener("change", apply);
  apply();
}

const RULES = ["required", "min", "max", "step", "pattern", "minlength", "maxlength"];
/**
 * A hidden field must not stop the dialog: the browser checks hidden controls too and cannot show its message on
 * them. Their limits are set aside while hidden and put back when the field shows again.
 */
export function relaxHiddenRules(field) {
  const controls = [
    ...(field.matches?.("input, select, textarea") ? [field] : []),
    ...(field.querySelectorAll?.("input, select, textarea") ?? [])
  ];
  for (const control of controls) {
    if (field.hidden) {
      const kept = {};
      for (const rule of RULES)
        if (control.hasAttribute(rule)) {
          kept[rule] = control.getAttribute(rule);
          control.removeAttribute(rule);
        }
      if (Object.keys(kept).length) control.dataset.heldRules = JSON.stringify(kept);
    } else if (control.dataset.heldRules) {
      for (const [rule, value] of Object.entries(JSON.parse(control.dataset.heldRules)))
        control.setAttribute(rule, value);
      delete control.dataset.heldRules;
    }
  }
}

/** Cancel always closes: it skips the browser's field checks, which would otherwise hold the dialog open. */
export function freeCancel(root) {
  for (const button of root?.querySelectorAll?.('button[data-action="cancel"]') ?? []) button.formNoValidate = true;
}

/**
 * Open a themed option dialog built from fields and resolve to its values by field name, or null if it is closed.
 * The dialog has a Cancel button, its main button names the action, and the keyboard starts in the first field.
 * @param {object} spec
 * @param {string} spec.title
 * @param {string} [spec.intro]    One purpose line, shown first
 * @param {Array} spec.fields      See fieldMarkup()
 * @param {string} [spec.ok]       Label of the main button: the action it takes ("Add objective"), not "Confirm"
 * @param {object} [spec.dialog]   Further DialogV2 options
 * @param {boolean} [spec.focusOk] Start the keyboard on the main button instead of the first field
 */
export function formDialog({ title, intro, fields, ok, validate = null, dialog = {}, focusOk = false }) {
  // With focusOk the keyboard starts on the main button: for a dialog whose fields are only for the odd case.
  const markup = optionsMarkup({ intro, fields }),
    content = focusOk ? markup : focusFirstField(markup);
  return cancellable(systemDialog.input, {
    window: { title },
    rejectClose: false,
    content,
    // The style guide's width for an ordinary dialog (docs/ui-style-guide.md, Dialogs).
    position: { width: 560 },
    ok: { label: ok ?? loc`Confirm` },
    buttons: [cancelButton()],
    ...dialog,
    render: (event, app) => {
      const root = app?.element ?? event?.target;
      wireConditionalFields(root);
      freeCancel(root);
      if (validate) holdUntilValid(root, validate);
      if (focusOk) {
        for (const field of root?.querySelectorAll?.("[autofocus]") ?? []) field.removeAttribute("autofocus");
        setTimeout(() => root?.querySelector?.('button[data-action="ok"]')?.focus(), 0);
      }
      return dialog.render?.(event, app);
    }
  });
}

/** The form's values by field name, as the dialog will hand them back (checkboxes as booleans). */
export function formValues(form) {
  const values = {};
  for (const control of form?.elements ?? []) {
    if (!control.name || control.disabled) continue;
    if (control.type === "checkbox") values[control.name] = control.checked;
    else if (control.type === "radio") {
      if (control.checked) values[control.name] = control.value;
    } else values[control.name] = control.value;
  }
  return values;
}

/**
 * Keep a dialog open while its entry would be refused: the reason shows inside the dialog, next to the button, and
 * what was typed stays. `validate(values)` returns the reason, or nothing when the entry can go ahead; it may be async.
 * Cancel is never held.
 */
export function holdUntilValid(root, validate) {
  const form = root?.querySelector?.("form") ?? (root?.matches?.("form") ? root : null);
  if (!form || form.dataset.sc2Validated) return;
  form.dataset.sc2Validated = "true";
  let passed = false,
    // A button press that passed the check: Foundry's own click handler and the form's submit both go ahead.
    clickedAt = 0,
    clicked = null,
    checking = false;
  const recentlyPassed = () => Date.now() - clickedAt < 500;
  /** Show the reason in the dialog, or clear it; true when the entry may go ahead. */
  const check = () =>
    Promise.resolve()
      .then(() => validate(formValues(form)))
      .then(reason => {
        let alert = form.querySelector(".sc2-dialog-refusal");
        if (reason) {
          if (!alert) {
            alert = document.createElement("p");
            alert.className = "sc2-dialog-refusal";
            alert.setAttribute("role", "alert");
            (form.querySelector(".form-footer, footer") ?? form.lastElementChild)?.before(alert);
          }
          alert.textContent = String(reason);
          return false;
        }
        alert?.remove();
        return true;
      });
  const isCancel = button => ["cancel", "close", "no"].includes(button?.dataset?.action);
  // Foundry runs a dialog button's press from its click, without a submit event: the press is checked first too,
  // with the fields' own limits (required, min, max), before the dialog's handler sees it.
  root.addEventListener(
    "click",
    event => {
      const button = event.target?.closest?.("button[data-action]");
      if (!button || !form.contains(button) || isCancel(button) || !button.closest(".form-footer, footer")) return;
      // The one replay a passed check allows goes through once; any later press is checked again.
      if (clicked === button && recentlyPassed()) {
        clicked = null;
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      // One check at a time: a second press while one runs is dropped, so the handler cannot run twice.
      if (checking) return;
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      checking = true;
      check()
        .finally(() => (checking = false))
        .then(ok => {
          if (!ok) return;
          clicked = button;
          clickedAt = Date.now();
          // Pressed again on the next task: a click started while Enter's own click is still being dispatched is
          // ignored by the browser, so the dialog would do nothing.
          setTimeout(() => button.click(), 0);
        })
        .catch(error => console.warn("Field Agent's Handbook | A dialog check failed.", error));
    },
    { capture: true }
  );
  // Listened for on the dialog, before the form's own submit handler, so a refused entry never reaches it.
  root.addEventListener(
    "submit",
    event => {
      const submitter = event.submitter;
      if (isCancel(submitter) || passed || recentlyPassed()) {
        passed = false;
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      check()
        .then(ok => {
          if (!ok) return;
          passed = true;
          // After the refused submission has finished: a form ignores a new submit while it is still firing one.
          setTimeout(() => form.requestSubmit(submitter ?? undefined), 0);
        })
        .catch(error => console.warn("Field Agent's Handbook | A dialog check failed.", error));
    },
    { capture: true }
  );
}

/** The Cancel button every option dialog carries. */
export const cancelButton = () => ({ action: "cancel", label: loc`Cancel` });

/**
 * Open a dialog whose Cancel button answers like closing it. Foundry answers a button that has no result of its
 * own with the button's name, so "cancel" is turned into null here, the answer callers already treat as "closed".
 */
export async function cancellable(open, options) {
  const result = await open(options);
  return result === "cancel" ? null : result;
}

/** A weapon picker listing the actor's items that pass `ready`, by name. */
export const weaponField = (actor, label, { name = "weaponId", ready = () => true } = {}) => ({
  select: name,
  label,
  options: actor.items.filter(ready).map(item => [item.id, item.name])
});
