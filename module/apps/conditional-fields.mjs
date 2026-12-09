/**
 * Fields that show only for a chosen option (data-when). Every themed dialog is wired when it renders
 * (module/apps/dialog-theme.mjs), so a dialog opened through systemDialog hides them as formDialog does.
 */
import { markRequiredFields } from "./required-fields.mjs";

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
  // Every themed dialog is wired (dialog-theme.mjs) and formDialog wires its own as well: once is enough.
  if (form.dataset?.sc2WhenWired) return;
  if (form.dataset) form.dataset.sc2WhenWired = "true";
  const valueOf = name => form.querySelector(`[name="${name}"]`)?.value ?? "";
  const apply = () => {
    for (const field of fields) {
      field.hidden = !whenMatches(field.dataset.when, valueOf);
      relaxHiddenRules(field);
    }
    markRequiredFields(root);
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
