import { loc } from "../i18n.mjs";
import { announce } from "../announcements.mjs";

const esc = value =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const formatFieldValue = value => (value === undefined || value === null || value === "" ? "—" : String(value));

function valuesMatch(attempted, saved) {
  if (Object.is(attempted, saved)) return true;
  if (typeof attempted === "boolean") return Boolean(saved) === attempted;
  return String(attempted ?? "") === String(saved ?? "");
}

function hasSubmittedPath(obj, path) {
  if (!obj || typeof obj !== "object" || !path) return false;
  if (Object.hasOwn(obj, path)) return true;
  const hasProp = globalThis.foundry?.utils?.hasProperty;
  if (typeof hasProp === "function") return Boolean(hasProp(obj, path));
  let cur = obj;
  for (const seg of String(path).split(".")) {
    if (cur == null || typeof cur !== "object" || !Object.hasOwn(cur, seg)) return false;
    cur = cur[seg];
  }
  return true;
}

function readDocPath(doc, path) {
  if (!doc || !path) return undefined;
  const source = doc._source ?? doc;
  const getProp = globalThis.foundry?.utils?.getProperty;
  if (typeof getProp === "function") return getProp(source, path);
  let cur = source;
  for (const seg of String(path).split(".")) {
    if (cur == null || typeof cur !== "object" || !(seg in cur)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

function fieldLabelFor(root, name) {
  const field = root?.querySelector?.(`[name="${globalThis.CSS?.escape ? globalThis.CSS.escape(name) : name}"]`);
  if (!field) return name;
  const aria = field.getAttribute?.("aria-label")?.trim();
  if (aria) return aria;
  const label = field.labels?.[0] ?? field.closest?.("label");
  if (label) {
    const clone = label.cloneNode(true);
    clone.querySelectorAll?.("input, select, textarea, button").forEach(el => el.remove());
    const text = clone.textContent?.trim();
    if (text) return text;
  }
  return name;
}

function readControlValue(field) {
  if (!field) return undefined;
  if (field.type === "checkbox") return Boolean(field.checked);
  if (field.type === "number") return field.value === "" ? "" : Number(field.value);
  return field.value;
}

/** What a number box is called: its own name, else the words of its label that come before it. */
function numberBoxName(box) {
  const own = box.getAttribute?.("aria-label")?.trim();
  if (own) return own;
  const label = box.labels?.[0] ?? box.closest?.("label");
  if (!label) return "";
  // A label can go on after its box with a maximum or a unit ("Vitality [47] / 60"); only the words before it name it.
  let before = "";
  const read = node => {
    for (const child of node.childNodes ?? []) {
      if (child === box) return true;
      if (child.contains?.(box)) return read(child);
      before += child.textContent ?? "";
    }
    return false;
  };
  const text = read(label) && before.trim() ? before : (label.textContent ?? "");
  return text.replace(/\s+/g, " ").trim();
}

/**
 * A number box the user emptied is "no change", when its field cannot be stored empty. Foundry reads an empty number
 * box as `null` and, for such a field, saves the field's starting value in its place: 0 vitality, 1,000 XP. So the
 * box is taken out of the save here, before Foundry cleans the data, and shows its stored number again.
 *
 * Which fields those are is read from the document's own schema. A field that may be empty, a box the sheet drew
 * empty and a name the sheet handles itself (it is not a schema path) are all left as they are.
 */
function keepEmptiedNumbers(sheet, form, flat) {
  const NumberField = globalThis.foundry?.data?.fields?.NumberField;
  const doc = sheet.document;
  if (!flat || !NumberField || typeof doc?.getFieldForProperty !== "function") return;
  for (const box of form?.querySelectorAll?.('input[type="number"][name]') ?? []) {
    if (box.value !== "" || box.defaultValue === "" || !Object.hasOwn(flat, box.name) || flat[box.name] !== null)
      continue;
    const field = doc.getFieldForProperty(box.name);
    if (!(field instanceof NumberField) || field.nullable) continue;
    delete flat[box.name];
    box.value = box.defaultValue;
    // Nothing is left to save for this box, so a later failed save does not list it as an unsaved change.
    sheet._dirtyFields?.delete(box.name);
    const name = numberBoxName(box),
      stored = box.defaultValue;
    const message = name
      ? loc`${name} can't be empty, so it stays at ${stored}. Type a number to change it.`
      : loc`This box can't be empty, so it stays at ${stored}. Type a number to change it.`;
    noteBeside(box, message);
    globalThis.ui?.notifications?.warn?.(message);
    announce(message);
  }
}

/**
 * The reason, shown where the user acted (style guide 4.6): a line after the box's label, tied to the box for
 * assistive technology. It goes when the box is edited again or the sheet is drawn anew.
 */
function noteBeside(box, message) {
  const doc = box.ownerDocument;
  const anchor = box.closest?.("label, .sc2-pair") ?? box;
  if (!doc?.createElement || !anchor.after) return;
  let note = box.sc2EmptyNote;
  if (!note?.isConnected) {
    note = doc.createElement("span");
    note.className = "sc2-field-error sc2-empty-number-note";
    note.id = `sc2-empty-${Math.random().toString(36).slice(2, 10)}`;
    anchor.after(note);
    box.sc2EmptyNote = note;
  }
  note.textContent = message;
  const described = box.getAttribute("aria-describedby");
  box.setAttribute("aria-invalid", "true");
  if (!described?.split(" ").includes(note.id))
    box.setAttribute("aria-describedby", [described, note.id].filter(Boolean).join(" "));
  const clear = () => {
    note.remove();
    box.sc2EmptyNote = null;
    box.removeAttribute("aria-invalid");
    const rest = (box.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .filter(id => id && id !== note.id)
      .join(" ");
    if (rest) box.setAttribute("aria-describedby", rest);
    else box.removeAttribute("aria-describedby");
  };
  box.addEventListener?.("input", clear, { once: true });
}

const messages = hasTrackedFailures => ({
  idle: loc`Auto-save on`,
  dirty: loc`Unsaved changes`,
  saving: loc`Saving…`,
  saved: loc`Saved`,
  error: hasTrackedFailures ? loc`Some changes didn't save` : loc`Not saved — edit again to retry`
});

function show(sheet) {
  const root = sheet.element;
  if (!root?.querySelector) return;
  if (!sheet.isEditable) {
    root.querySelector(".sc2-save-status")?.remove();
    root.querySelector(".sc2-save-review-btn")?.remove();
    return;
  }
  const header = root.querySelector(".window-header");
  if (!header) return;
  let badge = root.querySelector(".sc2-save-status");
  if (!badge) {
    badge = root.ownerDocument.createElement("span");
    badge.className = "sc2-save-status";
    badge.setAttribute("role", "status");
    badge.setAttribute("aria-atomic", "true");
    header.querySelector(".window-title")?.after(badge);
  }
  const hasFailures = (sheet._unresolvedFailures?.size ?? 0) > 0;
  const state = sheet._saveState ?? "idle";
  badge.dataset.state = state;
  // Only a failed save is spoken: "Saving… Saved" after every field would talk over the user's own typing.
  badge.setAttribute("aria-live", state === "error" ? "polite" : "off");
  badge.textContent = messages(hasFailures && Boolean(sheet.document))[state];

  let reviewBtn = root.querySelector(".sc2-save-review-btn");
  if (hasFailures && sheet.document) {
    if (!reviewBtn) {
      reviewBtn = root.ownerDocument.createElement("button");
      reviewBtn.type = "button";
      reviewBtn.className = "sc2-save-review-btn";
      reviewBtn.textContent = loc`Review`;
      reviewBtn.addEventListener("click", () => sheet.openSaveFailureReview?.());
      badge.after(reviewBtn);
    }
  } else {
    reviewBtn?.remove();
  }
}

/** Feedback follows the persistence promise, including rejections, overlapping saves, and field-level failure review. */
export const SaveFeedback = Base =>
  class extends Base {
    _onRender(context, options) {
      super._onRender(context, options);
      const root = this.element;
      if (this._saveState === "dirty" && !this._saving?.size && root?.querySelectorAll) {
        const changed = [...root.querySelectorAll("input[name], textarea[name], select[name]")].some(field =>
          field.tagName === "SELECT"
            ? [...field.options].some(option => option.selected !== option.defaultSelected)
            : ["checkbox", "radio"].includes(field.type)
              ? field.checked !== field.defaultChecked
              : field.value !== field.defaultValue
        );
        if (!changed && !this._dirtyProse) {
          this._dirtyFields?.clear?.();
          this._saveState = (this._unresolvedFailures?.size ?? 0) > 0 ? "error" : "saved";
          this._savedRevision = this._editRevision ?? 0;
        }
      }
      if (!this._pendingSaves && this.document && this._unresolvedFailures?.size) {
        for (const [name, failure] of this._unresolvedFailures.entries()) {
          const saved = readDocPath(this.document, name);
          if (valuesMatch(failure.attempted, saved)) {
            this._unresolvedFailures.delete(name);
          } else {
            failure.saved = saved;
          }
        }
        if (this._unresolvedFailures.size === 0 && this._saveState === "error") {
          this._failedRevision = -1;
          this._saveState = (this._dirtyFields?.size ?? 0) > 0 ? "dirty" : "saved";
        }
      }
      show(this);
      if (!this.isEditable || root.dataset.saveFeedback) return;
      root.dataset.saveFeedback = "true";
      const recordDirty = event => {
        const target = event.target;
        if (!target?.matches?.("input[name], select[name], textarea[name], prose-mirror[name]")) return;
        const name = target.getAttribute("name");
        const nextVal = readControlValue(target);
        const prev = name ? this._dirtyFields?.get(name) : null;
        if (prev && Object.is(prev.attempted, nextVal)) return;
        this._dirtyProse = target.tagName === "PROSE-MIRROR";
        this._editRevision = (this._editRevision ?? 0) + 1;
        if (name) {
          this._dirtyFields ??= new Map();
          this._dirtyFields.set(name, {
            name,
            label: fieldLabelFor(root, name),
            attempted: nextVal,
            revision: this._editRevision
          });
        }
        this._saveState = "dirty";
        show(this);
      };
      root.addEventListener("input", recordDirty, { capture: true });
      root.addEventListener("change", recordDirty, { capture: true });
    }

    _onClose(options) {
      this._unresolvedFailures?.clear?.();
      this._dirtyFields?.clear?.();
      this._savedFieldRevisions?.clear?.();
      this._dirtyProse = false;
      this._failedRevision = -1;
      if (!this._pendingSaves) {
        this._savedRevision = this._editRevision ?? 0;
        this._saveState = "idle";
      }
      this._reviewDialog?.close?.();
      this._reviewDialog = null;
      return super._onClose?.(options);
    }

    /** Jump to a failed field across tabs/modes, opening enclosing `<details>` before focusing it. */
    async focusFailedField(fieldName) {
      if (!fieldName || !this.isEditable) return false;
      const selector = `[name="${globalThis.CSS?.escape ? globalThis.CSS.escape(fieldName) : fieldName}"]`;
      let field = this.element?.querySelector?.(selector) ?? null;
      if (this._editMode === false && (!field || field.closest?.(".edit-only"))) {
        this._editMode = true;
        await this.render?.();
        field = this.element?.querySelector?.(selector) ?? null;
      }
      if (!field) return false;
      this.bringToFront?.();
      const tabSection = field.closest?.("section.tab[data-tab]");
      const tabName = tabSection?.dataset?.tab;
      if (tabName && typeof this.changeTab === "function") {
        this.changeTab(tabName, tabSection.dataset.group || "primary");
      }
      let details = field.closest?.("details");
      while (details) {
        details.open = true;
        details = details.parentElement?.closest?.("details");
      }
      field.focus?.();
      field.scrollIntoView?.({ block: "center" });
      field.select?.();
      return true;
    }

    /** Dismiss one or all unresolved save failures, restoring each dismissed DOM control to its saved document value. */
    dismissSaveFailures(fieldName = null) {
      if (!this._unresolvedFailures) return;
      const names = fieldName ? [fieldName] : [...this._unresolvedFailures.keys()];
      if (!fieldName) this._dirtyProse = false;
      const root = this.element;
      for (const name of names) {
        this._unresolvedFailures.delete(name);
        this._dirtyFields?.delete(name);
        if (this.document && root?.querySelectorAll) {
          const escName = globalThis.CSS?.escape ? globalThis.CSS.escape(name) : name;
          const controls = [...root.querySelectorAll(`[name="${escName}"]`)];
          const saved = readDocPath(this.document, name);
          for (const control of controls) {
            if (control.tagName === "PROSE-MIRROR") this._dirtyProse = false;
            if (control.type === "radio") {
              const matched = String(control.value) === String(saved ?? "");
              control.checked = matched;
              control.defaultChecked = matched;
            } else if (control.type === "checkbox") {
              control.checked = Boolean(saved);
              control.defaultChecked = Boolean(saved);
            } else {
              const strVal = saved === undefined || saved === null ? "" : String(saved);
              control.value = strVal;
              control.defaultValue = strVal;
            }
          }
        }
      }
      if (!this._pendingSaves && this._unresolvedFailures.size === 0) {
        this._failedRevision = -1;
        this._saveState = (this._dirtyFields?.size ?? 0) > 0 ? "dirty" : "saved";
      }
      show(this);
    }

    /** Open the single-instance, non-blocking field-level Review dialog for unresolved save failures (§4.3). */
    async openSaveFailureReview() {
      const entries = [...(this._unresolvedFailures?.values?.() ?? [])];
      if (!entries.length) return null;
      if (this._reviewDialog || this._reviewDialogOpening) {
        this._reviewDialog?.bringToFront?.();
        return null;
      }
      this._reviewDialogOpening = true;
      const priorFocus = globalThis.document?.activeElement;
      const rows = entries
        .map(
          item => `<li class="sc2-save-failure-row">
            <div class="sc2-save-failure-head">
              <strong>${esc(item.label || item.name)}</strong>
              <span class="sc2-save-failure-delta">${esc(loc`Saved: ${formatFieldValue(item.saved)} · Unsaved: ${formatFieldValue(item.attempted)}`)}</span>
            </div>
            <div class="sc2-save-failure-actions">
              <button type="button" class="sc2-action" data-go-field="${esc(item.name)}">${esc(loc`Go to field`)}</button>
              <button type="button" class="sc2-action" data-keep-field="${esc(item.name)}">${esc(loc`Keep saved value`)}</button>
            </div>
          </li>`
        )
        .join("");

      const content = `<div class="sc2-save-failure-review">
        <p>${esc(loc`These fields did not save. Jump to a field to try again, or keep the saved value.`)}</p>
        <ul class="sc2-save-failure-list">${rows}</ul>
      </div>`;

      let jumped = false;
      let choice;
      try {
        const { systemDialog } = await import("../apps/dialog-theme.mjs");
        if (!this.element || !this._unresolvedFailures?.size) return null;
        choice = await systemDialog.wait({
          window: { title: loc`Unsaved changes` },
          position: { width: 480 },
          content,
          rejectClose: false,
          buttons: [
            { action: "dismiss", label: loc`Keep all saved values` },
            { action: "close", label: loc`Close`, default: true }
          ],
          render: (_event, dialog) => {
            this._reviewDialog = dialog;
            const el = dialog?.element;
            el?.querySelectorAll?.("[data-go-field]").forEach(btn => {
              btn.addEventListener("click", async () => {
                const name = btn.dataset.goField;
                jumped = true;
                await dialog?.close?.();
                await this.focusFailedField(name);
              });
            });
            el?.querySelectorAll?.("[data-keep-field]").forEach(btn => {
              btn.addEventListener("click", () => {
                const name = btn.dataset.keepField;
                this.dismissSaveFailures(name);
                btn.closest?.(".sc2-save-failure-row")?.remove();
                if (!this._unresolvedFailures?.size) {
                  dialog?.close?.();
                } else {
                  (
                    el.querySelector(".sc2-save-failure-row button") ?? el.querySelector('button[data-action="close"]')
                  )?.focus?.();
                }
              });
            });
          }
        });
      } finally {
        this._reviewDialog = null;
        this._reviewDialogOpening = false;
      }

      if (choice === "dismiss") this.dismissSaveFailures();
      if (!jumped) {
        if (priorFocus && priorFocus.isConnected !== false) priorFocus.focus?.();
        else this.element?.focus?.();
      }
      return choice;
    }

    /**
     * Resolves once every save already under way has ended, whether it succeeded or not. A button that rewrites a
     * whole list waits for this, so that it builds on the text the user typed just before pressing it.
     */
    async whenSaved() {
      while (this._saving?.size) await Promise.all([...this._saving]);
    }

    _prepareSubmitData(event, form, formData, updateData) {
      // Before Foundry's own step, which has already put a starting value in place of `null` when it returns.
      keepEmptiedNumbers(this, form, formData?.object);
      return super._prepareSubmitData(event, form, formData, updateData);
    }

    async _processSubmitData(...args) {
      const revision = this._editRevision ?? 0;
      const touched = [...(this._dirtyFields?.values?.() ?? [])].filter(entry => entry.revision <= revision);
      this._pendingSaves = (this._pendingSaves ?? 0) + 1;
      this._saveState = "saving";
      show(this);
      let settle;
      const saving = new Promise(resolve => (settle = resolve));
      (this._saving ??= new Set()).add(saving);
      try {
        const result = await super._processSubmitData(...args);
        this._savedRevision = Math.max(this._savedRevision ?? -1, revision);
        const submitObj = args[2]?.object ?? (args[2] && typeof args[2] === "object" ? args[2] : null);
        // Mark a dirty field as saved when persisted in document, present in submitted formData, or sole in-flight save (handles coerced/clamped values).
        this._savedFieldRevisions ??= new Map();
        for (const entry of touched) {
          const inSubmit = hasSubmittedPath(submitObj, entry.name);
          const soleSave = this._pendingSaves === 1 && !submitObj;
          const persisted =
            !this.document ||
            inSubmit ||
            soleSave ||
            valuesMatch(entry.attempted, readDocPath(this.document, entry.name));
          if (!persisted) continue;
          this._savedFieldRevisions.set(
            entry.name,
            Math.max(this._savedFieldRevisions.get(entry.name) ?? -1, entry.revision)
          );
          if (this._dirtyFields?.get(entry.name)?.revision <= revision) {
            this._dirtyFields.delete(entry.name);
          }
          this._unresolvedFailures?.delete(entry.name);
        }
        // Reconcile any remaining unresolved failures against the saved document (handles full-form retry submits).
        if (this.document && this._unresolvedFailures?.size) {
          for (const [name, failure] of this._unresolvedFailures.entries()) {
            const saved = readDocPath(this.document, name);
            if (valuesMatch(failure.attempted, saved)) {
              this._unresolvedFailures.delete(name);
            } else {
              failure.saved = saved;
            }
          }
        }
        if ((this._failedRevision ?? -1) <= revision && !(this._unresolvedFailures?.size > 0)) {
          this._failedRevision = -1;
        }
        return result;
      } catch (error) {
        this._failedRevision = Math.max(this._failedRevision ?? -1, revision);
        if (this.document && touched.length) {
          this._unresolvedFailures ??= new Map();
          for (const entry of touched) {
            if (this._dirtyFields?.get(entry.name)?.revision <= revision) {
              this._dirtyFields.delete(entry.name);
            }
            if ((this._savedFieldRevisions?.get(entry.name) ?? -1) >= entry.revision) continue;
            if ((this._unresolvedFailures.get(entry.name)?.revision ?? -1) > entry.revision) continue;
            const saved = readDocPath(this.document, entry.name);
            if (!valuesMatch(entry.attempted, saved)) {
              this._unresolvedFailures.set(entry.name, {
                name: entry.name,
                label: entry.label,
                attempted: entry.attempted,
                saved,
                revision: entry.revision
              });
            }
          }
        }
        throw error;
      } finally {
        this._saving.delete(saving);
        settle();
        this._pendingSaves--;
        const hasFailures = (this._unresolvedFailures?.size ?? 0) > 0;
        this._saveState = this._pendingSaves
          ? "saving"
          : hasFailures ||
              ((this._failedRevision ?? -1) >= (this._savedRevision ?? -1) && (this._failedRevision ?? -1) >= 0)
            ? "error"
            : (this._savedRevision ?? -1) >= (this._editRevision ?? 0)
              ? "saved"
              : "dirty";
        show(this);
      }
    }
  };
