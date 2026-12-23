// The vehicle sheet's remove button asks once, through the question the character sheets use (#655).
import test from "node:test";
import assert from "node:assert/strict";

class StubSheet {}
globalThis.foundry = {
  applications: {
    api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: StubSheet },
    sheets: { ActorSheetV2: StubSheet }
  },
  abstract: { TypeDataModel: class {} },
  utils: { escapeHTML: text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") }
};
const { SpycraftVehicleSheet } = await import("../module/sheets/vehicle-sheet.mjs");
const { removeSheetItem } = await import("../module/sheets/remove-item.mjs");

/** An owned item that records how its removal was asked for. Foundry's own deleteDialog deletes on the yes button. */
function ownedItem({ name = "Roof rack", type = "gear", owner = "vehicle", answer = true } = {}) {
  const item = {
    id: "item1",
    name,
    type,
    actor: { type: owner },
    asked: [],
    deleted: 0,
    async delete() {
      item.deleted += 1;
      return item;
    },
    async deleteDialog(options) {
      item.asked.push(options);
      return answer ? item.delete() : answer;
    }
  };
  return item;
}

const sheetFor = item => ({ actor: { type: "vehicle", items: new Map(item ? [[item.id, item]] : []) } });
const press = (item, id = "item1") =>
  SpycraftVehicleSheet.DEFAULT_OPTIONS.actions.removeItem.call(sheetFor(item), {}, { dataset: { itemId: id } });

test("the vehicle sheet's remove button asks before it deletes an upgrade", async () => {
  const kept = ownedItem({ answer: false });
  await press(kept);
  assert.equal(kept.asked.length, 1, "one question");
  assert.equal(kept.deleted, 0, "nothing is deleted when the answer is to keep it");

  const removed = ownedItem();
  await press(removed);
  assert.equal(removed.asked.length, 1);
  assert.equal(removed.deleted, 1, "the yes button deletes once, through Foundry's own dialog");
});

test("the vehicle's question names the item and the vehicle, with named buttons", async () => {
  const upgrade = ownedItem({ name: "Nitrous <1>" });
  await press(upgrade);
  const [asked] = upgrade.asked;
  assert.equal(asked.window.title, "Remove Nitrous <1>");
  assert.equal(asked.content, "<p>Remove Nitrous &lt;1&gt; from this vehicle?</p>");
  assert.deepEqual(
    [asked.yes, asked.no],
    [
      { label: "Remove item", default: false },
      { label: "Keep item", default: true }
    ]
  );
  assert.equal(asked.rejectClose, false, "closing the question keeps the item and raises no error");

  const weapon = ownedItem({ name: "Mounted gun", type: "weapon" });
  await press(weapon);
  assert.equal(weapon.asked[0].content, "<p>Remove Mounted gun from this vehicle?</p>");
  assert.deepEqual([weapon.asked[0].yes.label, weapon.asked[0].no.label], ["Remove weapon", "Keep weapon"]);
});

test("a character's item keeps the character wording, and a missing item asks nothing", async () => {
  const pistol = ownedItem({ name: "Pistol", type: "weapon", owner: "agent" });
  await removeSheetItem(pistol);
  assert.equal(pistol.asked[0].content, "<p>Remove Pistol from this character?</p>");
  assert.equal(removeSheetItem(undefined), null);
  assert.equal(await press(null, "gone"), null);
});
