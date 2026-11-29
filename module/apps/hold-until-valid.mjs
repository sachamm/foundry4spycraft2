/* A dialog that keeps its choices while an entry would be refused. It imports nothing, so any dialog helper can use it. */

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
  // Each check is numbered: an older, slower answer never replaces the one for the values chosen now.
  let latest = 0,
    // The field last typed in or picked: the one a refusal is most likely about, marked invalid while it stands.
    lastField = null,
    marked = null;
  const mark = field => {
    if (marked && marked !== field) marked.removeAttribute?.("aria-invalid");
    marked = field ?? null;
    marked?.setAttribute?.("aria-invalid", "true");
  };
  /**
   * The reason line, kept once it has shown: emptied rather than removed when the entry is put right, so the buttons
   * below it never jump up under the pointer.
   */
  const say = reason => {
    let alert = form.querySelector(".sc2-dialog-refusal");
    if (!reason) {
      // An emptied line is no longer an alert: it only holds its place.
      if (alert) {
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
  const check = () => {
    const mine = ++latest;
    return Promise.resolve()
      .then(() => validate(formValues(form)))
      .then(reason => {
        if (mine !== latest) return false;
        say(reason);
        if (reason) {
          mark(lastField);
          return false;
        }
        return true;
      });
  };
  form.addEventListener("input", event => {
    if (event.target?.name) lastField = event.target;
  });
  // A reason on show is checked again as the entry changes, so it never names a target or value no longer chosen and
  // clears as soon as the entry is put right; its line keeps its place, so nothing moves under the pointer.
  form.addEventListener("change", event => {
    if (event.target?.name) lastField = event.target;
    if (showing() && !checking) check().catch(() => null);
  });
  form.addEventListener("input", event => {
    if (!event.target?.matches?.('input:not([type="checkbox"]):not([type="radio"]), textarea')) return;
    if (showing() && !checking) check().catch(() => null);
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
      // A field's own limit (required, min, max) is said in the dialog's reason line too, not a browser bubble.
      const invalid = [...(form.elements ?? [])].find(control => control.willValidate && !control.checkValidity());
      if (invalid) {
        say(invalid.validationMessage || " ");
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
