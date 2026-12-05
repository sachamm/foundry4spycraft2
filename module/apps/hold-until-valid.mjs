/* A dialog that keeps its choices while an entry would be refused. It imports only the required-field helper, so any
 * dialog helper can use it. */
import { limitReason } from "./required-fields.mjs";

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
 * Cancel is never held. Called again on the same dialog, it adds the new check after the ones already there.
 */
export function holdUntilValid(root, validate = () => null) {
  const form = root?.querySelector?.("form") ?? (root?.matches?.("form") ? root : null);
  if (!form) return;
  if (form.dataset.sc2Validated) {
    form._sc2Checks?.push(validate);
    return;
  }
  form.dataset.sc2Validated = "true";
  const checks = (form._sc2Checks = [validate]);
  /** Each check in turn; the first reason given is the answer. */
  const validateAll = async values => {
    for (const one of checks) {
      const answer = await one(values);
      if (answer) return answer;
    }
    return null;
  };
  let passed = false,
    // A button press that passed the check: Foundry's own click handler and the form's submit both go ahead.
    clickedAt = 0,
    clicked = null,
    checking = false;
  const recentlyPassed = () => Date.now() - clickedAt < 500;
  /** Show the reason in the dialog, or clear it; true when the entry may go ahead. */
  // Each check is numbered: an older, slower answer never replaces the one for the values chosen now.
  let latest = 0,
    marked = null;
  /** Mark the field a refusal is about, tied to the reason line for assistive technology; none when unknown. */
  const mark = field => {
    if (marked && marked !== field) {
      marked.removeAttribute?.("aria-invalid");
      marked.removeAttribute?.("aria-errormessage");
    }
    marked = field ?? null;
    if (!marked) return;
    marked.setAttribute?.("aria-invalid", "true");
    const alert = form.querySelector(".sc2-dialog-refusal");
    if (alert) {
      alert.id ||= `sc2-refusal-${Math.random().toString(36).slice(2, 10)}`;
      marked.setAttribute?.("aria-errormessage", alert.id);
    }
  };
  /**
   * The reason line, kept once it has shown: emptied rather than removed when the entry is put right, and held at
   * the height it had, so the buttons below it never jump under the pointer.
   */
  const say = reason => {
    let alert = form.querySelector(".sc2-dialog-refusal");
    if (!reason) {
      // An emptied line is no longer an alert: it only holds its place.
      if (alert) {
        const height = alert.getBoundingClientRect?.().height;
        if (height) alert.style.minHeight = `${height}px`;
        alert.textContent = "";
        alert.removeAttribute("role");
      }
      mark(null);
      return;
    }
    if (!alert) {
      alert = document.createElement("p");
      alert.className = "sc2-dialog-refusal";
      (form.querySelector(".form-footer, footer") ?? form.lastElementChild)?.before(alert);
    }
    alert.setAttribute("role", "alert");
    alert.textContent = String(reason);
    keepOnScreen(form);
  };
  const showing = () => !!form.querySelector(".sc2-dialog-refusal")?.textContent;
  /** The first field breaking its own limits (required, min, max…), or null. */
  const nativeInvalid = () =>
    [...(form.elements ?? [])].find(control => control.willValidate && !control.checkValidity?.()) ?? null;
  /**
   * The field a check names: `validate` may answer `{ reason, field }` with the field's name; a plain reason names
   * none, and no field is marked for it.
   */
  const fieldNamed = name =>
    name ? (form.elements?.namedItem?.(name) ?? form.querySelector(`[name="${name}"]`)) : null;
  const check = () => {
    const mine = ++latest;
    // A field's own limits come first, on every edit as on the press, so a reason never clears while one is broken.
    const invalid = nativeInvalid();
    if (invalid) {
      say(limitReason(invalid));
      mark(invalid);
      return Promise.resolve(false);
    }
    return Promise.resolve()
      .then(() => validateAll(formValues(form)))
      .then(answer => {
        if (mine !== latest) return false;
        const reason = answer && typeof answer === "object" ? answer.reason : answer;
        say(reason);
        if (reason) {
          mark(answer && typeof answer === "object" ? fieldNamed(answer.field) : null);
          return false;
        }
        return true;
      });
  };
  // A reason on show is checked again as the entry changes, so it never names a target or value no longer chosen and
  // clears only once the entry is put right; its line keeps its place, so nothing moves under the pointer.
  form.addEventListener("change", () => {
    if (showing() && !checking) check().catch(() => null);
  });
  form.addEventListener("input", event => {
    if (!event.target?.matches?.('input:not([type="checkbox"]):not([type="radio"]), textarea')) return;
    if (showing() && !checking) check().catch(() => null);
  });
  const skipsValidation = button =>
    button?.formNoValidate || ["cancel", "close", "no"].includes(button?.dataset?.action);
  // Foundry runs a dialog button's press from its click, without a submit event: the press is checked first too,
  // with the fields' own limits (required, min, max), before the dialog's handler sees it.
  root.addEventListener(
    "click",
    event => {
      const button = event.target?.closest?.("button[data-action]");
      if (!button || !form.contains(button) || skipsValidation(button) || !button.closest(".form-footer, footer"))
        return;
      // The one replay a passed check allows goes through once; any later press is checked again.
      if (clicked === button && recentlyPassed()) {
        clicked = null;
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      // One check at a time: a second press while one runs is dropped, so the handler cannot run twice.
      if (checking) return;
      // A field's own limit (required, min, max) is said in the dialog's reason line too, not a browser bubble.
      const invalid = nativeInvalid();
      if (invalid) {
        say(limitReason(invalid));
        mark(invalid);
        invalid.focus?.();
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
      if (skipsValidation(submitter) || passed || recentlyPassed()) {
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

/** A dialog that grew with a refusal (or a row it uncovered) is moved up so its buttons stay on the screen. */
export function keepOnScreen(form) {
  const app = form?.closest?.(".application"),
    view = form?.ownerDocument?.defaultView;
  if (!app || !view) return;
  const box = app.getBoundingClientRect(),
    room = view.innerHeight;
  if (box.bottom <= room) return;
  app.style.top = `${Math.max(0, room - box.height - 8)}px`;
}
