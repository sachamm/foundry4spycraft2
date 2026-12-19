/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import test from "node:test";
import assert from "node:assert/strict";

import {
  EXCEPTION_CATEGORIES,
  EXCEPTION_LAST_SEEN_SETTING,
  PROTECTED_FLAG_KEYS,
  actorExceptionLog,
  actorPendingBaselines,
  buildExceptionCommitPatch,
  collectAllExceptionEntries,
  countUnreadExceptions,
  deltaScopedFlags,
  encodeFieldKey,
  guardProtectedFlagsUpdate,
  isExceptionLoggingEnabled,
  registerExceptionSettings,
  stripProtectedFlagsOnCreate
} from "../module/exceptions.mjs";
import {
  confirmRuleExceptions,
  openExceptionLogDialog,
  renderExceptionLogHtml,
  renderExceptionReviewHtml
} from "../module/apps/exception-dialog.mjs";
import { Refusal } from "../module/error-notices.mjs";

function makeSettings(overrides = {}) {
  const registered = new Map();
  const values = new Map(Object.entries(overrides));
  return {
    registered,
    values,
    register(ns, key, cfg) {
      registered.set(`${ns}.${key}`, cfg);
      if (!values.has(key)) values.set(key, cfg.default);
    },
    get(ns, key) {
      if (ns !== "spycraft2") return undefined;
      return values.get(key);
    },
    set(ns, key, val) {
      if (ns === "spycraft2") values.set(key, val);
    }
  };
}

function makeActor({
  id = "a1",
  uuid = `Actor.${id}`,
  name = "Luc Moreau",
  isToken = false,
  flags = {},
  deltaFlags = {},
  system = { actionDice: { value: 3 }, xp: 1000, abilities: { str: { base: 12 } } },
  ownerIds = ["u1"]
} = {}) {
  const actor = {
    id,
    uuid,
    name,
    type: "agent",
    isToken,
    system,
    flags: { spycraft2: flags },
    token: isToken ? { delta: { flags: { spycraft2: deltaFlags } } } : null,
    testUserPermission: (user, level) => (level === "OWNER" ? ownerIds.includes(user?.id) : false)
  };
  return actor;
}

test("registers all 6 world settings enabled by default plus client unread cursor", () => {
  const settings = makeSettings();
  globalThis.game = { settings };
  registerExceptionSettings(settings);

  assert.equal(Object.keys(EXCEPTION_CATEGORIES).length, 6);
  for (const meta of Object.values(EXCEPTION_CATEGORIES)) {
    const cfg = settings.registered.get(`spycraft2.${meta.setting}`);
    assert.ok(cfg, `expected setting ${meta.setting}`);
    assert.equal(cfg.scope, "world");
    assert.equal(cfg.config, true);
    assert.equal(cfg.default, true);
    assert.equal(isExceptionLoggingEnabled(meta.key), true);
  }
  assert.equal(settings.registered.get(`spycraft2.${EXCEPTION_LAST_SEEN_SETTING}`)?.scope, "client");

  settings.set("spycraft2", "exceptionLogDice", false);
  assert.equal(isExceptionLoggingEnabled("dice"), false);
  assert.equal(isExceptionLoggingEnabled("xp"), true);
});

test("deltaScopedFlags isolates synthetic unlinked token actors from base actor flags", () => {
  const baseEntry = { e1: { actorUuid: "Actor.a1", category: "dice", at: 100 } };
  const tokenEntry = { e2: { actorUuid: "Scene.s1.Token.t1.Actor.a1", category: "xp", at: 200 } };
  const linked = makeActor({ id: "a1", flags: { exceptionLog: baseEntry } });
  const unlinked = makeActor({
    id: "a1",
    uuid: "Scene.s1.Token.t1.Actor.a1",
    isToken: true,
    flags: { exceptionLog: baseEntry },
    deltaFlags: { exceptionLog: tokenEntry }
  });

  assert.deepEqual(Object.keys(deltaScopedFlags(linked).exceptionLog), ["e1"]);
  assert.deepEqual(Object.keys(deltaScopedFlags(unlinked).exceptionLog), ["e2"]);
  assert.deepEqual(
    actorExceptionLog(unlinked).map(r => r.entryId),
    ["e2"]
  );
});

test("stripProtectedFlagsOnCreate strips all 4 maps unless GM keepId or internalRestore", () => {
  const makeData = () => ({
    flags: {
      spycraft2: {
        exceptionLog: { e1: {} },
        pendingExceptionBaseline: { k1: {} },
        gearApprovalRequests: { i1: {} },
        pendingMissionReports: { m1: {} },
        unrelated: true
      }
    }
  });
  const gm = { id: "gm", isGM: true };
  const player = { id: "u1", isGM: false };

  // Non-GM create always strips, even if keepId is passed.
  const d1 = makeData();
  assert.equal(stripProtectedFlagsOnCreate(d1, { keepId: true }, player), true);
  for (const key of PROTECTED_FLAG_KEYS) assert.equal(key in d1.flags.spycraft2, false);
  assert.equal(d1.flags.spycraft2.unrelated, true);

  // GM duplicate without keepId strips.
  const d2 = makeData();
  assert.equal(stripProtectedFlagsOnCreate(d2, {}, gm), true);
  for (const key of PROTECTED_FLAG_KEYS) assert.equal(key in d2.flags.spycraft2, false);

  // GM restore with keepId preserves.
  const d3 = makeData();
  assert.equal(stripProtectedFlagsOnCreate(d3, { keepId: true }, gm), false);
  for (const key of PROTECTED_FLAG_KEYS) assert.equal(key in d3.flags.spycraft2, true);

  // Token scope strips delta.flags.spycraft2.
  const tData = { delta: makeData() };
  assert.equal(stripProtectedFlagsOnCreate(tData, {}, gm, { scope: "token" }), true);
  for (const key of PROTECTED_FLAG_KEYS) assert.equal(key in tData.delta.flags.spycraft2, false);
});

test("guardProtectedFlagsUpdate blocks whole-map wipes, non-recursive updates, and existing log edits for non-GMs", () => {
  globalThis.game = { settings: makeSettings() };
  const owner = { id: "u1", name: "Alice", isGM: false };
  const actor = makeActor({
    flags: {
      exceptionLog: { e1: { actorUuid: "Actor.a1", category: "dice", at: 1 } }
    }
  });

  assert.throws(() => guardProtectedFlagsUpdate(actor, { "flags.spycraft2.-=exceptionLog": null }, {}, owner), Refusal);
  assert.throws(() => guardProtectedFlagsUpdate(actor, { "flags.spycraft2.==exceptionLog": {} }, {}, owner), Refusal);
  assert.throws(() => guardProtectedFlagsUpdate(actor, { "flags.spycraft2.exceptionLog": null }, {}, owner), Refusal);
  assert.throws(
    () => guardProtectedFlagsUpdate(actor, { "flags.spycraft2.exceptionLog.e1": { hacked: true } }, {}, owner),
    Refusal
  );
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        actor,
        { "flags.spycraft2.exceptionLog.e2": { category: "dice" } },
        { recursive: false },
        owner
      ),
    Refusal
  );
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        actor,
        { "flags.spycraft2.pendingMissionReports.m1": { status: "settled" } },
        {},
        owner
      ),
    Refusal
  );

  // Token scope rejects whole-delta wipes.
  const unlinked = makeActor({
    isToken: true,
    uuid: "Scene.s1.Token.t1.Actor.a1",
    deltaFlags: { exceptionLog: { e1: { actorUuid: "Scene.s1.Token.t1.Actor.a1" } } }
  });
  assert.throws(
    () =>
      guardProtectedFlagsUpdate({ actor: unlinked, delta: unlinked.token.delta }, { "-=delta": null }, {}, owner, {
        scope: "token",
        resolvedActor: unlinked
      }),
    Refusal
  );

  // Appending a new log entry succeeds and stamps verified user + role: Owner.
  const changed = {
    "flags.spycraft2.exceptionLog.e2": { category: "dice", role: "GC", userId: "spoof", before: 1, after: 2 }
  };
  guardProtectedFlagsUpdate(actor, changed, {}, owner);
  assert.equal(changed["flags.spycraft2.exceptionLog.e2"].userId, "u1");
  assert.equal(changed["flags.spycraft2.exceptionLog.e2"].role, "Owner");
  assert.equal(changed["flags.spycraft2.exceptionLog.e2"].actorUuid, "Actor.a1");
});

test("guardProtectedFlagsUpdate enforces gearApprovalRequests transitions and GM-only denied", () => {
  globalThis.game = { settings: makeSettings({ ownerApprovals: true }) };
  const owner = { id: "u1", name: "Alice", isGM: false };
  const gm = { id: "gm", name: "GC", isGM: true };

  // Denied entry cannot be overwritten even when ownerApprovals is true.
  const deniedActor = makeActor({ flags: { gearApprovalRequests: { item1: { status: "denied", requestId: "r1" } } } });
  assert.throws(
    () => guardProtectedFlagsUpdate(deniedActor, { "flags.spycraft2.gearApprovalRequests.-=item1": null }, {}, owner),
    Refusal
  );
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        deniedActor,
        { "flags.spycraft2.gearApprovalRequests.item1": { status: "pending" } },
        {},
        owner
      ),
    Refusal
  );
  // GM can reopen denied.
  assert.doesNotThrow(() =>
    guardProtectedFlagsUpdate(deniedActor, { "flags.spycraft2.gearApprovalRequests.-=item1": null }, {}, gm)
  );

  // Non-approver can submit none -> pending and withdraw pending -> deleted.
  globalThis.game = { settings: makeSettings({ ownerApprovals: false }) };
  const freshActor = makeActor({ flags: {} });
  assert.doesNotThrow(() =>
    guardProtectedFlagsUpdate(
      freshActor,
      { "flags.spycraft2.gearApprovalRequests.item2": { status: "pending", requestId: "r2" } },
      {},
      owner
    )
  );
  const pendingActor = makeActor({
    flags: { gearApprovalRequests: { item2: { status: "pending", requestId: "r2" } } }
  });
  assert.doesNotThrow(() =>
    guardProtectedFlagsUpdate(pendingActor, { "flags.spycraft2.gearApprovalRequests.-=item2": null }, {}, owner)
  );
});

test("pendingExceptionBaseline stamps pre-update baseline, flushes on Play & GM relativeUpdate, and clears on absoluteReset", () => {
  const settings = makeSettings();
  globalThis.game = { settings };
  registerExceptionSettings(settings);
  const owner = { id: "u1", name: "Alice", isGM: false };
  const gm = { id: "gm", name: "GC", isGM: true };
  const key = encodeFieldKey("system.actionDice.value");

  // 1. Non-GM adding a new baseline gets real pre-update baselineValue (3) and role: Owner stamped.
  const actor1 = makeActor({ system: { actionDice: { value: 3 } } });
  const createPatch = {
    "system.actionDice.value": 5,
    [`flags.spycraft2.pendingExceptionBaseline.${key}`]: {
      fieldPath: "system.actionDice.value",
      baselineValue: 5, // spoofed
      category: "dice",
      role: "GC" // spoofed
    }
  };
  guardProtectedFlagsUpdate(actor1, createPatch, { spycraft2: { editBatch: true } }, owner);
  assert.equal(createPatch[`flags.spycraft2.pendingExceptionBaseline.${key}`].baselineValue, 3);
  assert.equal(createPatch[`flags.spycraft2.pendingExceptionBaseline.${key}`].role, "Owner");

  // 2. Non-Edit Play spend landing on baselineValue (4 -> 3) STILL flushes prior Edit conflict (3 -> 4) attributed to Owner.
  const actor2 = makeActor({
    system: { actionDice: { value: 4 } },
    flags: {
      pendingExceptionBaseline: {
        [key]: {
          fieldPath: "system.actionDice.value",
          baselineValue: 3,
          category: "dice",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  const playSpend = { "system.actionDice.value": 3 };
  guardProtectedFlagsUpdate(actor2, playSpend, {}, owner);
  assert.equal(playSpend[`flags.spycraft2.pendingExceptionBaseline.-=${key}`], null);
  const flushedKeys = Object.keys(playSpend).filter(k => k.startsWith("flags.spycraft2.exceptionLog."));
  assert.equal(flushedKeys.length, 1);
  assert.equal(playSpend[flushedKeys[0]].before, 3);
  assert.equal(playSpend[flushedKeys[0]].after, 4);
  assert.equal(playSpend[flushedKeys[0]].role, "Owner");

  // 3. GM relativeUpdate landing on baselineValue STILL flushes prior Edit conflict attributed to Owner.
  const actor3 = makeActor({
    system: { actionDice: { value: 4 } },
    flags: {
      pendingExceptionBaseline: {
        [key]: {
          fieldPath: "system.actionDice.value",
          baselineValue: 3,
          category: "dice",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  const gmRel = { "system.actionDice.value": 3 };
  guardProtectedFlagsUpdate(actor3, gmRel, { spycraft2: { relativeUpdate: true } }, gm);
  assert.equal(gmRel[`flags.spycraft2.pendingExceptionBaseline.-=${key}`], null);
  const gmRelFlushed = Object.keys(gmRel).filter(k => k.startsWith("flags.spycraft2.exceptionLog."));
  assert.equal(gmRelFlushed.length, 1);
  assert.equal(gmRel[gmRelFlushed[0]].role, "Owner");

  // 4. GM absoluteReset (Begin session) clears without logging.
  const gmReset = { "system.actionDice.value": 4 };
  guardProtectedFlagsUpdate(actor3, gmReset, { spycraft2: { absoluteReset: true } }, gm);
  assert.equal(gmReset[`flags.spycraft2.pendingExceptionBaseline.-=${key}`], null);
  assert.equal(Object.keys(gmReset).filter(k => k.startsWith("flags.spycraft2.exceptionLog.")).length, 0);

  // 5. Same-author Edit return to baselineValue clears without logging.
  const editRevert = { "system.actionDice.value": 3 };
  guardProtectedFlagsUpdate(actor3, editRevert, { spycraft2: { editBatch: true } }, owner);
  assert.equal(editRevert[`flags.spycraft2.pendingExceptionBaseline.-=${key}`], null);
  assert.equal(Object.keys(editRevert).filter(k => k.startsWith("flags.spycraft2.exceptionLog.")).length, 0);

  // 6. Muted category allows non-GM clearing without appending to exceptionLog.
  settings.set("spycraft2", "exceptionLogDice", false);
  assert.doesNotThrow(() =>
    guardProtectedFlagsUpdate(actor3, { [`flags.spycraft2.pendingExceptionBaseline.-=${key}`]: null }, {}, owner)
  );
});

test("cross-author editBatch flushes prior author and re-baselines for new author", () => {
  const settings = makeSettings();
  globalThis.game = { settings };
  registerExceptionSettings(settings);
  const gm = { id: "gm", name: "GC", isGM: true };
  const key = encodeFieldKey("system.xp");
  const actor = makeActor({
    system: { xp: 1500 },
    flags: {
      pendingExceptionBaseline: {
        [key]: {
          fieldPath: "system.xp",
          baselineValue: 1000,
          category: "xp",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  const gmEdit = { "system.xp": 2000 };
  guardProtectedFlagsUpdate(actor, gmEdit, { spycraft2: { editBatch: true } }, gm);

  const flushed = Object.keys(gmEdit).filter(k => k.startsWith("flags.spycraft2.exceptionLog."));
  assert.equal(flushed.length, 1);
  assert.equal(gmEdit[flushed[0]].before, 1000);
  assert.equal(gmEdit[flushed[0]].after, 1500);
  assert.equal(gmEdit[flushed[0]].role, "Owner");
  assert.equal(gmEdit[flushed[0]].userId, "u1");

  const rebased = gmEdit[`flags.spycraft2.pendingExceptionBaseline.${key}`];
  assert.equal(rebased.baselineValue, 1500);
  assert.equal(rebased.userId, "gm");
  assert.equal(rebased.role, "GC");
});

test("collectAllExceptionEntries deduplicates across world actors and unlinked scene tokens and filters by actorUuid", () => {
  const settings = makeSettings();
  globalThis.game = { settings };
  registerExceptionSettings(settings);

  const a1 = makeActor({
    id: "a1",
    uuid: "Actor.a1",
    name: "Agent Zero",
    flags: {
      exceptionLog: {
        e1: { actorUuid: "Actor.a1", actorName: "Agent Zero", category: "dice", at: 100, before: 1, after: 2 }
      }
    }
  });
  const a2 = makeActor({
    id: "a2",
    uuid: "Actor.a2",
    name: "Agent Zero", // duplicate name
    system: { actionDice: { value: 5 } },
    flags: {
      exceptionLog: {
        e2: { actorUuid: "Actor.a2", actorName: "Agent Zero", category: "xp", at: 200, before: 0, after: 500 }
      },
      pendingExceptionBaseline: {
        [encodeFieldKey("system.actionDice.value")]: {
          fieldPath: "system.actionDice.value",
          baselineValue: 3,
          category: "dice",
          userId: "u2",
          userName: "Bob",
          role: "Owner",
          at: 300
        }
      }
    }
  });
  const unlinked = makeActor({
    id: "a1",
    uuid: "Scene.s1.Token.t1.Actor.a1",
    name: "Agent Zero",
    isToken: true,
    flags: a1.flags.spycraft2,
    deltaFlags: {
      exceptionLog: {
        e3: { actorUuid: "Scene.s1.Token.t1.Actor.a1", actorName: "Agent Zero", category: "gear", at: 250 }
      }
    }
  });
  const unhydratedToken = {
    actorLink: false,
    delta: { flags: {} },
    get actor() {
      throw new Error("Should not hydrate unlinked token without exception flags");
    }
  };
  const scenes = [
    {
      tokens: [
        { actorLink: true, actor: a1 },
        { actorLink: false, delta: unlinked.token.delta, actor: unlinked },
        unhydratedToken
      ]
    }
  ];

  const all = collectAllExceptionEntries({ actors: [a1, a2], scenes });
  assert.deepEqual(
    all.confirmed.map(r => r.entryId),
    ["e3", "e2", "e1"]
  );
  assert.equal(all.unconfirmed.length, 1);
  assert.equal(all.unconfirmed[0].actorUuid, "Actor.a2");

  // Strict actorUuid filtering distinguishes same-name actors.
  const onlyA2 = collectAllExceptionEntries({ actors: [a1, a2], scenes, actorUuid: "Actor.a2" });
  assert.deepEqual(
    onlyA2.confirmed.map(r => r.entryId),
    ["e2"]
  );
  assert.equal(onlyA2.unconfirmed.length, 1);

  assert.equal(countUnreadExceptions({ actors: [a1, a2], scenes, lastSeenAt: 150 }), 3); // e3 + e2 + 1 unconfirmed
  assert.equal(actorPendingBaselines(a2).length, 1);

  // Build commit patch respects muted categories.
  settings.set("spycraft2", "exceptionLogXp", false);
  const patch = buildExceptionCommitPatch(
    a1,
    [
      { category: "dice", label: "Action dice", before: 1, after: 2, reason: "Table override" },
      { category: "xp", label: "XP", before: 0, after: 100, reason: "Muted" }
    ],
    { user: { id: "u1", name: "Alice", isGM: false }, clearBaselineKeys: ["k1"] }
  );
  assert.equal(Object.keys(patch).filter(k => k.startsWith("flags.spycraft2.exceptionLog.")).length, 1);
  assert.equal(patch["flags.spycraft2.pendingExceptionBaseline.-=k1"], null);

  // Rendered HTML includes true arrows, plain log status, and Unconfirmed section.
  const reviewHtml = renderExceptionReviewHtml([
    { category: "dice", label: "Action dice", before: 1, after: 2, reason: "Standard pool is 1." }
  ]);
  assert.match(reviewHtml, /1 → 2/);
  assert.match(reviewHtml, /Noted in the GC's rule-override log/);

  const logHtml = renderExceptionLogHtml({
    confirmed: all.confirmed,
    unconfirmed: all.unconfirmed,
    currentActorUuid: "Actor.a2",
    isGM: true
  });
  assert.match(logHtml, /Unconfirmed/);
  assert.match(logHtml, /Current agent only/);
});

test("nested payloads, ForcedDeletion/ForcedReplacement operators, primitive overwrites, and condition (d) work cleanly", () => {
  class MockForcedDeletion {
    static create() {
      return new MockForcedDeletion();
    }
  }
  class MockForcedReplacement {
    constructor(val) {
      this.value = val;
    }
    static create(val) {
      return new MockForcedReplacement(val);
    }
  }
  const prevFoundry = globalThis.foundry;
  globalThis.foundry = {
    data: { operators: { ForcedDeletion: MockForcedDeletion, ForcedReplacement: MockForcedReplacement } }
  };
  try {
    const settings = makeSettings({ ownerApprovals: true });
    globalThis.game = { settings };
    registerExceptionSettings(settings);
    const owner = { id: "u1", name: "Alice", isGM: false };
    const key = encodeFieldKey("system.abilities.str.base");
    const actor = makeActor({
      system: { abilities: { str: { base: 19 } }, actionDice: { value: 4 } },
      flags: {
        exceptionLog: { e1: { actorUuid: "Actor.a1", category: "dice", at: 1 } },
        pendingExceptionBaseline: {
          [key]: {
            fieldPath: "system.abilities.str.base",
            baselineValue: 12,
            category: "creation",
            userId: "u1",
            userName: "Alice",
            role: "Owner",
            at: 10
          }
        }
      }
    });

    // Nested object stamping overwrites spoofed fields in place without leaving stale nested values.
    const nested = {
      flags: { spycraft2: { exceptionLog: { e2: { category: "dice", role: "GC", userId: "spoof" } } } }
    };
    guardProtectedFlagsUpdate(actor, nested, {}, owner);
    assert.equal(nested.flags.spycraft2.exceptionLog.e2.role, "Owner");
    assert.equal(nested.flags.spycraft2.exceptionLog.e2.userId, "u1");

    // Dotted sub-key inside nested map cannot mutate existing immutable entry.
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          actor,
          { flags: { spycraft2: { exceptionLog: { "e1.reason": "tampered" } } } },
          {},
          owner
        ),
      Refusal
    );

    // Primitive/array overwrites are blocked.
    assert.throws(
      () => guardProtectedFlagsUpdate(actor, { "flags.spycraft2.exceptionLog": false }, {}, owner),
      Refusal
    );
    assert.throws(() => guardProtectedFlagsUpdate(actor, { "flags.spycraft2.exceptionLog": [] }, {}, owner), Refusal);
    assert.throws(() => guardProtectedFlagsUpdate(actor, { flags: false }, {}, owner), Refusal);

    // Mixed nested + dotted pendingMissionReports is caught for non-GM.
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          actor,
          { flags: { spycraft2: { "pendingMissionReports.m1": { status: "settled" } } } },
          {},
          owner
        ),
      Refusal
    );

    // ForcedReplacement on gearApprovalRequests is blocked even with ownerApprovals.
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          actor,
          { "flags.spycraft2.gearApprovalRequests.i1": MockForcedReplacement.create({ status: "denied" }) },
          {},
          owner
        ),
      Refusal
    );

    // ForcedDeletion from buildExceptionCommitPatch clears baseline cleanly for non-GM when logging entry in same update.
    const commitPatch = buildExceptionCommitPatch(
      actor,
      [{ category: "creation", label: "Strength", before: 12, after: 19, reason: "Above 18" }],
      { user: owner, clearBaselineKeys: [key] }
    );
    assert.ok(commitPatch[`flags.spycraft2.pendingExceptionBaseline.${key}`] instanceof MockForcedDeletion);
    assert.doesNotThrow(() => guardProtectedFlagsUpdate(actor, commitPatch, {}, owner));

    // Condition (d) allows clearing constraint-validated creation baseline when valid.
    assert.doesNotThrow(() =>
      guardProtectedFlagsUpdate(
        actor,
        {
          [`flags.spycraft2.pendingExceptionBaseline.${key}`]: MockForcedDeletion.create(),
          "system.abilities.str.base": 14
        },
        {},
        owner,
        { isFieldRuleValid: (_a, _p, val) => val >= 8 && val <= 18 }
      )
    );

    // Dot-key stripProtectedFlagsOnCreate strips flat dot-keys.
    const flatCreate = {
      "flags.spycraft2.exceptionLog.e1": { hacked: true },
      "delta.flags.spycraft2.gearApprovalRequests": {}
    };
    assert.equal(stripProtectedFlagsOnCreate(flatCreate, {}, owner, { scope: "actor" }), true);
    assert.equal("flags.spycraft2.exceptionLog.e1" in flatCreate, false);
    assert.equal(stripProtectedFlagsOnCreate(flatCreate, {}, owner, { scope: "token" }), true);
    assert.equal("delta.flags.spycraft2.gearApprovalRequests" in flatCreate, false);

    // Linked token scope reads doc.delta.flags.spycraft2 (empty), not base actor's exceptionLog.
    const linkedToken = { actorLink: true, actor, delta: { flags: { spycraft2: {} } } };
    assert.doesNotThrow(() =>
      guardProtectedFlagsUpdate(linkedToken, { x: 100 }, { recursive: false }, owner, {
        scope: "token",
        resolvedActor: actor
      })
    );
  } finally {
    globalThis.foundry = prevFoundry;
  }
});

test("mixed dot-key creation strip, ancestor ==flags bypasses, colliding branches, nested ==status, and condB 1:1 after checks", () => {
  class MockForcedReplacement {
    constructor(value) {
      this.value = value;
    }
    static create(value) {
      return new MockForcedReplacement(value);
    }
  }
  const prevFoundry = globalThis.foundry;
  globalThis.foundry = { data: { operators: { ForcedReplacement: MockForcedReplacement } } };
  try {
    const settings = makeSettings({ ownerApprovals: true });
    globalThis.game = { settings };
    registerExceptionSettings(settings);
    const owner = { id: "u1", name: "Alice", isGM: false };

    // 1. Mixed dot-keys stripped on create + hydrated _source detection.
    const mixedCreate = {
      "flags.spycraft2": { exceptionLog: { e1: {} }, ok: 1 },
      flags: { "spycraft2.pendingMissionReports": { m1: {} } }
    };
    assert.equal(stripProtectedFlagsOnCreate(mixedCreate, {}, owner), true);
    assert.equal("exceptionLog" in mixedCreate["flags.spycraft2"], false);
    assert.equal(mixedCreate["flags.spycraft2"].ok, 1);
    assert.equal("spycraft2.pendingMissionReports" in mixedCreate.flags, false);

    const hydratedDoc = { _source: { flags: { spycraft2: { exceptionLog: { e1: {} } } } } };
    assert.equal(stripProtectedFlagsOnCreate({}, {}, owner, { doc: hydratedDoc }), true);

    // 2. Ancestor ==flags / ForcedReplacement blocked even when actor has NO existing protected flags.
    const emptyActor = makeActor({ flags: {} });
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          emptyActor,
          { "==flags": { spycraft2: { pendingMissionReports: { m1: { status: "settled" } } } } },
          {},
          owner
        ),
      Refusal
    );
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          emptyActor,
          { "flags.==spycraft2": { exceptionLog: { e1: { role: "GC" } } } },
          {},
          owner
        ),
      Refusal
    );
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(emptyActor, { flags: MockForcedReplacement.create({ spycraft2: {} }) }, {}, owner),
      Refusal
    );

    // 3. Colliding flat + nested branches cannot shadow -=exceptionLog wipe.
    const actorWithLog = makeActor({ flags: { exceptionLog: { e1: { category: "dice" } } } });
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          actorWithLog,
          { "flags.spycraft2": {}, flags: { spycraft2: { "-=exceptionLog": null } } },
          {},
          owner
        ),
      Refusal
    );

    // 4. Colliding nested + dotted key inside spycraft2 cannot spoof role after stamping.
    const mixedStamp = {
      flags: { spycraft2: { exceptionLog: { e2: { category: "dice" } }, "exceptionLog.e2.role": "GC" } }
    };
    assert.throws(() => guardProtectedFlagsUpdate(actorWithLog, mixedStamp, {}, owner), Refusal);

    // 5. Nested ==status or ForcedReplacement("denied") on gearApprovalRequests blocked even with ownerApprovals.
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          emptyActor,
          { "flags.spycraft2.gearApprovalRequests.i1.==status": "denied" },
          {},
          owner
        ),
      Refusal
    );
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          emptyActor,
          { "flags.spycraft2.gearApprovalRequests.i1.status": MockForcedReplacement.create("denied") },
          {},
          owner
        ),
      Refusal
    );

    // 6. condB rejects mismatched `after` and requires 1:1 matching across multiple baselines.
    const k1 = encodeFieldKey("system.actionDice.value");
    const k2 = encodeFieldKey("system.actionDice.max");
    const twoBaseActor = makeActor({
      system: { actionDice: { value: 99, max: 99 } },
      flags: {
        pendingExceptionBaseline: {
          [k1]: {
            fieldPath: "system.actionDice.value",
            baselineValue: 3,
            category: "dice",
            userId: "u1",
            role: "Owner",
            at: 1
          },
          [k2]: {
            fieldPath: "system.actionDice.max",
            baselineValue: 3,
            category: "dice",
            userId: "u1",
            role: "Owner",
            at: 2
          }
        }
      }
    });
    // Spoofed after: 3 (does not match postVal 99) -> rejected.
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          twoBaseActor,
          {
            [`flags.spycraft2.pendingExceptionBaseline.-=${k1}`]: null,
            "flags.spycraft2.exceptionLog.e9": { category: "dice", before: 3, after: 3 }
          },
          {},
          owner
        ),
      Refusal
    );
    // Single log entry cannot clear two distinct baselines -> rejected.
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          twoBaseActor,
          {
            [`flags.spycraft2.pendingExceptionBaseline.-=${k1}`]: null,
            [`flags.spycraft2.pendingExceptionBaseline.-=${k2}`]: null,
            "flags.spycraft2.exceptionLog.e10": { category: "dice", before: 3, after: 99 }
          },
          {},
          owner
        ),
      Refusal
    );

    // 7. Token disambiguation in renderExceptionLogHtml distinguishes base actor from unlinked token.
    const html = renderExceptionLogHtml({
      confirmed: [
        { entryId: "e1", actorUuid: "Actor.a1", actorName: "Agent Zero", category: "dice", at: 10 },
        {
          entryId: "e2",
          actorUuid: "Scene.s1.Token.tok999.Actor.a1",
          actorName: "Agent Zero",
          category: "dice",
          at: 20
        }
      ],
      isGM: true
    });
    assert.match(html, /Agent Zero \(token tok999\)/);
    assert.match(html, /Agent Zero \(a1\)/);
  } finally {
    globalThis.foundry = prevFoundry;
  }
});

test("dotted ancestor ==/-= operators, nested ==role spoofing, and operator-prefixed tracked fields are blocked", () => {
  const settings = makeSettings();
  globalThis.game = { settings };
  registerExceptionSettings(settings);
  const owner = { id: "u1", name: "Alice", isGM: false };
  const emptyActor = makeActor({ flags: {} });

  // 1. Dotted == / -= operator keys on ancestors or protected maps across actor and token scopes.
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        emptyActor,
        { "==flags.spycraft2": { exceptionLog: { e1: { role: "GC" } } } },
        {},
        owner
      ),
    Refusal
  );
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        emptyActor,
        { "flags.==spycraft2.pendingMissionReports": { m1: { status: "settled" } } },
        {},
        owner
      ),
    Refusal
  );
  assert.throws(
    () => guardProtectedFlagsUpdate(emptyActor, { "flags.spycraft2.==exceptionLog.e1": { role: "GC" } }, {}, owner),
    Refusal
  );
  assert.throws(
    () => guardProtectedFlagsUpdate(emptyActor, { "flags.spycraft2.-=exceptionLog.x": 1 }, {}, owner),
    Refusal
  );
  assert.throws(() => guardProtectedFlagsUpdate(emptyActor, { "-=flags.x": 1 }, {}, owner), Refusal);
  const unlinkedToken = { actor: emptyActor, delta: { flags: { spycraft2: {} } } };
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(unlinkedToken, { "-=delta.x": 1 }, {}, owner, {
        scope: "token",
        resolvedActor: emptyActor
      }),
    Refusal
  );

  // 2. Nested ==role / ==baselineValue inside stamped entries are rejected.
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        emptyActor,
        { "flags.spycraft2.exceptionLog.e2": { category: "dice", role: "x", "==role": "GC", "==userId": "gm" } },
        {},
        owner
      ),
    Refusal
  );
  const key = encodeFieldKey("system.actionDice.value");
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        emptyActor,
        {
          [`flags.spycraft2.pendingExceptionBaseline.${key}`]: {
            fieldPath: "system.actionDice.value",
            baselineValue: 0,
            "==baselineValue": 999,
            category: "dice"
          }
        },
        {},
        owner
      ),
    Refusal
  );

  // 3. Operator-prefixed mutation on a tracked field cannot silently bypass automatic flush.
  const trackedActor = makeActor({
    system: { actionDice: { value: 5 } },
    flags: {
      pendingExceptionBaseline: {
        [key]: {
          fieldPath: "system.actionDice.value",
          baselineValue: 3,
          category: "dice",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  assert.throws(() => guardProtectedFlagsUpdate(trackedActor, { "system.actionDice.==value": 3 }, {}, owner), Refusal);
  assert.throws(
    () => guardProtectedFlagsUpdate(trackedActor, { "system.==actionDice": { value: 3 } }, {}, owner),
    Refusal
  );

  // 4. actorExceptionLog prefers owning actor's current uuid over stale row.actorUuid.
  const staleUuidActor = makeActor({
    id: "a9",
    uuid: "Actor.a9",
    flags: { exceptionLog: { e1: { actorUuid: "Actor.old", category: "dice", at: 50 } } }
  });
  assert.equal(actorExceptionLog(staleUuidActor)[0].actorUuid, "Actor.a9");
});

test("multi-branch gearApprovalRequests, explicit baseline delete with ==value, and ancestor ForcedDeletion/replacement wipes are blocked", () => {
  class MockForcedDeletion {
    static create() {
      return new MockForcedDeletion();
    }
  }
  class MockForcedReplacement {
    constructor(value) {
      this.value = value;
    }
    static create(value) {
      return new MockForcedReplacement(value);
    }
  }
  const prevFoundry = globalThis.foundry;
  globalThis.foundry = {
    data: { operators: { ForcedDeletion: MockForcedDeletion, ForcedReplacement: MockForcedReplacement } }
  };
  try {
    const settings = makeSettings({ ownerApprovals: true });
    globalThis.game = { settings };
    registerExceptionSettings(settings);
    const owner = { id: "u1", name: "Alice", isGM: false };
    const key = encodeFieldKey("system.actionDice.value");

    // 1. Multi-branch gearApprovalRequests (flat status: "denied" + nested note) cannot bypass GM-only denied guard.
    const emptyActor = makeActor({ flags: {} });
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          emptyActor,
          {
            "flags.spycraft2.gearApprovalRequests.item1.status": "denied",
            "flags.spycraft2.gearApprovalRequests": { item1: { note: "x" } }
          },
          {},
          owner
        ),
      Refusal
    );

    // 2. Explicit baseline deletion combined with sibling ==value override is rejected.
    const trackedActor = makeActor({
      system: { actionDice: { value: 5 } },
      flags: {
        pendingExceptionBaseline: {
          [key]: {
            fieldPath: "system.actionDice.value",
            baselineValue: 3,
            category: "dice",
            userId: "u1",
            userName: "Alice",
            role: "Owner",
            at: 10
          }
        }
      }
    });
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(
          trackedActor,
          {
            [`flags.spycraft2.pendingExceptionBaseline.-=${key}`]: null,
            "system.actionDice.value": 3,
            "system.actionDice.==value": 99
          },
          { spycraft2: { editBatch: true } },
          owner
        ),
      Refusal
    );

    // 3. Ancestor ForcedDeletion, ==actionDice: {}, ForcedReplacement({}), and primitive overwrite are all caught.
    assert.throws(
      () => guardProtectedFlagsUpdate(trackedActor, { "system.actionDice": MockForcedDeletion.create() }, {}, owner),
      Refusal
    );
    assert.throws(() => guardProtectedFlagsUpdate(trackedActor, { "system.==actionDice": {} }, {}, owner), Refusal);
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(trackedActor, { "system.actionDice": MockForcedReplacement.create({}) }, {}, owner),
      Refusal
    );
    assert.throws(() => guardProtectedFlagsUpdate(trackedActor, { "system.actionDice": 0 }, {}, owner), Refusal);
  } finally {
    globalThis.foundry = prevFoundry;
  }
});

test("unlinked-token double-pass guard, getter-backed fields, gear nested operators, actorLink guard, and owner empty text", () => {
  const owner1 = { id: "u1", name: "Alice", isGM: false };
  const owner2 = { id: "u2", name: "Bob", isGM: false };
  globalThis.game = { settings: makeSettings(), user: owner1 };
  const key = encodeFieldKey("system.actionDice.value");

  // 1. Chained delta -> actor passes on the same (changed, options) for Play flush, cross-author editBatch, and flushBaselineKeys.
  const makeSynth = () => {
    const delta = {
      flags: {
        spycraft2: {
          pendingExceptionBaseline: {
            [key]: {
              fieldPath: "system.actionDice.value",
              baselineValue: 3,
              category: "dice",
              userId: "u1",
              userName: "Alice",
              role: "Owner",
              at: 10
            }
          }
        }
      }
    };
    const synth = makeActor({
      id: "a1",
      uuid: "Scene.s1.Token.t1.Actor.a1",
      isToken: true,
      deltaFlags: delta.flags.spycraft2,
      system: { actionDice: { value: 5 } }
    });
    delta.syntheticActor = synth;
    return { delta, synth };
  };

  // 1a. Non-GM Play flush does not throw on pass 2 and writes exactly 1 flushed log entry.
  {
    const { delta, synth } = makeSynth();
    const changed = { "system.actionDice.value": 4 };
    const opts = {};
    guardProtectedFlagsUpdate(delta, changed, opts, owner1, { scope: "delta", resolvedActor: synth });
    guardProtectedFlagsUpdate(synth, changed, opts, owner1, { scope: "actor", resolvedActor: synth });
    const logKeys = Object.keys(changed).filter(k => k.startsWith("flags.spycraft2.exceptionLog."));
    assert.equal(logKeys.length, 1);
    assert.equal(changed[logKeys[0]].before, 3);
    assert.equal(changed[logKeys[0]].after, 5);
  }

  // 1b. Non-GM cross-author editBatch flushes prior author once and preserves prior userId.
  {
    const { delta, synth } = makeSynth();
    const changed = { "system.actionDice.value": 6 };
    const opts = { spycraft2: { editBatch: true } };
    guardProtectedFlagsUpdate(delta, changed, opts, owner2, { scope: "delta", resolvedActor: synth });
    guardProtectedFlagsUpdate(synth, changed, opts, owner2, { scope: "actor", resolvedActor: synth });
    const logKeys = Object.keys(changed).filter(k => k.startsWith("flags.spycraft2.exceptionLog."));
    assert.equal(logKeys.length, 1);
    assert.equal(changed[logKeys[0]].userId, "u1");
    assert.equal(changed[logKeys[0]].userName, "Alice");
  }

  // 1c. Explicit flushBaselineKeys flushes once across both passes.
  {
    const { delta, synth } = makeSynth();
    const changed = { [`flags.spycraft2.pendingExceptionBaseline.-=${key}`]: null };
    const opts = { spycraft2: { flushBaselineKeys: [key] } };
    guardProtectedFlagsUpdate(delta, changed, opts, owner1, { scope: "delta", resolvedActor: synth });
    guardProtectedFlagsUpdate(synth, changed, opts, owner1, { scope: "actor", resolvedActor: synth });
    const logKeys = Object.keys(changed).filter(k => k.startsWith("flags.spycraft2.exceptionLog."));
    assert.equal(logKeys.length, 1);
  }

  // 2. Prototype getter on actor.system is read by baseline stamping and actorPendingBaselines.
  const protoSystem = Object.create(
    Object.defineProperty({}, "derivedPool", {
      get() {
        return this._raw * 2;
      },
      enumerable: true
    })
  );
  protoSystem._raw = 4;
  const getterKey = encodeFieldKey("system.derivedPool");
  const getterActor = makeActor({
    system: protoSystem,
    flags: {
      pendingExceptionBaseline: {
        [getterKey]: {
          fieldPath: "system.derivedPool",
          baselineValue: 6,
          category: "dice",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  const pending = actorPendingBaselines(getterActor);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].current, 8);
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        getterActor,
        { [`flags.spycraft2.pendingExceptionBaseline.-=${getterKey}`]: null },
        {},
        owner1
      ),
    Refusal
  );

  // 3. Non-GM gearApprovalRequests rejects nested -=status and nested dotted ==status.
  const emptyActor = makeActor();
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        emptyActor,
        { "flags.spycraft2.gearApprovalRequests.i1": { status: "pending", "-=status": null } },
        {},
        owner1
      ),
    Refusal
  );
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        emptyActor,
        { "flags.spycraft2.gearApprovalRequests.i1": { status: "pending", "sub.==status": "denied" } },
        {},
        owner1
      ),
    Refusal
  );

  // 4. Non-GM token.update({ actorLink: true | 1 | "true" }) blocked when delta holds protected records; false allowed.
  const tokenDoc = {
    delta: { flags: { spycraft2: { exceptionLog: { e1: { category: "dice" } } } } },
    actor: emptyActor
  };
  for (const val of [true, 1, "true"]) {
    assert.throws(
      () =>
        guardProtectedFlagsUpdate(tokenDoc, { actorLink: val }, {}, owner1, {
          scope: "token",
          resolvedActor: emptyActor
        }),
      Refusal
    );
  }
  assert.doesNotThrow(() =>
    guardProtectedFlagsUpdate(tokenDoc, { actorLink: false }, {}, owner1, {
      scope: "token",
      resolvedActor: emptyActor
    })
  );

  // 5. Batch linked-token updates sharing `options` and reused `options` across actor updates are never skipped.
  const baseActor = makeActor({ id: "base1", uuid: "Actor.base1" });
  const linkedT1 = { id: "t1", actorLink: true, actor: baseActor, delta: {} };
  const linkedT2 = { id: "t2", actorLink: true, actor: baseActor, delta: {} };
  const sharedBatchOpts = {};
  guardProtectedFlagsUpdate(linkedT1, { x: 100 }, sharedBatchOpts, owner1, {
    scope: "token",
    resolvedActor: baseActor
  });
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        linkedT2,
        { "delta.flags.spycraft2.pendingMissionReports.m1": true },
        sharedBatchOpts,
        owner1,
        { scope: "token", resolvedActor: baseActor }
      ),
    Refusal
  );
  const sharedActorOpts = {};
  guardProtectedFlagsUpdate(baseActor, { name: "A" }, sharedActorOpts, owner1);
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        baseActor,
        { "flags.spycraft2.pendingMissionReports.m1": true },
        sharedActorOpts,
        owner1
      ),
    Refusal
  );

  // 6. stripProtectedFlagsOnCreate strips protected keys under ==-prefixed ancestors (==flags, ==spycraft2, ==delta).
  const createData = { flags: { "==spycraft2": { exceptionLog: { e1: { role: "GC" } }, keep: 1 } } };
  assert.equal(stripProtectedFlagsOnCreate(createData, {}, owner1), true);
  assert.equal("exceptionLog" in createData.flags["==spycraft2"], false);
  assert.equal(createData.flags["==spycraft2"].keep, 1);

  const tokenCreate = { "==delta": { "==flags": { "==spycraft2": { pendingMissionReports: { m1: true } } } } };
  assert.equal(stripProtectedFlagsOnCreate(tokenCreate, {}, owner1, { scope: "token" }), true);
  assert.equal("pendingMissionReports" in tokenCreate["==delta"]["==flags"]["==spycraft2"], false);

  // 7. Non-GM Owner empty state uses "No rule overrides yet." even if unconfirmed rows are passed.
  const ownerEmptyHtml = renderExceptionLogHtml({
    confirmed: [],
    unconfirmed: [{ actorUuid: "Actor.a1", actorName: "Agent", category: "dice", baselineValue: 3, current: 5 }],
    currentActorUuid: "Actor.a1",
    filterCurrent: true,
    isGM: false
  });
  assert.ok(ownerEmptyHtml.includes("No rule overrides yet."));
  assert.ok(!ownerEmptyHtml.includes("No confirmed overrides yet."));

  // 8. Auto-flushed entry from flushBaselineKeys on k1 cannot satisfy condB for deleting k2 in the same update.
  const kA = encodeFieldKey("system.actionDice.value");
  const kB = encodeFieldKey("system.actionDice.bonus");
  const dualActor = makeActor({
    system: { actionDice: { value: 5, bonus: 5 } },
    flags: {
      pendingExceptionBaseline: {
        [kA]: {
          fieldPath: "system.actionDice.value",
          baselineValue: 3,
          category: "dice",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        },
        [kB]: {
          fieldPath: "system.actionDice.bonus",
          baselineValue: 3,
          category: "dice",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 11
        }
      }
    }
  });
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        dualActor,
        {
          [`flags.spycraft2.pendingExceptionBaseline.-=${kA}`]: null,
          [`flags.spycraft2.pendingExceptionBaseline.-=${kB}`]: null
        },
        { spycraft2: { flushBaselineKeys: [kA] } },
        owner1
      ),
    Refusal
  );

  // 9. condA rejects clearing a baseline at preVal === baselineValue when the same update diverges the field away.
  const atBaseActor = makeActor({
    system: { actionDice: { value: 3 } },
    flags: {
      pendingExceptionBaseline: {
        [kA]: {
          fieldPath: "system.actionDice.value",
          baselineValue: 3,
          category: "dice",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        atBaseActor,
        {
          [`flags.spycraft2.pendingExceptionBaseline.-=${kA}`]: null,
          "system.actionDice.value": 99
        },
        {},
        owner1
      ),
    Refusal
  );

  // 10. flushBaselineKeys cannot bypass non-GM guard when the same update mutates the tracked field away from preVal.
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        atBaseActor,
        {
          [`flags.spycraft2.pendingExceptionBaseline.-=${kA}`]: null,
          "system.actionDice.value": 99
        },
        { spycraft2: { flushBaselineKeys: [kA] } },
        owner1
      ),
    Refusal
  );
  const divergedActor = makeActor({
    system: { actionDice: { value: 5 } },
    flags: {
      pendingExceptionBaseline: {
        [kA]: {
          fieldPath: "system.actionDice.value",
          baselineValue: 3,
          category: "dice",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        divergedActor,
        {
          [`flags.spycraft2.pendingExceptionBaseline.-=${kA}`]: null,
          "system.actionDice.value": 99
        },
        { spycraft2: { flushBaselineKeys: [kA] } },
        owner1
      ),
    Refusal
  );

  // 11. Explicit GM cross-author editBatch flushes prior owner's active conflict and re-baselines with role: "GC".
  const gm = { id: "gm1", name: "GC", isGM: true };
  const gmBatch = {
    [`flags.spycraft2.pendingExceptionBaseline.${kA}`]: {
      fieldPath: "system.actionDice.value",
      category: "dice",
      label: "Action dice"
    },
    "system.actionDice.value": 7
  };
  guardProtectedFlagsUpdate(divergedActor, gmBatch, { spycraft2: { editBatch: true } }, gm);
  const gmFlushed = Object.keys(gmBatch).filter(k => k.startsWith("flags.spycraft2.exceptionLog."));
  assert.equal(gmFlushed.length, 1);
  assert.equal(gmBatch[gmFlushed[0]].userId, "u1");
  assert.equal(gmBatch[gmFlushed[0]].before, 3);
  assert.equal(gmBatch[gmFlushed[0]].after, 5);
  assert.equal(gmBatch[`flags.spycraft2.pendingExceptionBaseline.${kA}`].baselineValue, 5);
  assert.equal(gmBatch[`flags.spycraft2.pendingExceptionBaseline.${kA}`].role, "GC");

  // 12. Deep equality for array/object tracked fields clears reverted baselines and matches condB structurally.
  const kArr = encodeFieldKey("system.focuses.stealth");
  const arrActor = makeActor({
    system: { focuses: { stealth: ["shadow", "hide"] } },
    flags: {
      pendingExceptionBaseline: {
        [kArr]: {
          fieldPath: "system.focuses.stealth",
          baselineValue: ["shadow", "hide"],
          category: "creation",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  assert.equal(actorPendingBaselines(arrActor).length, 0);
  const arrEdit = { "system.focuses.stealth": ["shadow", "hide"] };
  guardProtectedFlagsUpdate(arrActor, arrEdit, { spycraft2: { editBatch: true } }, owner1);
  assert.ok(`flags.spycraft2.pendingExceptionBaseline.-=${kArr}` in arrEdit);

  // 13. Descendant-key updates and nested operators on object-valued tracked fields are caught.
  const kObj = encodeFieldKey("system.customTrack");
  const objActor = makeActor({
    system: { customTrack: { a: 1, b: 2 } },
    flags: {
      pendingExceptionBaseline: {
        [kObj]: {
          fieldPath: "system.customTrack",
          baselineValue: { a: 1, b: 2 },
          category: "override",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        objActor,
        { [`flags.spycraft2.pendingExceptionBaseline.-=${kObj}`]: null, "system.customTrack.a": 99 },
        {},
        owner1
      ),
    Refusal
  );
  assert.throws(
    () => guardProtectedFlagsUpdate(objActor, { "system.customTrack": { "==a": 99 } }, {}, owner1),
    Refusal
  );

  // 14. Cross-author explicit baseline deletion with editBatch or revertToStandard cannot silently drop prior override.
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        divergedActor,
        { [`flags.spycraft2.pendingExceptionBaseline.-=${kA}`]: null, "system.actionDice.value": 3 },
        { spycraft2: { editBatch: true } },
        owner2
      ),
    Refusal
  );
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        divergedActor,
        { [`flags.spycraft2.pendingExceptionBaseline.-=${kA}`]: null, "system.actionDice.value": 3 },
        { spycraft2: { revertToStandard: true } },
        owner2
      ),
    Refusal
  );

  // 15. Dotted keys inside non-GM exceptionLog or pendingExceptionBaseline values are rejected.
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        objActor,
        {
          "flags.spycraft2.pendingExceptionBaseline.kNew": {
            fieldPath: "system.customTrack",
            category: "override",
            baselineValue: {},
            "baselineValue.a": 999
          }
        },
        {},
        owner1
      ),
    Refusal
  );
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        emptyActor,
        {
          "flags.spycraft2.exceptionLog.eDot": {
            category: "dice",
            label: "Action dice",
            "role.x": "GC"
          }
        },
        {},
        owner1
      ),
    Refusal
  );

  // 16. recursive: false allows unrelated non-GM updates (e.g. name / token x) while still blocking flags/delta/tracked roots.
  assert.doesNotThrow(() => guardProtectedFlagsUpdate(objActor, { name: "Renamed" }, { recursive: false }, owner1));
  assert.doesNotThrow(() =>
    guardProtectedFlagsUpdate(tokenDoc, { x: 250 }, { recursive: false }, owner1, {
      scope: "token",
      resolvedActor: emptyActor
    })
  );
  assert.throws(() => guardProtectedFlagsUpdate(objActor, { flags: {} }, { recursive: false }, owner1), Refusal);
  assert.throws(() => guardProtectedFlagsUpdate(objActor, { system: {} }, { recursive: false }, owner1), Refusal);

  // 17. Already-linked token with stale delta logs does not refuse non-GM updates re-submitting actorLink: true.
  const alreadyLinked = { ...tokenDoc, actorLink: true };
  assert.doesNotThrow(() =>
    guardProtectedFlagsUpdate(alreadyLinked, { actorLink: true }, {}, owner1, {
      scope: "token",
      resolvedActor: emptyActor
    })
  );

  // 18. Non-plain objects (Date/Set/RegExp) cannot bypass tamper guards or tracked-field ancestor checks, and Set/Date equality is value-based.
  assert.throws(() => guardProtectedFlagsUpdate(emptyActor, { "flags.spycraft2": new Date() }, {}, owner1), Refusal);
  assert.throws(
    () => guardProtectedFlagsUpdate(emptyActor, { "flags.spycraft2.exceptionLog": new Date() }, {}, owner1),
    Refusal
  );
  assert.throws(
    () => guardProtectedFlagsUpdate(divergedActor, { "system.actionDice": new Date() }, {}, owner1),
    Refusal
  );
  const kSet = encodeFieldKey("system.traits");
  const setActor = makeActor({
    system: { traits: new Set(["a", "b"]) },
    flags: {
      pendingExceptionBaseline: {
        [kSet]: {
          fieldPath: "system.traits",
          baselineValue: new Set(["a"]),
          category: "override",
          userId: "u1",
          userName: "Alice",
          role: "Owner",
          at: 10
        }
      }
    }
  });
  assert.equal(actorPendingBaselines(setActor).length, 1);

  // 19. Colliding ancestor + dotted-descendant keys in changed are refused for non-GM condA/condB/Play-flush bypasses.
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        divergedActor,
        {
          "flags.spycraft2.exceptionLog": { e1: { category: "dice", before: 3, after: 5 } },
          "flags.spycraft2": { [`pendingExceptionBaseline.-=${kA}`]: null }
        },
        {},
        owner1
      ),
    Refusal
  );
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        divergedActor,
        {
          "system.actionDice.value": 4,
          "flags.spycraft2.exceptionLog": {},
          flags: { other: 1 }
        },
        {},
        owner1
      ),
    Refusal
  );
  assert.throws(
    () =>
      guardProtectedFlagsUpdate(
        divergedActor,
        {
          [`flags.spycraft2.pendingExceptionBaseline.-=${kA}`]: null,
          "system.actionDice.value": 3,
          system: { other: 1 }
        },
        { spycraft2: { editBatch: true } },
        owner1
      ),
    Refusal
  );

  // 20. Prototype property names (toString / constructor) are safely ignored by EXCEPTION_CATEGORIES lookups.
  assert.equal(isExceptionLoggingEnabled("toString"), true);
  assert.equal(isExceptionLoggingEnabled("constructor"), true);
  assert.ok(
    renderExceptionReviewHtml([{ category: "toString", label: "Test", before: 1, after: 2 }]).includes("toString")
  );
});

test("confirmRuleExceptions and openExceptionLogDialog enforce permissions, modes, last-seen cursor, and scoped actions", async () => {
  const prevFoundry = globalThis.foundry;
  const prevFromUuid = globalThis.fromUuid;
  let nextWaitResult = "proceed";
  let nextConfirmResult = true;
  let savedFile = null;
  globalThis.foundry = {
    applications: {
      api: {
        DialogV2: {
          wait: async () => nextWaitResult,
          confirm: async () => nextConfirmResult
        }
      }
    },
    utils: {
      saveDataToFile: (data, type, filename) => {
        savedFile = { data: JSON.parse(data), type, filename };
      }
    }
  };
  try {
    const owner = { id: "u1", name: "Alice", isGM: false };
    const gm = { id: "gm1", name: "GC", isGM: true };
    const settings = makeSettings();
    const ownedActor = {
      ...makeActor({
        id: "a1",
        uuid: "Actor.a1",
        name: "Agent One",
        flags: {
          exceptionLog: { e1: { category: "dice", label: "Action dice", before: 3, after: 5, at: 9999999999999 } }
        }
      }),
      documentName: "Actor",
      isOwner: true,
      updated: [],
      async update(patch) {
        this.updated.push(patch);
      }
    };
    const otherActor = {
      ...makeActor({ id: "a2", uuid: "Actor.a2", name: "Agent Two" }),
      documentName: "Actor",
      isOwner: false
    };
    const itemDoc = { documentName: "Item", uuid: "Item.i1", isOwner: true };

    globalThis.fromUuid = async uuid => {
      if (uuid === "Actor.a1") return ownedActor;
      if (uuid === "Actor.a2") return otherActor;
      if (uuid === "Item.i1") return itemDoc;
      return null;
    };

    // Non-owner cannot confirm or view log; non-Actor UUID is also refused.
    globalThis.game = { settings, user: owner, actors: [ownedActor, otherActor], scenes: [] };
    assert.deepEqual(
      await confirmRuleExceptions({
        actor: otherActor,
        items: [{ category: "dice", label: "Dice", before: 3, after: 5 }]
      }),
      { decision: "cancel" }
    );
    await assert.rejects(() => openExceptionLogDialog({ actorUuid: "Actor.a2" }), Refusal);
    await assert.rejects(() => openExceptionLogDialog({ actorUuid: "Item.i1" }), Refusal);

    // Owned actor discrete & editBatch confirm decisions.
    nextWaitResult = "proceed";
    assert.deepEqual(
      await confirmRuleExceptions({
        actor: ownedActor,
        items: [{ category: "dice", label: "Dice", before: 3, after: 5 }]
      }),
      { decision: "proceed" }
    );
    nextWaitResult = "cancel";
    assert.deepEqual(
      await confirmRuleExceptions({
        actor: ownedActor,
        mode: "editBatch",
        items: [{ category: "dice", label: "Dice", before: 3, after: 5 }]
      }),
      { decision: "back" }
    );
    nextWaitResult = "revert";
    assert.deepEqual(
      await confirmRuleExceptions({
        actor: ownedActor,
        mode: "editBatch",
        items: [{ category: "dice", label: "Dice", before: 3, after: 5 }]
      }),
      { decision: "revert" }
    );

    // GM openExceptionLogDialog updates exceptionLogLastSeenAt (including future-skewed at), exports JSON, and prunes.
    globalThis.game = { settings, user: gm, actors: [ownedActor, otherActor], scenes: [] };
    nextWaitResult = "export";
    await openExceptionLogDialog({ actorUuid: "Actor.a1" });
    assert.equal(settings.get("spycraft2", EXCEPTION_LAST_SEEN_SETTING), 9999999999999);
    assert.equal(savedFile.filename, "spycraft2-rule-override-log.json");
    assert.equal(savedFile.data.confirmed.length, 1);

    nextWaitResult = "prune";
    nextConfirmResult = true;
    await openExceptionLogDialog({ actorUuid: "Actor.a1" });
    assert.equal(ownedActor.updated.length, 1);
    assert.equal(Object.keys(ownedActor.updated[0])[0], "flags.spycraft2.exceptionLog.-=e1");
  } finally {
    globalThis.foundry = prevFoundry;
    globalThis.fromUuid = prevFromUuid;
  }
});
