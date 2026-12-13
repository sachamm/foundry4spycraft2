import test from "node:test";
import assert from "node:assert/strict";

globalThis.game = { i18n: { localize: key => key, format: key => key }, settings: { get: () => "" } };
const { gearSourceChoices, promptGearSource } = await import("../module/apps/gear-source.mjs");

const gearPicks = { E: "Electronics", W: "Weapons" };
function agentWith(feats = [], type = "agent") {
  return { type, isOwner: true, system: { activeFeatNames: feats }, items: [] };
}
function newItem(actor, system = {}, type = "gear") {
  const item = {
    id: "i1",
    name: "Lock pick",
    type,
    actor,
    flags: {},
    system: { gearCategory: "E", caliber: 1, ...system }
  };
  actor.items = [item];
  actor.items.has = id => id === "i1";
  return item;
}
const actions = choices => choices.map(choice => choice.action);

test("new gear asks its source with one button per source the agent can use (NP1-03)", () => {
  const item = newItem(agentWith());
  const choices = gearSourceChoices(item, { gearPicks });
  assert.equal(choices[0].action, "wealth");
  assert.deepEqual(choices[0].update, { "system.possessionSource": "wealth" });
  assert.deepEqual(choices[1], { action: "pick", label: "Mission pick (Electronics)", update: { "system.pick": "E" } });
  assert.ok(actions(choices).includes("gcGrant"));
  // Feat sources only for the feats the agent has.
  assert.ok(!actions(choices).includes("bugBasics"));
  assert.ok(!actions(choices).includes("favoredGear"));
  assert.ok(actions(gearSourceChoices(newItem(agentWith(["Bug Basics"])), { gearPicks })).includes("bugBasics"));
  // Not for a vehicle: only Wealth and GC grants pay for one.
  const vehicle = gearSourceChoices(newItem(agentWith(["Favored Gear"]), {}, "vehicle"), { gearPicks });
  assert.ok(!actions(vehicle).includes("favoredGear"));
  assert.ok(actions(vehicle).includes("wealth") && actions(vehicle).includes("gcGrant"));
});

test("the gear-source question is skipped where nothing needs asking", () => {
  assert.deepEqual(gearSourceChoices(newItem(agentWith([], "npc")), { gearPicks }), []);
  assert.deepEqual(gearSourceChoices(newItem(agentWith(), { possessionSource: "wealth" }), { gearPicks }), []);
  assert.deepEqual(gearSourceChoices(newItem(agentWith(), { pick: "E" }), { gearPicks }), []);
  assert.deepEqual(gearSourceChoices(newItem(agentWith(), { common: true }), { gearPicks }), []);
  assert.deepEqual(gearSourceChoices(null), []);
  // Only gear types carry a source: a feat or a class added the same way is never asked.
  assert.deepEqual(gearSourceChoices(newItem(agentWith(), {}, "feat"), { gearPicks }), []);
  // No mission pick button where the item has no pick category.
  assert.ok(!actions(gearSourceChoices(newItem(agentWith(), { gearCategory: "" }), { gearPicks })).includes("pick"));
  // Caliber 0 gear offers Common Item rather than Wealth Possession (#444).
  const cal0Choices = gearSourceChoices(newItem(agentWith(), { caliber: 0 }), { gearPicks });
  assert.ok(!actions(cal0Choices).includes("wealth"));
  assert.deepEqual(
    cal0Choices.find(c => c.action === "common"),
    { action: "common", label: "Common Item", update: { "system.common": true } }
  );
});

test("a press writes the chosen source; Decide later or a source set meanwhile writes nothing", async () => {
  const updates = [];
  let answer = "wealth";
  globalThis.foundry = { applications: { api: { DialogV2: { wait: async () => answer } } } };
  globalThis.CONFIG = { SPYCRAFT: { gearPicks } };
  const item = newItem(agentWith());
  item.update = async data => updates.push(data);
  assert.equal(await promptGearSource(item), true);
  assert.deepEqual(updates, [{ "system.possessionSource": "wealth" }]);
  answer = "later";
  assert.equal(await promptGearSource(item), false);
  answer = "gcGrant";
  item.system.possessionSource = "wealth";
  assert.equal(await promptGearSource(item), false);
  assert.equal(updates.length, 1);
});
