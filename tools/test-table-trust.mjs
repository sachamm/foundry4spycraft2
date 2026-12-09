import test from "node:test";
import assert from "node:assert/strict";

globalThis.Event = class {
  constructor(type) {
    this.type = type;
  }
};
const box = (name, checked = false, disabled = false) => ({
  name,
  checked,
  disabled,
  classList: { add() {} },
  dispatched: 0,
  dispatchEvent() {
    this.dispatched++;
  }
});
const { trustConfirmations } = await import("../module/apps/dialog-theme.mjs");

test("trusting the table ticks each open GC confirmation and says how many", () => {
  const boxes = [box("feintContextConfirmed"), box("effectConfirmed", true), box("lockedConfirmed", false, true)];
  const notes = [];
  globalThis.document = { createElement: () => ({}) };
  const element = {
    querySelectorAll: selector => (selector.includes('$="Confirmed"') ? boxes : []),
    querySelector: () => ({ prepend: note => notes.push(note) })
  };
  assert.equal(trustConfirmations(element), 1);
  assert.deepEqual(
    boxes.map(b => b.checked),
    [true, true, false]
  );
  assert.equal(boxes[0].dispatched, 1);
  assert.match(notes[0].textContent, /1 confirmation ticked/);
});

test("a queued Enter from a select is discarded after Cancel, Escape, removal or an option change", async () => {
  const { enterFromSelect } = await import("../module/apps/dialog-theme.mjs");
  const fixture = () => {
    const handlers = {},
      select = { tagName: "SELECT" };
    let rolls = 0;
    const button = {
      dataset: { action: "ok" },
      click: () => {
        rolls++;
        handlers.click({ target: { closest: () => button } });
      }
    };
    const root = {
      dataset: {},
      isConnected: true,
      addEventListener: (kind, run) => {
        handlers[kind] = run;
      },
      querySelector: () => button
    };
    enterFromSelect(root);
    return {
      root,
      handlers,
      select,
      enter: () => handlers.keydown({ key: "Enter", target: select }),
      rolls: () => rolls
    };
  };
  for (const action of ["cancel", "escape", "remove", "change"]) {
    const f = fixture();
    f.enter();
    if (action === "cancel") f.handlers.click({ target: { closest: () => ({ dataset: { action: "cancel" } }) } });
    if (action === "escape") f.handlers.keydown({ key: "Escape", target: f.select });
    if (action === "remove") f.root.isConnected = false;
    if (action === "change") f.handlers.change({ target: f.select });
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.equal(f.rolls(), 0, action);
  }
  const normal = fixture();
  normal.handlers.change({ target: normal.select });
  normal.enter();
  normal.enter();
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.equal(normal.rolls(), 1, "the same queued answer cannot submit twice");
});

test("a stock Confirm button takes the dialog's title; a named button or a long title is left alone (B-040)", async () => {
  const { nameMainButton } = await import("../module/apps/dialog-theme.mjs");
  const dialog = (title, label) => {
    const span = { textContent: label };
    const button = { querySelector: () => span };
    return {
      span,
      querySelector: selector => (selector.includes("form-footer") ? button : { textContent: title })
    };
  };
  const stock = dialog("Bull Rush", " Confirm ");
  assert.equal(nameMainButton(stock), "Bull Rush");
  assert.equal(stock.span.textContent, "Bull Rush");
  assert.equal(nameMainButton(dialog("Bull Rush", "Roll the check")), "");
  assert.equal(nameMainButton(dialog("Which of these two characters is the target?", "Confirm")), "");
  assert.equal(nameMainButton(dialog("A title that runs on far too long to sit on a button", "Confirm")), "");
});

test("an option dialog that answers null when closed gets a Cancel button; one with its own buttons does not (B-248)", async () => {
  const { withCancel } = await import("../module/apps/dialog-theme.mjs");
  assert.deepEqual(
    withCancel({ rejectClose: false }).buttons.map(button => button.action),
    ["cancel"]
  );
  const own = { rejectClose: false, buttons: [{ action: "other" }] };
  assert.equal(withCancel(own), own);
  assert.equal(withCancel({}).buttons, undefined);
});

test("wireSelectDetails shows a detail line under any select with option data-detail and tracks changes (B-044)", async () => {
  const { wireSelectDetails } = await import("../module/apps/dialog-theme.mjs");
  const listeners = new Map();
  const addListener = (target, type, fn) => {
    const list = listeners.get(target) ?? [];
    list.push([type, fn]);
    listeners.set(target, list);
  };
  const emit = (target, type) => {
    for (const [t, fn] of listeners.get(target) ?? []) if (t === type) fn();
  };
  let inserted = null;
  const optionA = { value: "a", dataset: { detail: "Details for A." } };
  const optionB = { value: "b", dataset: {} };
  const host = {
    hidden: false,
    dataset: { when: "kind=special" },
    parentElement: null,
    nextElementSibling: null,
    closest: () => null,
    after: node => {
      inserted = node;
      host.nextElementSibling = node;
    }
  };
  const select = {
    name: "choice",
    dataset: {},
    selectedIndex: 0,
    options: [optionA, optionB],
    get selectedOptions() {
      return [this.options[this.selectedIndex]];
    },
    closest: selector => (selector === "label" ? host : null),
    querySelector: selector => (selector === "option[data-detail]" ? optionA : null),
    addEventListener: (type, fn) => addListener(select, type, fn)
  };
  const kindControl = { type: "select-one", value: "other" };
  const form = {
    querySelector: selector => (selector === '[name="kind"]' ? kindControl : null),
    addEventListener: (type, fn) => addListener(form, type, fn)
  };
  host.parentElement = form;
  const doc = {
    createElement: () => ({ className: "", dataset: {}, textContent: "", hidden: false })
  };
  const root = {
    ownerDocument: doc,
    querySelector: selector => (selector === "form" ? form : null),
    querySelectorAll: selector => (selector === "select" ? [select] : [])
  };

  assert.equal(wireSelectDetails(root), 1);
  assert.equal(wireSelectDetails(root), 0, "calling twice does not add a duplicate detail line");
  assert.equal(inserted.className, "hint sc2-check-detail");
  assert.equal(inserted.dataset.sc2DetailFor, "choice");
  assert.equal(inserted.textContent, "Details for A.");
  assert.equal(inserted.hidden, true, "hidden while conditional parent rule does not hold");

  kindControl.value = "special";
  emit(form, "change");
  assert.equal(inserted.hidden, false, "visible once conditional parent rule holds");

  select.selectedIndex = 1;
  emit(select, "change");
  assert.equal(inserted.textContent, "");
  assert.equal(inserted.hidden, true, "hidden when selected option has no data-detail");
});
