// A second click on a sheet's remove button while that item's question is open asks nothing more (#705).
import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

class StubSheet {}
class Field {}
globalThis.foundry = {
  applications: {
    api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: StubSheet },
    sheets: { ActorSheetV2: StubSheet }
  },
  abstract: { TypeDataModel: class {} },
  data: {
    fields: Object.fromEntries(
      ["ArrayField", "BooleanField", "HTMLField", "NumberField", "ObjectField", "SchemaField", "StringField"].map(
        name => [name, Field]
      )
    )
  },
  utils: { escapeHTML }
};
globalThis.CONFIG = { SPYCRAFT };
const { SpycraftAgentSheet, SpycraftNpcSheet } = await import("../module/sheets/actor-sheet.mjs");
const { SpycraftVehicleSheet } = await import("../module/sheets/vehicle-sheet.mjs");
const { removeSheetItem } = await import("../module/sheets/remove-item.mjs");

/**
 * An owned item whose deleteDialog stands in for Foundry's: it draws a dialog (reporting it through the render
 * callback, as DialogV2.wait does) and settles when the test answers it.
 */
function ownedItem(id, owner = "agent") {
  const item = {
    id,
    uuid: `Actor.a1.Item.${id}`,
    name: `Item ${id}`,
    type: "gear",
    actor: { type: owner },
    dialogs: [],
    deleted: 0,
    async delete() {
      item.deleted += 1;
      return item;
    },
    deleteDialog(options) {
      const dialog = { fronted: 0, maximized: 0 };
      dialog.bringToFront = () => (dialog.fronted += 1);
      dialog.maximize = async () => (dialog.maximized += 1);
      const settled = new Promise((resolve, reject) => {
        dialog.yes = async () => resolve(await item.delete());
        dialog.no = () => resolve(false);
        dialog.dismiss = () => resolve(null);
        dialog.fail = error => reject(error);
      });
      item.dialogs.push(dialog);
      // Foundry draws the dialog after the call returns, and reports it then.
      queueMicrotask(() => options.render?.({}, dialog));
      return settled;
    }
  };
  return item;
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function agentSheet(item) {
  return {
    actor: { items: new Map([[item.id, item]]) },
    element: { querySelectorAll: () => [] },
    _item: () => item
  };
}

const sheets = {
  agent: item => SpycraftAgentSheet.DEFAULT_OPTIONS.actions.itemDelete.call(agentSheet(item), {}, {}),
  npc: item => SpycraftNpcSheet.DEFAULT_OPTIONS.actions.itemDelete.call({ _item: () => item }, {}, {}),
  vehicle: item =>
    SpycraftVehicleSheet.DEFAULT_OPTIONS.actions.removeItem.call(
      { actor: { items: new Map([[item.id, item]]) } },
      {},
      { dataset: { itemId: item.id } }
    )
};

for (const [sheet, press] of Object.entries(sheets)) {
  test(`a second press on the ${sheet} sheet's remove button opens no second question`, { timeout: 5000 }, async () => {
    const item = ownedItem(`${sheet}1`, sheet === "vehicle" ? "vehicle" : "agent");
    const first = press(item);
    await tick();
    const second = press(item);
    await tick();
    assert.equal(item.dialogs.length, 1, "one question");
    assert.equal(await second, null, "the second press does nothing of its own");
    assert.equal(item.dialogs[0].maximized, 1, "a minimised question is restored");
    assert.equal(item.dialogs[0].fronted, 1, "the open question comes to the front");
    await item.dialogs[0].yes();
    assert.equal((await first)?.id, item.id);
    assert.equal(item.deleted, 1, "deleted once");
  });
}

test("the guard clears however the question closes, so the next press asks again", { timeout: 5000 }, async () => {
  const item = ownedItem("again");
  const answers = [dialog => dialog.no(), dialog => dialog.dismiss(), dialog => dialog.fail(new Error("refused"))];
  for (const [round, answer] of answers.entries()) {
    const asked = removeSheetItem(item);
    await tick();
    answer(item.dialogs[round]);
    await asked.catch(() => null);
    assert.equal(item.dialogs.length, round + 1);
  }
  const last = removeSheetItem(item);
  await tick();
  assert.equal(item.dialogs.length, 4, "a fourth question after no, the close button and a failed delete");
  item.dialogs[3].yes();
  await last;
  assert.equal(item.deleted, 1);
});

test("questions for different items stay independent", { timeout: 5000 }, async () => {
  const a = ownedItem("a"),
    b = ownedItem("b");
  const askA = removeSheetItem(a),
    askB = removeSheetItem(b);
  await tick();
  assert.deepEqual([a.dialogs.length, b.dialogs.length], [1, 1]);
  a.dialogs[0].no();
  b.dialogs[0].no();
  assert.deepEqual(await Promise.all([askA, askB]), [false, false]);
});

test("a press before the dialog is drawn still opens only one", { timeout: 5000 }, async () => {
  const item = ownedItem("early");
  const first = removeSheetItem(item);
  const second = removeSheetItem(item);
  await tick();
  assert.equal(item.dialogs.length, 1);
  assert.equal(await second, null);
  assert.equal(item.dialogs[0].fronted, 0, "nothing to bring forward before it is drawn");
  item.dialogs[0].dismiss();
  assert.equal(await first, null);
});

test("a question that cannot be opened leaves no guard behind", { timeout: 5000 }, async () => {
  const item = ownedItem("broken");
  const deleteDialog = item.deleteDialog;
  item.deleteDialog = () => {
    throw new Error("no dialog");
  };
  assert.throws(() => removeSheetItem(item), /no dialog/);
  item.deleteDialog = deleteDialog;
  const asked = removeSheetItem(item);
  await tick();
  assert.equal(item.dialogs.length, 1, "the next press asks");
  item.dialogs[0].no();
  assert.equal(await asked, false);
});
