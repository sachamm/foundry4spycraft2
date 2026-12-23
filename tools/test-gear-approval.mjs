import test from "node:test";
import assert from "node:assert/strict";
import { possessionBudget } from "../module/rules/gear.mjs";
import {
  allPendingPossessionRequests,
  decidePossessionRequest,
  makePersonal,
  possessionAllowanceContent,
  gearApprovalWaiting,
  reopenPossessionDecision,
  requestPossessionApproval,
  withdrawPossessionRequest
} from "../module/apps/gear-approval.mjs";
import { systemDialog } from "../module/apps/dialog-theme.mjs";

/** An agent stand-in whose updates follow dotted paths, "-=" deletions and Foundry 14's deletion operator alike. */
function makeAgent(items, { uuid = "Actor.approval", name = "Agent", ownerId = null } = {}) {
  const actor = {
    uuid,
    name,
    type: "agent",
    isOwner: true,
    documentName: "Actor",
    testUserPermission: (user, level) => (ownerId ? user?.id === ownerId && level === "OWNER" : false),
    flags: { spycraft2: {} },
    system: { gearPicks: {} },
    items,
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.replace("==", "").split(".");
        let at = this;
        for (const key of keys.slice(0, -1)) at = at[key] ??= {};
        const last = keys.at(-1);
        if (last.startsWith("-=")) delete at[last.slice(2)];
        else at[last] = value;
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
  for (const item of items) {
    item.parent = actor;
    item.update = async patch => {
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.split(".");
        let at = item;
        for (const key of keys.slice(0, -1)) at = at[key] ??= {};
        at[keys.at(-1)] = value;
      }
    };
  }
  actor.items.get = id => actor.items.find(item => item.id === id);
  actor.items.has = id => actor.items.some(item => item.id === id);
  return actor;
}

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

test("the GC's own review can be cancelled and opened again, and approves what is ticked", async () => {
  const previous = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    ui: globalThis.ui,
    input: systemDialog.input
  };
  let dialogs = 0;
  const actor = makeAgent([
    { id: "kit", name: "Kit <one>", type: "gear", system: { possessionSource: "gcGrant", caliber: 2 } }
  ]);
  try {
    globalThis.game = { user: { id: "gc", isGM: true }, settings: { get: () => false } };
    globalThis.foundry = { utils: { randomID: () => `request${dialogs}` } };
    globalThis.ui = { notifications: { info() {}, warn() {} } };
    systemDialog.input = async options => {
      dialogs++;
      assert.match(options.content, /Kit &lt;one&gt;/);
      assert.match(options.content, /Caliber II/);
      assert.equal(options.validate({}), "Select at least one Possession, or cancel to leave them waiting.");
      return dialogs === 1 ? null : { approve_kit: true };
    };
    assert.equal(await requestPossessionApproval(actor), 0);
    assert.equal(actor.items[0].system.possessionApproved, undefined);
    assert.equal(await requestPossessionApproval(actor), 1);
    assert.equal(actor.items[0].system.possessionApproved, true);
    assert.equal(dialogs, 2);
  } finally {
    Object.assign(globalThis, { game: previous.game, foundry: previous.foundry, ui: previous.ui });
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
      users: Object.assign([{ id: "gc1", isGM: true }, owner], { activeGM: null }),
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

    // With owner approvals off and no GC connected, the request is stored and waits: nothing refuses it.
    ownerApprovals = false;
    assert.equal(await requestPossessionApproval(actor), 1);
    assert.equal(actor.flags.spycraft2.gearApprovalRequests.kit.status, "pending");
    assert.deepEqual(actor.flags.spycraft2.gearApprovalRequests.kit.terms, {
      name: "Surveillance Kit",
      cost: "",
      caliber: 4,
      pick: "",
      pickCount: 1
    });
    assert.equal(gearApprovalWaiting(actor), true);
    assert.ok(infos.some(msg => /No GC is connected, so it waits/.test(msg)));
    assert.equal(chatPosts.length, 2);
    assert.deepEqual(chatPosts[1].whisper, ["gc1"]);
    assert.equal(chatPosts[1].flags.spycraft2.possessionRequest.requests[0].itemId, "kit");
    // Asking again while it waits changes nothing.
    assert.equal(await requestPossessionApproval(actor), false);
    assert.ok(warns.some(msg => /already with the GC/.test(msg)));
    assert.equal(chatPosts.length, 2);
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

test("a request is withdrawn, declined, reopened and approved only by the right hands and the very request asked", async () => {
  const previous = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    ui: globalThis.ui,
    ChatMessage: globalThis.ChatMessage,
    fromUuid: globalThis.fromUuid,
    CONFIG: globalThis.CONFIG
  };
  const player = { id: "p1", name: "Pat", isGM: false },
    gc = { id: "gc1", name: "GC", isGM: true };
  let id = 0;
  const actor = makeAgent(
    [
      { id: "gps", name: "Personal GPS", type: "gear", system: { possessionSource: "gcGrant", caliber: 1 } },
      { id: "radio", name: "Radio", type: "gear", system: { pick: "E", caliber: 1, gearCategory: "E" } }
    ],
    { ownerId: "p1" }
  );
  actor.system.gearPicks = { E: { remaining: 0 } };
  const as = user => {
    globalThis.game = {
      user,
      users: Object.assign([gc, player], { activeGM: null }),
      settings: { get: () => false }
    };
  };
  try {
    globalThis.foundry = { utils: { randomID: () => `r${++id}` } };
    globalThis.ui = { notifications: { info() {}, warn() {} } };
    globalThis.ChatMessage = { create: async data => data, getSpeaker: () => ({}) };
    globalThis.fromUuid = async () => actor;
    globalThis.CONFIG = { SPYCRAFT: { gearPicks: { E: "Electronics" } } };
    const requests = () => actor.flags.spycraft2.gearApprovalRequests ?? {};

    as(player);
    assert.equal(await requestPossessionApproval(actor), 1);
    const first = requests().gps.requestId;
    // Withdrawn and asked again: the first request's card is now stale.
    assert.equal(await withdrawPossessionRequest(actor, "gps"), true);
    assert.equal(requests().gps, undefined);
    assert.equal(await withdrawPossessionRequest(actor, "gps"), false);
    assert.equal(await requestPossessionApproval(actor), 1);
    const second = requests().gps.requestId;
    assert.notEqual(first, second);
    // A player cannot decide.
    await assert.rejects(
      () => decidePossessionRequest({ actorUuid: actor.uuid, itemId: "gps", requestId: second, decision: "approve" }),
      /Only the GC approves or declines/
    );

    as(gc);
    await assert.rejects(
      () => decidePossessionRequest({ actorUuid: actor.uuid, itemId: "gps", requestId: first, decision: "approve" }),
      /withdrawn or replaced/
    );
    // The item changed after it was asked about: Approve refuses, the request stays.
    actor.items[0].system.caliber = 3;
    await assert.rejects(
      () => decidePossessionRequest({ actorUuid: actor.uuid, itemId: "gps", requestId: second, decision: "approve" }),
      /changed after it was requested/
    );
    assert.equal(requests().gps.status, "pending");
    actor.items[0].system.caliber = 1;
    assert.equal(
      await decidePossessionRequest({ actorUuid: actor.uuid, itemId: "gps", requestId: second, decision: "decline" }),
      "denied"
    );
    assert.equal(requests().gps.status, "denied");
    assert.equal(actor.items[0].system.possessionApproved, undefined);
    assert.equal(allPendingPossessionRequests({ actors: [actor], scenes: [] }).length, 0);

    // The GC's "no" stands for the player, even one the world lets confirm approvals.
    as(player);
    assert.equal(await requestPossessionApproval(actor), false);
    assert.equal(await reopenPossessionDecision(actor, "gps"), false);
    as(gc);
    // The GC's own review from the sheet leaves a declined item out: only Reopen decision undoes a "no".
    assert.equal(await requestPossessionApproval(actor), false);
    assert.equal(requests().gps.status, "denied");
    // A decision needs the request's own id.
    await assert.rejects(
      () =>
        decidePossessionRequest({ actorUuid: actor.uuid, itemId: "gps", requestId: undefined, decision: "approve" }),
      /withdrawn or replaced/
    );
    assert.equal(await reopenPossessionDecision(actor, "gps", { confirm: async () => false }), null);
    assert.equal(requests().gps.status, "denied");
    assert.equal(await reopenPossessionDecision(actor, "gps", { confirm: async () => true }), true);
    assert.equal(requests().gps, undefined);

    // Asked again and approved: the item carries the approval, the request is gone.
    as(player);
    assert.equal(await requestPossessionApproval(actor), 1);
    const third = requests().gps.requestId;
    assert.equal(allPendingPossessionRequests({ actors: [actor], scenes: [] })[0].itemId, "gps");
    as(gc);
    assert.equal(
      await decidePossessionRequest({ actorUuid: actor.uuid, itemId: "gps", requestId: third, decision: "approve" }),
      "approved"
    );
    assert.equal(actor.items[0].system.possessionApproved, true);
    assert.equal(requests().gps, undefined);
    // A second click on the old card finds it approved and changes nothing.
    await assert.rejects(
      () => decidePossessionRequest({ actorUuid: actor.uuid, itemId: "gps", requestId: third, decision: "decline" }),
      /already approved/
    );

    // An issued item: requested, granted, then made personal where it sits, with its pick back.
    as(player);
    assert.equal(await requestPossessionApproval(actor, { itemId: "radio" }), 1);
    const radio = requests().radio.requestId;
    assert.equal(await makePersonal(actor, "radio"), false);
    as(gc);
    await decidePossessionRequest({ actorUuid: actor.uuid, itemId: "radio", requestId: radio, decision: "approve" });
    as(player);
    assert.equal(await makePersonal(actor, "radio"), true);
    assert.equal(actor.items[1].system.possessionSource, "gcGrant");
    assert.equal(actor.items[1].system.pick, "");
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("two items requested in quick succession are both sent; the same press twice is one request", async () => {
  const previous = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    ui: globalThis.ui,
    chat: globalThis.ChatMessage
  };
  const actor = makeAgent(
    [
      { id: "gps", name: "Personal GPS", type: "gear", system: { possessionSource: "gcGrant", caliber: 1 } },
      { id: "radio", name: "Radio", type: "gear", system: { pick: "E", caliber: 1, gearCategory: "E" } }
    ],
    { ownerId: "p1" }
  );
  let id = 0;
  const posts = [];
  try {
    globalThis.game = {
      user: { id: "p1", name: "Pat", isGM: false },
      users: Object.assign([], { activeGM: null }),
      settings: { get: () => false }
    };
    globalThis.foundry = { utils: { randomID: () => `r${++id}` } };
    globalThis.ui = { notifications: { info() {}, warn() {} } };
    // The first card is slow to post, so the second press arrives while the first request is still open.
    globalThis.ChatMessage = {
      create: async data => {
        await new Promise(resolve => setTimeout(resolve, 5));
        posts.push(data);
        return data;
      },
      getSpeaker: () => ({})
    };
    const one = requestPossessionApproval(actor, { itemId: "gps" }),
      again = requestPossessionApproval(actor, { itemId: "gps" }),
      other = requestPossessionApproval(actor, { itemId: "radio" });
    assert.equal(one, again);
    assert.deepEqual(await Promise.all([one, other]), [1, 1]);
    const stored = actor.flags.spycraft2.gearApprovalRequests;
    assert.equal(stored.gps.status, "pending");
    assert.equal(stored.radio.status, "pending");
    assert.equal(posts.length, 2);
  } finally {
    Object.assign(globalThis, {
      game: previous.game,
      foundry: previous.foundry,
      ui: previous.ui,
      ChatMessage: previous.chat
    });
  }
});
