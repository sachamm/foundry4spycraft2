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

test("non-GM character owner can confirm GC approval for Possessions without a connected GC", async () => {
  const previous = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    ui: globalThis.ui,
    ChatMessage: globalThis.ChatMessage,
    input: systemDialog.input
  };
  const owner = { id: "player1", name: "Alex", isGM: false };
  const chatPosts = [];
  const infos = [];
  const warns = [];
  let ownerApprovals = true;
  const makeActor = () => {
    const actor = {
      uuid: "Actor.player-agent",
      name: "Agent Zero",
      type: "agent",
      isOwner: true,
      testUserPermission: (user, level) => user?.id === owner.id && level === "OWNER",
      flags: { spycraft2: {} },
      system: {},
      items: [
        { id: "pistol", name: "9mm Pistol", type: "weapon", system: { possessionSource: "wealth", caliber: 2 } },
        { id: "kit", name: "Surveillance Kit", type: "gear", system: { possessionSource: "gcGrant", caliber: 1 } }
      ],
      async update(patch) {
        for (const [path, value] of Object.entries(patch)) {
          const keys = path.replace("==", "").split(".");
          let at = this;
          for (const key of keys.slice(0, -1)) at = at[key] ??= {};
          at[keys.at(-1)] = value;
        }
      },
      async updateEmbeddedDocuments(type, updates) {
        assert.equal(type, "Item");
        for (const row of updates) {
          const item = this.items.find(entry => entry.id === row._id);
          if (item && Object.hasOwn(row, "system.possessionApproved"))
            item.system.possessionApproved = row["system.possessionApproved"];
        }
      }
    };
    actor.items.get = id => actor.items.find(item => item.id === id);
    return actor;
  };
  try {
    globalThis.game = {
      user: owner,
      users: { activeGM: null },
      settings: { get: (_scope, key) => (key === "ownerApprovals" ? ownerApprovals : false) }
    };
    globalThis.foundry = { utils: { randomID: () => "confirm1" } };
    globalThis.ui = {
      notifications: {
        info: msg => infos.push(msg),
        warn: msg => warns.push(msg)
      }
    };
    globalThis.ChatMessage = {
      getSpeaker: ({ actor }) => ({ alias: actor.name }),
      create: async payload => {
        chatPosts.push(payload);
        return payload;
      }
    };

    // Cancel leaves items unapproved
    const actor = makeActor();
    systemDialog.input = async options => {
      assert.match(options.window.title, /Confirm GC approval/);
      assert.equal(options.ok.label, "Confirm GC approval");
      assert.match(options.content, /9mm Pistol/);
      assert.match(options.content, /Surveillance Kit/);
      return null;
    };
    assert.equal(await requestPossessionApproval(actor), 0);
    assert.equal(actor.items[0].system.possessionApproved, undefined);
    assert.equal(chatPosts.length, 0);

    // Confirm approves selected items, records audit flag and posts chat notice without a GM connected
    systemDialog.input = async () => ({ approve_pistol: true, approve_kit: false });
    assert.equal(await requestPossessionApproval(actor), 1);
    assert.equal(actor.items[0].system.possessionApproved, true);
    assert.equal(actor.items[1].system.possessionApproved, undefined);
    assert.equal(actor.flags.spycraft2.gearApprovalRequest.state, "complete");
    assert.equal(actor.flags.spycraft2.gearApprovalRequest.decidedBy, owner.id);
    assert.equal(actor.flags.spycraft2.gearApprovalRequest.playerConfirmed, true);
    assert.equal(chatPosts.length, 1);
    assert.match(chatPosts[0].content, /Alex confirmed GC approval for 1 Possession on Agent Zero: 9mm Pistol/);
    assert.deepEqual(chatPosts[0].flags.spycraft2.playerConfirmedPossessions, ["pistol"]);
    assert.ok(infos.some(msg => /GC approval confirmed for 1 Possession/.test(msg)));

    // Modifying a pending item while the dialog is open refuses stale confirmation
    systemDialog.input = async () => {
      actor.items[1].system.caliber = 4;
      return { approve_kit: true };
    };
    await assert.rejects(() => requestPossessionApproval(actor), /A selected Possession changed/);
    assert.equal(actor.items[1].system.possessionApproved, undefined);

    // When GC explicitly disables ownerApprovals, offline player falls back to requiring a connected GC
    ownerApprovals = false;
    assert.equal(await requestPossessionApproval(actor), false);
    assert.ok(warns.some(msg => /No GC is connected/.test(msg)));
  } finally {
    Object.assign(globalThis, {
      game: previous.game,
      foundry: previous.foundry,
      ui: previous.ui,
      ChatMessage: previous.ChatMessage
    });
    systemDialog.input = previous.input;
  }
});
