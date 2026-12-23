import test from "node:test";
import assert from "node:assert/strict";
import {
  approvalUpdate,
  canApprove,
  creationApprovals,
  approvalHistory,
  ITEM_APPROVALS,
  pinOwnerApprovalsDefault
} from "../module/approvals.mjs";
const owner = { id: "owner", name: "Owner", isGM: false };
const outsider = { id: "other", name: "Other", isGM: false };
const gc = { id: "gc", name: "GC", isGM: true };
let enabled = false;
globalThis.game = { user: owner, settings: { get: (_scope, key) => (key === "ownerApprovals" ? enabled : true) } };
const pc = () => ({
  documentName: "Actor",
  type: "agent",
  system: {},
  testUserPermission: user => user.id === owner.id
});
const item = actor => ({ documentName: "Item", type: "gear", parent: actor, system: {} });

test("delegation is on for new worlds, stays off in worlds from earlier versions, and fails closed", () => {
  const prevSettings = globalThis.game.settings;
  try {
    globalThis.game.settings = {
      get: () => {
        throw new Error("unregistered");
      }
    };
    assert.equal(canApprove(pc(), owner), false);
    assert.equal(canApprove(item(pc()), owner), false);
    assert.equal(canApprove(item(pc()), outsider), false);
  } finally {
    globalThis.game.settings = prevSettings;
  }

  enabled = false;
  assert.equal(canApprove(pc(), owner), false);
  assert.equal(canApprove(item(pc()), owner), false);
  assert.equal(canApprove(item(pc()), gc), true);
  for (const field of ITEM_APPROVALS)
    assert.throws(() => approvalUpdate(item(pc()), { [`system.${field}`]: true }, owner), /Only the GC/);
  // An owner may give up their own Possession approval (a changed item is revoked this way); nobody else may.
  assert.doesNotThrow(() =>
    approvalUpdate(
      { ...item(pc()), system: { possessionApproved: true } },
      { "system.-=possessionApproved": null },
      owner
    )
  );
  assert.throws(
    () =>
      approvalUpdate(
        { ...item(pc()), system: { possessionApproved: true } },
        { "system.-=possessionApproved": null },
        outsider
      ),
    /Only the GC/
  );
  for (const value of ["true", "false", 1, null])
    assert.throws(() => approvalUpdate(item(pc()), { "system.possessionApproved": value }, owner), /boolean/);
  assert.throws(
    () => approvalUpdate(pc(), { "system.contacts.0": { networkingFeatConfirmed: true } }, owner),
    /Only the GC/
  );
});

test("only the owned PC and its items receive the delegated permission, including synthetic actors", () => {
  enabled = true;
  assert.equal(canApprove(pc(), owner), true);
  assert.equal(canApprove({ ...pc(), parent: { documentName: "Token" } }, owner), true);
  assert.equal(canApprove(item(pc()), owner), true);
  for (const document of [pc(), item(pc()), item(null), { ...pc(), type: "npc" }, item({ ...pc(), type: "npc" })]) {
    assert.equal(canApprove(document, outsider), false);
  }
  assert.equal(canApprove(item(null), owner), false);
  assert.equal(canApprove({ ...pc(), type: "npc" }, owner), false);
});

test("flat and nested updates record the initiating approver and preserve unrelated edits", () => {
  enabled = true;
  for (const field of ITEM_APPROVALS)
    for (const nested of [false, true]) {
      const patch = nested ? { system: { [field]: true, quantity: 4 } } : { [`system.${field}`]: true, name: "Keep" };
      approvalUpdate(item(pc()), patch, owner);
      const record = patch[`flags.spycraft2.approvalAudit.${field}`];
      assert.equal(record.userId, owner.id);
      assert.equal(record.userName, owner.name);
      assert.equal(record.approved, true);
      assert.equal(record.delegated, true);
      assert.ok(record.at > 0);
      assert.equal(nested ? patch.system.quantity : patch.name, nested ? 4 : "Keep");
      const approved = { ...item(pc()), system: { [field]: true } };
      const clear = { [`system.${field}`]: false };
      approvalUpdate(approved, clear, owner);
      assert.equal(clear[`flags.spycraft2.approvalAudit.${field}`].approved, false);
    }
  // The author comes from the operation, even if this client is the GC.
  const patch = { "system.possessionApproved": true };
  assert.throws(() => approvalUpdate(item(pc()), patch, outsider), /Only the GC/);
});

test("contact approvals use the same gate and actor imports validate embedded approvals", () => {
  const actor = pc();
  enabled = false;
  const data = { type: "agent", system: { contacts: [{ name: "Ada", networkingFeatConfirmed: true }] } };
  assert.throws(() => creationApprovals(actor, data, owner), /Only the GC/);
  assert.throws(
    () => creationApprovals(actor, { items: [{ type: "gear", system: { possessionApproved: true } }] }, owner),
    /Only the GC/
  );
  enabled = true;
  const imported = creationApprovals(
    actor,
    { ...data, items: [{ type: "gear", system: { possessionApproved: true } }] },
    owner
  );
  assert.equal(imported.flags.spycraft2.approvalAudit["contact%3A0%3AnetworkingFeatConfirmed"].userId, owner.id);
  assert.equal(imported.items[0].flags.spycraft2.approvalAudit.possessionApproved.userId, owner.id);
  assert.equal(data.flags, undefined);
  actor.system.contacts = [{ networkingFeatConfirmed: false }];
  const patch = { "system.contacts.0.networkingFeatConfirmed": true };
  approvalUpdate(actor, patch, owner);
  assert.ok(Object.keys(patch).some(key => key.startsWith("flags.spycraft2.approvalAudit.")));
});

test("players cannot forge the approver record and persisted records remain readable after reload", () => {
  enabled = true;
  for (const patch of [
    { flags: { spycraft2: { approvalAudit: {} } } },
    { "flags.spycraft2.approvalAudit.possessionApproved": { userId: "gc" } },
    { "flags.spycraft2.-=approvalAudit": null }
  ])
    assert.throws(() => approvalUpdate(item(pc()), patch, owner), /written by/);
  const created = creationApprovals(item(pc()), { system: { possessionApproved: true } }, owner);
  assert.match(approvalHistory(JSON.parse(JSON.stringify(created)))[0].text, /Approved by Owner/);
  enabled = false;
  assert.doesNotThrow(() =>
    approvalUpdate({ ...item(pc()), system: { possessionApproved: true } }, { name: "Renamed" }, owner)
  );
});

test("the owner approvals default is pinned once: on for a new world, off for a world from an earlier version", async () => {
  const world = (schemaVersion, stored = null) => {
    const writes = [];
    return {
      writes,
      settings: {
        storage: new Map([["world", { getSetting: key => (key === "spycraft2.ownerApprovals" ? stored : null) }]]),
        get: (_scope, key) => (key === "schemaVersion" ? schemaVersion : undefined),
        set: async (scope, key, value) => writes.push([scope, key, value])
      }
    };
  };
  const fresh = world(0);
  assert.equal(await pinOwnerApprovalsDefault(fresh.settings), true);
  assert.deepEqual(fresh.writes, [["spycraft2", "ownerApprovals", true]]);
  const upgraded = world(8);
  assert.equal(await pinOwnerApprovalsDefault(upgraded.settings), false);
  assert.deepEqual(upgraded.writes, [["spycraft2", "ownerApprovals", false]]);
  const chosen = world(8, { key: "spycraft2.ownerApprovals", value: true });
  assert.equal(await pinOwnerApprovalsDefault(chosen.settings), null);
  assert.deepEqual(chosen.writes, []);
});

test("an earlier world whose GC has not started yet keeps owner approvals off", () => {
  const saved = globalThis.game.settings;
  const settings = (schemaVersion, stored) => ({
    storage: new Map([["world", { getSetting: key => (key === "spycraft2.ownerApprovals" ? stored : null) }]]),
    get: (_scope, key) => (key === "schemaVersion" ? schemaVersion : true)
  });
  try {
    globalThis.game.settings = settings(8, null);
    assert.equal(canApprove(pc(), owner), false);
    globalThis.game.settings = settings(0, null);
    assert.equal(canApprove(pc(), owner), true);
    globalThis.game.settings = settings(8, { key: "spycraft2.ownerApprovals", value: true });
    assert.equal(canApprove(pc(), owner), true);
  } finally {
    globalThis.game.settings = saved;
  }
});
