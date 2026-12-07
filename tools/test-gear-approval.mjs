import test from "node:test";
import assert from "node:assert/strict";
import { possessionBudget } from "../module/rules/gear.mjs";
import {
  possessionAllowanceContent,
  gearApprovalWaiting,
  requestPossessionApproval
} from "../module/apps/gear-approval.mjs";
import { systemDialog } from "../module/apps/dialog-theme.mjs";

test("Possession review includes already approved spending and shows an unfunded item's shortfall", () => {
  const items = [
    {
      id: "paid",
      name: "Already approved",
      type: "gear",
      system: { possessionSource: "wealth", possessionApproved: true, caliber: 1 }
    },
    { id: "new", name: "New request", type: "gear", system: { possessionSource: "wealth", caliber: 3 } }
  ];
  const budget = possessionBudget(items, "1/I 1/II");
  const html = possessionAllowanceContent({ system: { wealth: { possessions: { budget } } } });
  assert.match(html, /<td>I<\/td><td>1<\/td><td>0<\/td>/);
  assert.match(html, /<td>II<\/td><td>1<\/td><td>1<\/td>/);
  assert.match(html, /1 Possessions pick exceeds/);
  assert.match(html, /already account for all Wealth Possessions/);
});

test("a compact approval cancellation clears the waiting state and permits a fresh request", async () => {
  const previous = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    ui: globalThis.ui,
    fromUuid: globalThis.fromUuid,
    input: systemDialog.input
  };
  let dialogs = 0;
  const actor = {
    uuid: "Actor.approval",
    name: "Agent",
    type: "agent",
    isOwner: true,
    flags: { spycraft2: {} },
    system: {},
    items: [{ id: "kit", name: "Kit <one>", type: "gear", system: { possessionSource: "gcGrant", caliber: 2 } }],
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.replace("==", "").split(".");
        let at = this;
        for (const key of keys.slice(0, -1)) at = at[key] ??= {};
        at[keys.at(-1)] = value;
      }
    }
  };
  actor.items.get = id => actor.items.find(item => item.id === id);
  try {
    globalThis.game = { user: { id: "gc", isGM: true }, settings: { get: () => false } };
    globalThis.foundry = { utils: { randomID: () => `request${dialogs}` } };
    globalThis.ui = { notifications: { info() {}, warn() {} } };
    globalThis.fromUuid = async () => actor;
    systemDialog.input = async options => {
      dialogs++;
      assert.equal(gearApprovalWaiting(actor), true);
      assert.match(options.content, /Kit &lt;one&gt;/);
      assert.match(options.content, /Caliber II/);
      assert.equal(options.validate({}), "Select at least one Possession, or cancel to leave them waiting.");
      assert.equal(await requestPossessionApproval({ ...actor, uuid: "Actor.waiting" }), false);
      return null;
    };
    assert.equal(await requestPossessionApproval(actor), 0);
    assert.equal(gearApprovalWaiting(actor), false);
    assert.equal(actor.flags.spycraft2.gearApprovalRequest.state, "cancelled");
    assert.equal(actor.items[0].system.possessionApproved, undefined);
    assert.equal(await requestPossessionApproval(actor), 0);
    assert.equal(dialogs, 2);
    actor.flags.spycraft2.gearApprovalRequest = { state: "waiting", expiresAt: Date.now() - 1 };
    assert.equal(gearApprovalWaiting(actor), false);
  } finally {
    Object.assign(globalThis, {
      game: previous.game,
      foundry: previous.foundry,
      ui: previous.ui,
      fromUuid: previous.fromUuid
    });
    systemDialog.input = previous.input;
  }
});
