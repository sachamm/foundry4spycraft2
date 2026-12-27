import { loc } from "../i18n.mjs";
import { organizeOptions } from "./dialog-sections.mjs";
import { installResolutionGuide } from "./resolution-guide.mjs";
import { holdUntilValid } from "./hold-until-valid.mjs";
import { wireOpposedPickers } from "./opposed-picker.mjs";
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A section belongs to the selected named check. Unmatched sections remain
// available in Advanced options, preserving every existing field and default.
const CHECK_SECTIONS = {
  balanceCircumstances: ["balance"],
  tumbleCircumstances: ["tumble"],
  fallDeclared: ["falling"],
  tripAttackOpponentName: ["trip", "counter-trip"],
  tripOpponentName: ["resist-trip"],
  bullRushAttackOpponentName: ["bull-rush"],
  bullRushOpponentName: ["resist-bull-rush"],
  conveyanceBullRushName: ["conveyance-bull-rush"],
  feintOpponentName: ["feint", "resist-feint"],
  threatenOpponentName: ["threaten", "resist-threaten"],
  tauntOpponentUuid: ["taunt", "resist-taunt"],
  diversionOpponentUuid: ["diversion", "resist-diversion"],
  tireOpponentUuid: ["tire"],
  skillTrick: ["trip", "bull-rush", "feint", "grapple"],
  // This section is generated only for Athletics; holding two opponents affects every use of that skill.
  grappleHoldingTwo: ["*"],
  grappleAdvantageConfirmed: ["grapple", "restraint-escape"],
  grappleJointLock: ["restraint-escape"],
  grappleGarrote: ["grapple", "restraint-escape"],
  grappleProficient: ["grapple", "restraint-escape"],
  trackingSurface: ["tracking"],
  nest: ["hide"],
  hideMovement: ["hide"],
  ghostHideTargetKind: ["hide"],
  balanceSurface: ["balance"]
};

/** Folds whose pick the check cannot be rolled without: shown open when their check is chosen. */
const REQUIRED_PICKS = ["diversionOpponentUuid"];

const focusWarning = () => loc`No focus picked: half your ranks will count. Pick one, or roll again to go on.`;

/**
 * Put an unanswered gear question in view and under the keyboard, when the chosen check asks it. Used after a refused
 * press, and when a refused quick roll opens the dialog (XP9-04). Returns whether the question took the focus.
 */
export function focusGearQuestion(root) {
  const gear = root?.querySelector?.('[name="gearStatus"]');
  const section = gear?.closest("details");
  // Only where the chosen check asks it: the fold is marked when it is shown for that.
  if (!gear || gear.disabled || gear.value !== "unknown" || !section || section.hidden) return false;
  if (section.dataset.gearOpened !== "1") return false;
  section.open = true;
  gear.scrollIntoView?.({ block: "center" });
  gear.focus({ preventScroll: true });
  return true;
}

/** Called by DialogV2's render event; does not alter check resolution. */
export function enhanceSkillDialog(
  _event,
  dialog,
  checks = [],
  { keepCheck = false, gearDefaultFor = null, actor = null } = {}
) {
  const root = dialog.element.querySelector(".spycraft2-roll-options");
  if (!root || root.dataset.uxReady) return;
  root.dataset.uxReady = "true";
  wireOpposedPickers(root, { actor, dialog });
  const check = root.querySelector('[name="check"]');
  if (!check) return;
  const gearStatusEl = root.querySelector('[name="gearStatus"]');
  const gearItemEl = root.querySelector('[name="gearItem"]');
  let gearEdited = false;
  const markGearEdited = event => {
    if (event?.isTrusted !== false) gearEdited = true;
  };
  gearStatusEl?.addEventListener("change", markGearEdited);
  gearItemEl?.addEventListener("change", markGearEdited);
  const doc = root.ownerDocument;
  const advanced = doc.createElement("details");
  advanced.className = "sc2-advanced-options";
  const summary = doc.createElement("summary");
  summary.textContent = loc`Advanced options`;
  advanced.append(summary);
  const sections = [...root.children].filter(el => el.tagName === "DETAILS");
  root.insertBefore(advanced, sections[0] ?? null);
  // Choosing Roll / Take 10 / Take 20 is a common action, not an advanced modifier.
  const methodLabel = root.querySelector('[name="method"]')?.closest("label");
  if (methodLabel) root.insertBefore(methodLabel, advanced);
  const quick = doc.createElement("div");
  quick.className = "sc2-skill-quick";
  for (const name of ["check", "ability", "method", "modifier", "secret"]) {
    const control = root.querySelector(`[name="${name}"]`);
    if (control) quick.append(control.closest("label") ?? control);
  }
  // The focus a check uses changes its ranks: it sits under the check itself, not below the options.
  const focusLabel = root.querySelector("label.sc2-owned-focus");
  const focusChoice = focusLabel?.querySelector('select[name="focus"]') ?? null;
  if (focusLabel) {
    // Its suggestion list and its hint come with it.
    const company = [];
    for (let next = focusLabel.nextElementSibling; next?.matches?.("datalist, p.hint"); next = next.nextElementSibling)
      company.push(next);
    const after = check.closest("label");
    if (after?.parentElement === quick) after.after(focusLabel, ...company);
  }
  root.prepend(quick);
  // A check named after one of the skill's focuses (a Science field) uses that focus, owned or not.
  // The focus this set by itself is remembered: it is taken back when the next check names none, and a focus the
  // player picked by hand is never replaced by that.
  let autoFocus = null;
  const focusNameOf = option =>
    (option?.textContent ?? "")
      .replace(/ · [^·]*$/, "")
      .replace(/\s+Check$/i, "")
      .trim()
      .toLowerCase();
  // Opened with no check asked for, the dialog starts on the first check whose focus the agent has, not on a field
  // they would roll at half ranks.
  if (focusChoice && !keepCheck && ![...check.options].some(option => option.defaultSelected)) {
    const mine = [...focusChoice.options]
      .filter(option => option.value && !option.closest("optgroup"))
      .map(option => option.value.toLowerCase());
    const known = [...check.options].find(option => !option.disabled && mine.includes(focusNameOf(option)));
    if (known) check.value = known.value;
  }
  const focusForCheck = () => {
    if (!focusChoice) return;
    const name = focusNameOf(check.selectedOptions[0]);
    const match = [...focusChoice.options].find(option => option.value && option.value.toLowerCase() === name);
    const before = focusChoice.value;
    if (match) autoFocus = focusChoice.value = match.value;
    else if (autoFocus !== null && focusChoice.value === autoFocus) {
      focusChoice.value = [...focusChoice.options].find(option => option.defaultSelected)?.value ?? "";
      autoFocus = null;
    }
    if (focusChoice.value !== before) focusChoice.dispatchEvent(new Event("change", { bubbles: true }));
  };
  focusForCheck();
  check.addEventListener("change", focusForCheck);
  // With several focuses and none picked, the first press of Roll says what that costs; the second goes ahead.
  if (
    focusChoice &&
    [...focusChoice.options].filter(option => !option.closest("optgroup") && option.value).length > 1
  ) {
    // One press may be checked more than once: the warning stands for a moment, then counts as read.
    let warnedAt = 0;
    // "None of mine" picked by hand already states its cost: that choice is not questioned again.
    focusChoice.addEventListener("change", event => (warnedAt = !focusChoice.value && event.isTrusted ? 1 : 0));
    holdUntilValid(dialog.element, () => {
      if (focusChoice.value || focusChoice.disabled) return null;
      if (warnedAt && Date.now() - warnedAt > 600) return null;
      if (warnedAt) return focusWarning();
      warnedAt = Date.now();
      focusChoice.focus({ preventScroll: true });
      return focusWarning();
    });
  }
  const submit = dialog.element.querySelector('[data-action="ok"]');
  const ability = root.querySelector('[name="ability"]');
  // One line under the select says what the chosen check uses, so the options themselves stay short names.
  const checkHost = check.closest("label") ?? check;
  const detail = root.querySelector('.sc2-check-detail[data-sc2-detail-for="check"]') ?? doc.createElement("p");
  detail.className = "hint sc2-check-detail";
  detail.dataset.sc2DetailFor = "check";
  checkHost.after(detail);
  function update() {
    detail.textContent = check.selectedOptions[0]?.dataset.detail ?? "";
    detail.hidden = !detail.textContent;
    const selected = checks.find(row => row.id === check.value);
    if (ability && selected) {
      for (const option of ability.options) option.disabled = !selected.attributes.includes(option.value);
      if (!selected.attributes.includes(ability.value)) ability.value = selected.attributes[0];
    }
    if (typeof gearDefaultFor === "function" && !gearEdited && gearStatusEl) {
      const def = gearDefaultFor(check.value);
      if (def?.required) {
        gearStatusEl.value = def.gearStatus || "unknown";
        if (gearItemEl) gearItemEl.value = def.gearItemId || "";
      }
    }
    for (const section of sections) {
      const rule = Object.entries(CHECK_SECTIONS).find(([name]) => section.querySelector(`[name="${name}"]`));
      const relevant =
        rule?.[1]?.includes("*") ||
        rule?.[1]?.includes(check.value) ||
        (section.querySelector('[name="dispositionTargetUuid"]') && /Disposition/.test(selected?.tags ?? "")) ||
        (section.querySelector('[name="gearStatus"]') && /Gear/.test(selected?.tags ?? ""));
      section.hidden = !!rule && !relevant;
      section.dataset.optionExcluded = String(!!rule && !relevant);
      // A fold that applies to every check of the skill (holding two opponents) leads only for the checks it is
      // about, or once it is ticked; for the others it waits under Advanced options, still there to tick.
      const everyCheck = rule?.[1]?.includes("*"),
        leads =
          !everyCheck ||
          ["grapple", "restraint-escape"].includes(check.value) ||
          !!section.querySelector('[name="grappleHoldingTwo"]:checked');
      if (relevant && leads) root.insertBefore(section, advanced);
      else advanced.append(section);
      // Do not silently submit circumstances from a different named check.
      for (const control of section.querySelectorAll("input, select, textarea")) {
        if (rule) control.disabled = !relevant;
      }
      section.classList.toggle("sc2-check-context", !!relevant);
      // A check that needs gear cannot be rolled until its gear question is answered: the question is shown open,
      // not left inside a closed fold for the refusal to point at.
      const needsGear = relevant && rule === undefined && !!section.querySelector('[name="gearStatus"]');
      // Opened when it first applies, so a fold the user then closes stays closed.
      if (needsGear && "open" in section && section.dataset.gearOpened !== "1") section.open = true;
      if ("open" in section) section.dataset.gearOpened = needsGear ? "1" : "";
      // The same for a pick the check needs (the Diversion's opponent): open when it first applies.
      const needsPick = !!relevant && REQUIRED_PICKS.includes(rule?.[0]);
      if (needsPick && "open" in section && section.dataset.pickOpened !== "1") section.open = true;
      if ("open" in section) section.dataset.pickOpened = needsPick ? "1" : "";
    }
    const name = check.selectedOptions[0]?.textContent.replace(/ · [^·]*$/, "") ?? "check";
    const method = root.querySelector('[name="method"]')?.value ?? "roll";
    if (submit) {
      const label =
        method === "take10" ? loc`Take 10: ${name}` : method === "take20" ? loc`Take 20: ${name}` : loc`Roll ${name}`;
      submit.textContent = label;
      submit.setAttribute("aria-label", label);
      submit.dataset.tooltip = label;
    }
    organizeOptions(advanced);
  }
  // A roll refused for want of the gear answer puts the question in view and under the keyboard. The refusal line is
  // watched, since the held press never reaches the button itself.
  const form = root.closest("form") ?? dialog.element;
  // Only a press of Roll (or Enter) is an attempt: the refusal line is also rewritten while other fields are edited.
  let attemptedAt = 0;
  const attempt = event => {
    if (
      event.type === "keydown"
        ? event.key === "Enter"
        : !!event.target?.closest?.('.form-footer button[data-action="ok"], .form-footer button[type="submit"]')
    )
      attemptedAt = Date.now();
  };
  for (const type of ["click", "keydown"]) dialog.element.addEventListener(type, attempt, { capture: true });
  const showGearQuestion = changes => {
    if (Date.now() - attemptedAt > 1500) return;
    const refusal = form.querySelector(".sc2-dialog-refusal");
    // Only a change to the refusal line itself counts: other redraws of the form leave the focus where it is.
    const about = node => node === refusal || node?.parentNode === refusal;
    if (!changes.some(change => about(change.target) || [...change.addedNodes].some(about))) return;
    // The refusal that answers the press spends it, whatever it says: a later redraw within the window never moves
    // the keyboard (B-506).
    if (!refusal?.textContent) return;
    attemptedAt = 0;
    // The line is the focus warning: that one keeps the keyboard on the focus list.
    if (refusal.textContent.trim() === focusWarning()) return;
    focusGearQuestion(root);
  };
  if (typeof MutationObserver === "function")
    new MutationObserver(showGearQuestion).observe(form, { childList: true, subtree: true, characterData: true });
  check.addEventListener("change", update);
  root.querySelector('[name="method"]')?.addEventListener("change", update);
  update();
  installResolutionGuide(root, "skill", { append: true });
}
