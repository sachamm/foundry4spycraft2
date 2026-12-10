/**
 * Pure field-list builders for dialog HTML. No Foundry UI or app-layer imports, so rolls, rules, services, documents
 * and apps can all build escaped dialog fields without typing out single-line HTML strings.
 */
import { markup, markupFragment, raw, RawHTML } from "./html.mjs";

const attribute = (name, value) =>
  value === undefined || value === null || value === false ? "" : markupFragment` ${raw(name)}="${value}"`;

const requiredAttr = value =>
  value === true ? raw(" required") : value ? markupFragment` data-sc2-required="${value}"` : "";

/**
 * One field as markup. A field is an object whose first key names its kind and holds the form field's name:
 *
 *   { text: name, label, maxlength?, value?, placeholder?, required?, when? }
 *   { number: name, label, min?, max?, step?, value?, required?, when? }
 *                                        required: true marks the control required; a string ("kind=request") marks
 *                                        conditional data-sc2-required.
 *   { check: name, label, checked?, agreed?, choice?, required?, when? }   choice: a box that picks an outcome, never ticked for the table
 *                                        A tick box. With required (true, or a rule as for agreed) it opens ticked,
 *                                        says "(required)", and unticking it holds the dialog open. With agreed: true
 *                                        it only says the GC agreed or the step is legal now: it is ticked and hidden,
 *                                        and the chat records the agreement when the action goes ahead.
 *   { select: name, label, options?, selected?, blank?, optionsHtml?, required?, when? }
 *                                        options: [[value, label, detail?], …]; blank: label of an empty first choice;
 *                                        optionsHtml: raw(…) option elements built elsewhere, placed after the others.
 *   { note: text, className?, when? }    A paragraph.
 *   { fieldset: legend, fields, when? }  A grouped section with a legend.
 *   { details: summary, fields, when? }  A collapsible section with a summary.
 *
 * Markup built elsewhere goes in as raw(…) or a markupFragment.
 */
export function fieldMarkup(field) {
  if (field instanceof RawHTML) return field;
  if (!field) return raw("");
  const when = attribute("data-when", field.when);
  if ("text" in field)
    return markupFragment`<label${when}>${field.label} <input name="${field.text}"${attribute("value", field.value)}${attribute("placeholder", field.placeholder)}${attribute("maxlength", field.maxlength)}${attribute("data-sc2-required-when", field.requiredWhen)}${requiredAttr(field.required)} /></label>`;
  if ("number" in field)
    return markupFragment`<label${when}>${field.label} <input name="${field.number}" type="number"${attribute("min", field.min)}${attribute("max", field.max)}${attribute("step", field.step)}${attribute("value", field.value)}${attribute("data-sc2-required-when", field.requiredWhen)}${requiredAttr(field.required)} /></label>`;
  if ("check" in field)
    return markupFragment`<label${when}><input name="${field.check}" type="checkbox"${raw(field.checked ? " checked" : "")}${raw(field.choice ? " data-sc2-choice" : "")}${field.agreed === true ? raw(" data-sc2-agreed") : field.agreed ? markupFragment` data-sc2-agreed="${field.agreed}"` : ""}${field.required === true ? raw(" data-sc2-required") : field.required ? markupFragment` data-sc2-required="${field.required}"` : ""} /> ${field.label}</label>`;
  if ("select" in field) {
    const options = (field.options ?? []).map(
      ([value, label, detail]) =>
        markupFragment`<option value="${value}"${attribute("data-detail", detail)}${raw(field.selected !== undefined && String(field.selected) === String(value) ? " selected" : "")}>${label}</option>`
    );
    const blank = field.blank === undefined ? "" : markupFragment`<option value="">${field.blank}</option>`;
    return markupFragment`<label${when}>${field.label} <select name="${field.select}"${attribute("data-sc2-required-when", field.requiredWhen)}${requiredAttr(field.required)}>${blank}${options}${field.optionsHtml ?? ""}</select></label>`;
  }
  if ("note" in field) return markupFragment`<p${attribute("class", field.className)}${when}>${field.note}</p>`;
  if ("fieldset" in field)
    return markupFragment`<fieldset${when}><legend>${field.fieldset}</legend>${(field.fields ?? []).map(fieldMarkup)}</fieldset>`;
  if ("details" in field)
    return markupFragment`<details${when}><summary>${field.details}</summary>${(field.fields ?? []).map(fieldMarkup)}</details>`;
  throw new Error(`Unknown dialog field: ${Object.keys(field).join(", ")}`);
}

/** The body of an option dialog: an optional purpose line, then the fields in the order they are decided. */
export function optionsMarkup({ intro, fields = [] }) {
  return markup`<div class="spycraft2-roll-options">${intro ? markupFragment`<p>${intro}</p>` : ""}${fields.map(fieldMarkup)}</div>`;
}

/** Fields as markup, in order, for a dialog body that has no options wrapper of its own. */
export function fieldsMarkup(fields = []) {
  return markup`${fields.map(fieldMarkup)}`;
}
