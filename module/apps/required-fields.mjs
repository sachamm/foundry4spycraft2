/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/*
 * What a dialog needs before it can go ahead. It imports only the text helper, so the browser fixtures can load it.
 *
 * - A tick box the action cannot go ahead without is marked `data-sc2-required` (`required: true` on a dialog-kit
 *   check). It opens ticked and says "(required)". Unticking it holds the dialog open with the reason shown.
 *   A requirement that belongs to one option names it, as an agreement does: `data-sc2-required="kind=request"`,
 *   or several rules joined by ";" that must all hold. While its rule does not hold the box is not required.
 * - A text box, number or list with the `required` attribute is outlined and its caption says "(required)".
 * - A dialog with anything required is held open while an entry is missing, with the reason beside the buttons.
 */
import { loc } from "../i18n.mjs";

/** The marker on a required tick box. */
export const REQUIRED_BOX = 'input[type="checkbox"][data-sc2-required]';
const FIELDS = 'input:not([type="checkbox"], [type="radio"], [type="hidden"]), select, textarea';

/**
 * Whether every rule in "name=a|b;other!=" holds for the form's current choices. No rule always holds.
 * @param {string} [rules]
 * @param {(name: string) => string} valueOf  A control's value; a tick box is "on" when ticked and "" when not
 */
export function rulesHold(rules, valueOf) {
  for (const rule of String(rules ?? "")
    .split(";")
    .map(r => r.trim())
    .filter(Boolean)) {
    const match = /^([\w-]+)(!?=)(.*)$/.exec(rule);
    if (!match) continue;
    const listed = match[3].split("|").includes(String(valueOf(match[1]) ?? ""));
    if (match[2] === "=" ? !listed : listed) return false;
  }
  return true;
}

/** A control's value as a rule reads it. */
function controlValue(root, name) {
  const control = root?.querySelector?.(`[name="${name}"]`);
  if (!control) return "";
  if (control.type === "checkbox") return control.checked ? "on" : "";
  return String(control.value ?? "");
}

/** The "(required)" tag, made once per label. */
function tagFor(label) {
  let tag = label.querySelector(":scope > .sc2-required-tag, :scope > .sc2-field-caption > .sc2-required-tag");
  if (tag) return tag;
  tag = label.ownerDocument.createElement("span");
  tag.className = "sc2-required-tag";
  tag.textContent = loc`(required)`;
  return tag;
}

/** The text directly in an element, without the tag. */
function ownText(element) {
  let text = "";
  for (const node of element?.childNodes ?? [])
    if (!node.classList?.contains?.("sc2-required-tag")) text += node.textContent;
  return text.replace(/\s+/g, " ").trim();
}

/** A tick box's own wording, without the tag. */
export const requirementText = box => ownText(box?.closest?.("label"));

/** Put the tag on a text field's caption: the caption's text and the tag share one line above the control. */
function tagCaption(label, control) {
  if (label.querySelector(".sc2-required-tag")) return;
  const caption = label.ownerDocument.createElement("span");
  caption.className = "sc2-field-caption";
  for (const node of [...label.childNodes]) {
    if (node === control || node.contains?.(control)) break;
    caption.append(node);
  }
  if (!caption.textContent.trim()) {
    // A caption that comes after its control, or none at all: the tag goes last.
    label.append(tagFor(label));
    return;
  }
  caption.append(" ", tagFor(label));
  label.prepend(caption);
}

/**
 * Mark what a dialog needs: required tick boxes open ticked and tagged, required fields are outlined and tagged.
 * Returns how many controls were marked. Safe to call again on the same dialog.
 */
export function markRequiredFields(root) {
  if (!root?.querySelectorAll) return 0;
  const boxes = [...root.querySelectorAll(REQUIRED_BOX)];
  for (const box of boxes) {
    const label = box.closest("label");
    if (!box.dataset.sc2RequiredMarked) {
      box.dataset.sc2RequiredMarked = "true";
      label?.classList.add("sc2-required");
      if (label) label.append(" ", tagFor(label));
    }
  }
  const fields = [...root.querySelectorAll(FIELDS)].filter(
    field => field.required || field.hasAttribute("data-sc2-required-when")
  );
  for (const field of fields) {
    if (field.dataset.sc2RequiredMarked) continue;
    field.dataset.sc2RequiredMarked = "true";
    const label = field.closest("label");
    if (!label) continue;
    label.classList.add("sc2-required");
    tagCaption(label, field);
  }
  if (boxes.length || fields.some(field => field.hasAttribute("data-sc2-required-when"))) followRules(root);
  return boxes.length + fields.length;
}

/** Keep each conditional box required, and its tag shown, only while its rule holds. */
function followRules(root) {
  const form = root.querySelector("form") ?? root;
  const apply = () => {
    for (const box of root.querySelectorAll(`${REQUIRED_BOX}, [data-sc2-required-when]`)) {
      const holds = rulesHold(box.dataset.sc2RequiredWhen ?? box.dataset.sc2Required, name => controlValue(form, name));
      // A box inside a part of the form hidden for another option is not asked for either.
      const needed = holds && !box.closest("[hidden]");
      // Tick a required box the first time its rule actually holds (including when a hidden/disabled section becomes
      // active); once defaulted, an explicit untick stays unticked so validation still refuses submission.
      if (needed && !box.disabled && box.matches?.(REQUIRED_BOX) && !box.dataset.sc2RequiredDefaulted) {
        box.dataset.sc2RequiredDefaulted = "true";
        if (!box.checked) {
          box.checked = true;
          box.dispatchEvent?.(new Event("change", { bubbles: true }));
        }
      }
      box.required = needed;
      const tag = box.closest("label")?.querySelector(".sc2-required-tag");
      if (tag) tag.hidden = !holds;
      box.closest("label")?.classList.toggle("sc2-required", needed);
    }
  };
  if (!form.dataset.sc2RequiredRules) {
    form.dataset.sc2RequiredRules = "true";
    form.addEventListener("change", apply);
  }
  apply();
}

/** Whether a dialog asks for anything before it can go ahead. */
export function hasRequirements(root) {
  return !!root?.querySelector?.(`${REQUIRED_BOX}, [required], [data-sc2-required-when]`);
}

/**
 * The reason a control's own limits give, said in the dialog: a required tick box names itself, so the person
 * knows which line to tick.
 */
export function limitReason(control) {
  if (control?.type === "checkbox" && control.validity?.valueMissing) {
    const text = requirementText(control);
    return text ? loc`Required: ${text}` : loc`Tick the required box to go ahead.`;
  }
  if (control?.validity?.valueMissing) {
    const name = ownText(control.closest?.("label")?.querySelector?.(".sc2-field-caption"));
    if (name) return loc`Fill in ${name}: it is required.`;
  }
  return control?.validationMessage || " ";
}
